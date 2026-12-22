"""Query API for Đếm Nhấp: counts per ad, top ads, reconciliation, recalculation,
and a remote control for the click generator. Reads only finished minutes."""

import os
from contextlib import asynccontextmanager

import httpx
import redis.asyncio as aredis
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from . import batch, db

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
PARTITIONS = int(os.getenv("PARTITIONS", "2"))
GEN_URL = os.getenv("GEN_URL", "http://localhost:8090")
INGEST_URL = os.getenv("INGEST_URL", "http://localhost:8080")
# comma-separated, index = partition: http://aggregator-0:9100,http://aggregator-1:9100
AGG_URLS = [u for u in os.getenv("AGG_URLS", "http://localhost:9100").split(",") if u]
COUNTRY = r"^[A-Z]{2}$"


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init()
    app.state.r = aredis.Redis.from_url(REDIS_URL)
    app.state.http = httpx.AsyncClient(timeout=2)
    yield
    await app.state.http.aclose()


app = FastAPI(title="Đếm Nhấp", lifespan=lifespan)


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/api/ads/{ad_id}/clicks")
def ad_clicks(ad_id: str, minutes: int = Query(15, ge=1, le=1440), country: str | None = Query(None, pattern=COUNTRY)):
    """Clicks per closed minute for one ad, optionally for one country."""
    with db.pool.connection() as c:
        rows = c.execute("""
          SELECT minute, sum(valid) AS valid, sum(invalid) AS invalid
          FROM minute_ad_counts
          WHERE ad_id = %(ad)s AND minute > now() - make_interval(mins => %(m)s)
            AND (%(c)s::text IS NULL OR country = %(c)s)
          GROUP BY minute ORDER BY minute""", {"ad": ad_id, "m": minutes, "c": country}).fetchall()
    return [{"minute": r["minute"].isoformat(), "valid": r["valid"], "invalid": r["invalid"]} for r in rows]


@app.get("/api/top")
def top(minutes: int = Query(5, ge=1, le=1440), n: int = Query(5, ge=1, le=50),
        country: str | None = Query(None, pattern=COUNTRY)):
    """Most clicked ads over the last `minutes` closed minutes (valid clicks only)."""
    with db.pool.connection() as c:
        newest = c.execute("SELECT max(minute) AS m FROM minute_ad_counts").fetchone()["m"]
        if newest is None:
            return {"to": None, "ads": []}
        rows = c.execute("""
          SELECT ad_id, sum(valid) AS valid, sum(invalid) AS invalid
          FROM minute_ad_counts
          WHERE minute > %(to)s - make_interval(mins => %(m)s) AND minute <= %(to)s
            AND (%(c)s::text IS NULL OR country = %(c)s)
          GROUP BY ad_id ORDER BY valid DESC, ad_id LIMIT %(n)s""",
                         {"to": newest, "m": minutes, "c": country, "n": n}).fetchall()
    return {"to": newest.isoformat(), "ads": rows}


@app.get("/api/countries")
def countries():
    with db.pool.connection() as c:
        return [r["country"] for r in c.execute(
            "SELECT DISTINCT country FROM minute_ad_counts WHERE minute > now() - interval '1 hour' ORDER BY 1")]


async def stream_info(r) -> list[dict]:
    out = []
    for p in range(PARTITIONS):
        key = f"clicks:{p}"
        try:
            info = await r.xinfo_stream(key)
            groups = {g["name"].decode(): g for g in await r.xinfo_groups(key)}
            arch = groups.get("archive", {})
            out.append({"partition": p, "length": info["length"],
                        "archive_lag": arch.get("lag"), "archive_pending": arch.get("pending")})
        except Exception as e:  # stream not created yet, or Redis down
            out.append({"partition": p, "error": str(e)})
    return out


async def fetch(url: str) -> dict:
    try:
        r = await app.state.http.get(url)
        return r.json()
    except Exception as e:
        return {"error": str(e)}


@app.get("/api/overview")
async def overview(minutes: int = Query(15, ge=1, le=240)):
    with db.pool.connection() as c:
        per_minute = c.execute("""
          SELECT m.minute, m.valid, m.invalid, coalesce(l.late, 0) AS late, coalesce(w.dups, 0) AS dups,
                 m.corrected
          FROM (SELECT minute, sum(valid) valid, sum(invalid) invalid, bool_or(source='recalc') corrected
                FROM minute_ad_counts WHERE minute > now() - make_interval(mins => %(m)s) GROUP BY 1) m
          LEFT JOIN (SELECT minute, count(*) late FROM late_clicks GROUP BY 1) l USING (minute)
          LEFT JOIN (SELECT minute, sum(dups) dups FROM window_stats GROUP BY 1) w USING (minute)
          ORDER BY 1""", {"m": minutes}).fetchall()
        totals = c.execute("""SELECT (SELECT coalesce(sum(valid),0) FROM minute_ad_counts) AS valid,
                                     (SELECT coalesce(sum(invalid),0) FROM minute_ad_counts) AS invalid,
                                     (SELECT count(*) FROM late_clicks) AS late,
                                     (SELECT coalesce(sum(dups),0) FROM window_stats) AS dups,
                                     (SELECT count(*) FROM raw_clicks) AS raw""").fetchone()
    for r in per_minute:
        r["minute"] = r["minute"].isoformat()
    aggs = [await fetch(f"{u}/stats") for u in AGG_URLS]
    return {
        "per_minute": per_minute, "totals": totals,
        "aggregators": aggs, "streams": await stream_info(app.state.r),
        "generator": await fetch(f"{GEN_URL}/modes"), "ingest": await fetch(f"{INGEST_URL}/stats"),
    }


@app.get("/api/reconcile")
def reconcile(minutes: int = Query(15, ge=1, le=240)):
    return batch.reconcile(minutes)


class RecalcIn(BaseModel):
    minutes: int = Field(15, ge=1, le=240)


@app.post("/api/recalc")
def recalc(body: RecalcIn):
    out = batch.recalc(body.minutes)
    if "error" in out:
        raise HTTPException(409, out["error"])
    return out


@app.post("/api/recalc/{run_id}/apply")
def recalc_apply(run_id: int):
    out = batch.apply(run_id)
    if "error" in out:
        raise HTTPException(409, out["error"])
    return out


class Modes(BaseModel):
    rps: float = Field(50, ge=0, le=2000)
    dup_pct: float = Field(0, ge=0, le=100)
    late_pct: float = Field(0, ge=0, le=100)
    bot_rps: float = Field(0, ge=0, le=2000)
    bot_ad: str = Field("ad-07", pattern=r"^ad-\d{2}$")
    paused: bool = False


@app.post("/api/generator")
async def generator(m: Modes):
    try:
        r = await app.state.http.post(f"{GEN_URL}/modes", json=m.model_dump())
        return r.json()
    except httpx.HTTPError as e:
        raise HTTPException(502, f"generator unreachable: {e}")


@app.post("/api/aggregators/{partition}/crash", status_code=202)
async def crash(partition: int):
    """For the lesson: make one aggregator exit without saving a checkpoint."""
    if not 0 <= partition < len(AGG_URLS):
        raise HTTPException(404, "no such partition")
    try:
        await app.state.http.post(f"{AGG_URLS[partition]}/crash")
    except httpx.HTTPError:
        pass  # the process exits before it answers
    return {"crashed": partition}

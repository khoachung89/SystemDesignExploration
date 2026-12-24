"""Control API for the crawler: seed, pause, settings, live numbers and results."""
from __future__ import annotations

import json
import os

import httpx
import psycopg
import redis.asyncio as redis
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from psycopg.rows import dict_row

from . import config
from .bloom import Bloom
from .frontier import Frontier, now_ms
from .normalize import host_of, normalize

FAKEWEB_URL = os.environ.get("FAKEWEB_URL", "http://fakeweb:8080")
DEFAULT_SEEDS = ["http://news.test/", "http://shop.test/", "http://blog.test/", "http://mirror.test/", "http://slow.test/", "http://trap.test/"]

app = FastAPI(title="ch09 crawler control")
r = redis.from_url(config.redis_url())
frontier = Frontier(r)
bloom = Bloom(r)


async def db():
    return await psycopg.AsyncConnection.connect(config.database_url(), row_factory=dict_row)


@app.on_event("startup")
async def startup() -> None:
    await config.ensure_defaults(r)


@app.get("/healthz")
async def healthz():
    return "ok"


class Seeds(BaseModel):
    urls: list[str] | None = None


@app.post("/api/seed")
async def seed(body: Seeds):
    added, skipped = [], []
    for raw in body.urls or DEFAULT_SEEDS:
        url = normalize(raw)
        if not url:
            skipped.append(raw)
            continue
        if await bloom.add(url):
            skipped.append(url)
            continue
        host = host_of(url)
        await r.hincrby("host_count", host, 1)
        await r.hset("depth", url, 0)
        await frontier.push(host, url, 0)
        await r.hincrby("stats", "enqueued", 1)
        added.append(url)
    return {"added": added, "skipped": skipped}


class Settings(BaseModel):
    paused: bool | None = None
    default_delay_ms: int | None = None
    max_depth: int | None = None
    max_pages_per_host: int | None = None


@app.get("/api/config")
async def get_config():
    return await config.read(r)


@app.post("/api/config")
async def set_config(s: Settings):
    for k, v in s.model_dump(exclude_none=True).items():
        if isinstance(v, bool):
            v = int(v)
        if v < 0:
            raise HTTPException(400, f"{k} phải ≥ 0")
        await r.hset("config", k, v)
    return await config.read(r)


def _decode(d: dict) -> dict:
    return {(k.decode() if isinstance(k, bytes) else k): int(v) for k, v in d.items()}


@app.get("/api/status")
async def status():
    stats = _decode(await r.hgetall("stats"))
    sizes = await frontier.sizes()
    ready = {(h.decode() if isinstance(h, bytes) else h): int(s) for h, s in await r.zrange("hosts:ready", 0, -1, withscores=True)}
    busy = {(h.decode() if isinstance(h, bytes) else h) for h in await r.hkeys("hosts:busy")}
    counts = _decode(await r.hgetall("host_count"))
    capped = _decode(await r.hgetall("trap_capped"))
    async with await db() as conn:
        per_host = await (await conn.execute(
            """SELECT host, count(*) AS fetched,
                      count(*) FILTER (WHERE outcome = 'stored') AS stored,
                      count(*) FILTER (WHERE outcome = 'duplicate') AS duplicate,
                      count(*) FILTER (WHERE outcome = 'robots') AS robots,
                      count(*) FILTER (WHERE outcome IN ('error','not_html','too_big')) AS other,
                      round(avg(fetch_ms)) AS avg_ms
                 FROM pages GROUP BY host ORDER BY host""")).fetchall()
        rate = await (await conn.execute(
            "SELECT count(*) AS n FROM pages WHERE fetched_at > now() - interval '10 seconds'")).fetchone()
    now = now_ms()
    hosts = []
    for row in per_host:
        h = row["host"]
        hosts.append({**row, "queued": sizes.get(h, 0), "busy": h in busy,
                      "ready_in_ms": max(0, ready[h] - now) if h in ready and h not in busy else None,
                      "urls_seen": counts.get(h, 0), "capped": capped.get(h, 0)})
    for h, q in sizes.items():
        if not any(x["host"] == h for x in hosts):
            hosts.append({"host": h, "fetched": 0, "stored": 0, "duplicate": 0, "robots": 0, "other": 0, "avg_ms": None,
                          "queued": q, "busy": h in busy, "ready_in_ms": None, "urls_seen": counts.get(h, 0), "capped": capped.get(h, 0)})
    enq = stats.get("enqueued", 0)
    return {
        "config": await config.read(r),
        "stats": stats,
        "frontier_total": sum(sizes.values()),
        "pages_per_s": round(rate["n"] / 10, 1),
        "bloom_fpr": bloom.false_positive_rate(enq),
        "hosts": sorted(hosts, key=lambda x: x["host"]),
    }


@app.get("/api/events")
async def events():
    return [json.loads(e) for e in await r.lrange("events", 0, 49)]


@app.get("/api/pages")
async def pages(outcome: str | None = None, host: str | None = None, limit: int = 50):
    q = "SELECT url, host, depth, status, outcome, title, duplicate_of, links_found, fetch_ms, worker, fetched_at FROM pages WHERE true"
    args: list = []
    if outcome:
        q += " AND outcome = %s"
        args.append(outcome)
    if host:
        q += " AND host = %s"
        args.append(host)
    q += " ORDER BY fetched_at DESC LIMIT %s"
    args.append(min(max(limit, 1), 500))
    async with await db() as conn:
        return await (await conn.execute(q, args)).fetchall()


@app.get("/api/politeness")
async def politeness():
    """What the fake web measured: the shortest gap between two requests per host."""
    async with httpx.AsyncClient(timeout=3) as c:
        try:
            return (await c.get(f"{FAKEWEB_URL}/__stats", headers={"host": "stats.test"})).json()
        except Exception as e:
            raise HTTPException(502, f"không đọc được số liệu từ fakeweb: {e}")


@app.post("/api/reset")
async def reset():
    await r.hset("config", "paused", 1)
    keys = [k async for k in r.scan_iter(match="q:*")] + [k async for k in r.scan_iter(match="robots:*")] + \
           [k async for k in r.scan_iter(match="content:*")]
    keys += ["hosts:ready", "hosts:busy", "hosts:inflight", "hosts:tries", "seen:bloom", "host_count", "trap_capped", "depth", "stats", "events"]
    for i in range(0, len(keys), 500):
        await r.delete(*keys[i:i + 500])
    async with await db() as conn:
        await conn.execute("TRUNCATE pages, contents, links")
        await conn.commit()
    async with httpx.AsyncClient(timeout=3) as c:
        try:
            await c.delete(f"{FAKEWEB_URL}/__stats", headers={"host": "stats.test"})
        except Exception:
            pass
    await r.hset("config", "paused", 0)
    return {"ok": True}

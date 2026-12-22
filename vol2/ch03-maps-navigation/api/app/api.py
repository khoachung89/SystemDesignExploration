"""Lối Đi API: place search, location uploads from drivers, and road incidents."""
from __future__ import annotations

import json
import time
import uuid
from contextlib import asynccontextmanager

import redis
from fastapi import FastAPI, HTTPException, Query
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

from . import config
from .text import plain

pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=8, open=False)
r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open()
    yield
    pool.close()


app = FastAPI(title="Lối Đi API", lifespan=lifespan)


@app.get("/healthz")
def healthz():
    with pool.connection() as c:
        c.execute("SELECT 1")
    r.ping()
    return {"ok": True}


@app.get("/api/search")
def search(q: str = Query(min_length=2, max_length=80)):
    """Streets and places whose name looks like q, with or without Vietnamese marks."""
    p = plain(q.strip())
    sql = """
      SELECT name, kind, lat, lng, score FROM (
        SELECT name, cls AS kind, lat, lng,
               similarity(plain, %(p)s) + CASE WHEN plain LIKE %(pre)s THEN 1 WHEN plain LIKE %(any)s THEN 0.5 ELSE 0 END AS score
        FROM streets WHERE plain %% %(p)s OR plain LIKE %(any)s
        UNION ALL
        SELECT name, kind, lat, lng,
               similarity(plain, %(p)s) + CASE WHEN plain LIKE %(pre)s THEN 1 WHEN plain LIKE %(any)s THEN 0.5 ELSE 0 END
        FROM places WHERE plain %% %(p)s OR plain LIKE %(any)s
      ) hits ORDER BY score DESC, name LIMIT 8
    """
    like = p.replace("%", "").replace("_", "")
    with pool.connection() as c:
        rows = c.execute(sql, {"p": p, "pre": like + "%", "any": "%" + like + "%"}).fetchall()
    return [{"name": n, "kind": k, "lat": la, "lng": ln, "score": round(s, 3)} for n, k, la, ln, s in rows]


class Ping(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    t: float  # unix seconds, measured on the phone


class Upload(BaseModel):
    driver: str = Field(min_length=1, max_length=64)
    points: list[Ping] = Field(min_length=1, max_length=200)


@app.post("/v1/locations", status_code=202)
def upload(body: Upload):
    """Phones send several readings at once, every few seconds, instead of one request per reading.

    The API only appends them to a stream and answers; the traffic worker reads them later.
    """
    now = time.time()
    pipe = r.pipeline(transaction=False)
    kept = 0
    for p in body.points:
        if not (now - 300 <= p.t <= now + 30):
            continue  # too old or from the future: the phone's clock is wrong
        pipe.xadd(config.GPS_STREAM, {"d": body.driver, "lat": p.lat, "lng": p.lng, "t": p.t},
                  maxlen=config.GPS_MAXLEN, approximate=True)
        kept += 1
    pipe.execute()
    return {"accepted": kept, "dropped": len(body.points) - kept}


class Incident(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    radius_m: int = Field(default=400, ge=100, le=1500)
    minutes: int = Field(default=15, ge=1, le=120)


@app.post("/api/incidents", status_code=201)
def add_incident(body: Incident):
    """A made-up jam: simulated drivers inside the circle crawl at a fifth of their speed."""
    iid = uuid.uuid4().hex[:8]
    item = body.model_dump() | {"id": iid, "until": time.time() + body.minutes * 60}
    r.hset("incidents", iid, json.dumps(item))
    return item


@app.get("/api/incidents")
def list_incidents():
    now = time.time()
    out = []
    for iid, raw in r.hgetall("incidents").items():
        item = json.loads(raw)
        if item["until"] < now:
            r.hdel("incidents", iid)
        else:
            out.append(item)
    return out


@app.delete("/api/incidents/{iid}", status_code=204)
def clear_incident(iid: str):
    if not r.hdel("incidents", iid):
        raise HTTPException(404, "no such incident")


@app.get("/api/traffic")
def traffic_summary():
    """How much of the city the traffic worker has live speeds for."""
    stats = r.hgetall("traffic:stats")
    pending = 0
    try:
        for g in r.xinfo_groups(config.GPS_STREAM):
            if g["name"] == config.TRAFFIC_GROUP:
                pending = g.get("lag") or 0
    except redis.ResponseError:
        pass
    return {k: float(v) for k, v in stats.items()} | {"stream_length": r.xlen(config.GPS_STREAM), "lag": pending}

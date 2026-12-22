"""Collector API: logs searches, serves snapshots to the shards, admin tools.

/api/suggest is NOT here: nginx sends it to the Go gateway.
"""
import os
import time
import uuid

import redis.asyncio as aioredis
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from . import build, config, db, seed, text

app = FastAPI(title="ch13 collector")
r = aioredis.from_url(config.REDIS_URL, decode_responses=True)
INSTANCE = os.environ.get("INSTANCE") or os.environ.get("HOSTNAME", "collector")


@app.middleware("http")
async def tag(request: Request, call_next):
    start = time.perf_counter()
    resp = await call_next(request)
    resp.headers["x-request-id"] = request.headers.get("x-request-id", uuid.uuid4().hex[:12])
    resp.headers["x-served-by"] = INSTANCE
    resp.headers["server-timing"] = f"app;dur={(time.perf_counter() - start) * 1000:.1f}"
    return resp


@app.on_event("startup")
async def startup():
    db.init()
    with db.pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(1314)")
        try:
            if c.execute("SELECT count(*) FROM query_counts").fetchone()[0] == 0 and not build.current(c):
                seed.run(c)
                build.build(c)
        finally:
            c.execute("SELECT pg_advisory_unlock(1314)")
    try:
        await r.xgroup_create(config.STREAM, config.GROUP, id="0", mkstream=True)
    except aioredis.ResponseError:
        pass  # group already exists


@app.get("/healthz")
def healthz():
    return "ok"


class Search(BaseModel):
    q: str
    times: int = 1  # >1 only for the "simulate a trend" button


@app.post("/api/search")
async def search(s: Search):
    if not text.valid(s.q):
        raise HTTPException(400, "query must have 1-80 characters and at least one letter or digit")
    times = max(1, min(s.times, 5000))
    now = int(time.time())
    # Logging is fire-and-forget into a stream; counting happens later in the
    # aggregator, so a burst of searches never slows the search itself.
    pipe = r.pipeline(transaction=False)
    for _ in range(times):
        pipe.xadd(config.STREAM, {"q": text.display(s.q), "ts": now}, maxlen=200_000, approximate=True)
    await pipe.execute()
    return {"logged": times, "q": text.display(s.q)}


@app.get("/api/pipeline")
async def pipeline():
    with db.pool.connection() as c:
        snap = build.current(c)
        rows = c.execute("SELECT count(DISTINCT q), coalesce(sum(n),0) FROM query_counts").fetchone()
        versions = [v[0] for v in c.execute("SELECT version FROM snapshots ORDER BY version")]
    pending = 0
    try:
        groups = await r.xinfo_groups(config.STREAM)
        pending = sum(g.get("lag") or 0 for g in groups) + sum(g["pending"] for g in groups)
    except aioredis.ResponseError:
        pass
    return {
        "snapshot": snap, "versions": versions, "distinct_queries": rows[0], "total_searches": rows[1],
        "stream_length": await r.xlen(config.STREAM), "waiting_in_stream": pending,
        "last_aggregate": await r.hgetall("agg:last"), "build_every_s": config.BUILD_SECONDS,
        "half_life_h": config.HALF_LIFE_H, "min_count": config.MIN_COUNT, "shards": config.SHARDS,
    }


@app.get("/api/trending")
def trending(limit: int = 20):
    with db.pool.connection() as c:
        rows = c.execute(
            "SELECT q, score FROM snapshot_entries e JOIN snapshots s USING (version)"
            " WHERE s.current ORDER BY score DESC LIMIT %s", (min(limit, 100),)).fetchall()
    return [{"text": q, "score": s} for q, s in rows]


@app.post("/api/rebuild")
def rebuild():
    with db.pool.connection() as c:
        return build.build(c)


class Block(BaseModel):
    term: str
    blocked: bool = True


@app.get("/api/blocklist")
def blocklist():
    with db.pool.connection() as c:
        return [t for (t,) in c.execute("SELECT term FROM blocklist ORDER BY term")]


@app.post("/api/blocklist")
def set_block(b: Block):
    term = text.fold(b.term)
    if not term:
        raise HTTPException(400, "empty term")
    with db.pool.connection() as c:
        if b.blocked:
            c.execute("INSERT INTO blocklist (term) VALUES (%s) ON CONFLICT DO NOTHING", (term,))
        else:
            c.execute("DELETE FROM blocklist WHERE term = %s", (term,))
        # rebuild right away: a blocked term should disappear now, not at the next scheduled build
        return {"term": term, "blocked": b.blocked, "build": build.build(c)}


@app.post("/api/reset")
async def reset():
    with db.pool.connection() as c:
        # hold the builder lock so the scheduled build never sees the empty tables
        c.execute("SELECT pg_advisory_lock(1315)")
        try:
            with c.transaction():
                c.execute("TRUNCATE query_counts, blocklist, snapshots CASCADE")
                n = seed.run(c)
            res = build.build(c)
        finally:
            c.execute("SELECT pg_advisory_unlock(1315)")
    await r.delete(config.STREAM, "agg:last")
    try:
        await r.xgroup_create(config.STREAM, config.GROUP, id="0", mkstream=True)
    except aioredis.ResponseError:
        pass  # an aggregator already re-created it
    return {"seeded": n, "build": res}


# ---- used by the Go shards and gateway, not exposed through nginx ----

@app.get("/internal/snapshot/meta")
def snapshot_meta():
    with db.pool.connection() as c:
        snap = build.current(c)
    if not snap:
        raise HTTPException(503, "no snapshot yet")
    return snap


@app.get("/internal/snapshot")
def snapshot(version: int, shard: int):
    with db.pool.connection() as c:
        rows = c.execute("SELECT q, score FROM snapshot_entries WHERE version = %s AND shard = %s",
                         (version, shard)).fetchall()
        exists = c.execute("SELECT 1 FROM snapshots WHERE version = %s", (version,)).fetchone()
    if not exists:
        raise HTTPException(404, "version gone")
    return {"version": version, "shard": shard, "entries": [{"text": q, "score": s} for q, s in rows]}

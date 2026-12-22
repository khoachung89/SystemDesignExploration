"""Feed API. Middleware first (request id, timing, auth, per-user post limit), then routes."""
from __future__ import annotations

import asyncio
import json
import os
import random
import socket
import time
import uuid
from contextlib import asynccontextmanager

import redis.asyncio as redis
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field

from . import config, db, logic, service
from .store import GROUP, STREAM, Store

HOST = os.environ.get("INSTANCE") or socket.gethostname()
POST_LIMIT, POST_WINDOW_S = 5, 10  # at most 5 posts per user per 10 seconds

r = redis.from_url(config.redis_url())
pool = db.make_pool()
st = Store(r, pool)


async def boot(force: bool = False) -> None:
    seeded = await db.init(pool, force_reseed=force)
    await config.ensure_defaults(r)
    await service.ensure_group(r)
    if seeded or not await r.exists("warm_bots"):
        if await r.set("warming", HOST, nx=True, ex=120):  # one replica warms, the others skip
            await service.warm_bots(st, config.warm_bots())


@asynccontextmanager
async def lifespan(_app):
    await pool.open(wait=True)
    await boot()
    yield
    await pool.close()


app = FastAPI(title="ch11 news feed", lifespan=lifespan)


@app.middleware("http")
async def tag_requests(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    t0 = time.perf_counter()
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    resp.headers["x-served-by"] = HOST  # shows the load balancer spreading requests
    resp.headers["server-timing"] = f"app;dur={(time.perf_counter() - t0) * 1000:.1f}"
    return resp


async def current_user(authorization: str = Header(default="")) -> int:
    token = authorization.removeprefix("Bearer ").strip()
    uid = logic.verify(token, config.secret()) if token else None
    if uid is None:
        raise HTTPException(401, "missing or bad token: POST /api/login first")
    return uid


async def post_rate_limit(uid: int = Depends(current_user)) -> int:
    key = f"rl:post:{uid}:{int(time.time()) // POST_WINDOW_S}"
    n = await r.incr(key)
    if n == 1:
        await r.expire(key, POST_WINDOW_S * 2)
    if n > POST_LIMIT:
        raise HTTPException(429, f"at most {POST_LIMIT} posts per {POST_WINDOW_S}s")
    return uid


def _s(v):
    return v.decode() if isinstance(v, bytes) else v


# ---------------- routes ----------------
@app.get("/healthz")
async def healthz():
    await r.ping()
    return {"ok": True, "host": HOST}


class Login(BaseModel):
    user_id: int


@app.post("/api/login")
async def login(body: Login):
    async with pool.connection() as c:
        row = await (await c.execute("SELECT id, name FROM users WHERE id=%s", (body.user_id,))).fetchone()
    if not row:
        raise HTTPException(404, "no such user")
    return {"token": logic.sign(row["id"], config.secret()), "user": row}


@app.get("/api/meta")
async def meta():
    async with pool.connection() as c:
        users = await (await c.execute(
            "SELECT u.id, u.name, u.handle, u.color, "
            "(SELECT count(*) FROM follows WHERE followee=u.id) AS followers, "
            "(SELECT count(*) FROM follows WHERE follower=u.id) AS following "
            "FROM users u WHERE NOT is_bot ORDER BY id")).fetchall()
        bots = (await (await c.execute("SELECT count(*) AS n FROM users WHERE is_bot")).fetchone())["n"]
        edges = await (await c.execute(
            "SELECT follower, followee FROM follows WHERE follower < %s AND followee < %s", (db.BOT_BASE, db.BOT_BASE))).fetchall()
    return {"users": users, "bots": bots, "warm_bots": int(await r.get("warm_bots") or 0),
            "edges": edges, "config": await config.read(r), "celebrity": db.CELEB, "host": HOST}


@app.get("/api/feed")
async def feed(limit: int = 20, cursor: str | None = None, uid: int = Depends(current_user)):
    return await service.read_feed(st, uid, max(1, min(limit, 100)), cursor)


class NewPost(BaseModel):
    body: str = Field(min_length=1, max_length=500)


@app.post("/api/posts", status_code=201)
async def new_post(body: NewPost, uid: int = Depends(post_rate_limit)):
    return await service.publish(st, uid, body.body.strip())


@app.post("/api/posts/{pid}/like")
async def like(pid: int, uid: int = Depends(current_user)):
    n = await service.like(st, uid, pid)
    if n is None:
        raise HTTPException(404, "no such post")
    return {"likes": n}


@app.post("/api/follow/{target}")
async def follow(target: int, uid: int = Depends(current_user)):
    if target == uid:
        raise HTTPException(400, "cannot follow yourself")
    return {"changed": await service.follow(st, uid, target, True)}


@app.delete("/api/follow/{target}")
async def unfollow(target: int, uid: int = Depends(current_user)):
    return {"changed": await service.follow(st, uid, target, False)}


class ConfigIn(BaseModel):
    mode: str | None = None
    celebrity_threshold: int | None = Field(default=None, ge=0)
    feed_len: int | None = Field(default=None, ge=10, le=1000)
    chunk_size: int | None = Field(default=None, ge=50, le=50000)


@app.get("/api/config")
async def get_config():
    return await config.read(r)


@app.post("/api/config")
async def set_config(body: ConfigIn):
    changes = {k: str(v) for k, v in body.model_dump().items() if v is not None}
    if "mode" in changes and changes["mode"] not in logic.MODES:
        raise HTTPException(400, f"mode must be one of {logic.MODES}")
    before = await config.read(r)
    if changes:
        await r.hset("config", mapping=changes)
    after = await config.read(r)
    cleared = 0
    # who is pushed and who is pulled changed: cached feeds may now miss posts, so drop them
    if (before["mode"], before["celebrity_threshold"]) != (after["mode"], after["celebrity_threshold"]):
        cleared = await clear_feeds()
        await service.warm_bots(st, int(await r.get("warm_bots") or config.warm_bots()))
    return {"config": after, "feeds_cleared": cleared}


async def clear_feeds() -> int:
    n = 0
    async for key in r.scan_iter("feed:*", count=1000):
        await r.delete(key)
        n += 1
    return n


@app.post("/api/feeds/clear")
async def feeds_clear():
    n = await clear_feeds()
    await r.set("warm_bots", 0)
    return {"cleared": n}


class Warm(BaseModel):
    count: int = Field(ge=0, le=1_000_000)


@app.post("/api/bots/warm")
async def bots_warm(body: Warm):
    return {"warm_bots": await service.warm_bots(st, body.count)}


@app.get("/api/stats")
async def stats():
    raw = {_s(k): int(v) for k, v in (await r.hgetall("stats")).items()}
    lat = [float(x) for x in await r.lrange("lat:read", 0, -1)]
    log = [json.loads(x) for x in await r.lrange("fanout_log", 0, -1)]
    lag = pending = 0
    try:
        for g in await r.xinfo_groups(STREAM):
            if _s(g["name"]) == GROUP:
                lag, pending = g.get("lag") or 0, g["pending"]
    except redis.ResponseError:
        pass
    mem = await r.info("memory")
    return {"counters": raw, "read_p50": logic.percentile(lat, 50), "read_p95": logic.percentile(lat, 95),
            "reads_sampled": len(lat), "queue_waiting": lag, "queue_in_flight": pending,
            "redis_memory": mem.get("used_memory_human"), "redis_keys": await r.dbsize(),
            "warm_bots": int(await r.get("warm_bots") or 0), "fanout_log": log}


class BenchPublish(BaseModel):
    author_id: int = db.CELEB
    body: str = "Bài đo thử"


@app.post("/api/bench/publish")
async def bench_publish(body: BenchPublish):
    """Post as someone and wait until fanout for that post is finished (or skipped)."""
    res = await service.publish(st, body.author_id, body.body)
    deadline = time.time() + 60
    while time.time() < deadline:
        for x in await r.lrange("fanout_log", 0, -1):
            e = json.loads(x)
            if e["post"] == res["id"]:
                return e
        await asyncio.sleep(0.05)
    raise HTTPException(504, "fanout did not finish in 60s: are workers running?")


class BenchRead(BaseModel):
    n: int = Field(default=200, ge=1, le=5000)
    user_id: int | None = None  # None = random warm bots


@app.post("/api/bench/read")
async def bench_read(body: BenchRead):
    warm = int(await r.get("warm_bots") or 0)
    times, pulled, rebuilt = [], 0, 0
    for _ in range(body.n):
        uid = body.user_id or (db.BOT_BASE + random.randint(1, max(1, warm)))
        res = await service.read_feed(st, uid, 20)
        times.append(res["debug"]["ms"])
        pulled += res["debug"]["pulled_authors"]
        rebuilt += 1 if res["debug"]["rebuilt"] is not None else 0
    return {"n": body.n, "p50": logic.percentile(times, 50), "p95": logic.percentile(times, 95),
            "max": max(times), "avg_pulled_authors": pulled / body.n, "rebuilds": rebuilt,
            "mode": (await config.read(r))["mode"]}


@app.post("/api/reset")
async def reset():
    await r.flushdb()
    await boot(force=True)
    return {"ok": True}

"""Fanout worker: copies a new post id into the cached feed of each follower.

A post by someone with many followers is cut into chunk jobs (ranges of
follower ids) so several workers share it. Each chunk is marked done once,
so a chunk re-delivered after a crash adds no extra count, and ZADD of the
same id twice changes nothing in a feed.
"""
from __future__ import annotations

import asyncio
import os
import signal
import socket
import time

import redis.asyncio as redis

from . import config, db, logic
from .service import ensure_group
from .store import GROUP, STREAM, Store, now_ms

NAME = os.environ.get("WORKER_NAME", socket.gethostname())
CONCURRENCY = int(os.environ.get("CONCURRENCY", "4"))
stop = asyncio.Event()


async def handle(st: Store, f: dict) -> None:
    cfg = await config.read(st.r)
    pid, author, ts = int(f["post"]), int(f["author"]), int(f["ts"])
    if f["kind"] == "post":
        followers = await st.follower_count(author)
        if not logic.fanout_on_write(cfg["mode"], followers, cfg["celebrity_threshold"]):
            reason = "pull mode" if cfg["mode"] == "pull" else "celebrity: followers pull at read time"
            await st.stat("fanout_skipped_posts")
            await st.log_fanout({"post": pid, "author": author, "followers": followers, "writes": 0, "chunks": 0,
                                 "ms": now_ms() - int(f["queued"]), "skipped": reason, "mode": cfg["mode"]})
            return
        async with st.pool.connection() as c:
            ids = [r["follower"] for r in await (await c.execute(
                "SELECT follower FROM follows WHERE followee=%s ORDER BY follower", (author,))).fetchall()]
        bounds = logic.chunk_bounds(ids, cfg["chunk_size"])
        key = f"fo:{pid}"
        await st.r.hset(key, mapping={"chunks": len(bounds), "done": 0, "writes": 0, "followers": len(ids),
                                      "queued": f["queued"], "author": author, "mode": cfg["mode"]})
        await st.r.expire(key, 3600)
        if not bounds:
            await finish(st, pid)
            return
        pipe = st.r.pipeline(transaction=False)
        for lo, hi in bounds:
            pipe.xadd(STREAM, {"kind": "chunk", "post": pid, "author": author, "ts": ts, "queued": f["queued"],
                               "lo": lo, "hi": "" if hi is None else hi})
        await pipe.execute()
        return
    # kind == "chunk"
    lo, hi = int(f["lo"]), (int(f["hi"]) if f["hi"] else None)
    async with st.pool.connection() as c:
        if hi is None:
            rows = await (await c.execute(
                "SELECT follower FROM follows WHERE followee=%s AND follower >= %s ORDER BY follower",
                (author, lo))).fetchall()
        else:
            rows = await (await c.execute(
                "SELECT follower FROM follows WHERE followee=%s AND follower >= %s AND follower < %s ORDER BY follower",
                (author, lo, hi))).fetchall()
    pipe = st.r.pipeline(transaction=False)
    for row in rows:
        await st.add_if_exists(keys=[f"feed:{row['follower']}"], args=[pid, ts, cfg["feed_len"]], client=pipe)
    results = await pipe.execute() if rows else []
    writes = sum(int(x) for x in results)
    if await st.r.sadd(f"fo:{pid}:done", lo) == 0:
        return  # this chunk was already counted before a crash
    await st.r.expire(f"fo:{pid}:done", 3600)
    pipe = st.r.pipeline(transaction=False)
    pipe.hincrby(f"fo:{pid}", "writes", writes)
    pipe.hincrby(f"fo:{pid}", "done", 1)
    pipe.hincrby("stats", "fanout_writes", writes)
    pipe.hincrby("stats", "fanout_skipped_no_feed", len(rows) - writes)
    pipe.hincrby("stats", "fanout_chunks", 1)
    _, done, *_ = await pipe.execute()
    chunks = int(await st.r.hget(f"fo:{pid}", "chunks") or 0)
    if done == chunks:
        await finish(st, pid)


async def finish(st: Store, pid: int) -> None:
    h = {k.decode(): v.decode() for k, v in (await st.r.hgetall(f"fo:{pid}")).items()}
    await st.stat("fanout_posts")
    await st.log_fanout({"post": pid, "author": int(h["author"]), "followers": int(h["followers"]),
                         "writes": int(h["writes"]), "chunks": int(h["chunks"]),
                         "ms": now_ms() - int(h["queued"]), "skipped": None, "mode": h["mode"]})


async def loop(st: Store, slot: int) -> None:
    consumer = f"{NAME}-{slot}"
    while not stop.is_set():
        try:
            claimed = await st.r.xautoclaim(STREAM, GROUP, consumer, min_idle_time=30000, start_id="0-0", count=10)
            entries = claimed[1] if claimed else []
            if not entries:
                resp = await st.r.xreadgroup(GROUP, consumer, {STREAM: ">"}, count=5, block=1000)
                entries = resp[0][1] if resp else []
            for msg_id, fields in entries:
                f = {k.decode(): v.decode() for k, v in fields.items()}
                await handle(st, f)
                await st.r.xack(STREAM, GROUP, msg_id)
        except redis.ResponseError as e:
            if "NOGROUP" in str(e):  # the stream was reset from the UI
                await ensure_group(st.r)
            else:
                print(f"[{consumer}] redis error: {e}", flush=True)
                await asyncio.sleep(0.5)
        except Exception as e:  # keep the worker alive; the message stays pending and is retried
            print(f"[{consumer}] error: {e!r}", flush=True)
            await asyncio.sleep(0.5)


async def main() -> None:
    r = redis.from_url(config.redis_url())
    pool = db.make_pool()
    await pool.open(wait=True)
    await db.init(pool)
    await config.ensure_defaults(r)
    await ensure_group(r)
    st = Store(r, pool)
    loop_ = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop_.add_signal_handler(sig, stop.set)
    print(f"fanout worker {NAME} up, {CONCURRENCY} slots", flush=True)
    t = time.time()
    await asyncio.gather(*(loop(st, i) for i in range(CONCURRENCY)))
    print(f"fanout worker {NAME} stopped after {time.time() - t:.0f}s", flush=True)
    await pool.close()


if __name__ == "__main__":
    asyncio.run(main())

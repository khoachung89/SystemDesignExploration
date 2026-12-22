"""The two flows of a news feed: publishing a post and reading a feed."""
from __future__ import annotations

import time

from . import config, logic
from .store import GROUP, STREAM, Store, now_ms


async def publish(st: Store, author: int, body: str) -> dict:
    cfg = await config.read(st.r)
    async with st.pool.connection() as c:
        row = await (await c.execute(
            "INSERT INTO posts (author_id, body) VALUES (%s, %s) "
            "RETURNING id, (extract(epoch FROM created_at) * 1000)::bigint AS ms", (author, body))).fetchone()
    pid, ms = row["id"], row["ms"]
    pipe = st.r.pipeline(transaction=False)
    pipe.hset(f"post:{pid}", mapping={"author": author, "body": body, "ts": ms, "likes": 0})
    pipe.expire(f"post:{pid}", 86400)
    await pipe.execute()
    await st.ensure_authored(author, cfg["feed_len"])
    await st.add_if_exists(keys=[f"authored:{author}"], args=[pid, ms, cfg["feed_len"]])
    # the author sees their own post at once, whatever the mode
    await st.add_if_exists(keys=[f"feed:{author}"], args=[pid, ms, cfg["feed_len"]])
    # copying to followers happens in the background, so the request returns fast
    await st.r.xadd(STREAM, {"kind": "post", "post": pid, "author": author, "ts": ms, "queued": now_ms()},
                    maxlen=100000, approximate=True)
    await st.stat("posts")
    return {"id": pid, "ts": ms}


async def read_feed(st: Store, uid: int, limit: int = 20, cursor: str | None = None) -> dict:
    t0 = time.perf_counter()
    cfg = await config.read(st.r)
    before = logic.decode_cursor(cursor)
    followees = await st.followees_with_counts(uid)
    pushed, pulled = logic.split_followees(cfg["mode"], followees, cfg["celebrity_threshold"])
    key = f"feed:{uid}"
    rebuilt = None
    if pushed and not await st.r.exists(key):
        rebuilt = await st.rebuild_feed(uid, pushed, cfg)
    sources = []
    if pushed:
        sources.append(await st.read_zset(key, limit, before))
        await st.r.expire(key, cfg["feed_ttl_s"])
    t_push = time.perf_counter()
    if pulled:  # one round trip to see which authors' lists are cached, then load the missing ones
        pipe = st.r.pipeline(transaction=False)
        for a in pulled:
            pipe.exists(f"authored:{a}")
        for a, ok in zip(pulled, await pipe.execute()):
            if not ok:
                await st.ensure_authored(a, cfg["feed_len"])
    pipe = st.r.pipeline(transaction=False)
    hi = "+inf" if before is None else before[0]
    for a in pulled:
        pipe.zrevrangebyscore(f"authored:{a}", hi, 1, start=0, num=limit + 50, withscores=True)
    for raw in await pipe.execute() if pulled else []:
        sources.append([(int(s), int(m.decode() if isinstance(m, bytes) else m)) for m, s in raw])
    t_pull = time.perf_counter()
    page = logic.merge(sources, limit, before)
    items, misses = await st.hydrate([pid for _, pid in page], uid)
    t_end = time.perf_counter()
    ms = (t_end - t0) * 1000
    pipe = st.r.pipeline(transaction=False)
    pipe.lpush("lat:read", round(ms, 2))
    pipe.ltrim("lat:read", 0, 499)
    pipe.hincrby("stats", "feed_reads", 1)
    await pipe.execute()
    return {
        "items": items,
        "next_cursor": logic.encode_cursor(page[-1]) if len(page) == limit else None,
        "debug": {
            "mode": cfg["mode"],
            "pushed_authors": len(pushed),
            "pulled_authors": len(pulled),
            "pulled_ids": pulled[:10],
            "rebuilt": rebuilt,
            "post_cache_misses": misses,
            "ms": round(ms, 2),
            "ms_cached_feed": round((t_push - t0) * 1000, 2),
            "ms_pull": round((t_pull - t_push) * 1000, 2),
            "ms_hydrate": round((t_end - t_pull) * 1000, 2),
        },
    }


async def follow(st: Store, uid: int, target: int, on: bool) -> bool:
    cfg = await config.read(st.r)
    async with st.pool.connection() as c:
        if on:
            cur = await c.execute("INSERT INTO follows (follower, followee) VALUES (%s,%s) ON CONFLICT DO NOTHING",
                                  (uid, target))
        else:
            cur = await c.execute("DELETE FROM follows WHERE follower=%s AND followee=%s", (uid, target))
    changed = cur.rowcount > 0
    if not changed:
        return False
    await st.r.delete(f"fg:{uid}", f"fc:{target}")  # both are rebuilt on the next read
    key = f"feed:{uid}"
    if not await st.r.exists(key):
        return True
    await st.ensure_authored(target, cfg["feed_len"])
    recent = await st.r.zrange(f"authored:{target}", 1, -1, withscores=True)
    if on:
        # backfill: the new person's recent posts appear in your feed now
        if recent and logic.fanout_on_write(cfg["mode"], await st.follower_count(target), cfg["celebrity_threshold"]):
            await st.r.zadd(key, {m: s for m, s in recent})
            await st.r.zremrangebyrank(key, 1, -(cfg["feed_len"] + 2))
    elif recent:
        await st.r.zrem(key, *[m for m, _ in recent])
    return True


async def like(st: Store, uid: int, pid: int) -> int | None:
    async with st.pool.connection() as c:
        cur = await c.execute("INSERT INTO likes (post_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (pid, uid))
        if cur.rowcount:
            row = await (await c.execute("UPDATE posts SET like_count = like_count + 1 WHERE id=%s RETURNING like_count",
                                         (pid,))).fetchone()
            if await st.r.exists(f"post:{pid}"):
                await st.r.hincrby(f"post:{pid}", "likes", 1)
            return row["like_count"]
        row = await (await c.execute("SELECT like_count FROM posts WHERE id=%s", (pid,))).fetchone()
    return row["like_count"] if row else None


async def ensure_group(r) -> None:
    try:
        await r.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except Exception as e:  # BUSYGROUP: it already exists
        if "BUSYGROUP" not in str(e):
            raise


async def warm_bots(st: Store, count: int) -> int:
    """Pretend `count` bots opened the app recently: build their cached feeds.

    Bots follow only the celebrity, so one query serves all of them.
    """
    from .db import BOT_BASE, CELEB
    cfg = await config.read(st.r)
    async with st.pool.connection() as c:
        rows = await (await c.execute(
            "SELECT id, (extract(epoch FROM created_at) * 1000)::bigint AS ms FROM posts "
            "WHERE author_id=%s ORDER BY created_at DESC, id DESC LIMIT %s", (CELEB, cfg["feed_len"]))).fetchall()
        n = (await (await c.execute(
            "SELECT count(*) AS n FROM users WHERE is_bot AND id <= %s", (BOT_BASE + count,))).fetchone())["n"]
    mapping = {"-": 0, **{str(r["id"]): r["ms"] for r in rows}}
    for start in range(1, n + 1, 1000):
        pipe = st.r.pipeline(transaction=False)
        for uid in range(BOT_BASE + start, BOT_BASE + min(n, start + 999) + 1):
            pipe.zadd(f"feed:{uid}", mapping)
            pipe.expire(f"feed:{uid}", cfg["feed_ttl_s"])
        await pipe.execute()
    await st.r.set("warm_bots", n)
    return n

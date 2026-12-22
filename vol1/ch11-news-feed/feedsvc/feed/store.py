"""Redis side: cached feeds, each author's recent posts, post/user caches, counters.

Key map
  feed:<uid>       ZSET post ids, score = created ms. The news feed cache.
  authored:<uid>   ZSET of the author's own recent post ids (read when pulling).
  post:<id>        HASH body/author/ts/likes. The content cache.
  user:<id>        HASH name/handle/color. The user cache.
  fc:<uid>         follower count (string), fg:<uid> following set.
  fanout:jobs      STREAM of fanout work, consumer group "fanout".
Both ZSETs carry a sentinel member "-" at score 0. It marks "this list is
built"; fanout only writes into lists that exist, so a feed nobody has read
is never half filled - it is rebuilt from PostgreSQL when its owner reads it.
"""
from __future__ import annotations

import json
import time

from . import logic

STREAM = "fanout:jobs"
GROUP = "fanout"
S = logic.SENTINEL

# Add one id to a cached list only if the list exists, then trim it.
# Keeps the sentinel (rank 0) and the newest `len` ids.
ADD_IF_EXISTS = """
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
redis.call('ZREMRANGEBYRANK', KEYS[1], 1, -(tonumber(ARGV[3]) + 2))
return 1
"""


def now_ms() -> int:
    return int(time.time() * 1000)


def _s(v):
    return v.decode() if isinstance(v, bytes) else v


class Store:
    def __init__(self, r, pool):
        self.r = r
        self.pool = pool
        self.add_if_exists = r.register_script(ADD_IF_EXISTS)

    # ---------- counters & small caches ----------
    async def follower_count(self, uid: int) -> int:
        v = await self.r.get(f"fc:{uid}")
        if v is not None:
            return int(v)
        async with self.pool.connection() as c:
            n = (await (await c.execute("SELECT count(*) AS n FROM follows WHERE followee=%s", (uid,))).fetchone())["n"]
        await self.r.set(f"fc:{uid}", n, ex=3600)
        return n

    async def following(self, uid: int) -> list[int]:
        key = f"fg:{uid}"
        members = await self.r.smembers(key)
        if members:
            return sorted(int(_s(m)) for m in members if _s(m) != S)
        async with self.pool.connection() as c:
            rows = await (await c.execute("SELECT followee FROM follows WHERE follower=%s", (uid,))).fetchall()
        ids = [row["followee"] for row in rows]
        await self.r.sadd(key, S, *ids)
        await self.r.expire(key, 3600)
        return sorted(ids)

    async def followees_with_counts(self, uid: int) -> dict[int, int]:
        ids = await self.following(uid) + [uid]  # your own posts are in your feed too
        pipe = self.r.pipeline(transaction=False)
        for i in ids:
            pipe.get(f"fc:{i}")
        cached = await pipe.execute()
        out = {}
        for i, v in zip(ids, cached):
            out[i] = int(v) if v is not None else await self.follower_count(i)
        return out

    async def stat(self, field: str, by: int = 1) -> None:
        await self.r.hincrby("stats", field, by)

    # ---------- the two cached lists ----------
    async def ensure_authored(self, uid: int, keep: int) -> None:
        key = f"authored:{uid}"
        if await self.r.exists(key):
            return
        async with self.pool.connection() as c:
            rows = await (await c.execute(
                "SELECT id, (extract(epoch FROM created_at) * 1000)::bigint AS ms FROM posts "
                "WHERE author_id=%s ORDER BY created_at DESC, id DESC LIMIT %s", (uid, keep))).fetchall()
        mapping = {S: 0, **{str(r["id"]): r["ms"] for r in rows}}
        await self.r.zadd(key, mapping)

    async def rebuild_feed(self, uid: int, pushed: list[int], cfg: dict) -> int:
        """Cache miss on a whole feed: build it from PostgreSQL (fan-out on read, once)."""
        async with self.pool.connection() as c:
            rows = await (await c.execute(
                "SELECT id, (extract(epoch FROM created_at) * 1000)::bigint AS ms FROM posts "
                "WHERE author_id = ANY(%s) ORDER BY created_at DESC, id DESC LIMIT %s",
                (pushed, cfg["feed_len"]))).fetchall()
        key = f"feed:{uid}"
        pipe = self.r.pipeline(transaction=True)
        pipe.delete(key)
        pipe.zadd(key, {S: 0, **{str(r["id"]): r["ms"] for r in rows}})
        pipe.expire(key, cfg["feed_ttl_s"])
        await pipe.execute()
        await self.stat("feed_rebuilds")
        return len(rows)

    async def read_zset(self, key: str, limit: int, before) -> list[tuple[int, int]]:
        hi = "+inf" if before is None else before[0]
        raw = await self.r.zrevrangebyscore(key, hi, 1, start=0, num=limit + 50, withscores=True)
        return [(int(score), int(_s(m))) for m, score in raw if _s(m) != S]

    # ---------- hydration ----------
    async def hydrate(self, ids: list[int], viewer: int) -> tuple[list[dict], int]:
        if not ids:
            return [], 0
        pipe = self.r.pipeline(transaction=False)
        for i in ids:
            pipe.hgetall(f"post:{i}")
        cached = await pipe.execute()
        posts: dict[int, dict] = {}
        missing = []
        for i, h in zip(ids, cached):
            if h:
                posts[i] = {_s(k): _s(v) for k, v in h.items()}
            else:
                missing.append(i)
        if missing:
            async with self.pool.connection() as c:
                rows = await (await c.execute(
                    "SELECT id, author_id, body, like_count, (extract(epoch FROM created_at) * 1000)::bigint AS ms "
                    "FROM posts WHERE id = ANY(%s)", (missing,))).fetchall()
            pipe = self.r.pipeline(transaction=False)
            for row in rows:
                h = {"author": row["author_id"], "body": row["body"], "ts": row["ms"], "likes": row["like_count"]}
                posts[row["id"]] = {k: str(v) for k, v in h.items()}
                pipe.hset(f"post:{row['id']}", mapping=h)
                pipe.expire(f"post:{row['id']}", 86400)
            await pipe.execute()
            await self.stat("post_cache_misses", len(missing))
        authors = await self.users({int(p["author"]) for p in posts.values()})
        async with self.pool.connection() as c:
            liked = {r["post_id"] for r in await (await c.execute(
                "SELECT post_id FROM likes WHERE user_id=%s AND post_id = ANY(%s)", (viewer, ids))).fetchall()}
        items = []
        for i in ids:
            p = posts.get(i)
            if p is None:  # deleted since it was fanned out: skip it
                continue
            a = authors.get(int(p["author"]), {})
            items.append({"id": i, "body": p["body"], "ts": int(p["ts"]), "likes": int(p["likes"]),
                          "liked": i in liked, "author": {"id": int(p["author"]), **a}})
        return items, len(missing)

    async def users(self, ids: set[int]) -> dict[int, dict]:
        ids = sorted(ids)
        pipe = self.r.pipeline(transaction=False)
        for i in ids:
            pipe.hgetall(f"user:{i}")
        cached = await pipe.execute()
        out, missing = {}, []
        for i, h in zip(ids, cached):
            if h:
                out[i] = {_s(k): _s(v) for k, v in h.items()}
            else:
                missing.append(i)
        if missing:
            async with self.pool.connection() as c:
                rows = await (await c.execute(
                    "SELECT id, name, handle, color FROM users WHERE id = ANY(%s)", (missing,))).fetchall()
            pipe = self.r.pipeline(transaction=False)
            for row in rows:
                h = {"name": row["name"], "handle": row["handle"], "color": row["color"]}
                out[row["id"]] = h
                pipe.hset(f"user:{row['id']}", mapping=h)
                pipe.expire(f"user:{row['id']}", 86400)
            await pipe.execute()
        return out

    async def log_fanout(self, entry: dict) -> None:
        pipe = self.r.pipeline(transaction=False)
        pipe.lpush("fanout_log", json.dumps(entry))
        pipe.ltrim("fanout_log", 0, 29)
        await pipe.execute()

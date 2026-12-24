"""The URL frontier: what to crawl next, kept in Redis so many workers share it.

    q:<host>        sorted set of URLs for one host, score = priority (lower first)
    hosts:ready     sorted set of hosts, score = earliest time (ms) we may hit it again
    hosts:busy      host -> token of the worker fetching from it right now
    hosts:inflight  host -> the URL that worker took and has not reported back on
    hosts:tries     host -> how many times that URL has been handed out

Two rules live here:
  * priority: inside one host, shallow pages before deep ones;
  * politeness: at most one request in flight per host, and a pause between
    requests (the host's Crawl-delay, or the default).
Taking work is one Lua script, so two workers never pick the same host at once.
A URL leaves its queue when taken but stays in hosts:inflight until the worker
releases the host. If the worker dies, the lease runs out and the next TAKE hands
out that same URL again (at least once), up to MAX_TRIES times.
"""
from __future__ import annotations

import time
import uuid

import redis.asyncio as redis

# A URL that kills every worker that touches it must not block its host forever.
MAX_TRIES = 3

# Returns {host, url} for a host whose turn has come, marking the host busy;
# or {"", wait_ms} when no host is ready yet.
TAKE = """
local now = tonumber(ARGV[1])
local lease = tonumber(ARGV[2])
local token = ARGV[3]
local ready = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, 1)
if #ready == 0 then
  local nxt = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  if #nxt == 0 then return {'', -1} end
  return {'', tonumber(nxt[2]) - now}
end
local host = ready[1]
-- Still in flight although its time has come: the last worker's lease ran out.
local url = redis.call('HGET', KEYS[3], host)
if url and redis.call('HINCRBY', KEYS[4], host, 1) > tonumber(ARGV[4]) then
  redis.call('HINCRBY', 'stats', 'gave_up', 1)
  url = false
end
if not url then
  local item = redis.call('ZPOPMIN', 'q:' .. host)
  if #item == 0 then
    redis.call('ZREM', KEYS[1], host)
    redis.call('HDEL', KEYS[2], host)
    redis.call('HDEL', KEYS[3], host)
    redis.call('HDEL', KEYS[4], host)
    return {'', 0}
  end
  url = item[1]
  redis.call('HSET', KEYS[3], host, url)
  redis.call('HSET', KEYS[4], host, 1)
end
-- Hold the host until the worker reports back (or the lease runs out if it dies).
redis.call('ZADD', KEYS[1], now + lease, host)
redis.call('HSET', KEYS[2], host, token)
return {host, url}
"""

# Worker finished with a host: free it after `delay` ms, or drop it if its queue is empty.
# A worker that outlived its lease no longer owns the host, so it changes nothing.
RELEASE = """
local host = ARGV[1]
if redis.call('HGET', KEYS[2], host) ~= ARGV[4] then return 0 end
redis.call('HDEL', KEYS[2], host)
redis.call('HDEL', KEYS[3], host)
redis.call('HDEL', KEYS[4], host)
if redis.call('ZCARD', 'q:' .. host) == 0 then
  redis.call('ZREM', KEYS[1], host)
else
  redis.call('ZADD', KEYS[1], tonumber(ARGV[2]) + tonumber(ARGV[3]), host)
end
return 1
"""

# Add a URL; a host that was idle becomes ready now. A busy host keeps its time.
PUSH = """
local host = ARGV[1]
redis.call('ZADD', 'q:' .. host, 'NX', tonumber(ARGV[3]), ARGV[2])
if redis.call('HEXISTS', KEYS[2], host) == 0 then
  redis.call('ZADD', KEYS[1], 'NX', tonumber(ARGV[4]), host)
end
return 1
"""


def now_ms() -> int:
    return int(time.time() * 1000)


class Frontier:
    KEYS = ["hosts:ready", "hosts:busy", "hosts:inflight", "hosts:tries"]

    def __init__(self, r: redis.Redis):
        self.r = r
        self._take = r.register_script(TAKE)
        self._release = r.register_script(RELEASE)
        self._push = r.register_script(PUSH)

    async def push(self, host: str, url: str, priority: float) -> None:
        await self._push(keys=self.KEYS, args=[host, url, priority, now_ms()])

    async def take(self, lease_ms: int = 30000) -> tuple[str, str, str] | tuple[None, int, None]:
        """(host, url, token), or (None, ms to wait, None). Give the token back to release()."""
        token = uuid.uuid4().hex
        host, val = await self._take(keys=self.KEYS, args=[now_ms(), lease_ms, token, MAX_TRIES])
        host = host.decode() if isinstance(host, bytes) else host
        if host:
            return host, val.decode() if isinstance(val, bytes) else val, token
        return None, int(val), None

    async def release(self, host: str, delay_ms: int, token: str) -> bool:
        """False when the lease had run out and someone else holds the host now."""
        return bool(await self._release(keys=self.KEYS, args=[host, now_ms(), delay_ms, token]))

    async def sizes(self) -> dict[str, int]:
        hosts = set(await self.r.zrange("hosts:ready", 0, -1)) | set(await self.r.hkeys("hosts:busy"))
        out = {}
        for h in hosts:
            h = h.decode() if isinstance(h, bytes) else h
            out[h] = await self.r.zcard(f"q:{h}")
        return out

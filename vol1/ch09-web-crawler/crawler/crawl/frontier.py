"""The URL frontier: what to crawl next, kept in Redis so many workers share it.

    q:<host>        sorted set of URLs for one host, score = priority (lower first)
    hosts:ready     sorted set of hosts, score = earliest time (ms) we may hit it again
    hosts:busy      hosts a worker is fetching from right now

Two rules live here:
  * priority: inside one host, shallow pages before deep ones;
  * politeness: at most one request in flight per host, and a pause between
    requests (the host's Crawl-delay, or the default).
Taking work is one Lua script, so two workers never pick the same host at once.
"""
from __future__ import annotations

import time

import redis.asyncio as redis

# Returns {host, url} for a host whose turn has come, marking the host busy;
# or {"", wait_ms} when no host is ready yet.
TAKE = """
local now = tonumber(ARGV[1])
local lease = tonumber(ARGV[2])
local ready = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, 1)
if #ready == 0 then
  local nxt = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  if #nxt == 0 then return {'', -1} end
  return {'', tonumber(nxt[2]) - now}
end
local host = ready[1]
local item = redis.call('ZPOPMIN', 'q:' .. host)
if #item == 0 then
  redis.call('ZREM', KEYS[1], host)
  return {'', 0}
end
-- Hold the host until the worker reports back (or the lease runs out if it dies).
redis.call('ZADD', KEYS[1], now + lease, host)
redis.call('HSET', KEYS[2], host, now)
return {host, item[1]}
"""

# Worker finished with a host: free it after `delay` ms, or drop it if its queue is empty.
RELEASE = """
local host = ARGV[1]
redis.call('HDEL', KEYS[2], host)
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
    KEYS = ["hosts:ready", "hosts:busy"]

    def __init__(self, r: redis.Redis):
        self.r = r
        self._take = r.register_script(TAKE)
        self._release = r.register_script(RELEASE)
        self._push = r.register_script(PUSH)

    async def push(self, host: str, url: str, priority: float) -> None:
        await self._push(keys=self.KEYS, args=[host, url, priority, now_ms()])

    async def take(self, lease_ms: int = 30000) -> tuple[str, str] | tuple[None, int]:
        host, val = await self._take(keys=self.KEYS, args=[now_ms(), lease_ms])
        host = host.decode() if isinstance(host, bytes) else host
        if host:
            return host, val.decode() if isinstance(val, bytes) else val
        return None, int(val)

    async def release(self, host: str, delay_ms: int) -> None:
        await self._release(keys=self.KEYS, args=[host, now_ms(), delay_ms])

    async def sizes(self) -> dict[str, int]:
        hosts = set(await self.r.zrange("hosts:ready", 0, -1)) | set(await self.r.hkeys("hosts:busy"))
        out = {}
        for h in hosts:
            h = h.decode() if isinstance(h, bytes) else h
            out[h] = await self.r.zcard(f"q:{h}")
        return out

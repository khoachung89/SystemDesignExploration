"""A Bloom filter kept in one Redis bitmap: "have we seen this URL?".

An exact set of every URL ever seen grows by ~100 bytes per URL. A Bloom filter
answers the same question in a fixed amount of memory (here 2^24 bits = 2 MiB),
at the price of rare false "yes" answers: a URL that was never crawled may be
skipped. It never says "no" for a URL it has seen.

Check-and-add is one Lua script, so two workers cannot both decide that a URL is
new.
"""
from __future__ import annotations

import hashlib
import math

import redis.asyncio as redis

SCRIPT = """
local seen = 1
for i = 1, #ARGV do
  if redis.call('SETBIT', KEYS[1], ARGV[i], 1) == 0 then seen = 0 end
end
return seen
"""


class Bloom:
    def __init__(self, r: redis.Redis, key: str = "seen:bloom", bits: int = 1 << 24, hashes: int = 7):
        self.r, self.key, self.bits, self.k = r, key, bits, hashes
        self._add = r.register_script(SCRIPT)

    def positions(self, item: str) -> list[int]:
        # Two 64-bit hashes combined k ways (Kirsch–Mitzenmacher double hashing).
        d = hashlib.blake2b(item.encode(), digest_size=16).digest()
        h1 = int.from_bytes(d[:8], "big")
        h2 = int.from_bytes(d[8:], "big") | 1
        return [(h1 + i * h2) % self.bits for i in range(self.k)]

    async def add(self, item: str) -> bool:
        """Mark item as seen. True if it (probably) was seen before."""
        return bool(await self._add(keys=[self.key], args=self.positions(item)))

    def false_positive_rate(self, n: int) -> float:
        return (1 - math.exp(-self.k * n / self.bits)) ** self.k

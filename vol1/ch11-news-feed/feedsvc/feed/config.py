"""Settings. The tunable ones live in Redis so every replica sees a change at once."""
from __future__ import annotations

import os

DEFAULTS = {
    "mode": "hybrid",              # push | pull | hybrid
    "celebrity_threshold": "1000", # followers from which an author is pulled, not pushed (hybrid)
    "feed_len": "200",             # post ids kept per cached feed
    "chunk_size": "1000",          # followers handled by one fanout job
    "feed_ttl_s": "259200",        # a cached feed nobody reads expires after 3 days
}
INTS = {"celebrity_threshold", "feed_len", "chunk_size", "feed_ttl_s"}


def redis_url() -> str:
    return os.environ.get("REDIS_URL", "redis://localhost:6379")


def database_url() -> str:
    return os.environ.get("DATABASE_URL", "postgresql://feed:feed@localhost:5432/feed")


def secret() -> str:
    return os.environ.get("TOKEN_SECRET", "dev-only-secret-change-me")


def seed_bots() -> int:
    return int(os.environ.get("SEED_BOTS", "20000"))


def warm_bots() -> int:
    return int(os.environ.get("WARM_BOTS", "5000"))


def _s(v):
    return v.decode() if isinstance(v, bytes) else v


async def read(r) -> dict:
    raw = {_s(k): _s(v) for k, v in (await r.hgetall("config")).items()}
    merged = {**DEFAULTS, **raw}
    return {k: (int(v) if k in INTS else v) for k, v in merged.items()}


async def ensure_defaults(r) -> None:
    for k, v in DEFAULTS.items():
        await r.hsetnx("config", k, v)

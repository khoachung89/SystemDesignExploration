"""Settings shared by every worker, kept in Redis so the UI can change them live."""
from __future__ import annotations

import os

DEFAULTS = {
    "paused": "0",
    "default_delay_ms": "200",     # pause between two requests to the same host
    "max_depth": "6",              # links followed from a seed
    "max_pages_per_host": "200",   # stops traps that invent endless URLs
    "fetch_timeout_ms": "5000",
    "max_bytes": "1000000",
}


def redis_url() -> str:
    return os.environ.get("REDIS_URL", "redis://localhost:6379")


def database_url() -> str:
    return os.environ.get("DATABASE_URL", "postgresql://crawl:crawl@localhost:5432/crawl")


async def ensure_defaults(r) -> None:
    for k, v in DEFAULTS.items():
        await r.hsetnx("config", k, v)


async def read(r) -> dict[str, int]:
    raw = await r.hgetall("config")
    merged = {**DEFAULTS, **{(k.decode() if isinstance(k, bytes) else k): (v.decode() if isinstance(v, bytes) else v) for k, v in raw.items()}}
    return {k: int(v) for k, v in merged.items()}


SCHEMA = """
CREATE TABLE IF NOT EXISTS pages (
    url           text PRIMARY KEY,
    host          text NOT NULL,
    depth         int NOT NULL,
    status        int,             -- HTTP status, or NULL when the fetch failed
    outcome       text NOT NULL,   -- stored | duplicate | robots | not_html | error | redirect | too_big | trap
    title         text,
    content_hash  text,
    duplicate_of  text,
    links_found   int NOT NULL DEFAULT 0,
    bytes         int NOT NULL DEFAULT 0,
    fetch_ms      int,
    worker        text,
    fetched_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pages_host ON pages (host);
CREATE INDEX IF NOT EXISTS pages_recent ON pages (fetched_at DESC);
CREATE TABLE IF NOT EXISTS contents (
    content_hash  text PRIMARY KEY,
    first_url     text NOT NULL,
    body          text NOT NULL       -- extracted text, the "content storage"
);
CREATE TABLE IF NOT EXISTS links (
    src  text NOT NULL,
    dst  text NOT NULL,
    PRIMARY KEY (src, dst)
);
"""

"""Crawler worker: take a URL from the frontier, fetch it politely, store it,
and push the links it finds back into the frontier.

Run several processes, each with CONCURRENCY asyncio tasks. They coordinate only
through Redis (frontier, Bloom filter, robots cache, counters) and Postgres.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import signal
import socket
import time
from html.parser import HTMLParser
from urllib.parse import urlsplit, urlunsplit

import httpx
import psycopg
import redis.asyncio as redis

from . import config, robots
from .bloom import Bloom
from .frontier import Frontier
from .normalize import host_of, normalize

NAME = os.environ.get("NODE_NAME") or socket.gethostname()
CONCURRENCY = int(os.environ.get("CONCURRENCY", "8"))
# "*.test=127.0.0.1:38901" sends every .test host to one address (handy without
# Docker). Without it, hosts are resolved through DNS like a normal crawler.
OVERRIDES = [o.split("=", 1) for o in os.environ.get("HOST_OVERRIDE", "").split(",") if "=" in o]


class LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[str] = []
        self.title = ""
        self._in_title = False
        self.text: list[str] = []
        self.nofollow = False
        self._in_link = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "a":
            self._in_link += 1
            if a.get("href") and "nofollow" not in (a.get("rel") or ""):
                self.links.append(a["href"])
        elif tag == "title":
            self._in_title = True
        elif tag == "meta" and (a.get("name") or "").lower() == "robots" and "nofollow" in (a.get("content") or "").lower():
            self.nofollow = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif tag == "a" and self._in_link:
            self._in_link -= 1

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        # Link text is navigation, not content: two copies of an article with
        # different menus should still count as the same content.
        if not self._in_link:
            self.text.append(data)


# ---------- DNS: resolve once per host, keep the answer for a while ----------
_dns: dict[str, tuple[str, float]] = {}


async def resolve(host: str, port: int) -> str:
    for pattern, target in OVERRIDES:
        if pattern == host or (pattern.startswith("*.") and host.endswith(pattern[1:])):
            return target
    hit = _dns.get(host)
    if hit and hit[1] > time.monotonic():
        return hit[0]
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    addr = f"{infos[0][4][0]}:{port}"
    _dns[host] = (addr, time.monotonic() + 300)
    return addr


class Crawler:
    def __init__(self, r: redis.Redis, pg: psycopg.AsyncConnection):
        self.r = r
        self.pg = pg
        self.frontier = Frontier(r)
        self.bloom = Bloom(r)
        self.http = httpx.AsyncClient(follow_redirects=False, headers={"user-agent": robots.USER_AGENT})
        self.cfg: dict[str, int] = {}
        self.running = True

    async def fetch(self, url: str, timeout_s: float, max_bytes: int) -> tuple[int | None, dict, bytes, int]:
        """GET url through our own DNS step. Returns (status, headers, body, ms)."""
        parts = urlsplit(url)
        port = parts.port or (443 if parts.scheme == "https" else 80)
        addr = await resolve(parts.hostname or "", port)
        target = urlunsplit((parts.scheme, addr, parts.path or "/", parts.query, ""))
        t0 = time.perf_counter()
        async with self.http.stream("GET", target, headers={"host": parts.netloc}, timeout=timeout_s) as res:
            body = b""
            async for chunk in res.aiter_bytes():
                body += chunk
                if len(body) > max_bytes:
                    break
            return res.status_code, dict(res.headers), body, int((time.perf_counter() - t0) * 1000)

    async def fetch_text(self, url: str) -> tuple[int | None, str]:
        try:
            status, _h, body, _ms = await self.fetch(url, self.cfg["fetch_timeout_ms"] / 1000, 200_000)
            return status, body.decode("utf-8", "replace")
        except Exception:
            return None, ""

    async def log(self, event: dict) -> None:
        event["worker"] = NAME
        event["at"] = int(time.time() * 1000)
        await self.r.lpush("events", json.dumps(event))
        await self.r.ltrim("events", 0, 199)

    async def save(self, url, host, depth, status, outcome, ms, title=None, chash=None, dup=None, links=0, size=0):
        async with self.pg.cursor() as cur:
            await cur.execute(
                """INSERT INTO pages (url, host, depth, status, outcome, title, content_hash, duplicate_of,
                                      links_found, bytes, fetch_ms, worker)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (url) DO NOTHING""",
                (url, host, depth, status, outcome, title, chash, dup, links, size, ms, NAME),
            )
            new = cur.rowcount == 1
        await self.pg.commit()
        if new:  # a URL handed out twice counts once
            await self.r.hincrby("stats", f"outcome:{outcome}", 1)
        await self.log({"url": url, "outcome": outcome, "status": status, "ms": ms, "depth": depth})

    async def enqueue(self, url: str, depth: int, source: str | None = None) -> bool:
        """Add a URL if it is new. Returns True when it went into the frontier."""
        host = host_of(url)
        if not host or depth > self.cfg["max_depth"]:
            return False
        if await self.bloom.add(url):
            await self.r.hincrby("stats", "seen_before", 1)
            return False
        # Trap guard: no host gets more than max_pages_per_host URLs.
        n = await self.r.hincrby("host_count", host, 1)
        if n > self.cfg["max_pages_per_host"]:
            await self.r.hincrby("stats", "trap_capped", 1)
            await self.r.hincrby("trap_capped", host, 1)
            return False
        # Shallow first; URLs with a query string wait a little longer.
        priority = depth * 10 + (3 if "?" in url else 0)
        await self.r.hset("depth", url, depth)
        await self.frontier.push(host, url, priority)
        await self.r.hincrby("stats", "enqueued", 1)
        return True

    async def crawl_one(self, host: str, url: str) -> int:
        """Process one URL. Returns the pause (ms) before this host may be hit again."""
        depth = int(await self.r.hget("depth", url) or 0)
        rules, fetched_now = await robots.load(self.r, self.fetch_text, host, urlsplit(url).scheme)
        delay = int(rules.delay_s * 1000) if rules.delay_s is not None else self.cfg["default_delay_ms"]
        if fetched_now and delay:
            # robots.txt was a request too: wait before the first page.
            await asyncio.sleep(delay / 1000)
        if not rules.allowed(url):
            await self.save(url, host, depth, None, "robots", None)
            return 0  # nothing was fetched, no need to wait
        try:
            status, headers, body, ms = await self.fetch(url, self.cfg["fetch_timeout_ms"] / 1000, self.cfg["max_bytes"])
        except Exception as e:  # timeouts, refused connections, DNS failures
            await self.save(url, host, depth, None, "error", None, title=type(e).__name__)
            return delay

        if status in (301, 302, 303, 307, 308) and headers.get("location"):
            target = normalize(headers["location"], url)
            if target:
                # A redirect is a link, not a new level of depth.
                await self.enqueue(target, depth, url)
            await self.save(url, host, depth, status, "redirect", ms, title=f"→ {target}")
            return delay
        ctype = headers.get("content-type", "")
        if status != 200:
            await self.save(url, host, depth, status, "error", ms)
            return delay
        if "html" not in ctype:
            await self.save(url, host, depth, status, "not_html", ms, title=ctype, size=len(body))
            return delay
        if len(body) > self.cfg["max_bytes"]:
            await self.save(url, host, depth, status, "too_big", ms, size=len(body))
            return delay

        page = LinkParser()
        page.feed(body.decode("utf-8", "replace"))
        text = re.sub(r"\s+", " ", " ".join(page.text)).strip()
        chash = hashlib.sha256(text.encode()).hexdigest()
        # Content seen at another URL already? Keep the record, skip the links.
        first = await self.r.set(f"content:{chash}", url, nx=True)
        original = url if first else await self.r.get(f"content:{chash}")
        original = original.decode() if isinstance(original, bytes) else original
        # original == url: a worker died after claiming this content; carry on for it.
        if original != url:
            await self.save(url, host, depth, status, "duplicate", ms, title=page.title.strip(), chash=chash, dup=original, size=len(body))
            return delay

        found = []
        if not page.nofollow:
            for href in page.links:
                n = normalize(href, url)
                if n and n not in found:
                    found.append(n)
        async with self.pg.cursor() as cur:
            await cur.execute(
                "INSERT INTO contents (content_hash, first_url, body) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                (chash, url, text[:20000]),
            )
            if found:
                await cur.executemany(
                    "INSERT INTO links (src, dst) VALUES (%s,%s) ON CONFLICT DO NOTHING", [(url, d) for d in found]
                )
        await self.save(url, host, depth, status, "stored", ms, title=page.title.strip(), chash=chash, links=len(found), size=len(body))
        for n in found:
            await self.enqueue(n, depth + 1, url)
        return delay

    async def loop(self, i: int) -> None:
        while self.running:
            self.cfg = await config.read(self.r)
            if self.cfg["paused"]:
                await asyncio.sleep(0.5)
                continue
            host, url, token = await self.frontier.take()
            if host is None:
                wait = url  # milliseconds until the next host is ready, or -1 if nothing is queued
                await asyncio.sleep(0.5 if wait < 0 else min(max(wait, 10), 500) / 1000)
                continue
            delay = self.cfg["default_delay_ms"]
            try:
                delay = await self.crawl_one(host, url)
            except Exception as e:
                await self.log({"url": url, "outcome": "crash", "error": repr(e)[:200]})
                try:
                    await self.pg.rollback()
                except Exception:
                    pass
            finally:
                # Keep the depth until the URL is done: whoever retries it needs it.
                if await self.frontier.release(host, delay, token):
                    await self.r.hdel("depth", url)


async def main() -> None:
    r = redis.from_url(config.redis_url())
    await config.ensure_defaults(r)
    while True:
        try:
            pg = await psycopg.AsyncConnection.connect(config.database_url())
            break
        except psycopg.OperationalError as e:
            print(f"[{NAME}] waiting for postgres: {e}", flush=True)
            await asyncio.sleep(2)
    async with pg.cursor() as cur:
        await cur.execute("SELECT pg_advisory_lock(909)")
        await cur.execute(config.SCHEMA)
        await cur.execute("SELECT pg_advisory_unlock(909)")
    await pg.commit()

    c = Crawler(r, pg)
    # One Postgres connection per task: psycopg connections are not shared between tasks.
    crawlers = [c]
    for _ in range(CONCURRENCY - 1):
        crawlers.append(Crawler(r, await psycopg.AsyncConnection.connect(config.database_url())))
    stop = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    tasks = [asyncio.create_task(cr.loop(i)) for i, cr in enumerate(crawlers)]
    print(f"[{NAME}] crawling with {CONCURRENCY} tasks", flush=True)
    await stop.wait()
    for cr in crawlers:
        cr.running = False
    await asyncio.wait(tasks, timeout=10)


if __name__ == "__main__":
    asyncio.run(main())

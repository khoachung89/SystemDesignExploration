"""Scrapes every target on a fixed interval and puts the samples on a Redis
stream. It keeps no state of its own, so you can run several: each one takes
the targets whose hash falls in its shard."""
import asyncio
import json
import logging
import os
import socket
import time
import zlib

import httpx
import redis.asyncio as aioredis

from . import expo

API_URL = os.getenv("API_URL", "http://localhost:8000")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
STREAM = os.getenv("STREAM", "samples")
INTERVAL = float(os.getenv("SCRAPE_INTERVAL_S", "5"))
TIMEOUT = float(os.getenv("SCRAPE_TIMEOUT_S", "2"))
STREAM_MAXLEN = int(os.getenv("STREAM_MAXLEN", "200000"))


def shard() -> tuple[int, int]:
    """COLLECTOR_INDEX/COLLECTOR_COUNT, or the ordinal at the end of a
    StatefulSet pod name such as collector-1."""
    count = int(os.getenv("COLLECTOR_COUNT", "1"))
    idx = os.getenv("COLLECTOR_INDEX")
    if idx is None:
        tail = socket.gethostname().rsplit("-", 1)[-1]
        idx = tail if tail.isdigit() else "0"
    return int(idx), count


def mine(url: str, idx: int, count: int) -> bool:
    return zlib.crc32(url.encode()) % count == idx


async def scrape(client: httpx.AsyncClient, t: dict, ts_ms: int) -> list[dict]:
    base = {"job": t["job"], "instance": t["instance"]}
    started = time.perf_counter()
    up, series = 0.0, []
    try:
        r = await client.get(t["url"], timeout=TIMEOUT)
        r.raise_for_status()
        for name, labels, mtype, value in expo.parse(r.text):
            if value != value:  # NaN
                continue
            ls = {**labels, **base, "__name__": name}
            series.append({"labels": ls, "type": mtype, "samples": [[ts_ms, value]]})
        up = 1.0
    except Exception as e:  # timeout, refused, bad format: the target is "down"
        logging.debug("scrape %s: %s", t["url"], e)
    took = time.perf_counter() - started
    for name, v in (("up", up), ("scrape_duration_seconds", took), ("scrape_samples", float(len(series)))):
        series.append({"labels": {**base, "__name__": name}, "type": "gauge", "samples": [[ts_ms, v]]})
    return series


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s collector %(message)s")
    idx, count = shard()
    r = aioredis.from_url(REDIS_URL)
    targets: list[dict] = []
    refreshed = 0.0
    async with httpx.AsyncClient() as client:
        logging.info("shard %d of %d, every %.0fs", idx, count, INTERVAL)
        next_tick = time.monotonic()
        while True:
            if time.monotonic() - refreshed > 15 or not targets:
                try:
                    resp = await client.get(f"{API_URL}/api/targets", timeout=3)
                    targets = [t for t in resp.json() if mine(t["url"], idx, count)]
                    refreshed = time.monotonic()
                except Exception as e:
                    logging.warning("target list: %s", e)
            ts_ms = int(time.time() * 1000)
            results = await asyncio.gather(*(scrape(client, t, ts_ms) for t in targets))
            payload = [s for res in results for s in res]
            if payload:
                try:
                    await r.xadd(STREAM, {"d": json.dumps(payload)}, maxlen=STREAM_MAXLEN, approximate=True)
                except Exception as e:
                    logging.warning("queue: %s", e)
            next_tick += INTERVAL
            await asyncio.sleep(max(0.0, next_tick - time.monotonic()))


if __name__ == "__main__":
    asyncio.run(main())

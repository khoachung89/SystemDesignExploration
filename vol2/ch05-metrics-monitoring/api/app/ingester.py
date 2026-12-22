"""Reads scraped samples from the Redis stream and writes them to the TSDB.
A message is acknowledged only after the TSDB accepted it, so if the TSDB is
down the samples wait in the stream instead of being lost."""
import json
import logging
import os
import socket
import time

import httpx
import redis

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
TSDB_URL = os.getenv("TSDB_URL", "http://localhost:9300")
STREAM = os.getenv("STREAM", "samples")
GROUP = "tsdb-writers"
BATCH = int(os.getenv("INGEST_BATCH", "50"))


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s ingester %(message)s")
    r = redis.Redis.from_url(REDIS_URL)
    me = f"{socket.gethostname()}-{os.getpid()}"
    try:
        r.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise
    http = httpx.Client(timeout=10)
    backoff = 0.5
    last_claim = 0.0
    while True:
        msgs = []
        # Pick up work that a crashed ingester read but never acknowledged.
        if time.monotonic() - last_claim > 10:
            last_claim = time.monotonic()
            _, claimed, *_ = r.xautoclaim(STREAM, GROUP, me, min_idle_time=30_000, start_id="0-0", count=BATCH)
            msgs = [m for m in claimed if m[1]]
            if msgs:
                logging.info("reclaimed %d messages from a stuck reader", len(msgs))
        if not msgs:
            got = r.xreadgroup(GROUP, me, {STREAM: ">"}, count=BATCH, block=2000)
            msgs = got[0][1] if got else []
        if not msgs:
            continue
        series = []
        for _, fields in msgs:
            series.extend(json.loads(fields[b"d"]))
        while True:
            try:
                resp = http.post(f"{TSDB_URL}/write", json={"series": series})
                if resp.status_code < 500:
                    # 2xx: stored. 4xx: this data will never be accepted; keep it
                    # from blocking the stream forever.
                    if resp.status_code >= 400:
                        logging.warning("tsdb rejected a batch: %s", resp.text[:200])
                    break
                raise RuntimeError(f"tsdb {resp.status_code}")
            except Exception as e:
                logging.warning("write failed (%s), retrying in %.1fs", e, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 10)
        backoff = 0.5
        r.xack(STREAM, GROUP, *[mid for mid, _ in msgs])


if __name__ == "__main__":
    main()

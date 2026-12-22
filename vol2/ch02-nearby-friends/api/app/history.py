"""Moves location updates from the Redis stream into PostgreSQL in batches.

A consumer group means several workers can share the stream, and anything a
worker read but never acknowledged (it crashed) is picked up again.
"""
import logging
import os
import socket
import time
from datetime import datetime, timezone

import redis

from . import db
from .config import HISTORY_DAYS, HISTORY_GROUP, HISTORY_STREAM, REDIS_URL

log = logging.getLogger("history")
BATCH = int(os.getenv("HISTORY_BATCH", "2000"))


def ensure_group(r: redis.Redis) -> None:
    try:
        r.xgroup_create(HISTORY_STREAM, HISTORY_GROUP, id="0", mkstream=True)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise


def write(entries) -> int:
    rows = []
    for _id, f in entries:
        try:
            rows.append((int(f["u"]), float(f["lat"]), float(f["lng"]), datetime.fromtimestamp(int(f["at"]) / 1000, timezone.utc)))
        except (KeyError, ValueError):
            continue  # a malformed entry should not block the rest
    if rows:
        with db.pool.connection() as c:
            with c.cursor().copy("COPY location_history (user_id, lat, lng, at) FROM STDIN") as cp:
                for row in rows:
                    cp.write_row(row)
    return len(rows)


def run() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    db.pool.open(wait=True)
    r = redis.Redis.from_url(REDIS_URL, decode_responses=True)
    me = socket.gethostname() + f"-{os.getpid()}"
    ensure_group(r)
    last_prune = 0.0
    written = 0
    while True:
        try:
            # First anything this consumer read before a crash, then new entries.
            got = r.xreadgroup(HISTORY_GROUP, me, {HISTORY_STREAM: "0"}, count=BATCH)
            if not got or not got[0][1]:
                got = r.xreadgroup(HISTORY_GROUP, me, {HISTORY_STREAM: ">"}, count=BATCH, block=2000)
            if got and got[0][1]:
                entries = got[0][1]
                written += write(entries)
                r.xack(HISTORY_STREAM, HISTORY_GROUP, *[i for i, _ in entries])
                r.xdel(HISTORY_STREAM, *[i for i, _ in entries])
            if time.time() - last_prune > 600:
                with db.pool.connection() as c:
                    n = c.execute(
                        "DELETE FROM location_history WHERE at < now() - make_interval(days => %s)", (HISTORY_DAYS,)
                    ).rowcount
                log.info("history: %d rows written so far, pruned %d older than %d days", written, n, HISTORY_DAYS)
                last_prune = time.time()
        except (redis.ConnectionError, redis.TimeoutError) as e:
            log.warning("redis: %s", e)
            time.sleep(1)
        except redis.ResponseError as e:
            if "NOGROUP" in str(e):  # Redis lost the stream: recreate and carry on
                ensure_group(r)
            else:
                raise


if __name__ == "__main__":
    run()

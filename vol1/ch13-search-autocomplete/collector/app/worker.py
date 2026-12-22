"""Aggregator: reads logged searches from the Redis stream in batches, adds
them to hourly counts in PostgreSQL, and rebuilds the snapshot on a timer.

Batching is the point: 5 000 searches for the same trending query become one
UPDATE, not 5 000.
"""
import logging
import os
import socket
import time
from collections import Counter

import redis

from . import build, config, db

log = logging.getLogger("aggregator")
NAME = os.environ.get("HOSTNAME", socket.gethostname())


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    db.init()
    r = redis.from_url(config.REDIS_URL, decode_responses=True)
    try:
        r.xgroup_create(config.STREAM, config.GROUP, id="0", mkstream=True)
    except redis.ResponseError:
        pass
    next_build = time.time() + config.BUILD_SECONDS
    while True:
        try:
            # first anything this consumer read but never acknowledged (it crashed), then new entries
            for start in ("0", ">"):
                resp = r.xreadgroup(config.GROUP, NAME, {config.STREAM: start}, count=2000,
                                    block=1000 if start == ">" else None)
                batch = resp[0][1] if resp else []
                if batch:
                    aggregate(r, batch)
        except redis.ResponseError as e:
            if "NOGROUP" not in str(e) and "UNBLOCKED" not in str(e):
                raise
            # the stream was deleted (reset): create it again and carry on
            try:
                r.xgroup_create(config.STREAM, config.GROUP, id="0", mkstream=True)
            except redis.ResponseError:
                pass
        except redis.ConnectionError as e:
            log.warning("redis unavailable: %s", e)
            time.sleep(1)
            continue
        if time.time() >= next_build:
            with db.pool.connection() as c:
                # one builder at a time even with several aggregators
                if c.execute("SELECT pg_try_advisory_lock(1315)").fetchone()[0]:
                    try:
                        res = build.build(c)
                        if "version" in res:
                            log.info("snapshot v%s: %s queries, %s ms", res["version"], res["total"], res["took_ms"])
                    finally:
                        c.execute("SELECT pg_advisory_unlock(1315)")
            next_build = time.time() + config.BUILD_SECONDS


def aggregate(r, batch):
    counts = Counter()
    for _id, fields in batch:
        counts[(fields["q"], int(fields["ts"]) // 3600)] += 1
    with db.pool.connection() as c, c.transaction():
        with c.cursor() as cur:
            cur.executemany(
                "INSERT INTO query_counts (q, hour, n) VALUES (%s, %s, %s)"
                " ON CONFLICT (q, hour) DO UPDATE SET n = query_counts.n + EXCLUDED.n",
                [(q, h, n) for (q, h), n in counts.items()],
            )
    # acknowledge only after the counts are committed (at-least-once: a crash
    # between the two re-counts this batch, which is fine for popularity)
    r.xack(config.STREAM, config.GROUP, *[i for i, _ in batch])
    r.hset("agg:last", mapping={"at": int(time.time() * 1000), "entries": len(batch), "rows": len(counts), "by": NAME})
    log.info("aggregated %d searches into %d rows", len(batch), len(counts))


if __name__ == "__main__":
    main()

"""Copy every raw click from the log into PostgreSQL, unchanged.

This is the cold copy that reconciliation and recalculation read. It uses its
own consumer group, so it never slows the streaming aggregator down, and it
acknowledges a batch only after the rows are committed (ON CONFLICT makes a
re-delivered batch harmless)."""

import json
import os
import socket
import time

import redis

from . import db

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
PARTITIONS = int(os.getenv("PARTITIONS", "2"))
GROUP = "archive"


def ensure_groups(r: redis.Redis) -> None:
    for p in range(PARTITIONS):
        try:
            r.xgroup_create(f"clicks:{p}", GROUP, id="0", mkstream=True)
        except redis.ResponseError as e:
            if "BUSYGROUP" not in str(e):
                raise


def store(rows: list[tuple]) -> None:
    with db.pool.connection() as c:
        with c.cursor() as cur:
            cur.executemany(
                """INSERT INTO raw_clicks(stream_id, partition, click_id, ad_id, user_id, ip, country, ts, recv)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""", rows)


def to_row(p: int, sid: str, fields: dict) -> tuple | None:
    try:
        d = json.loads(fields[b"d"])
        return (sid, p, d["click_id"], d["ad_id"], d.get("user_id", ""), d.get("ip", ""),
                d.get("country", ""), int(d["ts"]), int(d.get("recv", 0)))
    except (KeyError, ValueError, TypeError):
        return None


def main() -> None:
    db.init()
    r = redis.Redis.from_url(REDIS_URL)
    ensure_groups(r)
    me = socket.gethostname()
    streams = {f"clicks:{p}": ">" for p in range(PARTITIONS)}
    last_claim = 0.0
    while True:
        try:
            batches = r.xreadgroup(GROUP, me, streams, count=1000, block=2000) or []
            if time.time() - last_claim > 15:  # take over batches a dead archiver left unacknowledged
                last_claim = time.time()
                for p in range(PARTITIONS):
                    _, claimed, _ = r.xautoclaim(f"clicks:{p}", GROUP, me, min_idle_time=30000, count=1000)
                    if claimed:
                        batches.append((f"clicks:{p}".encode(), claimed))
            for key, entries in batches:
                p = int(key.decode().split(":")[1])
                rows = [x for sid, f in entries if (x := to_row(p, sid.decode(), f))]
                if rows:
                    store(rows)
                r.xack(key, GROUP, *[sid for sid, _ in entries])
        except (redis.ConnectionError, OSError) as e:
            print("archiver waiting:", e, flush=True)
            time.sleep(2)


if __name__ == "__main__":
    main()

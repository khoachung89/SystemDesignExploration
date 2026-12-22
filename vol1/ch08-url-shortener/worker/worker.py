"""Click counter for chapter 8.

Redirects only drop an event into the Redis stream "clicks"; they never write to
Postgres. This worker reads the stream as part of the consumer group "agg",
adds the events up per link and per minute, writes the totals in one
transaction, then acknowledges the events.

Delivery is at-least-once: if the worker dies after the commit but before the
XACK, another worker re-reads those events and counts them twice. The README
explains the trade-off and how to remove it.
"""
from __future__ import annotations

import os
import signal
import socket
import time
from collections import Counter
from datetime import datetime, timezone

import psycopg
import redis

STREAM, GROUP = "clicks", "agg"
CONSUMER = os.environ.get("NODE_NAME") or socket.gethostname()
BATCH = int(os.environ.get("BATCH", "500"))
BLOCK_MS = int(os.environ.get("BLOCK_MS", "2000"))
CLAIM_IDLE_MS = int(os.environ.get("CLAIM_IDLE_MS", "30000"))
CLEANUP_EVERY_S = int(os.environ.get("CLEANUP_EVERY_S", "60"))
# For experiments: sleep this long after committing and before acknowledging.
ACK_DELAY_S = float(os.environ.get("ACK_DELAY_S", "0"))

running = True


def stop(*_):
    global running
    running = False


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)


def log(msg: str) -> None:
    print(f"[{CONSUMER}] {msg}", flush=True)


def connect_redis() -> redis.Redis:
    r = redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://localhost:6379"), decode_responses=True)
    try:
        r.xgroup_create(STREAM, GROUP, id="$", mkstream=True)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise
    return r


def connect_pg() -> psycopg.Connection:
    url = os.environ.get("DATABASE_URL", "postgresql://short:short@localhost:5432/short")
    while True:
        try:
            return psycopg.connect(url, autocommit=False)
        except psycopg.OperationalError as e:
            log(f"waiting for postgres: {e}")
            time.sleep(2)


def minute_of(ts_ms: str) -> datetime:
    t = int(ts_ms) // 60000 * 60
    return datetime.fromtimestamp(t, tz=timezone.utc)


def flush(pg: psycopg.Connection, events: list[tuple[str, dict]]) -> None:
    per_minute: Counter[tuple[str, datetime]] = Counter()
    per_ref: Counter[tuple[str, str]] = Counter()
    per_link: Counter[str] = Counter()
    for _id, f in events:
        code = f.get("code")
        if not code:
            continue
        per_minute[(code, minute_of(f.get("ts", "0")))] += 1
        per_ref[(code, f.get("ref") or "(trực tiếp)")] += 1
        per_link[code] += 1
    with pg.transaction():
        with pg.cursor() as cur:
            cur.executemany(
                """INSERT INTO click_minute (code, minute, n) VALUES (%s, %s, %s)
                   ON CONFLICT (code, minute) DO UPDATE SET n = click_minute.n + EXCLUDED.n""",
                [(c, m, n) for (c, m), n in per_minute.items()],
            )
            cur.executemany(
                """INSERT INTO click_referrer (code, referrer, n) VALUES (%s, %s, %s)
                   ON CONFLICT (code, referrer) DO UPDATE SET n = click_referrer.n + EXCLUDED.n""",
                [(c, r, n) for (c, r), n in per_ref.items()],
            )
            # A link deleted meanwhile simply matches no row.
            cur.executemany(
                "UPDATE links SET clicks = clicks + %s WHERE code = %s",
                [(n, c) for c, n in per_link.items()],
            )


def cleanup(pg: psycopg.Connection) -> None:
    """Drop links that expired more than a day ago, and minute rows older than a week."""
    with pg.transaction():
        with pg.cursor() as cur:
            cur.execute("DELETE FROM links WHERE expires_at < now() - interval '1 day'")
            gone = cur.rowcount
            cur.execute("DELETE FROM click_minute WHERE minute < now() - interval '7 days'")
    if gone:
        log(f"cleanup: removed {gone} expired links")


def main() -> None:
    r = connect_redis()
    pg = connect_pg()
    log("started")
    last_cleanup = 0.0
    while running:
        try:
            # First take over events another worker read but never acknowledged
            # (it crashed), then read new ones.
            _next, claimed, *_ = r.xautoclaim(STREAM, GROUP, CONSUMER, CLAIM_IDLE_MS, "0-0", count=BATCH)
            if claimed:
                log(f"reclaimed {len(claimed)} unacknowledged events")
                events = claimed
            else:
                got = r.xreadgroup(GROUP, CONSUMER, {STREAM: ">"}, count=BATCH, block=BLOCK_MS)
                events = got[0][1] if got else []
            if events:
                flush(pg, events)
                if ACK_DELAY_S:
                    time.sleep(ACK_DELAY_S)
                r.xack(STREAM, GROUP, *[eid for eid, _ in events])
                # Acknowledged events are no longer needed; keep the stream short.
                r.xdel(STREAM, *[eid for eid, _ in events])
            if time.monotonic() - last_cleanup > CLEANUP_EVERY_S:
                cleanup(pg)
                last_cleanup = time.monotonic()
        except redis.ResponseError as e:
            if "NOGROUP" in str(e):
                # The stream was deleted (reset); create it again.
                r = connect_redis()
                continue
            log(f"redis error: {e}")
            time.sleep(1)
        except (redis.ConnectionError, redis.TimeoutError) as e:
            log(f"redis unavailable: {e}")
            time.sleep(2)
        except psycopg.Error as e:
            log(f"postgres error: {e}")
            try:
                pg.close()
            except Exception:
                pass
            pg = connect_pg()
    log("stopping")


if __name__ == "__main__":
    main()

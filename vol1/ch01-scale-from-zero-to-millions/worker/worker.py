"""Background worker for chapter 1.

The API answers "201 Created" as soon as a post is stored, and pushes a
message onto a queue. This worker does the slow part afterwards: it
"analyses" the post (here: counts words, with an artificial delay standing in
for real work such as resizing images or sending emails), writes the result
to the primary database and drops the stale cache entries.

Several copies can run side by side. They share one Redis Streams consumer
group, so each message is handled by one worker, and a message whose worker
died before ACKing it is claimed by another worker after CLAIM_IDLE_MS.
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import time

import psycopg
import redis

STREAM = "stream:posts.created"
GROUP = "post-workers"
# Must match the API's cache keys (api/src/redis.ts).
KEY_POST_LIST = "cache:posts:latest"


def post_key(post_id: int) -> str:
    return f"cache:post:{post_id}"


PRIMARY_URL = os.getenv("PRIMARY_DATABASE_URL", "postgres://app:app@localhost:5432/app")
QUEUE_URL = os.getenv("QUEUE_URL", "redis://localhost:6380")
CACHE_URL = os.getenv("CACHE_URL", "redis://localhost:6379")
CONSUMER = os.getenv("INSTANCE_NAME", socket.gethostname())
PROCESS_DELAY = float(os.getenv("PROCESS_DELAY_SECONDS", "1.5"))
CLAIM_IDLE_MS = int(os.getenv("CLAIM_IDLE_MS", "30000"))

logging.basicConfig(
    level=logging.INFO,
    format=f"%(asctime)s worker={CONSUMER} %(levelname)s %(message)s",
)
log = logging.getLogger("worker")

running = True


def stop(*_: object) -> None:
    global running
    running = False
    log.info("stop requested, finishing current message")


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)


def ensure_group(q: redis.Redis) -> None:
    try:
        # id="0": a new group also picks up messages published before any
        # worker existed. MKSTREAM creates the stream if it is missing.
        q.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
        log.info("created consumer group %s", GROUP)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise


def process(db: psycopg.Connection, cache: redis.Redis, post_id: int) -> None:
    row = db.execute("SELECT content FROM posts WHERE id = %s", (post_id,)).fetchone()
    if row is None:
        log.warning("post %s not found, skipping", post_id)
        return
    time.sleep(PROCESS_DELAY)  # pretend this is expensive
    words = len(row[0].split())
    # Idempotent: running it twice gives the same result, which matters
    # because the queue delivers at least once.
    db.execute(
        "UPDATE posts SET word_count = %s, status = 'processed', processed_at = now() WHERE id = %s",
        (words, post_id),
    )
    db.commit()
    try:
        cache.delete(KEY_POST_LIST, post_key(post_id))
    except redis.RedisError:
        log.warning("could not invalidate cache for post %s", post_id)
    log.info("processed post %s (%s words)", post_id, words)


def handle(db, cache, q, msg_id: str, fields: dict) -> None:
    try:
        process(db, cache, int(fields["post_id"]))
        q.xack(STREAM, GROUP, msg_id)
    except (KeyError, ValueError):
        log.error("bad message %s: %s, dropping it", msg_id, fields)
        q.xack(STREAM, GROUP, msg_id)
    except psycopg.Error:
        db.rollback()
        log.exception("database error on %s; leaving it pending for a retry", msg_id)
        time.sleep(1)


def main() -> None:
    # socket_timeout must be longer than the 5 s blocking read below,
    # otherwise an idle queue looks like a broken connection.
    q = redis.Redis.from_url(QUEUE_URL, decode_responses=True, socket_timeout=15, socket_connect_timeout=3)
    cache = redis.Redis.from_url(CACHE_URL, decode_responses=True, socket_timeout=3, socket_connect_timeout=3)
    while running:
        try:
            with psycopg.connect(PRIMARY_URL, connect_timeout=3) as db:
                ensure_group(q)
                log.info("ready, consuming %s as %s", STREAM, CONSUMER)
                last_claim = 0.0
                while running:
                    # 1. Take over messages another worker left unacked for too long.
                    if time.monotonic() - last_claim > CLAIM_IDLE_MS / 1000:
                        last_claim = time.monotonic()
                        _, claimed, _ = q.xautoclaim(STREAM, GROUP, CONSUMER, CLAIM_IDLE_MS, "0-0", count=10)
                        for msg_id, fields in claimed:
                            log.info("claimed stale message %s", msg_id)
                            handle(db, cache, q, msg_id, fields)
                    # 2. Wait for new messages (blocking read, 5 s at most).
                    resp = q.xreadgroup(GROUP, CONSUMER, {STREAM: ">"}, count=1, block=5000)
                    for _, messages in resp or []:
                        for msg_id, fields in messages:
                            handle(db, cache, q, msg_id, fields)
        except (redis.RedisError, psycopg.OperationalError) as e:
            if running:
                log.warning("dependency unavailable (%s), retrying in 3s", e)
                time.sleep(3)
    log.info("bye")


if __name__ == "__main__":
    main()

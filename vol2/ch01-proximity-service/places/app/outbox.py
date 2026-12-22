"""Relay outbox rows to the Redis stream the LBS replicas follow.

At-least-once: a row is deleted only after XADD succeeded, so a crash can
publish the same change twice. That is fine: LBS applies upserts and
deletes idempotently. SKIP LOCKED lets several API replicas relay at once
without sending the same row twice in the normal case.
"""
import asyncio
import logging

import redis

from .config import REDIS_URL, STREAM, STREAM_MAXLEN
from .db import pool

log = logging.getLogger("outbox")
wake = asyncio.Event()
_r = redis.from_url(REDIS_URL, decode_responses=True)


def relay_once(batch: int = 500) -> int:
    with pool.connection() as c:
        rows = c.execute(
            """SELECT o.id, o.op, o.place_id, p.name, p.category, p.lat, p.lng, p.rating
                 FROM outbox o LEFT JOIN places p ON p.id = o.place_id
                ORDER BY o.id LIMIT %s FOR UPDATE OF o SKIP LOCKED""",
            (batch,),
        ).fetchall()
        if not rows:
            c.rollback()
            return 0
        pipe = _r.pipeline(transaction=False)
        for _, op, pid, name, cat, lat, lng, rating in rows:
            if op == "upsert" and name is not None:
                fields = {"op": "upsert", "id": pid, "name": name, "category": cat, "lat": lat, "lng": lng, "rating": rating}
            else:  # deleted, or updated and then deleted before we got here
                fields = {"op": "delete", "id": pid}
            pipe.xadd(STREAM, fields, maxlen=STREAM_MAXLEN, approximate=True)
        pipe.execute()
        c.execute("DELETE FROM outbox WHERE id = ANY(%s)", ([r[0] for r in rows],))
        c.commit()
        return len(rows)


async def relay_forever():
    while True:
        try:
            if await asyncio.to_thread(relay_once) == 0:
                wake.clear()
                try:
                    await asyncio.wait_for(wake.wait(), timeout=1.0)
                except asyncio.TimeoutError:
                    pass
        except Exception as e:  # keep relaying after Redis or DB blips
            log.warning("outbox relay: %s", e)
            await asyncio.sleep(1)

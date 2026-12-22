"""Background worker: files incoming mail into mailboxes and sends outgoing
mail to other providers. Run several copies; Redis consumer groups and
SKIP LOCKED make sure each piece of work is done by one of them."""
import json
import logging
import os
import socket
import threading
import time

import redis

from . import blobs, config, db, mail, outbound, store

log = logging.getLogger("worker")
STREAM, GROUP = "mail:in", "filers"


def handle_inbound(r, entry_id: str, f: dict) -> None:
    raw = blobs.get(f["blob"])
    p = mail.parse(raw)
    score, why = mail.spam_score(p)
    folder = "spam" if score >= config.SPAM_THRESHOLD else "inbox"
    users = store.local_part_users(json.loads(f["rcpts"]))
    for addr, uid in users.items():
        res = store.deliver(uid, folder, f["blob"], int(f["size"]), p,
                            dedup_key=f"in:{f['queue_id']}:{addr}", spam=(score, why))
        if res:
            store.notify(r, uid, "new", folder=folder, thread_id=res[1])
    log.info("filed %s from=%s to=%d folder=%s score=%s", f["queue_id"], p.from_addr, len(users), folder, score)


def inbound_loop(r, me: str) -> None:
    try:
        r.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise
    last_claim = 0.0
    while True:
        batch = []
        # Take over messages a dead worker read but never finished.
        if time.monotonic() - last_claim > 30:
            last_claim = time.monotonic()
            _, claimed, _ = r.xautoclaim(STREAM, GROUP, me, min_idle_time=60_000, count=50)
            batch += claimed
        for _, entries in r.xreadgroup(GROUP, me, {STREAM: ">"}, count=50, block=2000) or []:
            batch += entries
        for entry_id, fields in batch:
            try:
                handle_inbound(r, entry_id, fields)
                r.xack(STREAM, GROUP, entry_id)
            except Exception:
                # Not acknowledged, so it stays pending and is retried later.
                log.exception("inbound %s failed", entry_id)


def outbound_loop(r) -> None:
    last_recover = 0.0
    while True:
        try:
            if time.monotonic() - last_recover > 30:
                last_recover = time.monotonic()
                outbound.recover_stuck()
            if outbound.run_once(r) == 0:
                time.sleep(1)
        except Exception:
            log.exception("outbound loop")
            time.sleep(2)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)
    db.init(r)
    me = f"{socket.gethostname()}-{os.getpid()}"
    threading.Thread(target=outbound_loop, args=(r,), daemon=True).start()
    log.info("worker %s started", me)
    inbound_loop(r, me)


if __name__ == "__main__":
    main()

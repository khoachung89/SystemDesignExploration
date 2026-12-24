"""Checkout state machine.

    created ──(session made)──▶ pending ──▶ succeeded ──▶ partially_refunded ──▶ refunded
       │                           │
       └──(gave up)──▶ failed ◀────┘

A status only moves along an arrow. Every move happens with the checkout row
locked, together with the inbox row that caused it and an outbox row that
tells the worker to post the ledger.
"""
import hashlib
import json
import uuid
from datetime import timedelta

from psycopg.types.json import Jsonb

from . import config, psp
from .db import pool

ALLOWED = {
    "created": {"pending", "failed"},
    "pending": {"succeeded", "failed"},
    "succeeded": {"partially_refunded", "refunded"},
    "partially_refunded": {"partially_refunded", "refunded"},
}


# How long the request (or worker) that owns a 'created' row has before the
# worker may try it. Longer than the provider timeout (5 s).
CREATE_LEASE = timedelta(seconds=15)


class Conflict(Exception):
    pass


def request_hash(buyer: str, items: list[dict]) -> str:
    return hashlib.sha256(json.dumps({"b": buyer, "i": items}, sort_keys=True).encode()).hexdigest()


def backoff(tries: int) -> timedelta:
    return timedelta(seconds=min(2 ** tries, 60))


def create_checkout(idem_key: str, buyer: str, items: list[dict]) -> tuple[dict, bool]:
    """Returns (checkout, replayed). Same key + same body returns the first
    answer; same key + other body is a conflict."""
    h = request_hash(buyer, items)
    cid = uuid.uuid4()
    amount = sum(i["amount"] for i in items)
    with pool.connection() as c:
        cur = c.cursor()
        cur.execute("""INSERT INTO checkouts (id, idem_key, request_hash, buyer, amount, status, next_try_at)
                       VALUES (%s,%s,%s,%s,%s,'created', now()+%s) ON CONFLICT (idem_key) DO NOTHING""",
                    (cid, idem_key, h, buyer, amount, CREATE_LEASE))
        if cur.rowcount == 0:
            c.rollback()
            old = cur.execute("SELECT * FROM checkouts WHERE idem_key = %s", (idem_key,)).fetchone()
            if old["request_hash"] != h:
                raise Conflict("Idempotency-Key này đã dùng cho một đơn khác")
            return old, True
        for i in items:
            cur.execute("INSERT INTO payment_orders (id, checkout_id, seller_id, amount) VALUES (%s,%s,%s,%s)",
                        (uuid.uuid4(), cid, i["seller_id"], i["amount"]))
    # The row is saved before we call the provider, already carrying a time to
    # try again: if we crash during the call, nobody is left to set one, and
    # the worker only looks at rows whose next_try_at has passed.
    return open_session(cid), False


def open_session(cid) -> dict:
    with pool.connection() as c:
        co = c.execute("SELECT * FROM checkouts WHERE id = %s FOR UPDATE", (cid,)).fetchone()
        if co["status"] != "created":
            return co
        try:
            ss = psp.create_session(co)
        except psp.PSPUnavailable as e:
            tries = co["create_tries"] + 1
            if tries >= config.MAX_CREATE_TRIES:
                return c.execute("""UPDATE checkouts SET status='failed', failure=%s, create_tries=%s, updated_at=now()
                                    WHERE id=%s RETURNING *""", (f"bỏ cuộc sau {tries} lần: {e}", tries, cid)).fetchone()
            return c.execute("""UPDATE checkouts SET create_tries=%s, next_try_at=now()+%s, failure=%s, updated_at=now()
                                WHERE id=%s RETURNING *""", (tries, backoff(tries), str(e), cid)).fetchone()
        return c.execute("""UPDATE checkouts SET status='pending', psp_session=%s, pay_url=%s, failure=NULL,
                            create_tries=create_tries+1, next_try_at=NULL, updated_at=now() WHERE id=%s RETURNING *""",
                         (ss["id"], ss["pay_url"], cid)).fetchone()


def apply_event(ev: dict, source: str) -> str:
    """Apply one provider event exactly once. Returns what happened."""
    with pool.connection() as c:
        cur = c.cursor()
        cur.execute("""INSERT INTO inbox (event_id, type, session_id, source, payload, effect)
                       VALUES (%s,%s,%s,%s,%s,'') ON CONFLICT (event_id) DO NOTHING""",
                    (ev["event_id"], ev["type"], ev["session_id"], source, Jsonb(ev)))
        if cur.rowcount == 0:
            return "duplicate"
        co = cur.execute("SELECT * FROM checkouts WHERE psp_session = %s FOR UPDATE", (ev["session_id"],)).fetchone()
        if co is None:
            effect = "unknown_session"
        elif ev["type"] == "payment.succeeded":
            effect = move(cur, co, "succeeded", topic="payment.succeeded")
        elif ev["type"] == "payment.failed":
            effect = move(cur, co, "failed", failure=ev.get("failure_reason"))
        elif ev["type"] == "refund.succeeded":
            rf = cur.execute("UPDATE refunds SET status='succeeded', psp_refund=%s WHERE id::text=%s AND status<>'succeeded' RETURNING *",
                             (ev.get("refund_id"), ev.get("refund_ref"))).fetchone()
            if rf is None:
                effect = "refund_already_known"
            else:
                done = cur.execute("SELECT coalesce(sum(amount),0)::bigint s FROM refunds WHERE checkout_id=%s AND status='succeeded'",
                                   (co["id"],)).fetchone()["s"]
                effect = move(cur, co, "refunded" if done >= co["amount"] else "partially_refunded",
                              topic="refund.succeeded", payload={"refund_id": str(rf["id"])})
        else:
            effect = "ignored"
        cur.execute("UPDATE inbox SET effect=%s WHERE event_id=%s", (effect, ev["event_id"]))
        return effect


def move(cur, co: dict, to: str, failure: str | None = None, topic: str | None = None, payload: dict | None = None) -> str:
    if to not in ALLOWED.get(co["status"], set()):
        return f"ignored:{co['status']}->{to}"
    cur.execute("""UPDATE checkouts SET status=%s, failure=coalesce(%s, failure), updated_at=now(),
                   paid_at = CASE WHEN %s='succeeded' THEN now() ELSE paid_at END WHERE id=%s""",
                (to, failure, to, co["id"]))
    if topic:
        cur.execute("INSERT INTO outbox (topic, key, payload) VALUES (%s,%s,%s)",
                    (topic, str(co["id"]), Jsonb({"checkout_id": str(co["id"]), **(payload or {})})))
    return f"{co['status']}->{to}"


def request_refund(cid, idem_key: str, amount: int | None) -> dict:
    with pool.connection() as c:
        co = c.execute("SELECT * FROM checkouts WHERE id=%s FOR UPDATE", (cid,)).fetchone()
        if co is None:
            raise LookupError("không có đơn này")
        old = c.execute("SELECT * FROM refunds WHERE idem_key=%s", (idem_key,)).fetchone()
        if old:
            return old
        if co["status"] not in ("succeeded", "partially_refunded"):
            raise Conflict(f"đơn đang {co['status']}, không hoàn được")
        asked = c.execute("SELECT coalesce(sum(amount),0)::bigint s FROM refunds WHERE checkout_id=%s AND status<>'failed'",
                          (cid,)).fetchone()["s"]
        amount = amount or co["amount"] - asked
        if amount <= 0 or asked + amount > co["amount"]:
            raise Conflict("hoàn quá số tiền đã trả")
        rf = c.execute("INSERT INTO refunds (id, checkout_id, idem_key, amount, status) VALUES (%s,%s,%s,%s,'requested') RETURNING *",
                       (uuid.uuid4(), cid, idem_key, amount)).fetchone()
        session = co["psp_session"]
    # Outside the lock: the provider call may be slow. Its reference is our
    # refund id, so if this fails the worker can repeat it safely.
    try:
        psp.refund(session, str(rf["id"]), amount)
    except psp.PSPUnavailable:
        pass
    return rf

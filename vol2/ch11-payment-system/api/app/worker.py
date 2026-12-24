"""Background loops. Run inside each API process; FOR UPDATE SKIP LOCKED lets
any number of them share the work without doing a row twice."""
import logging
import threading
import time
import traceback

from . import config, ledger, payments, psp
from .db import pool

log = logging.getLogger("worker")
_stop = threading.Event()
MAX_ATTEMPTS = 8


def process_outbox(limit: int = 50) -> int:
    done = 0
    with pool.connection() as c:
        rows = c.execute("""SELECT * FROM outbox WHERE processed_at IS NULL AND NOT dead
                            ORDER BY id LIMIT %s FOR UPDATE SKIP LOCKED""", (limit,)).fetchall()
        for row in rows:
            c.execute("SAVEPOINT one")
            try:
                handle(c, row)
                c.execute("UPDATE outbox SET processed_at=now(), attempts=attempts+1 WHERE id=%s", (row["id"],))
                done += 1
            except Exception as e:  # keep going; record the failure on the row
                c.execute("ROLLBACK TO SAVEPOINT one")
                c.execute("UPDATE outbox SET attempts=attempts+1, last_error=%s, dead=(attempts+1 >= %s) WHERE id=%s",
                          (f"{e.__class__.__name__}: {e}"[:500], MAX_ATTEMPTS, row["id"]))
                log.warning("outbox %s failed: %s", row["id"], e)
    return done


def handle(c, row: dict) -> None:
    cid = row["payload"]["checkout_id"]
    co = c.execute("SELECT * FROM checkouts WHERE id=%s", (cid,)).fetchone()
    orders = c.execute("SELECT * FROM payment_orders WHERE checkout_id=%s ORDER BY seller_id", (cid,)).fetchall()
    cur = c.cursor()
    if row["topic"] == "payment.succeeded":
        ledger.post_payment(cur, co, orders)
    elif row["topic"] == "refund.succeeded":
        rf = c.execute("SELECT * FROM refunds WHERE id=%s", (row["payload"]["refund_id"],)).fetchone()
        ledger.post_refund(cur, rf, co, orders)


def retry_creates() -> int:
    # Push next_try_at forward while taking the rows: if this process dies or
    # the call raises, the row comes back on its own instead of blocking the loop.
    with pool.connection() as c:
        ids = [r["id"] for r in c.execute("""UPDATE checkouts SET next_try_at = now()+%s WHERE id IN (
                                                SELECT id FROM checkouts WHERE status='created' AND next_try_at <= now()
                                                ORDER BY next_try_at LIMIT 20 FOR UPDATE SKIP LOCKED)
                                              RETURNING id""", (payments.CREATE_LEASE,)).fetchall()]
    for cid in ids:
        try:
            payments.open_session(cid)
        except Exception as e:
            log.warning("retry of checkout %s failed: %s", cid, e)
    return len(ids)


def check_pending() -> int:
    """A webhook can be lost. For checkouts that stay pending too long, ask
    the provider and apply the answer as if it were an event."""
    with pool.connection() as c:
        rows = c.execute("""SELECT id, psp_session FROM checkouts WHERE status='pending'
                            AND updated_at < now() - make_interval(secs => %s) ORDER BY updated_at LIMIT 50""",
                         (config.PENDING_CHECK_AFTER_S,)).fetchall()
    fixed = 0
    for r in rows:
        try:
            ss = psp.get_session(r["psp_session"])
        except Exception:
            continue
        if ss["status"] in ("succeeded", "failed"):
            ev = {"event_id": f"poll:{ss['id']}:{ss['status']}", "type": f"payment.{ss['status']}",
                  "session_id": ss["id"], "merchant_ref": ss["merchant_ref"], "amount": ss["amount"],
                  "failure_reason": ss.get("failure_reason")}
            if payments.apply_event(ev, "poll") not in ("duplicate",):
                fixed += 1
        else:
            with pool.connection() as c:  # check again later, not every second
                c.execute("UPDATE checkouts SET updated_at=now() WHERE id=%s AND status='pending'", (r["id"],))
    return fixed


def resend_refunds() -> None:
    with pool.connection() as c:
        rows = c.execute("""SELECT r.id, r.amount, c.psp_session FROM refunds r JOIN checkouts c ON c.id=r.checkout_id
                            WHERE r.status='requested' AND r.created_at < now() - interval '20 seconds' LIMIT 20""").fetchall()
    for r in rows:
        try:
            psp.refund(r["psp_session"], str(r["id"]), r["amount"])
        except Exception:
            pass


def loop() -> None:
    tick = 0
    while not _stop.is_set():
        try:
            n = process_outbox()
            retry_creates()
            if tick % 5 == 0:
                check_pending()
                resend_refunds()
        except Exception:
            log.error(traceback.format_exc())
            n = 0
        tick += 1
        _stop.wait(0.05 if n else 0.5)


def start() -> None:
    threading.Thread(target=loop, daemon=True, name="worker").start()


def stop() -> None:
    _stop.set()

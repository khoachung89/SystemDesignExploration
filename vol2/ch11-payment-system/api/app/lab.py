"""Lab routes: turn the provider's chaos knobs, fire many payments, and check
that the books still add up."""
import random
import statistics
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter
from pydantic import BaseModel

from . import catalog, payments, psp
from .db import pool

router = APIRouter(prefix="/api/lab")


@router.get("/chaos")
def get_chaos():
    return psp.client.get("/admin/chaos").json()


@router.post("/chaos")
def set_chaos(body: dict):
    return psp.client.post("/admin/chaos", json=body).json()


class Burst(BaseModel):
    n: int = 100
    success: float = 0.8   # share that pay successfully; the rest are declined
    refund: float = 0.1    # share of the paid ones that get a full refund


@router.post("/burst")
def burst(b: Burst):
    """Each buyer: create a checkout (twice, with the same key, as a nervous
    double click would), then pay on the provider's page."""
    n = max(1, min(b.n, 2000))
    ids = list(catalog.PRODUCTS)
    lat, created, replayed, waiting = [], 0, 0, 0

    def one(i: int):
        cart = [{"product_id": p, "qty": random.randint(1, 2)} for p in random.sample(ids, random.randint(1, 3))]
        items = catalog.items_for(cart)
        key = f"burst-{uuid.uuid4()}"
        t = time.perf_counter()
        co, _ = payments.create_checkout(key, f"khach-{i}", items)
        lat.append((time.perf_counter() - t) * 1000)
        again, rep = payments.create_checkout(key, f"khach-{i}", items)
        if co["status"] != "pending":
            return "created", rep
        outcome = "success" if random.random() < b.success else "declined"
        psp.client.post(f"/pay/{co['psp_session']}", params={"outcome": outcome, "redirect": "0"})
        return outcome, rep and again["id"] == co["id"]

    t0 = time.perf_counter()
    with ThreadPoolExecutor(16) as ex:
        results = list(ex.map(one, range(n)))
    secs = time.perf_counter() - t0
    for outcome, rep in results:
        created += 1
        replayed += 1 if rep else 0
        waiting += 1 if outcome == "created" else 0
    lat.sort()
    return {"checkouts": created, "same_key_returned_same_checkout": replayed, "waiting_for_provider": waiting,
            "per_second": round(n / secs, 1), "create_p50_ms": round(statistics.median(lat), 1),
            "create_p99_ms": round(lat[int(len(lat) * 0.99) - 1], 1), "refund_share": b.refund}


@router.post("/refund-some")
def refund_some(share: float = 0.1):
    with pool.connection() as c:
        rows = c.execute("SELECT id FROM checkouts WHERE status='succeeded' ORDER BY random()").fetchall()
    rows = rows[: int(len(rows) * share)]
    for r in rows:
        payments.request_refund(r["id"], f"lab-refund-{r['id']}", None)
    return {"refunds_requested": len(rows)}


@router.get("/consistency")
def consistency():
    """The checks a finance team would run. All must be true."""
    with pool.connection() as c:
        q = lambda sql, *a: c.execute(sql, a).fetchone()
        tb = q("SELECT coalesce(sum(debit),0)::bigint d, coalesce(sum(credit),0)::bigint cr FROM ledger_entries")
        pay_dupes = q("""SELECT count(*) n FROM (SELECT ref FROM ledger_txns WHERE kind='payment' GROUP BY ref HAVING count(*)>1) x""")["n"]
        paid = q("SELECT count(*) n FROM checkouts WHERE status IN ('succeeded','partially_refunded','refunded')")["n"]
        posted = q("""SELECT count(*) n FROM checkouts c JOIN ledger_txns t ON t.ref='pay:'||c.id
                      WHERE c.status IN ('succeeded','partially_refunded','refunded')""")["n"]
        wrong_posts = q("""SELECT count(*) n FROM ledger_txns t JOIN checkouts c ON t.ref='pay:'||c.id
                           WHERE c.status NOT IN ('succeeded','partially_refunded','refunded')""")["n"]
        wallet_gap = q("""SELECT count(*) n FROM wallets w LEFT JOIN (
                            SELECT substr(account_id, 8) s, sum(credit-debit)::bigint b FROM ledger_entries
                            WHERE account_id LIKE 'seller:%%' GROUP BY 1) l ON l.s=w.seller_id
                          WHERE w.balance <> coalesce(l.b,0)""")["n"]
        ref_ok = q("""SELECT count(*) n FROM refunds r JOIN ledger_txns t ON t.ref='refund:'||r.id WHERE r.status='succeeded'""")["n"]
        ref_done = q("SELECT count(*) n FROM refunds WHERE status='succeeded'")["n"]
        backlog = q("SELECT count(*) FILTER (WHERE processed_at IS NULL AND NOT dead) todo, count(*) FILTER (WHERE dead) dead FROM outbox")
        states = {r["status"]: r["n"] for r in c.execute("SELECT status, count(*) n FROM checkouts GROUP BY 1").fetchall()}
        inbox = {r["source"]: r["n"] for r in c.execute("SELECT source, count(*) n FROM inbox GROUP BY 1").fetchall()}
    checks = {
        "Tổng Nợ bằng tổng Có": tb["d"] == tb["cr"],
        "Không đơn nào bị ghi sổ hai lần": pay_dupes == 0,
        "Mọi đơn đã trả đều có bút toán": paid == posted,
        "Không ghi sổ cho đơn chưa trả": wrong_posts == 0,
        "Số dư ví khớp sổ cái": wallet_gap == 0,
        "Mọi lần hoàn tiền đều có bút toán": ref_ok == ref_done,
    }
    return {"ok": all(checks.values()) and backlog["todo"] == 0, "checks": checks,
            "debit": tb["d"], "credit": tb["cr"], "states": states, "inbox": inbox,
            "outbox_todo": backlog["todo"], "outbox_dead": backlog["dead"]}


@router.post("/reset")
def reset():
    with pool.connection() as c:
        c.execute("ALTER TABLE ledger_entries DISABLE TRIGGER ledger_append_only")
        c.execute("""TRUNCATE recon_items, recon_runs, ledger_entries, ledger_txns, outbox, inbox, refunds,
                     payment_orders, checkouts""")
        c.execute("ALTER TABLE ledger_entries ENABLE TRIGGER ledger_append_only")
        c.execute("UPDATE wallets SET balance=0, updated_at=now()")
    psp.client.post("/admin/reset")  # the stand-in provider forgets its sessions too
    return {"reset": True}

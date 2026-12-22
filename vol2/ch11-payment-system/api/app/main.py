import logging
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from . import catalog, db, lab, payments, psp, recon, worker
from .db import pool

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(app):
    db.init()
    worker.start()
    yield
    worker.stop()


app = FastAPI(title="Cổng Trả", lifespan=lifespan)
app.include_router(lab.router)


@app.exception_handler(payments.Conflict)
async def conflict(_, e):
    return JSONResponse({"error": str(e)}, status_code=409)


@app.get("/api/healthz")
def healthz():
    with pool.connection() as c:
        c.execute("SELECT 1")
    return {"ok": True}


@app.get("/api/catalog")
def get_catalog():
    with pool.connection() as c:
        sellers = {r["id"]: r["name"] for r in c.execute("SELECT * FROM sellers").fetchall()}
    return [{"id": k, **v, "seller": sellers[v["seller_id"]]} for k, v in catalog.PRODUCTS.items()]


class CartLine(BaseModel):
    product_id: str
    qty: int = 1


class CheckoutIn(BaseModel):
    buyer: str
    cart: list[CartLine]


@app.post("/api/checkouts")
def create_checkout(body: CheckoutIn, idempotency_key: str = Header(...)):
    if not 8 <= len(idempotency_key) <= 100:
        raise HTTPException(400, "Idempotency-Key dài 8–100 ký tự")
    try:
        items = catalog.items_for([l.model_dump() for l in body.cart])
    except ValueError as e:
        raise HTTPException(400, str(e))
    co, replayed = payments.create_checkout(idempotency_key, body.buyer.strip()[:60] or "khách", items)
    return JSONResponse(view(co) | {"replayed": replayed}, status_code=200 if replayed else 201)


def view(co: dict) -> dict:
    return jsonable_encoder({k: v for k, v in co.items() if k != "request_hash"})


@app.get("/api/checkouts")
def list_checkouts(limit: int = 50):
    with pool.connection() as c:
        rows = c.execute("SELECT * FROM checkouts ORDER BY created_at DESC LIMIT %s", (min(limit, 200),)).fetchall()
    return [view(r) for r in rows]


@app.get("/api/checkouts/{cid}")
def get_checkout(cid: uuid.UUID):
    with pool.connection() as c:
        co = c.execute("SELECT * FROM checkouts WHERE id=%s", (cid,)).fetchone()
        if co is None:
            raise HTTPException(404, "không có đơn này")
        orders = c.execute("""SELECT o.seller_id, s.name, o.amount FROM payment_orders o JOIN sellers s ON s.id=o.seller_id
                              WHERE checkout_id=%s ORDER BY seller_id""", (cid,)).fetchall()
        events = c.execute("SELECT event_id, type, source, effect, received_at FROM inbox WHERE session_id=%s ORDER BY received_at",
                           (co["psp_session"],)).fetchall() if co["psp_session"] else []
        refunds = c.execute("SELECT id, amount, status, created_at FROM refunds WHERE checkout_id=%s ORDER BY created_at", (cid,)).fetchall()
        txns = c.execute("""SELECT t.ref, t.kind, t.memo, t.created_at,
                              json_agg(json_build_object('account', e.account_id, 'debit', e.debit, 'credit', e.credit) ORDER BY e.id) entries
                            FROM ledger_txns t JOIN ledger_entries e ON e.txn_id=t.id
                            WHERE t.ref = 'pay:' || %s OR t.ref IN (SELECT 'refund:' || id FROM refunds WHERE checkout_id=%s)
                            GROUP BY t.id ORDER BY t.created_at""", (str(cid), cid)).fetchall()
    return view(co) | {"orders": orders, "events": events, "refunds": [view(r) for r in refunds], "ledger": txns}


class RefundIn(BaseModel):
    amount: int | None = None


@app.post("/api/checkouts/{cid}/refunds")
def refund(cid: uuid.UUID, body: RefundIn, idempotency_key: str = Header(...)):
    try:
        return view(payments.request_refund(cid, idempotency_key, body.amount))
    except LookupError as e:
        raise HTTPException(404, str(e))


@app.post("/api/psp/webhook")
async def webhook(request: Request):
    body = await request.body()
    if not psp.verify(body, request.headers.get("psp-signature", "")):
        raise HTTPException(400, "chữ ký webhook không hợp lệ")
    ev = await request.json()
    # Answer 200 even for a repeat: the provider only needs to know we have it.
    return {"effect": payments.apply_event(ev, "webhook")}


@app.get("/api/ledger")
def get_ledger(limit: int = 30):
    with pool.connection() as c:
        accounts = c.execute("""SELECT a.id, a.kind, a.name, coalesce(sum(e.debit),0)::bigint debit, coalesce(sum(e.credit),0)::bigint credit
                                FROM accounts a LEFT JOIN ledger_entries e ON e.account_id=a.id
                                GROUP BY a.id ORDER BY a.kind, a.id""").fetchall()
        txns = c.execute("""SELECT t.ref, t.kind, t.memo, t.created_at,
                              json_agg(json_build_object('account', e.account_id, 'debit', e.debit, 'credit', e.credit) ORDER BY e.id) entries
                            FROM ledger_txns t JOIN ledger_entries e ON e.txn_id=t.id
                            GROUP BY t.id ORDER BY t.created_at DESC LIMIT %s""", (min(limit, 200),)).fetchall()
        wallets = c.execute("SELECT w.seller_id, s.name, w.balance FROM wallets w JOIN sellers s ON s.id=w.seller_id ORDER BY 1").fetchall()
    for a in accounts:  # assets and expenses grow on the debit side, the rest on credit
        a["balance"] = a["debit"] - a["credit"] if a["kind"] in ("asset", "expense") else a["credit"] - a["debit"]
    return {"accounts": accounts, "txns": txns, "wallets": wallets,
            "debit": sum(a["debit"] for a in accounts), "credit": sum(a["credit"] for a in accounts)}


@app.post("/api/recon")
def run_recon(day: str | None = None):
    try:
        return recon.run(day or datetime.now(timezone.utc).date().isoformat())
    except ValueError:
        raise HTTPException(400, "ngày dạng YYYY-MM-DD")


@app.get("/api/recon")
def recon_runs():
    with pool.connection() as c:
        runs = c.execute("SELECT * FROM recon_runs ORDER BY id DESC LIMIT 20").fetchall()
        items = c.execute("SELECT * FROM recon_items WHERE run_id = ANY(%s) ORDER BY id", ([r["id"] for r in runs],)).fetchall()
    for r in runs:
        r["items"] = [view(i) for i in items if i["run_id"] == r["id"]]
    return runs


@app.post("/api/lab/settlement-noise")
def settlement_noise(kind: str):
    cur = psp.client.get("/admin/chaos").json()["chaos"]
    return psp.client.post("/admin/chaos", json=cur | {"settlement_noise": kind}).json()

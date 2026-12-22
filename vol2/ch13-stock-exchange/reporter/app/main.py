import logging
import os
import threading
import time

import httpx
import psycopg
from fastapi import FastAPI, Query
from psycopg_pool import ConnectionPool

from .store import SCHEMA, apply_batch, wipe

log = logging.getLogger("reporter")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)

DB = os.environ.get("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/phiencho")
GATEWAY = os.environ.get("GATEWAY", "http://127.0.0.1:8080")
LOCK_ID = 1313

app = FastAPI(title="Phiên Chợ reporter")
pool: ConnectionPool | None = None
status = {"leader": False, "cursor": 0, "batches": 0, "last_error": "", "resets": 0}


def migrate():
    for _ in range(60):
        try:
            with psycopg.connect(DB, autocommit=True) as c:
                c.execute("SELECT pg_advisory_lock(1314)")
                c.execute(SCHEMA)
                c.execute("SELECT pg_advisory_unlock(1314)")
            return
        except psycopg.OperationalError as e:
            log.info("waiting for postgres: %s", e)
            time.sleep(1)
    raise RuntimeError("postgres never came up")


def copier():
    """Only one reporter copies at a time: the one holding the advisory lock.
    A second replica waits as a hot spare and takes over if the first dies."""
    client = httpx.Client(timeout=10)
    while True:
        try:
            with psycopg.connect(DB, autocommit=True) as lockc:
                while not lockc.execute("SELECT pg_try_advisory_lock(%s)", (LOCK_ID,)).fetchone()[0]:
                    status["leader"] = False
                    time.sleep(1)
                status["leader"] = True
                with psycopg.connect(DB) as conn:
                    conn.autocommit = True
                    while True:
                        after = conn.execute("SELECT eseq FROM cursor WHERE id = 1").fetchone()[0]
                        status["cursor"] = after
                        r = client.get(f"{GATEWAY}/api/internal/events", params={"after": after, "limit": 5000, "wait": 1000})
                        if r.status_code == 409:
                            # the engine has fewer events than we copied: it was reset
                            wipe(conn)
                            status["resets"] += 1
                            log.info("engine is behind our cursor %d, wiped the reports", after)
                            continue
                        if r.status_code != 200:
                            status["last_error"] = f"gateway {r.status_code}"
                            time.sleep(0.3)
                            continue
                        evs = r.json()["events"]
                        if not evs:
                            continue
                        if apply_batch(conn, evs, after) is not None:
                            status["batches"] += 1
                            status["last_error"] = ""
        except Exception as e:  # keep copying whatever goes wrong
            status["leader"] = False
            status["last_error"] = str(e)[:200]
            log.info("copier: %s", e)
            time.sleep(1)


@app.on_event("startup")
def startup():
    global pool
    migrate()
    pool = ConnectionPool(DB, min_size=1, max_size=8, open=True)
    threading.Thread(target=copier, daemon=True).start()


def rows(sql, args=()):
    with pool.connection() as c:
        cur = c.execute(sql, args)
        cols = [d.name for d in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/history/stats")
def stats():
    r = rows("SELECT (SELECT eseq FROM cursor WHERE id=1) AS cursor, (SELECT count(*) FROM trades) AS trades, "
             "(SELECT count(*) FROM orders) AS orders, (SELECT count(*) FROM candles) AS candles, "
             "(SELECT count(*) FROM rejections) AS rejections")[0]
    return {**r, **{k: status[k] for k in ("leader", "batches", "last_error", "resets")}}


@app.get("/history/trades")
def trades(symbol: str = "MAY", limit: int = Query(50, le=500)):
    return rows("SELECT eseq, symbol, price, qty, buyer, seller, aggressor, at FROM trades "
                "WHERE symbol = %s ORDER BY eseq DESC LIMIT %s", (symbol.upper(), limit))


@app.get("/history/candles")
def candles(symbol: str = "MAY", minutes: int = Query(60, le=1440)):
    return rows("SELECT minute, open, high, low, close, volume, trades FROM candles "
                "WHERE symbol = %s AND minute > now() - make_interval(mins => %s) ORDER BY minute",
                (symbol.upper(), minutes))


@app.get("/history/orders")
def orders(account: str, limit: int = Query(30, le=200)):
    return rows("SELECT id, symbol, side, price, qty, filled, tif, status, reason, created, updated FROM orders "
                "WHERE account = %s ORDER BY id DESC LIMIT %s", (account, limit))


@app.get("/history/leaders")
def leaders(symbol: str = "MAY"):
    """Who traded the most of one symbol today, as buyer or seller."""
    return rows("SELECT account, sum(qty) AS qty, sum(qty * price) AS value FROM ("
                " SELECT buyer AS account, qty, price FROM trades WHERE symbol = %s"
                " UNION ALL SELECT seller, qty, price FROM trades WHERE symbol = %s) t "
                "GROUP BY account ORDER BY qty DESC LIMIT 10", (symbol.upper(), symbol.upper()))


@app.post("/admin/reset")
def reset():
    with pool.connection() as c:
        wipe(c)
    status["resets"] += 1
    return {"ok": True}

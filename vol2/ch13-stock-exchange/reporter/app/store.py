"""Turns the engine's event stream into tables people can query.

The engine keeps only recent events in memory and answers nothing about
history. This reporter copies every event into PostgreSQL: trades, the life
of each order, and one-minute candles. The cursor (last event number copied)
is updated in the same transaction as the rows, so a crash in the middle of a
batch either keeps all of it or none of it, and nothing is counted twice.
"""
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS cursor (id int PRIMARY KEY, eseq bigint NOT NULL);
INSERT INTO cursor VALUES (1, 0) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS trades (
  eseq bigint PRIMARY KEY, symbol text NOT NULL, price bigint NOT NULL, qty bigint NOT NULL,
  buyer text NOT NULL, seller text NOT NULL, buy_order bigint NOT NULL, sell_order bigint NOT NULL,
  aggressor text NOT NULL, at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS trades_symbol_at ON trades (symbol, at DESC);
CREATE TABLE IF NOT EXISTS orders (
  id bigint PRIMARY KEY, account text NOT NULL, symbol text NOT NULL, side text NOT NULL,
  price bigint NOT NULL, qty bigint NOT NULL, filled bigint NOT NULL DEFAULT 0, tif text NOT NULL,
  status text NOT NULL, reason text, client_id text, created timestamptz NOT NULL, updated timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS orders_account ON orders (account, id DESC);
CREATE TABLE IF NOT EXISTS candles (
  symbol text NOT NULL, minute timestamptz NOT NULL, open bigint NOT NULL, high bigint NOT NULL,
  low bigint NOT NULL, close bigint NOT NULL, volume bigint NOT NULL, trades int NOT NULL,
  PRIMARY KEY (symbol, minute));
CREATE TABLE IF NOT EXISTS rejections (
  eseq bigint PRIMARY KEY, account text, symbol text, reason text NOT NULL, at timestamptz NOT NULL);
"""


def ts(ns: int) -> datetime:
    return datetime.fromtimestamp(ns / 1e9, tz=timezone.utc)


def minute_of(ns: int) -> datetime:
    d = ts(ns)
    return d.replace(second=0, microsecond=0)


def candle_updates(events):
    """Fold trades into per-(symbol, minute) candles, in event order."""
    out = {}
    for e in events:
        if e["type"] != "trade":
            continue
        k = (e["symbol"], minute_of(e["ts"]))
        p, q = e["price"], e["qty"]
        c = out.get(k)
        if c is None:
            out[k] = {"open": p, "high": p, "low": p, "close": p, "volume": q, "trades": 1}
        else:
            c["high"], c["low"], c["close"] = max(c["high"], p), min(c["low"], p), p
            c["volume"] += q
            c["trades"] += 1
    return out


def apply_batch(conn, events, expect_after):
    """Write one batch. Returns the new cursor, or None if another writer moved it."""
    with conn.transaction():
        cur = conn.execute("SELECT eseq FROM cursor WHERE id = 1 FOR UPDATE").fetchone()[0]
        if cur != expect_after:
            return None
        trades, rej = [], []
        for e in events:
            t = e["type"]
            at = ts(e["ts"])
            if t == "trade":
                trades.append((e["eseq"], e["symbol"], e["price"], e["qty"], e["buyer"], e["seller"],
                               e["buy_order"], e["sell_order"], e["aggressor"], at))
                for oid in (e["buy_order"], e["sell_order"]):
                    conn.execute("UPDATE orders SET filled = filled + %s, status = 'partially_filled', updated = %s "
                                 "WHERE id = %s AND status IN ('open','partially_filled')", (e["qty"], at, oid))
            elif t == "accepted":
                conn.execute(
                    "INSERT INTO orders (id, account, symbol, side, price, qty, tif, status, client_id, created, updated) "
                    "VALUES (%s,%s,%s,%s,%s,%s,%s,'open',%s,%s,%s) ON CONFLICT (id) DO NOTHING",
                    (e["order_id"], e["account"], e["symbol"], e["side"], e["price"], e["qty"], e.get("tif", "gtc"),
                     e.get("client_id"), at, at))
            elif t == "filled":
                conn.execute("UPDATE orders SET status = 'filled', updated = %s WHERE id = %s", (at, e["order_id"]))
            elif t == "canceled":
                conn.execute("UPDATE orders SET status = 'canceled', reason = %s, updated = %s WHERE id = %s",
                             (e.get("reason"), at, e["order_id"]))
            elif t == "rejected":
                rej.append((e["eseq"], e.get("account"), e.get("symbol"), e.get("reason", ""), at))
        if trades:
            with conn.cursor() as c:
                c.executemany("INSERT INTO trades VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING", trades)
        if rej:
            with conn.cursor() as c:
                c.executemany("INSERT INTO rejections VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING", rej)
        for (sym, minute), c in candle_updates(events).items():
            conn.execute(
                "INSERT INTO candles VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (symbol, minute) DO UPDATE SET "
                "high = GREATEST(candles.high, EXCLUDED.high), low = LEAST(candles.low, EXCLUDED.low), "
                "close = EXCLUDED.close, volume = candles.volume + EXCLUDED.volume, trades = candles.trades + EXCLUDED.trades",
                (sym, minute, c["open"], c["high"], c["low"], c["close"], c["volume"], c["trades"]))
        new = events[-1]["eseq"]
        conn.execute("UPDATE cursor SET eseq = %s WHERE id = 1", (new,))
        return new


def wipe(conn):
    with conn.transaction():
        conn.execute("TRUNCATE trades, orders, candles, rejections")
        conn.execute("UPDATE cursor SET eseq = 0 WHERE id = 1")

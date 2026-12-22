"""Demo workload: a little shop that emits order events, and two groups that read them.

    python -m app.shop produce          orders -> topic "orders", keyed by customer
    python -m app.shop consume billing  one member of group "billing"
    python -m app.shop consume email    one member of group "email"

Every event carries the customer's own sequence number. The billing consumer
checks that each customer's numbers only go up (ordering per key) and records
each order once in PostgreSQL even if it is delivered twice (idempotent handling).
"""
import json
import os
import random
import signal
import socket
import sys
import time

from . import db
from .client import GroupConsumer, Producer

CONTROLLER = os.getenv("CONTROLLER_URL", "http://localhost:8000")
RATE = float(os.getenv("ORDERS_PER_SEC", "40"))
CUSTOMERS = int(os.getenv("CUSTOMERS", "300"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS shop_orders (
  order_id   text PRIMARY KEY,
  customer   text NOT NULL,
  seq        int NOT NULL,
  amount     int NOT NULL,
  partition  int NOT NULL,
  "offset"   bigint NOT NULL,
  deliveries int NOT NULL DEFAULT 1,   -- >1 means the event arrived again and was ignored
  billed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shop_last_seq (customer text PRIMARY KEY, seq int NOT NULL);
CREATE TABLE IF NOT EXISTS shop_counters (name text PRIMARY KEY, n bigint NOT NULL DEFAULT 0);
-- Messages that could not be read at all. Parking them here keeps one bad
-- message from blocking its whole partition forever.
CREATE TABLE IF NOT EXISTS shop_dead_letters (
  partition int, "offset" bigint, value text, error text, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partition, "offset")
);
CREATE OR REPLACE VIEW shop_stats AS SELECT
  (SELECT count(*) FROM shop_orders) AS billed,
  (SELECT coalesce(sum(deliveries - 1), 0) FROM shop_orders) AS duplicates_ignored,
  (SELECT coalesce(max(n), 0) FROM shop_counters WHERE name = 'out_of_order') AS out_of_order,
  (SELECT coalesce(max(n), 0) FROM shop_counters WHERE name = 'emails') AS emails,
  (SELECT coalesce(max(n), 0) FROM shop_counters WHERE name = 'produced') AS produced,
  (SELECT count(*) FROM shop_dead_letters) AS dead_letters;
"""

running = True


def stop(*_):
    global running
    running = False


def produce() -> None:
    p = Producer(CONTROLLER)
    seq: dict[str, int] = {}
    sent, t_last = 0, time.time()
    with db.pool.connection() as c:
        row = c.execute("SELECT n FROM shop_counters WHERE name = 'produced'").fetchone()
        n = row["n"] if row else 0
    while running:
        batch = []
        for _ in range(max(1, int(RATE / 10))):
            cust = f"kh{random.randrange(CUSTOMERS):04d}"
            seq[cust] = seq.get(cust, 0) + 1
            n += 1
            batch.append((cust, json.dumps({"order_id": f"o{os.getpid()}-{n}", "customer": cust,
                                            "seq": seq[cust], "amount": random.randint(20, 900) * 1000,
                                            "boot": BOOT})))
        try:
            p.send("orders", batch, acks="all")
            sent += len(batch)
        except Exception as e:
            print("produce failed, will keep going:", e, flush=True)
        if time.time() - t_last > 2:
            with db.pool.connection() as c:
                c.execute("""INSERT INTO shop_counters VALUES ('produced', %s)
                             ON CONFLICT (name) DO UPDATE SET n = shop_counters.n + %s""", (sent, sent))
            sent, t_last = 0, time.time()
        time.sleep(0.1)


BOOT = f"{socket.gethostname()}-{int(time.time())}"


def bill(partition: int, recs: list[dict]) -> None:
    with db.pool.connection() as c, c.transaction():
        for r in recs:
            try:
                o = json.loads(r["value"])
                if "order_id" not in o:
                    continue  # dashboard test messages
                o["customer"], o["seq"], o["amount"], o["boot"]
            except (ValueError, TypeError, KeyError) as e:
                c.execute("""INSERT INTO shop_dead_letters(partition, "offset", value, error) VALUES (%s,%s,%s,%s)
                             ON CONFLICT DO NOTHING""", (partition, r["offset"], r["value"][:500], repr(e)))
                continue
            cust = f"{o['customer']}@{o['boot']}"  # sequences restart when the producer restarts
            row = c.execute("""INSERT INTO shop_orders(order_id, customer, seq, amount, partition, "offset")
                               VALUES (%s,%s,%s,%s,%s,%s)
                               ON CONFLICT (order_id) DO UPDATE SET deliveries = shop_orders.deliveries + 1
                               RETURNING deliveries""",
                            (o["order_id"], cust, o["seq"], o["amount"], partition, r["offset"])).fetchone()
            if row["deliveries"] > 1:
                continue
            last = c.execute("SELECT seq FROM shop_last_seq WHERE customer=%s", (cust,)).fetchone()
            if last and o["seq"] <= last["seq"]:
                c.execute("""INSERT INTO shop_counters VALUES ('out_of_order', 1)
                             ON CONFLICT (name) DO UPDATE SET n = shop_counters.n + 1""")
            c.execute("""INSERT INTO shop_last_seq VALUES (%s,%s)
                         ON CONFLICT (customer) DO UPDATE SET seq = GREATEST(shop_last_seq.seq, EXCLUDED.seq)""",
                      (cust, o["seq"]))


def email(_partition: int, recs: list[dict]) -> None:
    # Pretend to send a receipt; only counts them.
    n = sum(1 for r in recs if "order_id" in r["value"])
    with db.pool.connection() as c:
        c.execute("""INSERT INTO shop_counters VALUES ('emails', %s)
                     ON CONFLICT (name) DO UPDATE SET n = shop_counters.n + %s""", (n, n))


def consume(group: str) -> None:
    member = f"{group}-{socket.gethostname()}-{os.getpid()}"
    handler = bill if group == "billing" else email
    gc = GroupConsumer(CONTROLLER, group, "orders", member, handler)
    print(f"{member} joining", flush=True)
    last_gen = -1
    while running:
        try:
            gc.poll_once()
            if gc.generation != last_gen:
                print(f"{member}: generation {gc.generation}, partitions {sorted(gc.positions)}", flush=True)
                last_gen = gc.generation
        except Exception as e:
            print("poll:", e, flush=True)
            time.sleep(1)
    gc.leave()


def main() -> None:
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    db.pool.open(wait=True, timeout=60)
    while True:
        try:
            with db.pool.connection() as c:
                c.execute("SELECT pg_advisory_lock(4243)")
                c.execute(SCHEMA)
                c.execute("SELECT pg_advisory_unlock(4243)")
            break
        except Exception as e:
            print("waiting for database:", e, flush=True)
            time.sleep(2)
    if sys.argv[1] == "produce":
        produce()
    else:
        consume(sys.argv[2])


if __name__ == "__main__":
    main()

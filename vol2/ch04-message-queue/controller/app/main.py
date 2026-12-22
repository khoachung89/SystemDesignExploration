"""Controller: the cluster's single source of truth.

- Brokers send a heartbeat every second and get the current assignments back.
- If a broker misses heartbeats for BROKER_TIMEOUT_S, its partitions get a new
  leader picked from the in-sync replicas, with a higher epoch.
- It also coordinates consumer groups (who reads which partition) and keeps
  their committed offsets.
"""
import logging
import os
import threading
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import db
from .client import Producer

log = logging.getLogger("controller")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

BROKER_TIMEOUT_S = float(os.getenv("BROKER_TIMEOUT_S", "6"))
MEMBER_TIMEOUT_S = float(os.getenv("MEMBER_TIMEOUT_S", "10"))
UNCLEAN = os.getenv("UNCLEAN_ELECTION", "0") == "1"
DEFAULT_TOPICS = os.getenv("DEFAULT_TOPICS", "orders:6:3")  # name:partitions:replication,...
SELF_URL = os.getenv("SELF_URL", "http://localhost:8000")


@asynccontextmanager
async def lifespan(_):
    db.init()
    threading.Thread(target=watchdog, daemon=True).start()
    threading.Thread(target=create_default_topics, daemon=True).start()
    yield


app = FastAPI(title="Mạch Tin controller", lifespan=lifespan)


@app.get("/healthz")
def healthz():
    return {"ok": True}


# ---------------------------------------------------------------- brokers

def metadata(c) -> dict:
    brokers = c.execute("SELECT id, url, alive FROM brokers ORDER BY id").fetchall()
    parts = c.execute("SELECT topic, partition, replicas, leader, isr, epoch FROM partitions ORDER BY topic, partition").fetchall()
    return {"brokers": brokers, "partitions": parts}


@app.get("/v1/metadata")
def get_metadata():
    with db.pool.connection() as c:
        return metadata(c)


class Heartbeat(BaseModel):
    id: int
    url: str
    produced: int = 0
    fetched: int = 0
    partitions: list[dict] = []


@app.post("/internal/heartbeat")
def heartbeat(h: Heartbeat):
    with db.pool.connection() as c, c.transaction():
        was = c.execute("SELECT alive FROM brokers WHERE id = %s", (h.id,)).fetchone()
        c.execute(
            """INSERT INTO brokers(id, url, last_seen, alive, stats) VALUES (%s, %s, now(), true, %s)
               ON CONFLICT (id) DO UPDATE SET url = EXCLUDED.url, last_seen = now(), alive = true, stats = EXCLUDED.stats""",
            (h.id, h.url, db.Jsonb({"produced": h.produced, "fetched": h.fetched})),
        )
        for p in h.partitions:
            c.execute(
                """INSERT INTO replica_state VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (broker, topic, partition) DO UPDATE SET role=EXCLUDED.role, leo=EXCLUDED.leo,
                   hw=EXCLUDED.hw, start_off=EXCLUDED.start_off, bytes=EXCLUDED.bytes, segments=EXCLUDED.segments""",
                (h.id, p["topic"], p["partition"], p["role"], p["leo"], p["hw"], p["start"], p["bytes"], p["segments"]),
            )
        if was is None or not was["alive"]:
            db.event(c, f"Broker {h.id} {'joined' if was is None else 'is back'}")
            # Partitions that went offline because every in-sync copy was down can
            # come back as soon as one of those copies returns.
            for p in c.execute("SELECT topic, partition, isr FROM partitions WHERE leader = -1 AND %s = ANY(isr)", (h.id,)).fetchall():
                c.execute("UPDATE partitions SET leader = %s, isr = ARRAY[%s], epoch = epoch + 1 WHERE topic=%s AND partition=%s",
                          (h.id, h.id, p["topic"], p["partition"]))
                db.event(c, f"{p['topic']}-{p['partition']} back online, leader {h.id}")
        return metadata(c)


class ISRChange(BaseModel):
    topic: str
    partition: int
    isr: list[int]
    epoch: int
    leader: int


@app.post("/internal/isr")
def isr_change(x: ISRChange):
    with db.pool.connection() as c, c.transaction():
        n = c.execute(
            "UPDATE partitions SET isr = %s WHERE topic=%s AND partition=%s AND epoch=%s AND leader=%s",
            (x.isr, x.topic, x.partition, x.epoch, x.leader),
        ).rowcount
        if n == 0:
            raise HTTPException(409, "stale epoch or not leader")  # a deposed leader is ignored
        db.event(c, f"{x.topic}-{x.partition} ISR {x.isr}")
    return {"ok": True}


def watchdog() -> None:
    """Every second: mark silent brokers dead and move leadership off them.
    Only the instance holding the advisory lock does this."""
    while True:
        try:
            with db.pool.connection() as lock:
                while not lock.execute("SELECT pg_try_advisory_lock(777) AS ok").fetchone()["ok"]:
                    time.sleep(2)
                log.info("watchdog: I am the active controller")
                while True:
                    check_brokers()
                    expire_members()
                    time.sleep(1)
        except Exception as e:  # database restart etc.
            log.warning("watchdog: %s", e)
            time.sleep(2)


def check_brokers() -> None:
    with db.pool.connection() as c, c.transaction():
        dead = c.execute(
            "UPDATE brokers SET alive = false WHERE alive AND last_seen < now() - make_interval(secs => %s) RETURNING id",
            (BROKER_TIMEOUT_S,),
        ).fetchall()
        for d in dead:
            bid = d["id"]
            db.event(c, f"Broker {bid} missed heartbeats, marked dead")
            alive = {r["id"] for r in c.execute("SELECT id FROM brokers WHERE alive").fetchall()}
            for p in c.execute("SELECT * FROM partitions WHERE leader = %s", (bid,)).fetchall():
                isr = [r for r in p["isr"] if r != bid]
                cand = [r for r in isr if r in alive]
                name = f"{p['topic']}-{p['partition']}"
                if cand:
                    c.execute("UPDATE partitions SET leader=%s, isr=%s, epoch=epoch+1 WHERE topic=%s AND partition=%s",
                              (cand[0], isr, p["topic"], p["partition"]))
                    db.event(c, f"{name}: new leader {cand[0]} (epoch {p['epoch'] + 1})")
                elif UNCLEAN:
                    other = [r for r in p["replicas"] if r in alive]
                    if other:
                        c.execute("UPDATE partitions SET leader=%s, isr=%s, epoch=epoch+1 WHERE topic=%s AND partition=%s",
                                  (other[0], [other[0]], p["topic"], p["partition"]))
                        db.event(c, f"{name}: UNCLEAN leader {other[0]}, may lose data")
                        continue
                    c.execute("UPDATE partitions SET leader=-1, epoch=epoch+1 WHERE topic=%s AND partition=%s", (p["topic"], p["partition"]))
                else:
                    # Keep the ISR as it was: one of those copies must come back.
                    c.execute("UPDATE partitions SET leader=-1, epoch=epoch+1 WHERE topic=%s AND partition=%s", (p["topic"], p["partition"]))
                    db.event(c, f"{name}: OFFLINE, no in-sync copy alive")
            # Followers on the dead broker leave the ISR at once; its leaders would only notice later.
            c.execute("UPDATE partitions SET isr = array_remove(isr, %s) WHERE %s = ANY(isr) AND leader <> -1 AND cardinality(isr) > 1",
                      (bid, bid))


# ---------------------------------------------------------------- topics

class NewTopic(BaseModel):
    name: str = Field(pattern=r"^[a-z][a-z0-9_.-]{0,40}$")
    partitions: int = Field(ge=1, le=64)
    replication: int = Field(ge=1, le=5)


def create_topic(t: NewTopic) -> dict:
    with db.pool.connection() as c, c.transaction():
        alive = [r["id"] for r in c.execute("SELECT id FROM brokers WHERE alive ORDER BY id").fetchall()]
        if len(alive) < t.replication:
            raise HTTPException(409, f"need {t.replication} live brokers, have {len(alive)}")
        if c.execute("SELECT 1 FROM topics WHERE name=%s", (t.name,)).fetchone():
            raise HTTPException(409, "topic exists")
        c.execute("INSERT INTO topics VALUES (%s,%s,%s)", (t.name, t.partitions, t.replication))
        for p in range(t.partitions):
            # Rotate the starting broker so leaders spread evenly.
            reps = [alive[(p + i) % len(alive)] for i in range(t.replication)]
            c.execute("INSERT INTO partitions(topic, partition, replicas, leader, isr) VALUES (%s,%s,%s,%s,%s)",
                      (t.name, p, reps, reps[0], reps))
        db.event(c, f"Topic {t.name} created: {t.partitions} partitions × {t.replication} copies")
        return {"name": t.name, "partitions": t.partitions, "replication": t.replication}


@app.post("/api/topics", status_code=201)
def post_topic(t: NewTopic):
    return create_topic(t)


def create_default_topics() -> None:
    for spec in filter(None, DEFAULT_TOPICS.split(",")):
        name, parts, rf = spec.split(":")
        while True:
            try:
                create_topic(NewTopic(name=name, partitions=int(parts), replication=int(rf)))
                break
            except HTTPException as e:
                if e.detail == "topic exists":
                    break
                time.sleep(2)  # wait for brokers to register
            except Exception as e:
                log.warning("default topic %s: %s", name, e)
                time.sleep(2)


# ---------------------------------------------------------------- consumer groups

class Join(BaseModel):
    member: str = Field(min_length=1, max_length=80)
    topic: str


def lock_group(c, grp: str) -> None:
    """Serialise all membership changes of one group. Without this, two members
    joining at the same moment each miss the other's uncommitted row and each
    writes a member list with only itself in it."""
    c.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (grp,))


def rebalance(c, grp: str, topic: str) -> dict:
    """Range assignment: members sorted by name, partitions split in order.
    Call inside a transaction that holds lock_group(grp)."""
    members = [r["member"] for r in c.execute(
        "SELECT member FROM group_members WHERE grp=%s AND last_seen > now() - make_interval(secs => %s) ORDER BY member",
        (grp, MEMBER_TIMEOUT_S)).fetchall()]
    g = c.execute("SELECT * FROM groups WHERE grp=%s FOR UPDATE", (grp,)).fetchone()
    if g is None:
        c.execute("INSERT INTO groups(grp, topic) VALUES (%s,%s)", (grp, topic))
        g = {"generation": 0, "members": []}
    if members != list(g["members"]):
        g = c.execute("UPDATE groups SET generation = generation + 1, members = %s WHERE grp=%s RETURNING *",
                      (members, grp)).fetchone()
        db.event(c, f"Group {grp}: generation {g['generation']}, members {members}")
    return g


def assignment(c, g: dict, topic: str, member: str) -> list[int]:
    n = c.execute("SELECT partitions FROM topics WHERE name=%s", (topic,)).fetchone()
    if not n or member not in g["members"]:
        return []
    i, m = g["members"].index(member), len(g["members"])
    per, extra = divmod(n["partitions"], m)
    start = i * per + min(i, extra)
    return list(range(start, start + per + (1 if i < extra else 0)))


@app.post("/v1/groups/{grp}/join")
def join(grp: str, j: Join):
    with db.pool.connection() as c, c.transaction():
        lock_group(c, grp)
        c.execute("""INSERT INTO group_members(grp, topic, member) VALUES (%s,%s,%s)
                     ON CONFLICT (grp, member) DO UPDATE SET last_seen = now()""", (grp, j.topic, j.member))
        g = rebalance(c, grp, j.topic)
        mine = assignment(c, g, j.topic, j.member)
        offs = {r["partition"]: r["committed"] for r in c.execute(
            "SELECT partition, committed FROM offsets WHERE grp=%s AND topic=%s", (grp, j.topic)).fetchall()}
        return {"generation": g["generation"], "members": g["members"], "partitions": mine,
                "offsets": {p: offs.get(p, 0) for p in mine}}


@app.post("/v1/groups/{grp}/leave")
def leave(grp: str, j: Join):
    with db.pool.connection() as c, c.transaction():
        lock_group(c, grp)
        c.execute("DELETE FROM group_members WHERE grp=%s AND member=%s", (grp, j.member))
        rebalance(c, grp, j.topic)
    return {"ok": True}


def expire_members() -> None:
    with db.pool.connection() as c, c.transaction():
        gone = c.execute("""DELETE FROM group_members WHERE last_seen < now() - make_interval(secs => %s)
                            RETURNING grp, topic, member""", (MEMBER_TIMEOUT_S,)).fetchall()
        for g in sorted({(r["grp"], r["topic"]) for r in gone}):
            lock_group(c, g[0])
            rebalance(c, *g)


class Commit(BaseModel):
    member: str
    generation: int
    topic: str
    offsets: dict[int, int]


@app.post("/v1/groups/{grp}/commit")
def commit(grp: str, x: Commit):
    with db.pool.connection() as c, c.transaction():
        g = c.execute("SELECT * FROM groups WHERE grp=%s FOR SHARE", (grp,)).fetchone()
        if not g or g["generation"] != x.generation:
            # A member that missed a rebalance must not overwrite the new owner's progress.
            raise HTTPException(409, "stale generation, rejoin")
        mine = set(assignment(c, g, x.topic, x.member))
        for p, off in x.offsets.items():
            if p not in mine:
                raise HTTPException(409, f"partition {p} is not yours")
            c.execute("""INSERT INTO offsets VALUES (%s,%s,%s,%s, now())
                         ON CONFLICT (grp, topic, partition) DO UPDATE SET committed = EXCLUDED.committed, updated_at = now()""",
                      (grp, x.topic, p, off))
    return {"ok": True}


# ---------------------------------------------------------------- dashboard helpers

@app.get("/api/overview")
def overview():
    with db.pool.connection() as c:
        brokers = c.execute("""SELECT id, url, alive, stats, extract(epoch from now() - last_seen) AS silent_s
                               FROM brokers ORDER BY id""").fetchall()
        parts = c.execute("SELECT * FROM partitions ORDER BY topic, partition").fetchall()
        states = c.execute("SELECT * FROM replica_state").fetchall()
        by = {(s["topic"], s["partition"], s["broker"]): s for s in states}
        for p in parts:
            p["copies"] = [by.get((p["topic"], p["partition"], b)) | {"broker": b} if by.get((p["topic"], p["partition"], b))
                           else {"broker": b} for b in p["replicas"]]
            lead = by.get((p["topic"], p["partition"], p["leader"]))
            p["hw"] = lead["hw"] if lead else None
        groups = c.execute("SELECT * FROM groups ORDER BY grp").fetchall()
        hw = {(p["topic"], p["partition"]): p["hw"] or 0 for p in parts}
        for g in groups:
            offs = c.execute("SELECT partition, committed FROM offsets WHERE grp=%s ORDER BY partition", (g["grp"],)).fetchall()
            g["lag"] = {o["partition"]: max(0, hw.get((g["topic"], o["partition"]), 0) - o["committed"]) for o in offs}
            g["committed"] = {o["partition"]: o["committed"] for o in offs}
        events = c.execute("SELECT at, text FROM events ORDER BY id DESC LIMIT 25").fetchall()
        shop = None
        try:
            shop = c.execute("SELECT * FROM shop_stats").fetchone()
        except Exception:
            pass
        return {"brokers": brokers, "partitions": parts, "groups": groups, "events": events, "shop": shop}


@app.post("/api/brokers/{bid}/{action}")
def broker_action(bid: int, action: str):
    if action not in ("pause", "resume"):
        raise HTTPException(404)
    with db.pool.connection() as c:
        b = c.execute("SELECT url FROM brokers WHERE id=%s", (bid,)).fetchone()
    if not b:
        raise HTTPException(404, "unknown broker")
    try:
        httpx.post(f"{b['url']}/admin/{action}", timeout=3).raise_for_status()
    except httpx.HTTPError as e:
        raise HTTPException(502, str(e))
    with db.pool.connection() as c:
        db.event(c, f"Broker {bid} {action}d from the dashboard")
    return {"ok": True}


class Burst(BaseModel):
    topic: str = "orders"
    count: int = Field(default=200, ge=1, le=5000)
    acks: str = Field(default="all", pattern="^(0|1|all)$")
    batch: int = Field(default=1, ge=1, le=500)


@app.post("/api/produce")
def produce(b: Burst):
    """Sends `count` test messages and reports latency, for comparing acks settings."""
    p = Producer(SELF_URL)
    lat, failed = [], 0
    t0 = time.perf_counter()
    for i in range(0, b.count, b.batch):
        recs = [(f"demo-{(i + k) % 50}", f'{{"demo":{i + k}}}') for k in range(min(b.batch, b.count - i))]
        s = time.perf_counter()
        try:
            p.send(b.topic, recs, acks=b.acks)
            lat.append((time.perf_counter() - s) * 1000)
        except Exception:
            failed += len(recs)
    total = time.perf_counter() - t0
    lat.sort()
    pick = lambda q: round(lat[min(len(lat) - 1, int(q * len(lat)))], 2) if lat else None
    return {"sent": b.count - failed, "failed": failed, "acks": b.acks, "batch": b.batch,
            "per_sec": round((b.count - failed) / total), "p50_ms": pick(0.5), "p99_ms": pick(0.99), "retries": p.retries}

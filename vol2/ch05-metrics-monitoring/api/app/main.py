"""Nhịp Đo API: target registry, alert rules, silences, notification inbox,
and one overview endpoint for the dashboard. Queries go straight from the
dashboard to the TSDB through nginx; this service never proxies samples."""
import logging
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import httpx
import redis
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import alerting, db

logging.basicConfig(level=logging.INFO, format="%(asctime)s api %(message)s")
TSDB_URL = os.getenv("TSDB_URL", "http://localhost:9300")
FLEET_URL = os.getenv("FLEET_URL", "http://localhost:9399")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
STREAM = os.getenv("STREAM", "samples")


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init()
    alerting.seed_rules()
    if os.getenv("RUN_EVALUATOR", "1") == "1":
        alerting.start()
    yield


app = FastAPI(title="Nhịp Đo API", lifespan=lifespan)
rds = redis.Redis.from_url(REDIS_URL, socket_timeout=2)
http = httpx.Client(timeout=5)


@app.get("/healthz")
def healthz():
    return {"ok": True}


class Target(BaseModel):
    job: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,40}$")
    instance: str = Field(min_length=1, max_length=80)
    url: str = Field(pattern=r"^https?://[^\s]{3,200}$")


@app.post("/api/targets/register", status_code=204)
def register(t: Target):
    with db.pool.connection() as c:
        c.execute("""INSERT INTO targets(url, job, instance) VALUES (%s,%s,%s)
                     ON CONFLICT (url) DO UPDATE SET job=EXCLUDED.job, instance=EXCLUDED.instance, last_seen=now()""",
                  (t.url, t.job, t.instance))


@app.get("/api/targets")
def targets():
    with db.pool.connection() as c:
        return c.execute("SELECT url, job, instance, last_seen FROM targets ORDER BY job, instance").fetchall()


class Rule(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    expr: str = Field(min_length=1, max_length=1000)
    op: str = Field(pattern=r"^[<>]$")
    threshold: float
    for_s: int = Field(ge=0, le=86400)
    severity: str = Field(pattern=r"^(page|ticket|info)$")
    summary: str = Field(default="", max_length=300)
    enabled: bool = True


def check_expr(expr: str) -> None:
    r = http.get(f"{TSDB_URL}/api/query", params={"query": expr})
    if r.status_code != 200:
        raise HTTPException(422, f"query: {r.json().get('error', r.text)}")


@app.get("/api/rules")
def list_rules():
    with db.pool.connection() as c:
        rules = c.execute("SELECT * FROM rules ORDER BY id").fetchall()
        counts = c.execute("""SELECT rule_id, state, count(*) AS n FROM alert_state GROUP BY 1, 2""").fetchall()
    for r in rules:
        r["pending"] = sum(x["n"] for x in counts if x["rule_id"] == r["id"] and x["state"] == "pending")
        r["firing"] = sum(x["n"] for x in counts if x["rule_id"] == r["id"] and x["state"] == "firing")
    return rules


@app.post("/api/rules", status_code=201)
def create_rule(rule: Rule):
    check_expr(rule.expr)
    with db.pool.connection() as c:
        try:
            return c.execute("""INSERT INTO rules(name, expr, op, threshold, for_s, severity, summary, enabled)
                                VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                             (rule.name, rule.expr, rule.op, rule.threshold, rule.for_s, rule.severity,
                              rule.summary, rule.enabled)).fetchone()
        except Exception as e:
            if "unique" in str(e).lower():
                raise HTTPException(409, "a rule with this name exists")
            raise


@app.put("/api/rules/{rid}")
def update_rule(rid: int, rule: Rule):
    check_expr(rule.expr)
    with db.pool.connection() as c, c.transaction():
        row = c.execute("""UPDATE rules SET name=%s, expr=%s, op=%s, threshold=%s, for_s=%s, severity=%s,
                             summary=%s, enabled=%s WHERE id=%s RETURNING *""",
                        (rule.name, rule.expr, rule.op, rule.threshold, rule.for_s, rule.severity,
                         rule.summary, rule.enabled, rid)).fetchone()
        if not row:
            raise HTTPException(404)
        c.execute("DELETE FROM alert_state WHERE rule_id=%s", (rid,))  # start clean with the new definition
        return row


@app.delete("/api/rules/{rid}", status_code=204)
def delete_rule(rid: int):
    with db.pool.connection() as c:
        c.execute("DELETE FROM rules WHERE id=%s", (rid,))


@app.get("/api/alerts")
def alerts():
    with db.pool.connection() as c:
        return c.execute("""SELECT a.*, r.name AS rule, r.severity, r.summary FROM alert_state a
                            JOIN rules r ON r.id = a.rule_id ORDER BY a.state DESC, a.active_since""").fetchall()


class Silence(BaseModel):
    matchers: dict[str, str] = Field(min_length=1)
    minutes: int = Field(ge=1, le=7 * 24 * 60)
    comment: str = Field(default="", max_length=200)


@app.get("/api/silences")
def silences():
    with db.pool.connection() as c:
        return c.execute("SELECT * FROM silences WHERE ends_at > now() ORDER BY ends_at").fetchall()


@app.post("/api/silences", status_code=201)
def add_silence(s: Silence):
    for k in s.matchers:
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", k):
            raise HTTPException(422, f"bad label name {k!r}")
    with db.pool.connection() as c:
        return c.execute("INSERT INTO silences(matchers, comment, ends_at) VALUES (%s,%s,%s) RETURNING *",
                         (db.Jsonb(s.matchers), s.comment,
                          datetime.now(timezone.utc) + timedelta(minutes=s.minutes))).fetchone()


@app.delete("/api/silences/{sid}", status_code=204)
def end_silence(sid: int):
    with db.pool.connection() as c:
        c.execute("UPDATE silences SET ends_at=now() WHERE id=%s", (sid,))


@app.get("/api/notifications")
def notifications(limit: int = 50):
    with db.pool.connection() as c:
        return c.execute("SELECT * FROM notifications ORDER BY id DESC LIMIT %s", (min(limit, 500),)).fetchall()


def queue_stats() -> dict:
    try:
        out = {"length": rds.xlen(STREAM), "lag": None, "pending": None, "consumers": 0}
        for g in rds.xinfo_groups(STREAM):
            out["lag"] = g.get("lag")
            out["pending"] = g.get("pending")
            out["consumers"] = g.get("consumers")
        return out
    except Exception as e:
        return {"error": str(e)}


@app.get("/api/overview")
def overview():
    try:
        tsdb = http.get(f"{TSDB_URL}/api/stats").json()
    except Exception as e:
        tsdb = {"error": str(e)}
    try:
        up = {(x["metric"].get("job"), x["metric"].get("instance")): x["value"] for x in
              http.get(f"{TSDB_URL}/api/query", params={"query": "up"}).json()["result"]}
    except Exception:
        up = {}
    tl = targets()
    for t in tl:
        t["up"] = up.get((t["job"], t["instance"]))
    with db.pool.connection() as c:
        suppressed = c.execute("SELECT coalesce(sum(count),0) AS n FROM suppressed").fetchone()["n"]
        sent = c.execute("SELECT count(*) AS n FROM notifications").fetchone()["n"]
    return {"targets": tl, "rules": list_rules(), "alerts": alerts(), "silences": silences(),
            "notifications": notifications(25), "queue": queue_stats(), "tsdb": tsdb,
            "suppressed": suppressed, "notifications_total": sent, "fleet": fleet()}


def fleet():
    try:
        return http.get(f"{FLEET_URL}/instances").json()
    except Exception:
        return []


class Chaos(BaseModel):
    instance: str = Field(max_length=80)
    mode: str = Field(pattern=r"^(normal|slow|errors|down|leak)$")


@app.post("/api/chaos", status_code=204)
def chaos(ch: Chaos):
    r = http.post(f"{FLEET_URL}/chaos", json={"Instance": ch.instance, "Mode": ch.mode})
    if r.status_code >= 300:
        raise HTTPException(r.status_code, r.text)

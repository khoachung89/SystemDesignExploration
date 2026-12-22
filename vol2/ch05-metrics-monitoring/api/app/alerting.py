"""Alert evaluation: run each rule's query, compare with its threshold, and
move every label set through inactive -> pending -> firing -> resolved.
Notifications are grouped per rule and channel, silenced by matchers, and
repeated only every REPEAT_S while a problem lasts."""
import hashlib
import json
import logging
import os
import re
import threading
import time
from datetime import datetime, timezone

import httpx

from . import db

TSDB_URL = os.getenv("TSDB_URL", "http://localhost:9300")
EVAL_S = float(os.getenv("EVAL_INTERVAL_S", "10"))
REPEAT_S = int(os.getenv("REPEAT_INTERVAL_S", "600"))
BLIND_S = int(os.getenv("BLIND_AFTER_S", "60"))

# Which channel each severity goes to. A real setup would send to a pager,
# a chat room and an email digest; here every channel is an inbox you can read.
ROUTES = {"page": "pager", "ticket": "chat", "info": "email-digest"}

DEFAULT_RULES = [
    ("Mất kết nối tới instance", "up", "<", 1, 30, "page",
     "{{instance}} ({{job}}) không trả lời khi thu thập số liệu"),
    ("Tỉ lệ lỗi 5xx cao",
     'sum by (job) (rate(http_requests_total{status=~"5.."}[1m])) / sum by (job) (rate(http_requests_total[1m]))',
     ">", 0.05, 60, "page", "{{job}}: {{value_pct}} request trả về lỗi 5xx"),
    ("Độ trễ p95 cao",
     "histogram_quantile(0.95, sum by (job, le) (rate(http_request_duration_seconds_bucket[1m])))",
     ">", 0.5, 60, "ticket", "{{job}}: 95% request nhanh hơn {{value}} giây"),
    ("Bộ nhớ tăng bất thường", "process_memory_bytes / 1048576", ">", 450, 30, "ticket",
     "{{instance}} dùng {{value}} MB bộ nhớ"),
    ("CPU cao kéo dài", "avg by (job) (process_cpu_ratio)", ">", 0.85, 120, "info",
     "{{job}}: CPU trung bình {{value_pct}}"),
]


def seed_rules() -> None:
    with db.pool.connection() as c:
        if c.execute("SELECT count(*) AS n FROM rules").fetchone()["n"]:
            return
        for name, expr, op, th, for_s, sev, summary in DEFAULT_RULES:
            c.execute("""INSERT INTO rules(name, expr, op, threshold, for_s, severity, summary)
                         VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (name) DO NOTHING""",
                      (name, expr, op, th, for_s, sev, summary))


def fingerprint(labels: dict) -> str:
    return hashlib.sha1(json.dumps(labels, sort_keys=True).encode()).hexdigest()[:16]


def render(summary: str, labels: dict, value: float) -> str:
    def sub(m: re.Match) -> str:
        k = m.group(1)
        if k == "value":
            return f"{value:.3g}"
        if k == "value_pct":
            return f"{value * 100:.1f}%"
        return labels.get(k, "?")
    return re.sub(r"\{\{\s*(\w+)\s*\}\}", sub, summary)


def silenced_by(labels: dict, silences: list[dict]) -> dict | None:
    for s in silences:
        if all(labels.get(k) == v for k, v in s["matchers"].items()):
            return s
    return None


def step(rule: dict, active: dict[str, tuple[dict, float]], current: dict[str, dict], now: datetime):
    """Pure state machine for one rule, kept free of I/O so it can be tested.

    active:  fingerprint -> (labels, value) for label sets over the threshold now
    current: fingerprint -> stored alert_state row
    Returns (upserts, deletes, newly_firing, resolved)."""
    upserts, deletes, firing_now, resolved = [], [], [], []
    for fp, (labels, value) in active.items():
        row = current.get(fp)
        if row is None:
            row = {"fingerprint": fp, "labels": labels, "state": "pending", "active_since": now,
                   "firing_since": None, "last_notified": None}
        row = {**row, "labels": labels, "value": value}
        if row["state"] == "pending" and (now - row["active_since"]).total_seconds() >= rule["for_s"]:
            row["state"] = "firing"
            row["firing_since"] = now
            firing_now.append(row)
        upserts.append(row)
    for fp, row in current.items():
        if fp not in active:
            deletes.append(fp)
            if row["state"] == "firing":
                resolved.append(row)
    return upserts, deletes, firing_now, resolved


class Evaluator:
    def __init__(self) -> None:
        self.http = httpx.Client(timeout=5)
        self.blind_since: float | None = None
        self.blind_notified = False

    def query(self, expr: str) -> list[dict]:
        r = self.http.get(f"{TSDB_URL}/api/query", params={"query": expr})
        body = r.json()
        if r.status_code != 200:
            raise RuntimeError(body.get("error", r.text))
        return body["result"]

    def run_once(self) -> None:
        now = datetime.now(timezone.utc)
        with db.pool.connection() as c:
            rules = c.execute("SELECT * FROM rules WHERE enabled ORDER BY id").fetchall()
            silences = c.execute("SELECT * FROM silences WHERE starts_at <= now() AND ends_at > now()").fetchall()
        failures = 0
        for rule in rules:
            t0 = time.perf_counter()
            try:
                result = self.query(rule["expr"])
                err = None
            except Exception as e:
                result, err = None, str(e)[:300]
                failures += 1
            ms = (time.perf_counter() - t0) * 1000
            with db.pool.connection() as c, c.transaction():
                c.execute("UPDATE rules SET last_eval=now(), last_error=%s, eval_ms=%s WHERE id=%s",
                          (err, ms, rule["id"]))
                if result is None:
                    continue  # keep the current state: no data is not "all clear"
                active = {}
                for item in result:
                    v = item["value"]
                    over = v > rule["threshold"] if rule["op"] == ">" else v < rule["threshold"]
                    if over:
                        labels = {k: v2 for k, v2 in item["metric"].items() if k != "__name__"}
                        active[fingerprint(labels)] = (labels, v)
                current = {r["fingerprint"]: r for r in
                           c.execute("SELECT * FROM alert_state WHERE rule_id=%s", (rule["id"],)).fetchall()}
                upserts, deletes, firing_now, resolved = step(rule, active, current, now)
                for row in upserts:
                    c.execute("""INSERT INTO alert_state(rule_id, fingerprint, labels, state, value, active_since, firing_since, last_notified)
                                 VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                                 ON CONFLICT (rule_id, fingerprint) DO UPDATE SET labels=EXCLUDED.labels, state=EXCLUDED.state,
                                   value=EXCLUDED.value, firing_since=EXCLUDED.firing_since""",
                              (rule["id"], row["fingerprint"], db.Jsonb(row["labels"]), row["state"], row["value"],
                               row["active_since"], row["firing_since"], row.get("last_notified")))
                for fp in deletes:
                    c.execute("DELETE FROM alert_state WHERE rule_id=%s AND fingerprint=%s", (rule["id"], fp))
                # Still firing and last told long ago: remind.
                repeat = [r for r in upserts if r["state"] == "firing" and r not in firing_now and r.get("last_notified")
                          and (now - r["last_notified"]).total_seconds() >= REPEAT_S]
                self.notify(c, rule, "firing", firing_now, silences, now)
                self.notify(c, rule, "repeat", repeat, silences, now)
                # Only tell people a problem ended if they were told it started.
                self.notify(c, rule, "resolved", [r for r in resolved if r.get("last_notified")], silences, now)
        self.watch_self(failures, len(rules))

    def notify(self, c, rule: dict, status: str, rows: list[dict], silences: list[dict], now: datetime) -> None:
        if not rows:
            return
        send, muted = [], 0
        for r in rows:
            if status != "resolved" and silenced_by(r["labels"], silences):
                muted += 1
                continue
            send.append(r)
        if muted:
            c.execute("INSERT INTO suppressed(rule, why, count) VALUES (%s,'silence',%s)", (rule["name"], muted))
        if not send:
            return
        # One message per rule per evaluation, however many label sets changed:
        # ten instances going down at once is one page, not ten.
        lines = [render(rule["summary"], r["labels"], r["value"]) for r in send]
        head = {"firing": "ĐANG LỖI", "repeat": "VẪN ĐANG LỖI", "resolved": "ĐÃ ỔN"}[status]
        # A resolved message repeats the last value seen while it was bad, so say so:
        # otherwise "payments-1 dùng 877 MB" reads like the current value.
        lead = ": đã hết vượt ngưỡng. Lúc lỗi: " if status == "resolved" else ": "
        text = f"[{head}] {rule['name']}" + (f" ({len(send)})" if len(send) > 1 else "") + lead + "; ".join(lines)
        c.execute("""INSERT INTO notifications(channel, rule, status, count, text, alerts)
                     VALUES (%s,%s,%s,%s,%s,%s)""",
                  (ROUTES[rule["severity"]], rule["name"], status, len(send), text,
                   db.Jsonb([{"labels": r["labels"], "value": r["value"]} for r in send])))
        if status != "resolved":
            for r in send:
                c.execute("UPDATE alert_state SET last_notified=%s WHERE rule_id=%s AND fingerprint=%s",
                          (now, rule["id"], r["fingerprint"]))
        logging.info("notify %s: %s", ROUTES[rule["severity"]], text)

    def watch_self(self, failures: int, total: int) -> None:
        """If no rule can be evaluated, every alert is silently off. Say so."""
        if total and failures == total:
            self.blind_since = self.blind_since or time.monotonic()
            if not self.blind_notified and time.monotonic() - self.blind_since >= BLIND_S:
                with db.pool.connection() as c:
                    c.execute("""INSERT INTO notifications(channel, rule, status, count, text, alerts)
                                 VALUES ('pager', 'Giám sát bị mù', 'meta', 1, %s, '[]')""",
                              (f"[ĐANG LỖI] Không đọc được kho số liệu suốt {BLIND_S} giây: mọi cảnh báo đang không hoạt động",))
                self.blind_notified = True
        else:
            if self.blind_notified:
                with db.pool.connection() as c:
                    c.execute("""INSERT INTO notifications(channel, rule, status, count, text, alerts)
                                 VALUES ('pager', 'Giám sát bị mù', 'meta', 1, %s, '[]')""",
                              ("[ĐÃ ỔN] Đọc lại được kho số liệu, cảnh báo hoạt động trở lại",))
            self.blind_since, self.blind_notified = None, False


def run_forever() -> None:
    """Only one API replica evaluates: the one holding the advisory lock."""
    ev = Evaluator()
    while True:
        try:
            with db.pool.connection() as lock:
                while not lock.execute("SELECT pg_try_advisory_lock(5151) AS ok").fetchone()["ok"]:
                    time.sleep(5)
                logging.info("alert evaluator active")
                next_t = time.monotonic()
                while True:
                    ev.run_once()
                    with db.pool.connection() as c:
                        c.execute("DELETE FROM targets WHERE last_seen < now() - interval '2 minutes'")
                        c.execute("DELETE FROM notifications WHERE id < (SELECT max(id) - 2000 FROM notifications)")
                    next_t += EVAL_S
                    time.sleep(max(0.0, next_t - time.monotonic()))
        except Exception as e:
            logging.warning("evaluator: %s", e)
            time.sleep(3)


def start() -> None:
    threading.Thread(target=run_forever, daemon=True, name="alerts").start()



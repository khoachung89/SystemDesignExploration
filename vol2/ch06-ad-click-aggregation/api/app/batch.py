"""Reconciliation and recalculation: the batch side that checks the stream.

The same counting rules as the streaming aggregator (one count per click_id,
an IP with more than BOT_THRESHOLD clicks on one ad in one minute is invalid),
written as SQL over the raw copy. Because it reads every click including the
ones that arrived after their minute was closed, it is the slower but complete
answer."""

import os
import time

from . import db

BOT_THRESHOLD = int(os.getenv("BOT_THRESHOLD", "30"))

RECALC_SQL = """
WITH d AS (
  SELECT DISTINCT ON (click_id) click_id, minute, ad_id, country, ip
  FROM raw_clicks WHERE minute >= %(f)s AND minute < %(t)s
  ORDER BY click_id, recv),
ip AS (SELECT minute, ad_id, ip, count(*) AS n FROM d GROUP BY 1, 2, 3)
INSERT INTO minute_ad_counts_recalc(run_id, minute, ad_id, country, valid, invalid)
SELECT %(run)s, d.minute, d.ad_id, d.country,
       count(*) FILTER (WHERE ip.n <= %(thr)s), count(*) FILTER (WHERE ip.n > %(thr)s)
FROM d JOIN ip USING (minute, ad_id, ip)
GROUP BY 1, 2, 3, 4
"""


def closed_range(minutes: int) -> tuple:
    """The last `minutes` whole minutes that every partition has closed."""
    with db.pool.connection() as c:
        row = c.execute("""SELECT max(minute) AS m FROM window_stats ws
                           GROUP BY partition ORDER BY m ASC LIMIT 1""").fetchone()
    if not row:
        return None, None
    to = row["m"]
    with db.pool.connection() as c:
        f = c.execute("SELECT %s::timestamptz - make_interval(mins => %s) + interval '1 minute' AS f",
                      (to, minutes)).fetchone()["f"]
        t = c.execute("SELECT %s::timestamptz + interval '1 minute' AS t", (to,)).fetchone()["t"]
    return f, t


def reconcile(minutes: int = 15) -> dict:
    f, t = closed_range(minutes)
    if f is None:
        return {"rows": [], "from": None, "to": None}
    with db.pool.connection() as c:
        rows = c.execute("""
          WITH raw AS (SELECT minute, count(*) AS arrivals, count(DISTINCT click_id) AS distinct_clicks
                       FROM raw_clicks WHERE minute >= %(f)s AND minute < %(t)s GROUP BY 1),
               agg AS (SELECT minute, sum(valid) AS valid, sum(invalid) AS invalid,
                              bool_or(source = 'recalc') AS corrected
                       FROM minute_ad_counts WHERE minute >= %(f)s AND minute < %(t)s GROUP BY 1),
               late AS (SELECT minute, count(*) AS late FROM late_clicks
                        WHERE minute >= %(f)s AND minute < %(t)s GROUP BY 1),
               ws AS (SELECT minute, sum(dups) AS dups FROM window_stats
                      WHERE minute >= %(f)s AND minute < %(t)s GROUP BY 1)
          SELECT raw.minute, raw.arrivals, raw.distinct_clicks,
                 coalesce(agg.valid, 0) AS valid, coalesce(agg.invalid, 0) AS invalid,
                 coalesce(late.late, 0) AS late, coalesce(ws.dups, 0) AS dups,
                 coalesce(agg.corrected, false) AS corrected
          FROM raw LEFT JOIN agg USING (minute) LEFT JOIN late USING (minute) LEFT JOIN ws USING (minute)
          ORDER BY raw.minute DESC""", {"f": f, "t": t}).fetchall()
    for r in rows:
        counted = r["valid"] + r["invalid"]
        r["minute"] = r["minute"].isoformat()
        r["missing"] = r["distinct_clicks"] - counted
        # Before a correction, every distinct click is either counted or recorded as late.
        r["explained"] = r["missing"] == (0 if r["corrected"] else r["late"])
    return {"from": f.isoformat(), "to": t.isoformat(), "rows": rows}


def recalc(minutes: int = 15) -> dict:
    f, t = closed_range(minutes)
    if f is None:
        return {"error": "no closed minutes yet"}
    started = time.perf_counter()
    with db.pool.connection() as c:
        with c.transaction():
            run = c.execute("INSERT INTO recalc_runs(from_minute, to_minute) VALUES (%s,%s) RETURNING id",
                            (f, t)).fetchone()["id"]
            cur = c.execute(RECALC_SQL, {"f": f, "t": t, "run": run, "thr": BOT_THRESHOLD})
            n = cur.rowcount
            ms = (time.perf_counter() - started) * 1000
            c.execute("UPDATE recalc_runs SET rows=%s, ms=%s WHERE id=%s", (n, ms, run))
    return compare(run) | {"run_id": run, "rows": n, "ms": round(ms, 1)}


def compare(run: int) -> dict:
    with db.pool.connection() as c:
        rr = c.execute("SELECT from_minute, to_minute, applied_at FROM recalc_runs WHERE id=%s", (run,)).fetchone()
        rows = c.execute("""
          WITH s AS (SELECT minute, sum(valid) v, sum(invalid) i FROM minute_ad_counts
                     WHERE minute >= %(f)s AND minute < %(t)s GROUP BY 1),
               r AS (SELECT minute, sum(valid) v, sum(invalid) i FROM minute_ad_counts_recalc
                     WHERE run_id = %(run)s GROUP BY 1)
          SELECT coalesce(s.minute, r.minute) AS minute,
                 coalesce(s.v, 0) AS stream_valid, coalesce(r.v, 0) AS batch_valid,
                 coalesce(s.i, 0) AS stream_invalid, coalesce(r.i, 0) AS batch_invalid
          FROM s FULL JOIN r USING (minute) ORDER BY 1 DESC""",
                         {"f": rr["from_minute"], "t": rr["to_minute"], "run": run}).fetchall()
    for r in rows:
        r["minute"] = r["minute"].isoformat()
        r["diff_valid"] = r["batch_valid"] - r["stream_valid"]
        r["diff_invalid"] = r["batch_invalid"] - r["stream_invalid"]
    return {"from": rr["from_minute"].isoformat(), "to": rr["to_minute"].isoformat(),
            "applied": rr["applied_at"] is not None, "minutes": rows,
            "minutes_differ": sum(1 for r in rows if r["diff_valid"] or r["diff_invalid"])}


def apply(run: int) -> dict:
    """Replace the streamed counts for the run's minutes with the recalculated ones."""
    with db.pool.connection() as c:
        with c.transaction():
            rr = c.execute("SELECT from_minute, to_minute, applied_at FROM recalc_runs WHERE id=%s FOR UPDATE",
                           (run,)).fetchone()
            if rr is None:
                return {"error": "no such run"}
            if rr["applied_at"]:
                return {"error": "already applied"}
            c.execute("DELETE FROM minute_ad_counts WHERE minute >= %s AND minute < %s",
                      (rr["from_minute"], rr["to_minute"]))
            n = c.execute("""INSERT INTO minute_ad_counts(minute, ad_id, country, valid, invalid, source)
                             SELECT minute, ad_id, country, valid, invalid, 'recalc'
                             FROM minute_ad_counts_recalc WHERE run_id=%s""", (run,)).rowcount
            c.execute("UPDATE recalc_runs SET applied_at=now() WHERE id=%s", (run,))
    return {"applied_rows": n, "run_id": run}

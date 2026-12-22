"""Turn raw search counts into a snapshot that the suggest shards load.

1. score every query seen in the window (recent searches weigh more)
2. drop rare queries and anything on the blocklist
3. keep the best MAX_QUERIES, split them into shards by first character
4. write them under a new version number and mark it current

Shards poll the current version and rebuild their trie when it changes, so
the read path never waits for this job.
"""
import json
import time

from . import config, scoring, text


def build(conn) -> dict:
    t0 = time.time()
    now_h = int(t0 // 3600)
    oldest = now_h - config.WINDOW_DAYS * 24
    blocked = [r[0] for r in conn.execute("SELECT term FROM blocklist")]
    rows = conn.execute(
        "SELECT q, sum(n)::bigint, sum(n * power(0.5, (%s - hour)::float8 / %s))"
        " FROM query_counts WHERE hour > %s GROUP BY q",
        (now_h, config.HALF_LIFE_H, oldest),
    ).fetchall()
    kept, dropped_rare, dropped_blocked = [], 0, 0
    for q, total, score in rows:
        if total < config.MIN_COUNT:
            dropped_rare += 1
            continue
        words = set(text.fold(q).split())
        if any(b in words or (" " in b and b in text.fold(q)) for b in blocked):
            dropped_blocked += 1
            continue
        kept.append((q, float(score)))
    if not kept and build_current_exists(conn):
        # nothing usable (e.g. counts were just wiped): keep serving the last snapshot
        return {"skipped": "no queries"}
    kept.sort(key=lambda x: (-x[1], x[0]))
    kept = kept[: config.MAX_QUERIES]
    starts = scoring.split_points([text.first_char(q) for q, _ in kept], config.SHARDS)
    version = conn.execute("SELECT nextval('snapshot_version')").fetchone()[0]
    with conn.transaction():
        conn.execute(
            "INSERT INTO snapshots (version, built_at, total, starts, took_ms) VALUES (%s, %s, %s, %s, 0)",
            (version, int(t0 * 1000), len(kept), json.dumps(starts)),
        )
        with conn.cursor().copy("COPY snapshot_entries (version, shard, q, score) FROM STDIN") as cp:
            for q, s in kept:
                cp.write_row((version, scoring.shard_of(text.fold(q), starts), q, s))
        took = int((time.time() - t0) * 1000)
        conn.execute("UPDATE snapshots SET current = (version = %s), took_ms = CASE WHEN version = %s THEN %s ELSE took_ms END",
                     (version, version, took))
        # keep the last three versions; a shard that is mid-download still finds its version
        conn.execute("DELETE FROM snapshots WHERE version < %s - 2", (version,))
    conn.execute("DELETE FROM query_counts WHERE hour <= %s", (oldest,))
    return {"version": version, "total": len(kept), "starts": starts, "took_ms": took,
            "dropped_rare": dropped_rare, "dropped_blocked": dropped_blocked, "seen": len(rows)}


def current(conn) -> dict | None:
    r = conn.execute("SELECT version, built_at, total, starts, took_ms FROM snapshots WHERE current").fetchone()
    if not r:
        return None
    return {"version": r[0], "built_at": r[1], "total": r[2], "starts": r[3], "took_ms": r[4]}


def build_current_exists(conn) -> bool:
    return conn.execute("SELECT 1 FROM snapshots WHERE current").fetchone() is not None

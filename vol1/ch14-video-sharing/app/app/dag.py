"""The processing graph for one video, and the rules for moving it forward.

    inspect ──┬── thumbnail ─────────────┐
              ├── storyboard ────────────┤
              ├── r240 ──┐               ├── publish
              ├── r360 ──┼── package ────┘
              └── r720 ──┘

Every step is a row in `tasks`. A step is queued once all its deps are done
or skipped. State changes happen in SQL with conditions, so two workers can
never both start, or both finish, the same step.
"""
import json

import redis

from . import config

GRAPH: dict[str, list[str]] = {
    "inspect": [],
    "thumbnail": ["inspect"],
    "storyboard": ["inspect"],
    **{f"r{h}": ["inspect"] for h, _ in config.LADDER},
    "package": [f"r{h}" for h, _ in config.LADDER],
    "publish": ["thumbnail", "storyboard", "package"],
}
FINISHED = ("done", "skipped")


def create(conn, video_id: int) -> None:
    """Insert the graph's rows for a freshly uploaded video (idempotent)."""
    with conn.transaction():
        for name, deps in GRAPH.items():
            conn.execute("INSERT INTO tasks (video_id, name, deps) VALUES (%s, %s, %s) "
                         "ON CONFLICT DO NOTHING", (video_id, name, deps))


def ready(conn, video_id: int) -> list[str]:
    """Mark waiting tasks whose deps are all finished as queued; return them.

    FOR UPDATE on the video's rows serialises this per video, so when two
    renditions finish at the same moment only one worker queues `package`."""
    with conn.transaction():
        rows = conn.execute("SELECT name, deps, status FROM tasks WHERE video_id = %s FOR UPDATE",
                            (video_id,)).fetchall()
        status = {r["name"]: r["status"] for r in rows}
        go = [r["name"] for r in rows
              if r["status"] == "waiting" and all(status.get(d) in FINISHED for d in r["deps"])]
        for name in go:
            conn.execute("UPDATE tasks SET status='queued', queued_at=now() "
                         "WHERE video_id=%s AND name=%s AND status='waiting'", (video_id, name))
    return go


def enqueue(r: redis.Redis, video_id: int, names: list[str]) -> None:
    for name in names:
        r.xadd(config.STREAM, {"video_id": video_id, "task": name}, maxlen=100_000, approximate=True)


def claim(conn, video_id: int, name: str, worker: str) -> dict | None:
    """queued → running for exactly one worker. None means someone else has
    it, it was already done, or the video is gone: just ack the message."""
    return conn.execute(
        "UPDATE tasks SET status='running', worker=%s, attempts=attempts+1, started_at=now(), "
        "heartbeat_at=now(), error=NULL WHERE video_id=%s AND name=%s AND status='queued' "
        "RETURNING attempts", (worker, video_id, name)).fetchone()


def finish(conn, video_id: int, name: str, worker: str, status: str, output: dict) -> bool:
    row = conn.execute(
        "UPDATE tasks SET status=%s, finished_at=now(), output=%s WHERE video_id=%s AND name=%s "
        "AND status='running' AND worker=%s RETURNING name",
        (status, json.dumps(output), video_id, name, worker)).fetchone()
    return row is not None


def fail(conn, video_id: int, name: str, worker: str, error: str) -> str:
    """Retry up to MAX_ATTEMPTS, then fail the task and the video."""
    row = conn.execute("SELECT attempts FROM tasks WHERE video_id=%s AND name=%s AND worker=%s "
                       "AND status='running'", (video_id, name, worker)).fetchone()
    if not row:
        return "lost"
    if row["attempts"] < config.MAX_ATTEMPTS:
        conn.execute("UPDATE tasks SET status='queued', queued_at=now(), error=%s WHERE video_id=%s "
                     "AND name=%s", (error[:500], video_id, name))
        return "retry"
    with conn.transaction():
        conn.execute("UPDATE tasks SET status='failed', finished_at=now(), error=%s WHERE video_id=%s "
                     "AND name=%s", (error[:500], video_id, name))
        conn.execute("UPDATE videos SET status='failed', error=%s WHERE id=%s",
                     (f"{name}: {error}"[:500], video_id))
    return "failed"


def requeue_stuck(conn) -> list[tuple[int, str]]:
    """Find work that fell through the cracks and queue it again:
    - running with no heartbeat for STALE_S (the worker died mid-task)
    - queued for a while with no worker (the XADD after commit was lost)
    Both are safe to repeat because every step overwrites its own outputs."""
    rows = conn.execute(
        "UPDATE tasks SET status='queued', queued_at=now(), worker=NULL, "
        "error=COALESCE(error, 'requeued: worker stopped responding') "
        "WHERE (status='running' AND heartbeat_at < now() - make_interval(secs => %s)) "
        "   OR (status='queued' AND queued_at < now() - make_interval(secs => %s)) "
        "RETURNING video_id, name", (config.STALE_S, config.STALE_S * 2)).fetchall()
    return [(r["video_id"], r["name"]) for r in rows]

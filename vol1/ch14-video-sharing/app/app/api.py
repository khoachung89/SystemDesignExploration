"""HTTP API: metadata, upload sessions, the storage event hook, view counts.

Video bytes never pass through here. The API signs a short-lived upload link;
the browser sends the file straight to the object store; the store tells the
API when the file has landed; the API starts the processing graph.
"""
import os
import re
import socket
import time
from contextlib import asynccontextmanager
from pathlib import PurePosixPath

import redis
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from . import blob, config, dag, db, signing

r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)
HOST = socket.gethostname()
EXT_OK = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}


@asynccontextmanager
async def lifespan(_app):
    await run_in_threadpool(db.init)
    yield
    db.pool.close()


app = FastAPI(title="Thước Phim API", lifespan=lifespan)


@app.middleware("http")
async def stamp(request: Request, call_next):
    t = time.perf_counter()
    resp = await call_next(request)
    resp.headers["x-served-by"] = HOST
    resp.headers["server-timing"] = f"app;dur={(time.perf_counter() - t) * 1000:.1f}"
    return resp


def urls(v: dict) -> dict:
    base = f"{config.PUBLIC_CDN_PATH}/v/{v['id']}"
    return {"master": f"{base}/master.m3u8", "thumb": f"{base}/thumb.jpg", "storyboard": f"{base}/storyboard.jpg"}


def public(v: dict) -> dict:
    out = {k: v[k] for k in ("id", "title", "description", "channel", "status", "raw_key", "size_bytes",
                              "duration_s", "width", "height", "has_audio", "views", "error")}
    for k in ("created_at", "uploaded_at", "ready_at"):
        out[k] = v[k].isoformat() if v[k] else None
    out["renditions"] = v["renditions"]
    pending = r.hget("views:pending", str(v["id"]))
    out["views_pending"] = int(pending or 0)
    out["urls"] = urls(v) if v["status"] == "ready" else None
    return out


@app.get("/healthz")
def healthz():
    with db.pool.connection() as c:
        c.execute("SELECT 1")
    r.ping()
    return {"ok": True, "host": HOST}


class NewVideo(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    channel: str = Field(default="khách", min_length=1, max_length=40)
    filename: str = Field(min_length=1, max_length=200)
    size: int = Field(gt=0)
    content_type: str = ""


@app.post("/api/videos", status_code=201)
def create_video(body: NewVideo):
    ext = PurePosixPath(body.filename.lower()).suffix
    if ext not in EXT_OK:
        raise HTTPException(400, f"định dạng {ext or '(không có)'} không được nhận; dùng {', '.join(sorted(EXT_OK))}")
    if body.size > config.MAX_UPLOAD_MB << 20:
        raise HTTPException(413, f"file lớn hơn {config.MAX_UPLOAD_MB} MB")
    with db.pool.connection() as c, c.transaction():
        v = c.execute("INSERT INTO videos (title, description, channel, size_bytes) VALUES (%s,%s,%s,%s) "
                      "RETURNING *", (body.title.strip(), body.description.strip(), body.channel.strip(),
                                      body.size)).fetchone()
        key = f"v/{v['id']}/source{ext}"
        v = c.execute("UPDATE videos SET raw_key=%s WHERE id=%s RETURNING *", (key, v["id"])).fetchone()
    q = signing.query("POST", config.RAW_BUCKET, key, config.UPLOAD_LINK_MINUTES * 60)
    return {
        "video": public(v),
        "upload": {
            "start_url": f"{config.PUBLIC_STORAGE_PATH}/uploads/{config.RAW_BUCKET}/{key}?{q}",
            "parts_base": f"{config.PUBLIC_STORAGE_PATH}/uploads",
            "part_size": config.PART_SIZE_MB << 20,
            "expires_in_s": config.UPLOAD_LINK_MINUTES * 60,
        },
    }


class StorageEvent(BaseModel):
    event: str
    bucket: str
    key: str
    size: int = 0


@app.post("/internal/storage-events")
def storage_event(ev: StorageEvent, request: Request):
    """Called by the object store when an upload completes. Signed with the
    shared secret so nobody else can mark a video as uploaded. Idempotent:
    a repeated event finds the video already past 'awaiting_upload'."""
    sig = request.headers.get("x-signature", "")
    parts = dict(p.split("=", 1) for p in sig.split("&") if "=" in p)
    if not signing.check("EVENT", ev.bucket, ev.key, parts.get("exp"), parts.get("sig")):
        raise HTTPException(403, "bad signature")
    if ev.event != "object.created" or ev.bucket != config.RAW_BUCKET:
        return {"ignored": True}
    with db.pool.connection() as c:
        v = c.execute("UPDATE videos SET status='uploaded', uploaded_at=now(), size_bytes=%s "
                      "WHERE raw_key=%s AND status='awaiting_upload' RETURNING id", (ev.size, ev.key)).fetchone()
        if not v:
            return {"duplicate_or_unknown": True}
        dag.create(c, v["id"])
        nxt = dag.ready(c, v["id"])
    dag.enqueue(r, v["id"], nxt)
    return {"video_id": v["id"], "queued": nxt}


@app.get("/api/videos")
def list_videos(limit: int = 24, before: int | None = None, mine: str | None = None):
    limit = max(1, min(limit, 60))
    with db.pool.connection() as c:
        if mine:
            rows = c.execute("SELECT * FROM videos WHERE channel=%s ORDER BY id DESC LIMIT %s",
                             (mine, limit)).fetchall()
        else:
            rows = c.execute("SELECT * FROM videos WHERE status='ready' AND (%s::bigint IS NULL OR id < %s) "
                             "ORDER BY ready_at DESC, id DESC LIMIT %s", (before, before, limit)).fetchall()
    return {"items": [public(v) for v in rows]}


def _get(c, video_id: int) -> dict:
    v = c.execute("SELECT * FROM videos WHERE id=%s", (video_id,)).fetchone()
    if not v:
        raise HTTPException(404, "không có video này")
    return v


@app.get("/api/videos/{video_id}")
def get_video(video_id: int):
    with db.pool.connection() as c:
        v = _get(c, video_id)
        tasks = c.execute("SELECT name, deps, status, attempts, worker, queued_at, started_at, finished_at, "
                          "output, error FROM tasks WHERE video_id=%s", (video_id,)).fetchall()
    order = list(dag.GRAPH)
    tasks.sort(key=lambda t: order.index(t["name"]) if t["name"] in order else 99)
    for t in tasks:
        for k in ("queued_at", "started_at", "finished_at"):
            t[k] = t[k].isoformat() if t[k] else None
    return {"video": public(v), "tasks": tasks}


@app.post("/api/videos/{video_id}/view")
def add_view(video_id: int):
    # One cheap Redis write per play; workers move the totals to PostgreSQL
    # in batches. The count shown is up to a few seconds behind.
    n = r.hincrby("views:pending", str(video_id), 1)
    return {"pending": n}


@app.post("/api/videos/{video_id}/retry")
def retry(video_id: int):
    with db.pool.connection() as c, c.transaction():
        v = _get(c, video_id)
        if v["status"] != "failed":
            raise HTTPException(409, "chỉ thử lại được video đã lỗi")
        c.execute("UPDATE tasks SET status='waiting', attempts=0, error=NULL, worker=NULL "
                  "WHERE video_id=%s AND status='failed'", (video_id,))
        c.execute("UPDATE videos SET status='processing', error=NULL WHERE id=%s", (video_id,))
    with db.pool.connection() as c:
        nxt = dag.ready(c, video_id)
    dag.enqueue(r, video_id, nxt)
    return {"queued": nxt}


@app.delete("/api/videos/{video_id}", status_code=204)
def delete_video(video_id: int):
    with db.pool.connection() as c:
        v = _get(c, video_id)
        c.execute("DELETE FROM videos WHERE id=%s", (video_id,))
    # Metadata first, then bytes: a crash between the two leaves orphaned
    # files (harmless, can be swept) rather than a listed video with no files.
    blob.delete(config.OUT_BUCKET, f"v/{video_id}")
    blob.delete(config.RAW_BUCKET, f"v/{video_id}")
    r.hdel("views:pending", str(video_id))


@app.get("/api/pipeline")
def pipeline():
    with db.pool.connection() as c:
        counts = c.execute("SELECT status, count(*) AS n FROM tasks GROUP BY status").fetchall()
        videos = c.execute("SELECT status, count(*) AS n FROM videos GROUP BY status").fetchall()
        recent = c.execute(
            "SELECT video_id, name, status, worker, attempts, error, "
            "EXTRACT(EPOCH FROM (finished_at - started_at)) AS took_s, "
            "EXTRACT(EPOCH FROM (started_at - queued_at)) AS waited_s, finished_at "
            "FROM tasks WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 12").fetchall()
        running = c.execute("SELECT video_id, name, worker, attempts, started_at FROM tasks "
                            "WHERE status='running' ORDER BY started_at").fetchall()
    workers = []
    for name in sorted(r.smembers("workers")):
        h = r.hgetall(f"worker:{name}")
        if not h:
            r.srem("workers", name)
            continue
        workers.append({"name": name, "task": h.get("task") or None,
                        "since_s": round(time.time() - float(h.get("since") or time.time()), 1)})
    try:
        groups = r.xinfo_groups(config.STREAM)
        g = next((x for x in groups if x["name"] == config.GROUP), {})
        queue = {"length": r.xlen(config.STREAM), "pending": g.get("pending", 0), "lag": g.get("lag")}
    except redis.ResponseError:
        queue = {"length": 0, "pending": 0, "lag": 0}
    for row in recent:
        row["finished_at"] = row["finished_at"].isoformat()
        row["took_s"] = round(float(row["took_s"] or 0), 2)
        row["waited_s"] = round(float(row["waited_s"] or 0), 2)
    for row in running:
        row["started_at"] = row["started_at"].isoformat()
    return {
        "tasks": {x["status"]: x["n"] for x in counts},
        "videos": {x["status"]: x["n"] for x in videos},
        "queue": queue, "workers": workers, "running": running, "recent": recent,
        "views_pending": sum(int(x) for x in r.hvals("views:pending")),
        "ladder": [{"height": h, "kbps": k} for h, k in config.LADDER],
    }


@app.get("/api/config")
def client_config():
    return {"max_upload_mb": config.MAX_UPLOAD_MB, "part_size": config.PART_SIZE_MB << 20,
            "max_duration_s": config.MAX_DURATION_S, "accepted": sorted(EXT_OK)}

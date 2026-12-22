"""Processing workers.

Each process runs WORKER_SLOTS threads. A thread takes one task message from
the Redis stream (consumer group, so each message goes to one worker), claims
the task in PostgreSQL, runs it while sending heartbeats, records the result,
queues whatever the result unblocks, and only then acks the message.

Background loops in every process: give lost work back to the queue, flush
view counts from Redis to PostgreSQL, and seed demo videos on a fresh system.
"""
import json
import logging
import os
import shutil
import socket
import threading
import time
from pathlib import Path

import redis

from . import blob, config, dag, db, media

log = logging.getLogger("worker")
NAME = f"{socket.gethostname()}-{os.getpid()}"
r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)
stop = threading.Event()


def work_dir(video_id: int) -> Path:
    return Path(config.WORK_DIR) / str(video_id)


def source(video: dict) -> Path:
    """Each worker keeps its own local copy of the source; tasks of one video
    may run on different machines, so whoever needs it downloads it once."""
    ext = Path(video["raw_key"]).suffix or ".bin"
    p = work_dir(video["id"]) / f"source{ext}"
    if not p.exists():
        blob.download(config.RAW_BUCKET, video["raw_key"], p)
    return p


def out_prefix(video_id: int) -> str:
    return f"v/{video_id}"


# ---- the steps ------------------------------------------------------------

def step_inspect(conn, v: dict) -> tuple[str, dict]:
    info = media.probe(source(v))
    if info["duration_s"] > config.MAX_DURATION_S:
        raise media.MediaError(f"video is {info['duration_s']:.0f}s, limit is {config.MAX_DURATION_S}s")
    conn.execute("UPDATE videos SET duration_s=%s, width=%s, height=%s, has_audio=%s, status='processing' "
                 "WHERE id=%s", (info["duration_s"], info["width"], info["height"], info["has_audio"], v["id"]))
    keep = {f"r{h}" for h, _ in media.ladder_for(info["height"])}
    skipped = [f"r{h}" for h, _ in config.LADDER if f"r{h}" not in keep]
    for name in skipped:  # rungs above the source size are not made at all
        conn.execute("UPDATE tasks SET status='skipped', finished_at=now(), output=%s "
                     "WHERE video_id=%s AND name=%s AND status='waiting'",
                     (json.dumps({"reason": f"source is only {info['height']}p"}), v["id"], name))
    return "done", {**info, "skipped": skipped}


def step_rendition(conn, v: dict, height: int) -> tuple[str, dict]:
    kbps = dict(config.LADDER)[height]
    folder = work_dir(v["id"]) / f"{height}p"
    shutil.rmtree(folder, ignore_errors=True)  # a retry starts clean
    t = time.time()
    meta = media.transcode_hls(source(v), folder, height, kbps, bool(v["has_audio"]))
    took = time.time() - t
    blob.upload_dir(config.OUT_BUCKET, f"{out_prefix(v['id'])}/{height}p", folder)
    shutil.rmtree(folder, ignore_errors=True)
    meta["encode_s"] = round(took, 2)
    meta["speed"] = round((v["duration_s"] or 0) / took, 1) if took else None
    return "done", meta


def step_thumbnail(conn, v: dict) -> tuple[str, dict]:
    p = work_dir(v["id"]) / "thumb.jpg"
    media.thumbnail(source(v), p, v["duration_s"] or 1)
    blob.upload_file(config.OUT_BUCKET, f"{out_prefix(v['id'])}/thumb.jpg", p)
    return "done", {"bytes": p.stat().st_size}


def step_storyboard(conn, v: dict) -> tuple[str, dict]:
    p = work_dir(v["id"]) / "storyboard.jpg"
    meta = media.storyboard(source(v), p, v["duration_s"] or 1)
    blob.upload_file(config.OUT_BUCKET, f"{out_prefix(v['id'])}/storyboard.jpg", p)
    return "done", meta


def step_package(conn, v: dict) -> tuple[str, dict]:
    rows = conn.execute("SELECT name, output FROM tasks WHERE video_id=%s AND name LIKE 'r%%' "
                        "AND status='done'", (v["id"],)).fetchall()
    rends = [row["output"] for row in rows]
    if not rends:
        raise media.MediaError("no renditions to package")
    text = media.master_playlist(rends, bool(v["has_audio"]))
    blob.put_bytes(config.OUT_BUCKET, f"{out_prefix(v['id'])}/master.m3u8", text.encode())
    return "done", {"renditions": sorted(r["height"] for r in rends)}


def step_publish(conn, v: dict) -> tuple[str, dict]:
    rows = conn.execute("SELECT output FROM tasks WHERE video_id=%s AND name LIKE 'r%%' AND status='done'",
                        (v["id"],)).fetchall()
    sb = conn.execute("SELECT output FROM tasks WHERE video_id=%s AND name='storyboard'",
                      (v["id"],)).fetchone()
    rends = sorted((row["output"] for row in rows), key=lambda x: x["height"])
    conn.execute("UPDATE videos SET status='ready', ready_at=now(), renditions=%s, error=NULL WHERE id=%s",
                 (json.dumps({"ladder": rends, "storyboard": sb["output"] if sb else None}), v["id"]))
    shutil.rmtree(work_dir(v["id"]), ignore_errors=True)
    return "done", {"published": True}


STEPS = {
    "inspect": step_inspect,
    "thumbnail": step_thumbnail,
    "storyboard": step_storyboard,
    "package": step_package,
    "publish": step_publish,
    **{f"r{h}": (lambda conn, v, h=h: step_rendition(conn, v, h)) for h, _ in config.LADDER},
}


# ---- the loop -------------------------------------------------------------

def heartbeat(video_id: int, name: str, done: threading.Event) -> None:
    while not done.wait(config.HEARTBEAT_S):
        try:
            with db.pool.connection() as c:
                c.execute("UPDATE tasks SET heartbeat_at=now() WHERE video_id=%s AND name=%s AND worker=%s "
                          "AND status='running'", (video_id, name, NAME))
        except Exception as e:  # keep trying; a missed beat only risks a duplicate run
            log.warning("heartbeat failed: %s", e)


def handle(video_id: int, name: str) -> None:
    with db.pool.connection() as conn:
        claimed = dag.claim(conn, video_id, name, NAME)
        if not claimed:
            return
        v = conn.execute("SELECT * FROM videos WHERE id=%s", (video_id,)).fetchone()
        r.hset(f"worker:{NAME}", mapping={"task": f"{video_id}/{name}", "since": time.time()})
        done = threading.Event()
        hb = threading.Thread(target=heartbeat, args=(video_id, name, done), daemon=True)
        hb.start()
        t = time.time()
        try:
            if name in config.FAIL_ONCE and claimed["attempts"] == 1:
                raise media.MediaError("injected failure (FAIL_ONCE)")
            status, output = STEPS[name](conn, v)
            output["took_s"] = round(time.time() - t, 2)
            output["worker"] = NAME
            if dag.finish(conn, video_id, name, NAME, status, output):
                nxt = dag.ready(conn, video_id)
                dag.enqueue(r, video_id, nxt)
                log.info("v%s %s done in %.1fs -> %s", video_id, name, time.time() - t, nxt or "-")
        except Exception as e:
            outcome = dag.fail(conn, video_id, name, NAME, str(e))
            log.warning("v%s %s failed (%s): %s", video_id, name, outcome, e)
            if outcome == "retry":
                time.sleep(min(2 ** claimed["attempts"], 10))
                dag.enqueue(r, video_id, [name])
        finally:
            done.set()
            r.hset(f"worker:{NAME}", mapping={"task": "", "since": time.time()})
            r.hincrby("stats:tasks", name, 1)


def ensure_group() -> None:
    try:
        r.xgroup_create(config.STREAM, config.GROUP, id="0", mkstream=True)
    except redis.ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise


def slot(i: int) -> None:
    consumer = f"{NAME}-{i}"
    while not stop.is_set():
        try:
            resp = r.xreadgroup(config.GROUP, consumer, {config.STREAM: ">"}, count=1, block=2000)
            for _, entries in resp or []:
                for msg_id, f in entries:
                    try:
                        handle(int(f["video_id"]), f["task"])
                    finally:
                        r.xack(config.STREAM, config.GROUP, msg_id)
        except redis.ResponseError as e:
            if "NOGROUP" in str(e):
                ensure_group()
            else:
                log.exception("stream error")
                time.sleep(1)
        except redis.ConnectionError:
            time.sleep(1)
        except Exception:
            log.exception("slot %s", i)
            time.sleep(1)


def janitor() -> None:
    """Requeue lost work, flush views, keep this worker visible."""
    last_flush = 0.0
    while not stop.wait(1):
        try:
            r.expire(f"worker:{NAME}", 15)
            r.hset(f"worker:{NAME}", "seen", time.time())
            r.sadd("workers", NAME)
            if time.time() - last_flush >= config.VIEW_FLUSH_S:
                last_flush = time.time()
                flush_views()
                with db.pool.connection() as conn:
                    got = dag.requeue_stuck(conn)
                for video_id, name in got:
                    log.warning("requeued v%s %s", video_id, name)
                    dag.enqueue(r, video_id, [name])
        except Exception as e:
            log.warning("janitor: %s", e)


def flush_views() -> None:
    """Views are counted in Redis (cheap, one HINCRBY per play) and moved to
    PostgreSQL in one batch. RENAME is atomic, so a play that lands during the
    flush goes into the next batch instead of being lost."""
    key = f"views:flushing:{NAME}"
    if not r.exists(key):
        try:
            r.rename("views:pending", key)
        except redis.ResponseError:  # nothing pending
            return
    counts = r.hgetall(key)
    if counts:
        with db.pool.connection() as conn, conn.transaction():
            for vid, n in counts.items():
                conn.execute("UPDATE videos SET views = views + %s WHERE id = %s", (int(n), int(vid)))
    r.delete(key)


def seed_demo() -> None:
    """On an empty system, make two synthetic clips and push them through the
    same path a user upload takes: create via API, multipart upload, event."""
    import httpx

    with db.pool.connection() as conn:
        if not conn.execute("SELECT pg_try_advisory_lock(1415) AS ok").fetchone()["ok"]:
            return
        try:
            if conn.execute("SELECT count(*) AS n FROM videos").fetchone()["n"] > 0:
                return
            demos = [
                ("Mẫu thử màu và âm 720p", "Clip tổng hợp 24 giây, có tiếng bíp mỗi giây.", 24, "1280x720", "testsrc2", 440),
                ("Phóng to tập Mandelbrot", "Clip tổng hợp 16 giây ở 640x360, nên không có bản 720p.", 16, "640x360", "mandelbrot", 660),
            ]
            for title, desc, secs, size, pattern, freq in demos:
                path = Path(config.WORK_DIR) / "seed" / f"{pattern}.mp4"
                media.make_demo(path, secs, size, pattern, freq)
                resp = httpx.post(f"{config.API_URL}/api/videos", timeout=30, json={
                    "title": title, "description": desc, "channel": "kênh mẫu",
                    "filename": path.name, "size": path.stat().st_size, "content_type": "video/mp4"})
                resp.raise_for_status()
                v = resp.json()["video"]
                blob.multipart_upload(config.RAW_BUCKET, v["raw_key"], path, config.PART_SIZE_MB << 20)
                log.info("seeded video %s (%s)", v["id"], title)
            shutil.rmtree(Path(config.WORK_DIR) / "seed", ignore_errors=True)
        finally:
            conn.execute("SELECT pg_advisory_unlock(1415)")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    db.init()
    ensure_group()
    threads = [threading.Thread(target=slot, args=(i,), daemon=True) for i in range(config.WORKER_SLOTS)]
    threads.append(threading.Thread(target=janitor, daemon=True))
    for t in threads:
        t.start()
    log.info("worker %s with %d slots", NAME, config.WORKER_SLOTS)
    if config.SEED_DEMO:
        for _ in range(30):  # the API may still be starting
            try:
                seed_demo()
                break
            except Exception as e:
                log.info("seed waiting: %s", e)
                time.sleep(2)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        stop.set()


if __name__ == "__main__":
    main()

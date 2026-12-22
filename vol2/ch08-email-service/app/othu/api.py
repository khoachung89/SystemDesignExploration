"""HTTP API for the web app, plus lab endpoints for the exercises."""
import asyncio
import hashlib
import hmac
import json
import time
from contextlib import asynccontextmanager

import httpx
import redis
import redis.asyncio as aredis
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

from . import blobs, config, db, mail, outbound, store
from .db import pool

r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)


@asynccontextmanager
async def lifespan(app):
    db.init(r)
    yield
    pool.close()


app = FastAPI(title="Ô Thư API", lifespan=lifespan)


# --- sign-in (demo only: anyone can pick a demo user, there is no password) ---
def make_token(uid: int) -> str:
    sig = hmac.new(config.SECRET, str(uid).encode(), hashlib.sha256).hexdigest()[:32]
    return f"{uid}.{sig}"


def uid_from_token(token: str) -> int:
    uid, _, sig = (token or "").partition(".")
    if not uid.isdigit() or not hmac.compare_digest(make_token(int(uid)), token):
        raise HTTPException(401, "cần đăng nhập")
    return int(uid)


def current_user(authorization: str = Header(default="")) -> int:
    return uid_from_token(authorization.removeprefix("Bearer ").strip())


class Login(BaseModel):
    address: str


@app.get("/api/healthz")
def healthz():
    with pool.connection() as c:
        c.execute("SELECT 1")
    r.ping()
    return {"ok": True}


@app.get("/api/users/demo")
def demo_users():
    with pool.connection() as c:
        rows = c.execute(
            "SELECT address, name FROM users WHERE address NOT LIKE 'nv%%' ORDER BY id").fetchall()
    return [{"address": a, "name": n} for a, n in rows] + [
        {"address": f"nv001@{config.DOMAIN}", "name": "Nhân viên 001"}]


@app.post("/api/login")
def login(body: Login):
    u = db.user_by_address(body.address.strip())
    if not u:
        raise HTTPException(404, "không có người dùng này")
    return {"token": make_token(u[0]), "address": u[1], "name": u[2]}


@app.get("/api/me")
def me(uid: int = Depends(current_user)):
    u = db.user_by_id(uid)
    return {"id": u[0], "address": u[1], "name": u[2]}


# --- reading mail ---
FOLDERS = ["inbox", "sent", "spam", "archive", "trash"]


@app.get("/api/folders")
def folders(uid: int = Depends(current_user)):
    with pool.connection() as c:
        rows = c.execute(
            "SELECT folder, count(*), count(*) FILTER (WHERE NOT is_read) FROM messages "
            "WHERE user_id = %s GROUP BY folder", (uid,)).fetchall()
    got = {f: (n, u) for f, n, u in rows}
    return [{"folder": f, "total": got.get(f, (0, 0))[0], "unread": got.get(f, (0, 0))[1]} for f in FOLDERS]


@app.get("/api/threads")
def threads(folder: str = "inbox", limit: int = Query(50, le=200), uid: int = Depends(current_user)):
    if folder not in FOLDERS:
        raise HTTPException(400, "thư mục không hợp lệ")
    with pool.connection() as c:
        rows = c.execute(
            """WITH t AS (
                 SELECT thread_id, max(received_at) AS last_at, count(*) AS n,
                        count(*) FILTER (WHERE NOT is_read) AS unread,
                        bool_or(is_starred) AS starred, bool_or(attach_count > 0) AS has_att
                 FROM messages WHERE user_id = %(u)s AND folder = %(f)s
                 GROUP BY thread_id ORDER BY last_at DESC LIMIT %(l)s)
               SELECT t.thread_id, t.last_at, t.n, t.unread, t.starred, t.has_att,
                      m.subject, m.snippet, m.from_name, m.from_addr, m.spam_score
               FROM t JOIN LATERAL (
                 SELECT subject, snippet, from_name, from_addr, spam_score FROM messages
                 WHERE user_id = %(u)s AND folder = %(f)s AND thread_id = t.thread_id
                 ORDER BY received_at DESC LIMIT 1) m ON true
               ORDER BY t.last_at DESC""", {"u": uid, "f": folder, "l": limit}).fetchall()
    return [{"thread_id": t, "last_at": la.isoformat(), "count": n, "unread": un, "starred": st,
             "has_attachment": ha, "subject": s, "snippet": sn, "from_name": fn, "from_addr": fa,
             "spam_score": sc} for t, la, n, un, st, ha, s, sn, fn, fa, sc in rows]


def _attachments(c, uid: int, ids: list[int]) -> dict:
    out: dict = {}
    for mid, idx, fn, ct, size in c.execute(
            "SELECT message_id, idx, filename, content_type, size FROM attachments "
            "WHERE user_id = %s AND message_id = ANY(%s) ORDER BY message_id, idx", (uid, ids)):
        out.setdefault(mid, []).append({"idx": idx, "filename": fn, "content_type": ct, "size": size})
    return out


@app.get("/api/threads/{thread_id}")
def thread(thread_id: int, uid: int = Depends(current_user)):
    with pool.connection() as c:
        rows = c.execute(
            "SELECT id, folder, from_addr, from_name, to_addrs, cc_addrs, subject, body, sent_at, "
            "is_read, is_starred, spam_score, spam_why, message_id_hdr FROM messages "
            "WHERE user_id = %s AND thread_id = %s ORDER BY sent_at, id", (uid, thread_id)).fetchall()
        if not rows:
            raise HTTPException(404, "không thấy cuộc hội thoại")
        atts = _attachments(c, uid, [x[0] for x in rows])
        c.execute("UPDATE messages SET is_read = true WHERE user_id = %s AND thread_id = %s AND NOT is_read",
                  (uid, thread_id))
    return {"thread_id": thread_id, "messages": [
        {"id": i, "folder": f, "from_addr": fa, "from_name": fn, "to": to, "cc": cc, "subject": s,
         "body": b, "sent_at": sa.isoformat(), "was_read": rd, "starred": st, "spam_score": sc,
         "spam_why": sw, "message_id": mh, "attachments": atts.get(i, [])}
        for i, f, fa, fn, to, cc, s, b, sa, rd, st, sc, sw, mh in rows]}


class Move(BaseModel):
    folder: str


@app.post("/api/threads/{thread_id}/move")
def move(thread_id: int, body: Move, uid: int = Depends(current_user)):
    if body.folder not in FOLDERS or body.folder == "sent":
        raise HTTPException(400, "thư mục không hợp lệ")
    with pool.connection() as c:
        n = c.execute(
            "UPDATE messages SET folder = %s WHERE user_id = %s AND thread_id = %s AND folder <> 'sent'",
            (body.folder, uid, thread_id)).rowcount
    return {"moved": n}


@app.post("/api/threads/{thread_id}/star")
def star(thread_id: int, uid: int = Depends(current_user)):
    with pool.connection() as c:
        row = c.execute(
            "UPDATE messages SET is_starred = NOT is_starred WHERE user_id = %s AND id = "
            "(SELECT max(id) FROM messages WHERE user_id = %s AND thread_id = %s) RETURNING is_starred",
            (uid, uid, thread_id)).fetchone()
    return {"starred": bool(row and row[0])}


@app.post("/api/threads/{thread_id}/unread")
def unread(thread_id: int, uid: int = Depends(current_user)):
    with pool.connection() as c:
        c.execute("UPDATE messages SET is_read = false WHERE user_id = %s AND thread_id = %s", (uid, thread_id))
    return {"ok": True}


@app.get("/api/attachments/{message_id}/{idx}")
def download(message_id: int, idx: int, uid: int = Depends(current_user)):
    with pool.connection() as c:
        row = c.execute(
            "SELECT filename, content_type, blob FROM attachments WHERE user_id = %s AND message_id = %s AND idx = %s",
            (uid, message_id, idx)).fetchone()
    if not row:
        raise HTTPException(404, "không thấy tệp")
    fn, ct, key = row
    safe = fn.encode("ascii", "replace").decode().replace('"', "")
    return Response(blobs.get(key), media_type=ct,
                    headers={"content-disposition": f'attachment; filename="{safe}"'})


@app.get("/api/search")
def search(q: str = Query(..., min_length=1, max_length=200), uid: int = Depends(current_user)):
    t0 = time.perf_counter()
    with pool.connection() as c:
        rows = c.execute(
            """SELECT id, thread_id, folder, subject, snippet, from_name, from_addr, received_at,
                      ts_rank(fts, query) AS rank
               FROM messages, websearch_to_tsquery('simple', unaccent(%s)) AS query
               WHERE user_id = %s AND fts @@ query
               ORDER BY rank DESC, received_at DESC LIMIT 30""", (q, uid)).fetchall()
    return {"ms": round((time.perf_counter() - t0) * 1000, 2), "results": [
        {"id": i, "thread_id": t, "folder": f, "subject": s, "snippet": sn, "from_name": fn,
         "from_addr": fa, "received_at": ra.isoformat(), "rank": round(rk, 3)}
        for i, t, f, s, sn, fn, fa, ra, rk in rows]}


# --- writing mail ---
@app.post("/api/attachments")
async def upload(request: Request, filename: str = Query(..., max_length=200),
                 uid: int = Depends(current_user)):
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > config.MAX_UPLOAD:
            raise HTTPException(413, f"tệp lớn hơn {config.MAX_UPLOAD // 1024 // 1024} MB")
    if not data:
        raise HTTPException(400, "tệp trống")
    key = blobs.put(data)
    return {"key": key, "filename": filename, "size": len(data),
            "content_type": request.headers.get("content-type", "application/octet-stream")}


class AttachRef(BaseModel):
    key: str
    filename: str
    content_type: str = "application/octet-stream"


class Compose(BaseModel):
    to: list[str]
    cc: list[str] = []
    subject: str = ""
    body: str = ""
    reply_to: int | None = None  # our id of the message being answered
    attachments: list[AttachRef] = []


def rate_limit(uid: int, n: int) -> None:
    """At most RCPT_PER_MIN recipients a minute per sender. Spammers who take
    over an account are stopped here before they hurt the domain's name."""
    key = f"rl:send:{uid}:{int(time.time() // 60)}"
    used = r.incrby(key, n)
    r.expire(key, 90)
    if used > config.RCPT_PER_MIN:
        r.decrby(key, n)
        raise HTTPException(429, f"gửi quá {config.RCPT_PER_MIN} người nhận mỗi phút, thử lại sau")


def send_message(uid: int, *, to: list[str], cc: list[str], subject: str, body: str,
                 reply_to: int | None, attachments: list[AttachRef], envelope: list[str] | None = None,
                 header_to: str = "", limit: bool = True) -> dict:
    sender = db.user_by_id(uid)
    rcpts = list(dict.fromkeys(a.strip().lower() for a in (envelope or to + cc) if a.strip()))
    bad = [a for a in rcpts if not mail.valid_address(a)]
    if not rcpts or bad:
        raise HTTPException(400, f"địa chỉ không hợp lệ: {', '.join(bad) or '(trống)'}")
    if limit:
        rate_limit(uid, len(rcpts))
    in_reply_to, refs = "", []
    if reply_to:
        with pool.connection() as c:
            row = c.execute("SELECT message_id_hdr FROM messages WHERE user_id = %s AND id = %s",
                            (uid, reply_to)).fetchone()
        if row:
            in_reply_to = row[0]
    files = []
    for a in attachments:
        try:
            files.append(mail.Attachment(a.filename, a.content_type, blobs.get(a.key)))
        except FileNotFoundError:
            raise HTTPException(400, f"không thấy tệp đính kèm {a.filename}")
    raw, mid = mail.build(from_addr=sender[1], from_name=sender[2], to=to, cc=cc, subject=subject,
                          body=body, domain=config.DOMAIN, in_reply_to=in_reply_to, references=refs,
                          attachments=files, header_to=header_to)
    key = blobs.put(raw)
    p = mail.parse(raw)
    sent = store.deliver(uid, "sent", key, len(raw), p, dedup_key=f"sent:{mid}", read=True)
    local = store.local_part_users(rcpts)
    for addr, ruid in local.items():
        res = store.deliver(ruid, "inbox", key, len(raw), p, dedup_key=f"local:{mid}")
        if res:
            store.notify(r, ruid, "new", folder="inbox", thread_id=res[1])
    remote = [a for a in rcpts if not a.endswith("@" + config.DOMAIN)]
    unknown = [a for a in rcpts if a.endswith("@" + config.DOMAIN) and a not in local]
    with pool.connection() as c, c.cursor() as cur:
        cur.executemany(
            "INSERT INTO outbound (user_id, sent_message_id, mail_from, rcpt, raw_blob) VALUES (%s,%s,%s,%s,%s)",
            [(uid, sent[0], sender[1], a, key) for a in remote])
    for a in unknown:
        outbound.bounce(r, uid, sent[0], a, 550, f"không có hộp thư {a}", key=f"bounce:local:{mid}:{a}")
    return {"id": sent[0], "thread_id": sent[1], "message_id": mid, "local": len(local),
            "remote": len(remote), "unknown": len(unknown), "size": len(raw)}


@app.post("/api/send")
def send(body: Compose, uid: int = Depends(current_user)):
    return send_message(uid, to=body.to, cc=body.cc, subject=body.subject, body=body.body,
                        reply_to=body.reply_to, attachments=body.attachments)


# --- live updates (Server-Sent Events) ---
@app.get("/api/events")
async def events(token: str):
    uid = uid_from_token(token)

    async def stream():
        ar = aredis.Redis.from_url(config.REDIS_URL, decode_responses=True)
        ps = ar.pubsub()
        await ps.subscribe(f"evt:{uid}")
        try:
            yield "event: hello\ndata: {}\n\n"
            while True:
                msg = await ps.get_message(ignore_subscribe_messages=True, timeout=15)
                if msg is None:
                    yield ": giu-ket-noi\n\n"  # keeps proxies from closing an idle stream
                else:
                    yield f"data: {msg['data']}\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            await ps.aclose()
            await ar.aclose()

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"cache-control": "no-cache", "x-accel-buffering": "no"})


# --- lab endpoints ---
class External(BaseModel):
    from_addr: str = "ban.be@xa.test"
    to: str
    subject: str = "Chào từ bên ngoài"
    body: str = "Thư này đi qua SMTP từ một nhà cung cấp khác."
    spammy: bool = False
    in_reply_to: str = ""


@app.post("/api/lab/external-send")
def external_send(b: External):
    subject, body = b.subject, b.body
    if b.spammy:
        subject = "BẠN ĐÃ TRÚNG THƯỞNG!!! NHẬN NGAY"
        body = "Chúc mừng, bạn là winner. Click vào đây: " + " ".join(
            f"http://qua-tang.example/{i}" for i in range(6))
    with httpx.Client(timeout=15) as h:
        res = h.post(f"{config.XA_URL}/send", json={
            "from": b.from_addr, "to": b.to, "subject": subject, "body": body,
            "in_reply_to": b.in_reply_to})
    return res.json()


@app.get("/api/lab/xa")
def xa_box():
    with httpx.Client(timeout=5) as h:
        return h.get(f"{config.XA_URL}/messages").json()


class Mode(BaseModel):
    mode: str


@app.post("/api/lab/xa-mode")
def xa_mode(b: Mode):
    with httpx.Client(timeout=5) as h:
        res = h.post(f"{config.XA_URL}/mode", json={"mode": b.mode})
    if res.status_code != 200:
        raise HTTPException(400, res.json().get("error", "chế độ không hợp lệ"))
    return res.json()


@app.get("/api/lab/outbound")
def outbound_rows():
    with pool.connection() as c:
        rows = c.execute(
            "SELECT o.id, u.address, o.rcpt, o.status, o.attempts, o.last_code, o.last_text, "
            "o.next_at, o.updated_at FROM outbound o JOIN users u ON u.id = o.user_id "
            "ORDER BY o.id DESC LIMIT 30").fetchall()
        counts = dict(c.execute("SELECT status, count(*) FROM outbound GROUP BY status").fetchall())
    return {"counts": counts, "rows": [
        {"id": i, "from": f, "rcpt": rc, "status": s, "attempts": a, "code": cd, "text": t,
         "next_at": n.isoformat(), "updated_at": u.isoformat()} for i, f, rc, s, a, cd, t, n, u in rows]}


@app.post("/api/lab/outbound/retry-now")
def retry_now():
    with pool.connection() as c:
        n = c.execute("UPDATE outbound SET next_at = now() WHERE status = 'deferred'").rowcount
    return {"woken": n}


@app.get("/api/lab/storage")
def storage():
    with pool.connection() as c:
        files, stored, logical, refs = c.execute(
            "SELECT count(*), coalesce(sum(size),0), coalesce(sum(size::bigint*refs),0), coalesce(sum(refs),0) FROM blobs").fetchone()
        parts = c.execute(
            "SELECT tableoid::regclass::text, count(*) FROM messages GROUP BY 1 ORDER BY 1").fetchall()
        users_per = c.execute(
            "SELECT tableoid::regclass::text, count(DISTINCT user_id) FROM messages GROUP BY 1 ORDER BY 1").fetchall()
        stream = r.xinfo_stream("mail:in") if r.exists("mail:in") else {"length": 0}
        pending = 0
        if r.exists("mail:in"):
            for g in r.xinfo_groups("mail:in"):
                pending += g.get("pending", 0)
    disk_files, disk_bytes = blobs.disk_usage()
    return {
        "blobs": {"files": files, "stored_bytes": stored, "bytes_if_copied": logical, "references": refs,
                  "saved_pct": round(100 * (1 - stored / logical), 1) if logical else 0},
        "disk": {"files": disk_files, "bytes": disk_bytes},
        "partitions": [{"name": n, "messages": m, "users": dict(users_per).get(n, 0)} for n, m in parts],
        "inbound_stream": {"length": stream.get("length", 0), "pending": pending},
    }


class Blast(BaseModel):
    subject: str = "Thông báo toàn công ty"
    body: str = "Chào cả nhà, tài liệu họp quý đính kèm."
    attachment_key: str | None = None
    attachment_name: str = "bao-cao-quy.pdf"


@app.post("/api/lab/blast")
def blast(b: Blast):
    """Lan sends one message to every staff member (like a mailing list).
    The raw message and the attachment are each stored once."""
    lan = db.user_by_address(f"lan@{config.DOMAIN}")
    with pool.connection() as c:
        staff = [a for (a,) in c.execute("SELECT address FROM users WHERE address LIKE 'nv%%' ORDER BY id")]
    atts = [AttachRef(key=b.attachment_key, filename=b.attachment_name, content_type="application/pdf")] \
        if b.attachment_key else []
    t0 = time.perf_counter()
    res = send_message(lan[0], to=[], cc=[], subject=b.subject, body=b.body, reply_to=None,
                       attachments=atts, envelope=staff, header_to=f"toan-cong-ty@{config.DOMAIN}",
                       limit=False)
    res["ms"] = round((time.perf_counter() - t0) * 1000)
    return res


@app.post("/api/lab/flood-inbound")
def flood(n: int = Query(100, le=2000)):
    """Many outside messages at once, straight into the SMTP front door, to
    watch the queue grow and the workers drain it."""
    from concurrent.futures import ThreadPoolExecutor

    def one(i):
        with httpx.Client(timeout=30) as h:
            return h.post(f"{config.XA_URL}/send", json={
                "from": f"tin-tuc{i % 7}@xa.test", "to": f"nv{(i % config.SEED_USERS) + 1:03d}@{config.DOMAIN}",
                "subject": f"Bản tin số {i}", "body": f"Nội dung bản tin số {i}."}).json().get("code")

    t0 = time.perf_counter()
    with ThreadPoolExecutor(16) as ex:
        codes = list(ex.map(one, range(n)))
    return {"sent": n, "accepted": codes.count(250), "ms": round((time.perf_counter() - t0) * 1000)}

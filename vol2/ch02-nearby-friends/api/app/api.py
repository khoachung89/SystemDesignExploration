import json
from contextlib import asynccontextmanager

import redis
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel

from . import db, token
from .config import DEMO_USERS, REDIS_URL, SECRET, SIM_ENABLED

r = redis.Redis.from_url(REDIS_URL, decode_responses=True)


@asynccontextmanager
async def lifespan(_app):
    db.init()
    yield
    db.pool.close()


app = FastAPI(title="Gần Nhau API", lifespan=lifespan)


def me(authorization: str = Header("")) -> int:
    uid = token.read(authorization.removeprefix("Bearer ").strip(), SECRET)
    if not uid:
        raise HTTPException(401, "sign in first")
    return uid


def user_row(uid: int):
    with db.pool.connection() as c:
        row = c.execute("SELECT id, name, home_lat, home_lng FROM users WHERE id = %s", (uid,)).fetchone()
    if not row:
        raise HTTPException(404, "no such user")
    return {"id": row[0], "name": row[1], "home": {"lat": row[2], "lng": row[3]}}


def positions(ids: list[int]) -> dict[int, dict]:
    if not ids:
        return {}
    vals = r.mget([f"pos:{i}" for i in ids])
    return {i: json.loads(v) for i, v in zip(ids, vals) if v}


@app.get("/healthz")
def healthz():
    with db.pool.connection() as c:
        c.execute("SELECT 1")
    r.ping()
    return {"ok": True}


@app.get("/api/demo-users")
def demo_users():
    with db.pool.connection() as c:
        rows = c.execute(
            """SELECT u.id, u.name,
                      (SELECT count(*) FROM friendships f WHERE f.a = u.id OR f.b = u.id) AS friends
               FROM users u WHERE u.id <= %s ORDER BY u.id""",
            (DEMO_USERS,),
        ).fetchall()
    return [{"id": i, "name": n, "friends": f} for i, n, f in rows]


class Login(BaseModel):
    user_id: int


@app.post("/api/login")
def login(body: Login):
    """Demo sign-in: pick any user. A real app would check a password or SSO."""
    u = user_row(body.user_id)
    return {"token": token.make(u["id"], SECRET), "user": u}


@app.get("/api/me")
def get_me(uid: int = Depends(me)):
    u = user_row(uid)
    u["position"] = positions([uid]).get(uid)
    return u


@app.get("/api/me/friends")
def my_friends(uid: int = Depends(me)):
    ids = db.friend_ids(uid)
    with db.pool.connection() as c:
        names = dict(c.execute("SELECT id, name FROM users WHERE id = ANY(%s)", (ids,)).fetchall())
    pos = positions(ids)
    out = [{"id": i, "name": names.get(i, "?"), "position": pos.get(i)} for i in ids]
    out.sort(key=lambda f: (f["position"] is None, f["name"]))
    return out


@app.get("/api/users/search")
def search_users(q: str = Query(min_length=2, max_length=40), uid: int = Depends(me)):
    with db.pool.connection() as c:
        rows = c.execute(
            "SELECT id, name FROM users WHERE name ILIKE %s AND id <> %s ORDER BY id LIMIT 20", (f"%{q}%", uid)
        ).fetchall()
    friends = set(db.friend_ids(uid))
    return [{"id": i, "name": n, "friend": i in friends} for i, n in rows]


def _announce(a: int, b: int) -> None:
    # Each gateway holding either user reloads that user's friend list.
    r.publish("friends:changed", json.dumps({"a": a, "b": b}))


@app.post("/api/me/friends/{other}", status_code=201)
def add_friend(other: int, uid: int = Depends(me)):
    if other == uid:
        raise HTTPException(400, "that's you")
    user_row(other)
    a, b = min(uid, other), max(uid, other)
    with db.pool.connection() as c:
        c.execute("INSERT INTO friendships (a, b) VALUES (%s, %s) ON CONFLICT DO NOTHING", (a, b))
    _announce(uid, other)
    return {"ok": True}


@app.delete("/api/me/friends/{other}", status_code=204)
def remove_friend(other: int, uid: int = Depends(me)):
    a, b = min(uid, other), max(uid, other)
    with db.pool.connection() as c:
        c.execute("DELETE FROM friendships WHERE a = %s AND b = %s", (a, b))
    _announce(uid, other)


@app.get("/api/me/history")
def my_history(minutes: int = Query(60, ge=1, le=7 * 24 * 60), uid: int = Depends(me)):
    with db.pool.connection() as c:
        rows = c.execute(
            """SELECT lat, lng, at FROM location_history
               WHERE user_id = %s AND at > now() - make_interval(mins => %s)
               ORDER BY at DESC LIMIT 2000""",
            (uid, minutes),
        ).fetchall()
    return [{"lat": a, "lng": b, "at": t.isoformat()} for a, b, t in rows]


@app.post("/api/sim/tokens")
def sim_tokens(count: int = Query(300, ge=1, le=20000), skip: int = Query(DEMO_USERS, ge=0)):
    """Tokens for simulated users. Demo only: turn off with SIM_ENABLED=false."""
    if not SIM_ENABLED:
        raise HTTPException(404)
    with db.pool.connection() as c:
        rows = c.execute(
            "SELECT id, home_lat, home_lng FROM users WHERE id > %s ORDER BY id LIMIT %s", (skip, count)
        ).fetchall()
    return [{"id": i, "lat": a, "lng": b, "token": token.make(i, SECRET)} for i, a, b in rows]


@app.get("/internal/friends/{uid}")
def internal_friends(uid: int, x_internal_secret: str = Header("")):
    if x_internal_secret != SECRET:
        raise HTTPException(403)
    return {"friends": db.friend_ids(uid)}

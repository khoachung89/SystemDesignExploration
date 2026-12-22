"""Place service of Quanh Đây: owners add, edit and remove places; anyone
reads a place's details. Searching "what is near me" is NOT here; that is
the LBS (Rust), which keeps its own index fed from the outbox stream.
"""
import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager

import redis
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from .config import CATEGORIES, DETAIL_TTL_S, REDIS_URL
from .db import migrate_and_seed, pool
from . import outbox

logging.basicConfig(level=logging.INFO)
cache = redis.from_url(REDIS_URL, decode_responses=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open(wait=True, timeout=60)
    for i in range(30):
        try:
            n = await asyncio.to_thread(migrate_and_seed)
            logging.info("places in database: %s", n)
            break
        except Exception as e:
            if i == 29:
                raise
            logging.info("waiting for database: %s", e)
            await asyncio.sleep(2)
    task = asyncio.create_task(outbox.relay_forever())
    yield
    task.cancel()
    pool.close()


app = FastAPI(title="Quanh Đây · place service", lifespan=lifespan)


class PlaceIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    category: str
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    rating: float = Field(default=0, ge=0, le=5)
    address: str = Field(default="", max_length=300)
    hours: str = Field(default="", max_length=120)


class PlacePatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    category: str | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    rating: float | None = Field(default=None, ge=0, le=5)
    address: str | None = Field(default=None, max_length=300)
    hours: str | None = Field(default=None, max_length=120)


COLS = "id, name, category, lat, lng, rating, address, hours, updated_at"


def row_out(r) -> dict:
    return {
        "id": r[0], "name": r[1], "category": r[2], "category_label": CATEGORIES.get(r[2], r[2]),
        "lat": r[3], "lng": r[4], "rating": round(float(r[5]), 1), "address": r[6], "hours": r[7],
        "updated_at": r[8].isoformat(),
    }


def check_category(c: str | None):
    if c is not None and c not in CATEGORIES:
        raise HTTPException(400, f"category phải là một trong: {', '.join(CATEGORIES)}")


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/api/categories")
def categories():
    return CATEGORIES


@app.get("/api/places/{pid:int}")
def get_place(pid: int):
    # Details change rarely and are read often: cache-aside with a TTL, and
    # drop the key whenever the place changes.
    key = f"place:{pid}"
    hit = cache.get(key)
    if hit:
        return {**json.loads(hit), "cache": "hit"}
    with pool.connection() as c:
        r = c.execute(f"SELECT {COLS} FROM places WHERE id=%s", (pid,)).fetchone()
    if not r:
        raise HTTPException(404, "không có địa điểm này")
    out = row_out(r)
    cache.set(key, json.dumps(out, ensure_ascii=False), ex=DETAIL_TTL_S)
    return {**out, "cache": "miss"}


@app.post("/api/places", status_code=201)
def create_place(p: PlaceIn):
    check_category(p.category)
    with pool.connection() as c:
        r = c.execute(
            f"INSERT INTO places (name, category, lat, lng, rating, address, hours) VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING {COLS}",
            (p.name, p.category, p.lat, p.lng, p.rating, p.address, p.hours),
        ).fetchone()
        c.execute("INSERT INTO outbox (op, place_id) VALUES ('upsert', %s)", (r[0],))
        c.commit()
    outbox.wake.set()
    return row_out(r)


@app.patch("/api/places/{pid:int}")
def update_place(pid: int, p: PlacePatch):
    check_category(p.category)
    fields = {k: v for k, v in p.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(400, "không có gì để sửa")
    sets = ", ".join(f"{k}=%s" for k in fields) + ", updated_at=now()"
    with pool.connection() as c:
        r = c.execute(f"UPDATE places SET {sets} WHERE id=%s RETURNING {COLS}", (*fields.values(), pid)).fetchone()
        if not r:
            raise HTTPException(404, "không có địa điểm này")
        c.execute("INSERT INTO outbox (op, place_id) VALUES ('upsert', %s)", (pid,))
        c.commit()
    cache.delete(f"place:{pid}")
    outbox.wake.set()
    return row_out(r)


@app.delete("/api/places/{pid:int}", status_code=204)
def delete_place(pid: int):
    with pool.connection() as c:
        r = c.execute("DELETE FROM places WHERE id=%s RETURNING id", (pid,)).fetchone()
        if not r:
            raise HTTPException(404, "không có địa điểm này")
        c.execute("INSERT INTO outbox (op, place_id) VALUES ('delete', %s)", (pid,))
        c.commit()
    cache.delete(f"place:{pid}")
    outbox.wake.set()


@app.get("/api/places/sql-nearby")
def sql_nearby(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180),
               radius: float = Query(1000, ge=10, le=50000), limit: int = Query(20, ge=1, le=200)):
    """The "just ask the database" way, for comparison with LBS: a bounding
    box on a B-tree (lat, lng) index, then exact distance and sort."""
    import math

    dlat = radius / 111_320
    dlng = radius / (111_320 * max(math.cos(math.radians(lat)), 0.01))
    t = time.perf_counter()
    with pool.connection() as c:
        rows = c.execute(
            """WITH box AS (
                 SELECT id, name, category, lat, lng, rating FROM places
                  WHERE lat BETWEEN %(la0)s AND %(la1)s AND lng BETWEEN %(ln0)s AND %(ln1)s)
               SELECT *, 2*6371008.8*asin(sqrt(power(sin(radians(lat-%(lat)s)/2),2)
                        + cos(radians(%(lat)s))*cos(radians(lat))*power(sin(radians(lng-%(lng)s)/2),2))) AS d
                 FROM box ORDER BY d LIMIT %(lim)s""",
            {"la0": lat - dlat, "la1": lat + dlat, "ln0": lng - dlng, "ln1": lng + dlng, "lat": lat, "lng": lng, "lim": limit * 3},
        ).fetchall()
        scanned = c.execute(
            "SELECT count(*) FROM places WHERE lat BETWEEN %s AND %s", (lat - dlat, lat + dlat)
        ).fetchone()[0]
    ms = (time.perf_counter() - t) * 1000
    results = [
        {"id": r[0], "name": r[1], "category": r[2], "lat": r[3], "lng": r[4], "rating": round(float(r[5]), 1), "distance_m": round(r[6], 1)}
        for r in rows if r[6] <= radius
    ][:limit]
    return {"results": results, "info": {"algo": "sql", "rows_in_lat_band": scanned, "ms": round(ms, 2)}}

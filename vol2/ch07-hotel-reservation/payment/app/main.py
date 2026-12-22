"""A pretend payment provider for Chốn Nghỉ.

It moves no money. What it does model is the part that matters to the caller:
every charge is identified by an idempotency key chosen by the caller, the
same key never charges twice, and an answer can arrive late or not at all.
"""
import asyncio
import os
import random
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel, Field

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://hotel:hotel@localhost:5432/payments")

SCHEMA = """
CREATE TABLE IF NOT EXISTS charges (
  idempotency_key TEXT PRIMARY KEY,
  amount_vnd      BIGINT NOT NULL CHECK (amount_vnd > 0),
  description     TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL CHECK (status IN ('processing','succeeded','failed','refunded')),
  failure_reason  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
"""

COLS = "idempotency_key, amount_vnd, description, status, failure_reason, created_at, updated_at"

# Behaviour knobs, changed from the lab page. They live in memory, so with
# several replicas each keeps its own; the sample runs one.
mode = {"fail_pct": 0, "delay_ms": 0}

pool: AsyncConnectionPool | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global pool
    pool = AsyncConnectionPool(DATABASE_URL, min_size=1, max_size=10, open=False, kwargs={"row_factory": dict_row})
    for attempt in range(30):
        try:
            await pool.open(wait=True, timeout=5)
            async with pool.connection() as c:
                await c.execute("SELECT pg_advisory_xact_lock(7300)")
                await c.execute(SCHEMA)
            break
        except Exception as e:  # database still starting
            if attempt == 29:
                raise
            print(f"payments db not ready ({e}), retrying", flush=True)
            await asyncio.sleep(1)
    yield
    await pool.close()


app = FastAPI(title="Chốn Nghỉ payments (giả lập)", lifespan=lifespan)


class ChargeIn(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=80)
    amount_vnd: int = Field(gt=0, lt=10_000_000_000)
    description: str = Field(default="", max_length=200)


class Mode(BaseModel):
    fail_pct: int | None = Field(default=None, ge=0, le=100)
    delay_ms: int | None = Field(default=None, ge=0, le=30_000)


def decide() -> tuple[str, str | None]:
    if random.randrange(100) < mode["fail_pct"]:
        return "failed", random.choice(["thẻ bị từ chối", "không đủ số dư", "ngân hàng không phản hồi"])
    return "succeeded", None


@app.get("/healthz")
async def healthz():
    return {"ok": True}


@app.post("/charges")
async def create_charge(body: ChargeIn):
    async with pool.connection() as c:
        # Step 1: record the attempt BEFORE doing anything slow. If the caller
        # times out and asks again, the row is already here.
        cur = await c.execute(
            f"""INSERT INTO charges (idempotency_key, amount_vnd, description, status)
                VALUES (%s, %s, %s, 'processing') ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING {COLS}""",
            (body.idempotency_key, body.amount_vnd, body.description),
        )
        row = await cur.fetchone()
    if row is None:
        # A repeat. Same key with a different amount is a caller bug.
        existing = await get_row(body.idempotency_key)
        if existing["amount_vnd"] != body.amount_vnd:
            raise HTTPException(422, "khoá này đã dùng cho một khoản khác số tiền")
        return {**existing, "repeat": True}

    # Step 2: the slow part (talking to the bank, in real life).
    if mode["delay_ms"]:
        await asyncio.sleep(mode["delay_ms"] / 1000)
    status, reason = decide()
    async with pool.connection() as c:
        cur = await c.execute(
            f"""UPDATE charges SET status = %s, failure_reason = %s, updated_at = now()
                WHERE idempotency_key = %s RETURNING {COLS}""",
            (status, reason, body.idempotency_key),
        )
        row = await cur.fetchone()
    return {**row, "repeat": False}


async def get_row(key: str) -> dict:
    async with pool.connection() as c:
        cur = await c.execute(f"SELECT {COLS} FROM charges WHERE idempotency_key = %s", (key,))
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(404, "không có khoản thu này")
    return row


@app.get("/charges/{key}")
async def get_charge(key: str):
    return await get_row(key)


@app.post("/charges/{key}/refund")
async def refund(key: str):
    async with pool.connection() as c:
        cur = await c.execute(
            f"""UPDATE charges SET status = 'refunded', updated_at = now()
                WHERE idempotency_key = %s AND status = 'succeeded' RETURNING {COLS}""",
            (key,),
        )
        row = await cur.fetchone()
    # Refunding twice, or refunding something already refunded, is not an
    # error: the end state is what the caller wanted.
    return row or await get_row(key)


@app.get("/charges")
async def list_charges(limit: int = 30):
    async with pool.connection() as c:
        cur = await c.execute(f"SELECT {COLS} FROM charges ORDER BY created_at DESC LIMIT %s", (min(limit, 200),))
        return await cur.fetchall()


@app.get("/stats")
async def stats():
    async with pool.connection() as c:
        cur = await c.execute(
            """SELECT status, count(*)::int AS n, coalesce(sum(amount_vnd), 0)::bigint AS vnd
               FROM charges GROUP BY status"""
        )
        rows = await cur.fetchall()
        cur = await c.execute(
            """SELECT count(*)::int AS n FROM (
                 SELECT split_part(idempotency_key, '#', 1) AS booking
                 FROM charges WHERE status = 'succeeded' GROUP BY 1 HAVING count(*) > 1) x"""
        )
        doubled = (await cur.fetchone())["n"]
    return {"by_status": rows, "bookings_charged_twice": doubled, "mode": mode}


@app.get("/admin/mode")
async def get_mode():
    return mode


@app.post("/admin/mode")
async def set_mode(m: Mode):
    if m.fail_pct is not None:
        mode["fail_pct"] = m.fail_pct
    if m.delay_ms is not None:
        mode["delay_ms"] = m.delay_ms
    return mode

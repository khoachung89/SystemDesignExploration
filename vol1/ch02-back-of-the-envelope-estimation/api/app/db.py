"""Saved scenarios, so estimates can be revisited and compared."""

from __future__ import annotations

import json
import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "postgres://app:app@localhost:5432/app")

pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=5, open=False, kwargs={"row_factory": dict_row})


def init() -> None:
    pool.open(wait=False)


def list_scenarios() -> list[dict]:
    with pool.connection() as c:
        return c.execute("SELECT id, name, data, created_at FROM scenarios ORDER BY id DESC LIMIT 100").fetchall()


def save_scenario(name: str, data: dict) -> dict:
    with pool.connection() as c:
        return c.execute(
            "INSERT INTO scenarios (name, data) VALUES (%s, %s) RETURNING id, name, data, created_at",
            (name, json.dumps(data)),
        ).fetchone()


def delete_scenario(scenario_id: int) -> bool:
    with pool.connection() as c:
        return c.execute("DELETE FROM scenarios WHERE id = %s", (scenario_id,)).rowcount > 0

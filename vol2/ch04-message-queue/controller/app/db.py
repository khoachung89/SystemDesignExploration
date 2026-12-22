import os
from pathlib import Path

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb  # noqa: F401  (re-exported)
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://mq:mq@localhost:5432/mq")
pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=10, open=False, kwargs={"row_factory": dict_row, "autocommit": True})


def init() -> None:
    pool.open(wait=True, timeout=60)
    with pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(4242)")
        try:
            c.execute((Path(__file__).parent / "schema.sql").read_text())
        finally:
            c.execute("SELECT pg_advisory_unlock(4242)")


def event(c, text: str) -> None:
    c.execute("INSERT INTO events(text) VALUES (%s)", (text,))
    c.execute("DELETE FROM events WHERE id < (SELECT max(id) - 200 FROM events)")

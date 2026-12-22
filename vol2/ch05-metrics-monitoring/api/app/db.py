import os
import pathlib

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb  # noqa: F401  (re-exported)
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://mon:mon@localhost:5432/mon")
pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=8, open=False,
                      kwargs={"row_factory": dict_row, "autocommit": True})


def init() -> None:
    pool.open(wait=True, timeout=60)
    sql = (pathlib.Path(__file__).parent / "schema.sql").read_text()
    with pool.connection() as c, c.transaction():
        c.execute("SELECT pg_advisory_xact_lock(5150)")  # two API pods starting at once
        c.execute(sql)

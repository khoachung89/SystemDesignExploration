from pathlib import Path

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import config

pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=20, open=False,
                      kwargs={"row_factory": dict_row, "autocommit": False})


def init() -> None:
    pool.open(wait=True)
    sql = (Path(__file__).parent / "schema.sql").read_text()
    with pool.connection() as c:
        # Several replicas may start together; only one runs the schema at a time.
        c.execute("SELECT pg_advisory_xact_lock(1111)")
        c.execute(sql)

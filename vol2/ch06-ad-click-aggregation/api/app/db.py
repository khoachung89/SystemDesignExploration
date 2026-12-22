import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://ads:ads@localhost:5432/ads")
pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=8, kwargs={"row_factory": dict_row, "autocommit": True}, open=False)

SCHEMA = """
CREATE TABLE IF NOT EXISTS raw_clicks (
  stream_id text NOT NULL, partition int NOT NULL,
  click_id text NOT NULL, ad_id text NOT NULL, user_id text NOT NULL, ip text NOT NULL,
  country text NOT NULL, ts bigint NOT NULL, recv bigint NOT NULL,
  minute timestamptz GENERATED ALWAYS AS (to_timestamp((ts / 60000) * 60)) STORED,
  PRIMARY KEY (partition, stream_id));
CREATE INDEX IF NOT EXISTS raw_clicks_minute ON raw_clicks (minute);
CREATE TABLE IF NOT EXISTS minute_ad_counts_recalc (
  minute timestamptz NOT NULL, ad_id text NOT NULL, country text NOT NULL,
  valid bigint NOT NULL, invalid bigint NOT NULL, run_id bigint NOT NULL,
  PRIMARY KEY (run_id, minute, ad_id, country));
CREATE TABLE IF NOT EXISTS recalc_runs (
  id bigserial PRIMARY KEY, from_minute timestamptz NOT NULL, to_minute timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), applied_at timestamptz, rows bigint, ms double precision);
"""


def init() -> None:
    pool.open(wait=True, timeout=60)
    with pool.connection() as c:
        with c.transaction():
            c.execute("SELECT pg_advisory_xact_lock(6100)")  # same lock as the aggregator's schema step
            c.execute(SCHEMA)

from psycopg_pool import ConnectionPool

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS query_counts (
  q      text   NOT NULL,          -- display form
  hour   bigint NOT NULL,          -- unix time / 3600
  n      bigint NOT NULL,
  PRIMARY KEY (q, hour)
);
CREATE INDEX IF NOT EXISTS query_counts_hour ON query_counts (hour);

CREATE TABLE IF NOT EXISTS blocklist (
  term   text PRIMARY KEY,         -- folded; a query containing this word is never suggested
  added  timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS snapshot_version;
CREATE TABLE IF NOT EXISTS snapshots (
  version  bigint PRIMARY KEY,
  built_at bigint NOT NULL,        -- unix ms
  total    int    NOT NULL,
  starts   jsonb  NOT NULL,        -- shard split points
  took_ms  int    NOT NULL,
  current  boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS snapshot_entries (
  version bigint NOT NULL REFERENCES snapshots ON DELETE CASCADE,
  shard   int    NOT NULL,
  q       text   NOT NULL,
  score   double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS snapshot_entries_vs ON snapshot_entries (version, shard);
"""

pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=8, open=False, kwargs={"autocommit": True})


def init():
    pool.open(wait=True)
    with pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(1313)")
        try:
            c.execute(SCHEMA)
        finally:
            c.execute("SELECT pg_advisory_unlock(1313)")

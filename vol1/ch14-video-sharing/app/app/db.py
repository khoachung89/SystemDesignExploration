from psycopg_pool import ConnectionPool
from psycopg.rows import dict_row

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS videos (
  id           bigserial PRIMARY KEY,
  title        text NOT NULL,
  description  text NOT NULL DEFAULT '',
  channel      text NOT NULL DEFAULT 'khách',
  status       text NOT NULL DEFAULT 'awaiting_upload',
  raw_key      text NOT NULL DEFAULT '',
  size_bytes   bigint NOT NULL DEFAULT 0,
  duration_s   double precision,
  width        int,
  height       int,
  has_audio    boolean,
  renditions   jsonb NOT NULL DEFAULT '[]',
  views        bigint NOT NULL DEFAULT 0,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  uploaded_at  timestamptz,
  ready_at     timestamptz
);
CREATE INDEX IF NOT EXISTS videos_ready ON videos (ready_at DESC) WHERE status = 'ready';
CREATE UNIQUE INDEX IF NOT EXISTS videos_raw_key ON videos (raw_key) WHERE raw_key <> '';

-- One row per step of one video's processing graph.
CREATE TABLE IF NOT EXISTS tasks (
  video_id     bigint NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  name         text NOT NULL,
  deps         text[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'waiting',
  attempts     int NOT NULL DEFAULT 0,
  worker       text,
  queued_at    timestamptz,
  started_at   timestamptz,
  heartbeat_at timestamptz,
  finished_at  timestamptz,
  output       jsonb NOT NULL DEFAULT '{}',
  error        text,
  PRIMARY KEY (video_id, name)
);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks (status);
"""

pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=10, open=False,
                      kwargs={"autocommit": True, "row_factory": dict_row})


def init() -> None:
    pool.open(wait=True, timeout=60)
    with pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(1414)")
        try:
            c.execute(SCHEMA)
        finally:
            c.execute("SELECT pg_advisory_unlock(1414)")

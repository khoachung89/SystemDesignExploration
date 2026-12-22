"""Schema, connection pool and demo users."""
from psycopg_pool import ConnectionPool

from . import config

pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=20, open=False,
                      kwargs={"autocommit": True})


def schema_sql() -> str:
    parts = "\n".join(
        f"CREATE TABLE IF NOT EXISTS messages_p{i} PARTITION OF messages "
        f"FOR VALUES WITH (MODULUS {config.PARTITIONS}, REMAINDER {i});"
        for i in range(config.PARTITIONS)
    )
    return f"""
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  address text UNIQUE NOT NULL,
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS blobs (
  key text PRIMARY KEY,
  size int NOT NULL,
  refs int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS message_ids;
CREATE SEQUENCE IF NOT EXISTS thread_ids;
-- Every query names one user, so splitting by user keeps each query inside
-- one partition. A bigger system would put partitions on different servers.
CREATE TABLE IF NOT EXISTS messages (
  user_id int NOT NULL,
  id bigint NOT NULL DEFAULT nextval('message_ids'),
  thread_id bigint NOT NULL,
  folder text NOT NULL,
  from_addr text NOT NULL,
  from_name text NOT NULL DEFAULT '',
  to_addrs text[] NOT NULL DEFAULT '{{}}',
  cc_addrs text[] NOT NULL DEFAULT '{{}}',
  subject text NOT NULL DEFAULT '',
  snippet text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  message_id_hdr text NOT NULL,
  sent_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  is_read boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  spam_score real NOT NULL DEFAULT 0,
  spam_why text NOT NULL DEFAULT '',
  raw_blob text NOT NULL,
  attach_count int NOT NULL DEFAULT 0,
  dedup_key text NOT NULL,
  fts tsvector NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, dedup_key)
) PARTITION BY HASH (user_id);
{parts}
CREATE INDEX IF NOT EXISTS messages_folder ON messages (user_id, folder, received_at DESC);
CREATE INDEX IF NOT EXISTS messages_thread ON messages (user_id, thread_id, sent_at);
CREATE INDEX IF NOT EXISTS messages_fts ON messages USING gin (fts);
CREATE TABLE IF NOT EXISTS thread_index (
  user_id int NOT NULL,
  message_id_hdr text NOT NULL,
  thread_id bigint NOT NULL,
  PRIMARY KEY (user_id, message_id_hdr)
);
CREATE TABLE IF NOT EXISTS attachments (
  user_id int NOT NULL,
  message_id bigint NOT NULL,
  idx int NOT NULL,
  filename text NOT NULL,
  content_type text NOT NULL,
  size int NOT NULL,
  blob text NOT NULL REFERENCES blobs(key),
  PRIMARY KEY (user_id, message_id, idx)
);
-- One row per outside recipient. The worker picks rows that are due,
-- tries them, and either finishes them or sets the next try time.
CREATE TABLE IF NOT EXISTS outbound (
  id bigserial PRIMARY KEY,
  user_id int NOT NULL,
  sent_message_id bigint NOT NULL,
  mail_from text NOT NULL,
  rcpt text NOT NULL,
  raw_blob text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  last_code int,
  last_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbound_due ON outbound (next_at) WHERE status IN ('queued', 'deferred');
"""


DEMO = [("lan", "Nguyễn Thị Lan"), ("minh", "Trần Văn Minh"), ("an", "Lê Hoài An")]


def init(redis_client) -> None:
    pool.open(wait=True)
    with pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(8100)")
        try:
            c.execute(schema_sql())
            rows = [(f"{u}@{config.DOMAIN}", n) for u, n in DEMO]
            rows += [(f"nv{i:03d}@{config.DOMAIN}", f"Nhân viên {i:03d}")
                     for i in range(1, config.SEED_USERS + 1)]
            with c.cursor() as cur:
                cur.executemany(
                    "INSERT INTO users (address, name) VALUES (%s, %s) ON CONFLICT DO NOTHING", rows)
        finally:
            c.execute("SELECT pg_advisory_unlock(8100)")
        addrs = [r[0] for r in c.execute("SELECT address FROM users").fetchall()]
    # The SMTP front door checks this set before accepting a recipient.
    redis_client.sadd("users", *addrs)


def user_by_address(addr: str):
    with pool.connection() as c:
        return c.execute("SELECT id, address, name FROM users WHERE address = %s", (addr.lower(),)).fetchone()


def user_by_id(uid: int):
    with pool.connection() as c:
        return c.execute("SELECT id, address, name FROM users WHERE id = %s", (uid,)).fetchone()

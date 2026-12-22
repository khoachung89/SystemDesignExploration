from psycopg_pool import ConnectionPool

from . import seed
from .config import DATABASE_URL, DEMO_USERS, SEED_USERS

pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=10, open=False)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id        bigserial PRIMARY KEY,
  name      text NOT NULL,
  home_lat  double precision NOT NULL,
  home_lng  double precision NOT NULL
);
-- One row per friendship, smaller id first, so (a, b) and (b, a) can't both exist.
CREATE TABLE IF NOT EXISTS friendships (
  a  bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b  bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
CREATE INDEX IF NOT EXISTS friendships_b ON friendships (b);
-- Append-only. Written in batches by the history worker, never by the
-- gateways directly, so a slow database never slows live updates.
CREATE TABLE IF NOT EXISTS location_history (
  user_id  bigint NOT NULL,
  lat      double precision NOT NULL,
  lng      double precision NOT NULL,
  at       timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS location_history_user_at ON location_history (user_id, at DESC);
"""


def init() -> None:
    pool.open(wait=True)
    with pool.connection() as c:
        # Two API workers start together: only one creates and seeds.
        c.execute("SELECT pg_advisory_lock(2202)")
        try:
            c.execute(SCHEMA)
            if c.execute("SELECT count(*) FROM users").fetchone()[0] == 0:
                with c.cursor().copy("COPY users (id, name, home_lat, home_lng) FROM STDIN") as cp:
                    for row in seed.users(SEED_USERS, DEMO_USERS):
                        cp.write_row(row)
                with c.cursor().copy("COPY friendships (a, b) FROM STDIN") as cp:
                    for row in seed.friendships(SEED_USERS, DEMO_USERS):
                        cp.write_row(row)
                c.execute("SELECT setval('users_id_seq', (SELECT max(id) FROM users))")
            c.commit()
        finally:
            c.execute("SELECT pg_advisory_unlock(2202)")


def friend_ids(uid: int) -> list[int]:
    with pool.connection() as c:
        rows = c.execute(
            "SELECT b FROM friendships WHERE a = %s UNION ALL SELECT a FROM friendships WHERE b = %s", (uid, uid)
        ).fetchall()
    return [r[0] for r in rows]

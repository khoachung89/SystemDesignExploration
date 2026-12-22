from psycopg_pool import ConnectionPool

from .config import DATABASE_URL, SEED_COUNT
from . import seed

pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=10, open=False, kwargs={"autocommit": False})

SCHEMA = """
CREATE TABLE IF NOT EXISTS places (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  category    text NOT NULL,
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  rating      real NOT NULL DEFAULT 0,
  address     text NOT NULL DEFAULT '',
  hours       text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- Only used by the SQL comparison endpoint: a B-tree on (lat, lng) narrows
-- latitude well but scans every longitude in that band.
CREATE INDEX IF NOT EXISTS places_lat_lng ON places (lat, lng);
-- Transactional outbox: written in the same transaction as the place, then
-- relayed to the Redis stream. A crash between the two cannot lose a change.
CREATE TABLE IF NOT EXISTS outbox (
  id        bigserial PRIMARY KEY,
  op        text NOT NULL,
  place_id  bigint NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);
"""


def migrate_and_seed() -> int:
    with pool.connection() as c:
        c.execute("SELECT pg_advisory_lock(2101)")
        try:
            c.execute(SCHEMA)
            c.commit()
            n = c.execute("SELECT count(*) FROM places").fetchone()[0]
            if n == 0 and SEED_COUNT > 0:
                with c.cursor().copy("COPY places (name, category, lat, lng, rating) FROM STDIN") as cp:
                    cp.write(seed.copy_rows(SEED_COUNT).read())
                c.execute("ANALYZE places")
                c.commit()
                n = SEED_COUNT
            return n
        finally:
            c.execute("SELECT pg_advisory_unlock(2101)")
            c.commit()

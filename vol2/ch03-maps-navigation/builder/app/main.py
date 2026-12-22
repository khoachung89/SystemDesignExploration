"""One-shot job: build the city, write routing tiles, load names into PostgreSQL."""
from __future__ import annotations

import logging
import os
import time
from pathlib import Path

import psycopg

from .city import build
from .tiles import write_tiles
from .text import plain

logging.basicConfig(level=logging.INFO, format="%(asctime)s builder %(message)s")
log = logging.getLogger()

OUT = Path(os.getenv("TILES_DIR", "/data/routing"))
DB = os.getenv("DATABASE_URL", "postgresql://loidi:loidi@localhost:5432/loidi")

SCHEMA = """
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE IF NOT EXISTS streets (
  name  text PRIMARY KEY,
  plain text NOT NULL,              -- lower case, no Vietnamese marks: "pho hoa sua"
  cls   text NOT NULL,
  lat   double precision NOT NULL,  -- a point in the middle of the street
  lng   double precision NOT NULL,
  segments int NOT NULL
);
CREATE TABLE IF NOT EXISTS places (
  id    serial PRIMARY KEY,
  name  text NOT NULL,
  plain text NOT NULL,
  kind  text NOT NULL,
  lat   double precision NOT NULL,
  lng   double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS streets_trgm ON streets USING gin (plain gin_trgm_ops);
CREATE INDEX IF NOT EXISTS places_trgm ON places USING gin (plain gin_trgm_ops);
"""


def main() -> None:
    """MODE=tiles writes routing tiles only, MODE=db loads names only, MODE=all does both."""
    t0 = time.time()
    mode = os.getenv("MODE", "all")
    city = build()
    if mode in ("all", "tiles"):
        m = write_tiles(city, OUT)
        log.info("city: %d junctions, %d directed segments, %d routing tiles in %s", m["nodes"], m["edges"], len(m["tiles"]), OUT)
    if mode not in ("all", "db"):
        return

    by_name: dict[str, list] = {}
    for e in city.edges:
        a, b = city.nodes[e.a], city.nodes[e.b]
        by_name.setdefault(e.name, [e.cls, []])[1].append(((a.lat + b.lat) / 2, (a.lng + b.lng) / 2))
    for attempt in range(30):
        try:
            conn = psycopg.connect(DB, autocommit=True)
            break
        except psycopg.OperationalError:
            log.info("waiting for database")
            time.sleep(2)
    else:
        raise SystemExit("database never came up")
    with conn:
        conn.execute(SCHEMA)
        conn.execute("TRUNCATE streets, places RESTART IDENTITY")
        with conn.cursor().copy("COPY streets (name, plain, cls, lat, lng, segments) FROM STDIN") as cp:
            for name, (cls, mids) in by_name.items():
                mid = mids[len(mids) // 2]
                cp.write_row((name, plain(name), cls, mid[0], mid[1], len(mids)))
        with conn.cursor().copy("COPY places (name, plain, kind, lat, lng) FROM STDIN") as cp:
            for p in city.places:
                cp.write_row((p["name"], plain(p["name"]), p["kind"], p["lat"], p["lng"]))
    log.info("loaded %d streets and %d places, done in %.1f s", len(by_name), len(city.places), time.time() - t0)


if __name__ == "__main__":
    main()

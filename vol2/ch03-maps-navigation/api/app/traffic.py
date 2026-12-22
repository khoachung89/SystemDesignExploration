"""Traffic worker: turns raw GPS readings into a live speed for each road segment.

Reads the "gps" stream as a consumer group, so readings that were taken but
not finished are handed out again after a crash. For each driver it keeps
the previous reading; two readings give a speed and, through the matcher,
a segment. Each segment's speed is a moving average, written every couple of
seconds to one Redis hash per routing tile, where the router reads it.
"""
from __future__ import annotations

import logging
import os
import socket
import time

import redis

from . import config
from .matcher import Matcher, dist_m

logging.basicConfig(level=logging.INFO, format="%(asctime)s traffic %(message)s")
log = logging.getLogger()

ALPHA = 0.3        # weight of the newest reading in the moving average
FLUSH_S = 2.0
KEEP_S = 600       # a tile's speeds vanish ten minutes after the last car


def main() -> None:
    r = redis.Redis.from_url(config.REDIS_URL, decode_responses=True)
    while True:
        try:
            m = Matcher.from_store(config.TILES_URL)
            break
        except Exception as e:  # the object store may not be up yet
            log.info("waiting for routing tiles: %s", e)
            time.sleep(2)
    log.info("matcher ready: %d segments in %d grid cells", len(m.segs), len(m.grid))
    try:
        r.xgroup_create(config.GPS_STREAM, config.TRAFFIC_GROUP, id="0", mkstream=True)
    except redis.ResponseError:
        pass  # group already exists
    me = os.getenv("HOSTNAME", socket.gethostname())
    last: dict[str, tuple[float, float, float]] = {}
    speed: dict[tuple[str, int], float] = {}
    dirty: set[tuple[str, int]] = set()
    seen = matched = 0
    next_flush = time.time() + FLUSH_S
    backlog = True  # first read our own unfinished entries, then new ones
    while True:
        got = r.xreadgroup(config.TRAFFIC_GROUP, me, {config.GPS_STREAM: "0" if backlog else ">"}, count=2000, block=1000)
        entries = got[0][1] if got else []
        if backlog and not entries:
            backlog = False
        for _id, f in entries:
            seen += 1
            d, cur = f["d"], (float(f["lat"]), float(f["lng"]), float(f["t"]))
            prev = last.get(d)
            last[d] = cur
            if not prev or not (1 <= cur[2] - prev[2] <= 60):
                continue
            metres = dist_m(prev[:2], cur[:2])
            if metres < 1:
                kmh = 0.0
                seg = m.match(prev[:2], (cur[0] + 1e-6, cur[1]))  # standing still: any nearby segment
            else:
                kmh = metres / (cur[2] - prev[2]) * 3.6
                seg = m.match(prev[:2], cur[:2])
            if not seg:
                continue
            matched += 1
            key = (seg.tile, seg.id)
            kmh = min(kmh, seg.limit * 1.3)
            speed[key] = kmh if key not in speed else (1 - ALPHA) * speed[key] + ALPHA * kmh
            dirty.add(key)
        if entries:
            r.xack(config.GPS_STREAM, config.TRAFFIC_GROUP, *[i for i, _ in entries])
        if time.time() >= next_flush:
            now = int(time.time())
            pipe = r.pipeline(transaction=False)
            tiles = set()
            for tile, eid in dirty:
                pipe.hset(f"traffic:{tile}", str(eid), f"{speed[(tile, eid)]:.1f},{now}")
                tiles.add(tile)
            for t in tiles:
                pipe.expire(f"traffic:{t}", KEEP_S)
            pipe.hset("traffic:stats", mapping={"readings": seen, "matched": matched, "segments_known": len(speed),
                                                "drivers": len(last), "updated": now})
            pipe.execute()
            if dirty:
                log.info("readings %d, matched %d, %d segments updated in %d tiles", seen, matched, len(dirty), len(tiles))
            dirty.clear()
            next_flush = time.time() + FLUSH_S


if __name__ == "__main__":
    main()

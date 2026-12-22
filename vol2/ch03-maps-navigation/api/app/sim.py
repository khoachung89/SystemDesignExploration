"""Simulated drivers, so the traffic layer has something to show.

Each driver asks the router for a trip between two random spots, drives it
at roughly the speed limit (a fifth of it inside a made-up jam), records a
GPS reading every few seconds and uploads them in batches, like a phone
would. On arrival it picks a new destination.
"""
from __future__ import annotations

import json
import logging
import math
import os
import random
import time
import urllib.error
import urllib.request

from . import config
from .matcher import dist_m

logging.basicConfig(level=logging.INFO, format="%(asctime)s sim %(message)s")
log = logging.getLogger()

DRIVERS = int(os.getenv("SIM_DRIVERS", "250"))
READ_EVERY = 4.0    # seconds between GPS readings
UPLOAD_EVERY = 12.0  # seconds between uploads (batched)
TICK = 1.0


def get(url: str):
    with urllib.request.urlopen(url, timeout=10) as resp:
        return json.load(resp)


def post(url: str, body) -> None:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    urllib.request.urlopen(req, timeout=10).read()


class Driver:
    def __init__(self, i: int, bbox, rnd: random.Random):
        self.id = f"sim-{i}"
        self.bbox, self.rnd = bbox, rnd
        self.route: list[tuple[float, float]] = []
        self.limits: list[float] = []
        self.leg = 0      # index of the segment being driven
        self.into = 0.0   # metres along it
        self.buffer: list[dict] = []
        self.next_read = time.time() + rnd.uniform(0, READ_EVERY)
        self.next_upload = time.time() + rnd.uniform(0, UPLOAD_EVERY)
        self.mood = rnd.uniform(0.75, 1.0)  # some drivers are slower than others

    def spot(self):
        la0, ln0, la1, ln1 = self.bbox
        return self.rnd.uniform(la0, la1), self.rnd.uniform(ln0, ln1)

    def plan(self) -> bool:
        a = self.where() if self.route else self.spot()
        b = self.spot()
        try:
            rt = get(f"{config.ROUTER_URL}/v1/route?from={a[0]:.6f},{a[1]:.6f}&to={b[0]:.6f},{b[1]:.6f}&traffic=1")
        except (urllib.error.URLError, OSError):
            return False
        pts = [tuple(p) for p in rt["points"]]
        if len(pts) < 2:
            return False
        self.route, self.limits, self.leg, self.into = pts, rt["limits"], 0, 0.0
        return True

    def where(self) -> tuple[float, float]:
        if self.leg >= len(self.route) - 1:
            return self.route[-1]
        a, b = self.route[self.leg], self.route[self.leg + 1]
        L = dist_m(a, b) or 1
        t = min(1.0, self.into / L)
        return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t

    def step(self, dt: float, jams: list[dict]) -> None:
        if not self.route or self.leg >= len(self.route) - 1:
            if not self.plan():
                return
        here = self.where()
        kmh = self.limits[self.leg] * self.mood
        for j in jams:
            if dist_m(here, (j["lat"], j["lng"])) <= j["radius_m"]:
                kmh = min(kmh, self.limits[self.leg] * 0.2)
        move = kmh / 3.6 * dt
        while move > 0 and self.leg < len(self.route) - 1:
            L = dist_m(self.route[self.leg], self.route[self.leg + 1])
            left = L - self.into
            if move < left:
                self.into += move
                move = 0
            else:
                move -= left
                self.leg += 1
                self.into = 0.0

    def gps(self, now: float) -> None:
        if now >= self.next_read and self.route:
            lat, lng = self.where()
            jitter = 3 / 111_320  # a few metres of GPS noise
            self.buffer.append({"lat": lat + self.rnd.gauss(0, jitter), "lng": lng + self.rnd.gauss(0, jitter), "t": now})
            self.next_read = now + READ_EVERY

    def upload(self, now: float) -> bool:
        if now < self.next_upload or not self.buffer:
            return False
        batch, self.buffer = self.buffer, []
        self.next_upload = now + UPLOAD_EVERY
        try:
            post(f"{config.API_URL}/v1/locations", {"driver": self.id, "points": batch})
            return True
        except (urllib.error.URLError, OSError):
            return False


def main() -> None:
    rnd = random.Random(int(os.getenv("SIM_SEED", "11")))
    while True:
        try:
            bbox = get(f"{config.ROUTER_URL}/v1/manifest")["bbox"]
            break
        except (urllib.error.URLError, OSError):
            log.info("waiting for the router")
            time.sleep(2)
    # Keep trips inside the ring road, where the streets are.
    la0, ln0, la1, ln1 = bbox
    pad_la, pad_ln = (la1 - la0) * 0.12, (ln1 - ln0) * 0.12
    inner = [la0 + pad_la, ln0 + pad_ln, la1 - pad_la, ln1 - pad_ln]
    drivers = [Driver(i, inner, random.Random(rnd.random())) for i in range(DRIVERS)]
    jams: list[dict] = []
    next_jams = 0.0
    uploads = 0
    last_log = time.time()
    while True:
        t0 = time.time()
        if t0 >= next_jams:
            try:
                jams = get(f"{config.API_URL}/api/incidents")
            except (urllib.error.URLError, OSError):
                pass
            next_jams = t0 + 5
        for d in drivers:
            d.step(TICK, jams)
            d.gps(t0)
            uploads += d.upload(t0)
        if t0 - last_log > 30:
            moving = sum(1 for d in drivers if d.route)
            log.info("%d drivers on the road, %d uploads so far, %d jams", moving, uploads, len(jams))
            last_log = t0
        time.sleep(max(0.0, TICK - (time.time() - t0)))


if __name__ == "__main__":
    main()

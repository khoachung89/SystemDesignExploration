"""HTTP API for the chapter 2 estimation workbench."""

from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel

from . import availability, bench, db
from .estimator import Estimate, Scenario, estimate
from .presets import PRESETS
from .units import powers_of_two

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")
_bench_lock = threading.Lock()  # one benchmark at a time, or they skew each other


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    yield
    db.pool.close()


app = FastAPI(title="Ch02 · Back-of-the-envelope estimation", lifespan=lifespan)


@app.get("/healthz")
def health():
    return {"status": "ok"}


@app.get("/api/presets")
def presets():
    return {k: v.model_dump() for k, v in PRESETS.items()}


@app.post("/api/estimate", response_model=Estimate)
def run_estimate(s: Scenario):
    return estimate(s)


@app.get("/api/estimate/{preset}", response_model=Estimate)
def run_preset(preset: str):
    if preset not in PRESETS:
        raise HTTPException(404, f"unknown preset, try one of {sorted(PRESETS)}")
    return estimate(PRESETS[preset])


@app.get("/api/availability")
def availability_table():
    return availability.nines_table()


class Chain(BaseModel):
    components_pct: list[float]
    redundant_copies: int = 1


@app.post("/api/availability/chain")
def availability_chain(c: Chain):
    """Availability of a request path that needs every component, where each
    component may run as N redundant copies."""
    if not c.components_pct or any(not 0 < a < 100 for a in c.components_pct):
        raise HTTPException(400, "each component needs an availability between 0 and 100")
    per_component = [availability.parallel(a, c.redundant_copies) for a in c.components_pct]
    total = availability.serial(*per_component)
    return {"per_component_pct": per_component, "total_pct": total, **availability.downtime(min(total, 99.9999999))}


@app.get("/api/powers-of-two")
def powers():
    return powers_of_two()


@app.get("/api/scenarios")
def scenarios():
    return db.list_scenarios()


@app.post("/api/scenarios", status_code=201)
def save(s: Scenario):
    return db.save_scenario(s.name, s.model_dump())


@app.delete("/api/scenarios/{scenario_id}", status_code=204)
def delete(scenario_id: int):
    if not db.delete_scenario(scenario_id):
        raise HTTPException(404, "not found")


@app.post("/api/benchmark")
def benchmark(scale: float = Query(1.0, gt=0, le=1)):
    if not _bench_lock.acquire(blocking=False):
        raise HTTPException(409, "a benchmark is already running")
    try:
        return bench.run(db.DATABASE_URL, REDIS_URL, scale)
    finally:
        _bench_lock.release()

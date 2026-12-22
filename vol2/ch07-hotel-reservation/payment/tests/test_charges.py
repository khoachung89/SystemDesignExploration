"""Needs a PostgreSQL database; set DATABASE_URL to an empty test database."""
import os

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL not set")


@pytest.fixture()
def client():
    from app.main import app, mode

    mode.update(fail_pct=0, delay_ms=0)
    with TestClient(app) as c:
        with __import__("psycopg").connect(os.environ["DATABASE_URL"]) as conn:
            conn.execute("TRUNCATE charges")
        yield c


def test_same_key_charges_once(client):
    body = {"idempotency_key": "11111111-aaaa#1", "amount_vnd": 1_500_000}
    first = client.post("/charges", json=body).json()
    again = client.post("/charges", json=body).json()
    assert first["status"] == "succeeded" and first["repeat"] is False
    assert again["status"] == "succeeded" and again["repeat"] is True
    assert len(client.get("/charges").json()) == 1


def test_same_key_other_amount_is_refused(client):
    client.post("/charges", json={"idempotency_key": "22222222-bbbb#1", "amount_vnd": 100_000})
    r = client.post("/charges", json={"idempotency_key": "22222222-bbbb#1", "amount_vnd": 999_000})
    assert r.status_code == 422


def test_refund_twice_is_fine(client):
    client.post("/charges", json={"idempotency_key": "33333333-cccc#1", "amount_vnd": 100_000})
    a = client.post("/charges/33333333-cccc#1/refund".replace("#", "%23")).json()
    b = client.post("/charges/33333333-cccc#1/refund".replace("#", "%23")).json()
    assert a["status"] == b["status"] == "refunded"

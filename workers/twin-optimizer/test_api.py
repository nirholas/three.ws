"""HTTP layer: auth, validation and a real solve through the endpoints."""
import os

os.environ["API_KEY"] = "test-key"

from fastapi.testclient import TestClient  # noqa: E402

from main import app  # noqa: E402
from test_solver import line, small_problem  # noqa: E402

client = TestClient(app)
AUTH = {"Authorization": "Bearer test-key"}


def test_health_is_open():
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["ok"]


def test_post_routes_need_the_key():
    assert client.post("/optimize", json={"problem": small_problem()}).status_code == 401
    assert client.post("/simulate", json={"stations": line()}, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_optimize_solves_and_validates():
    ok = client.post("/optimize", json={"problem": small_problem(), "time_limit": 3}, headers=AUTH)
    assert ok.status_code == 200 and ok.json()["ok"] and len(ok.json()["assign"]) == 3
    bad = small_problem()
    bad["items"][0]["allowed"] = [99]
    assert client.post("/optimize", json={"problem": bad}, headers=AUTH).status_code == 400
    assert client.post("/optimize", json={}, headers=AUTH).status_code == 400


def test_simulate_endpoint_and_validation():
    r = client.post("/simulate", json={"stations": line()}, headers=AUTH)
    assert r.status_code == 200 and r.json()["bottleneck"] == "B"
    bad = client.post("/simulate", json={"stations": [{"id": "A", "cycle": 0, "quantity": 1}]}, headers=AUTH)
    assert bad.status_code == 400

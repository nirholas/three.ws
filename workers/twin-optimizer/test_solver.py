"""Checks the optimizer against brute force and the simulator against hand calculations."""
import itertools
import math

from solver import cost, optimize, simulate


def small_problem():
    # Four slots on a line at x = 0, 2, 4, 6; the depot is at x = 0. Three machines, a chain 0 -> 1 -> 2.
    slots = [{"x": 2.0 * i, "z": 0.0} for i in range(4)]
    items = [
        {"uid": "a", "allowed": [0, 1, 2, 3], "depotWeight": 10},
        {"uid": "b", "allowed": [0, 1, 2, 3], "depotWeight": 1},
        {"uid": "c", "allowed": [1, 2, 3], "depotWeight": 5},
    ]
    return {"slots": slots, "items": items, "depot": {"x": 0.0, "z": 0.0}, "edges": [[0, 1, 4], [1, 2, 4]], "anchors": [[2, 6.0, 3.0, 2]]}


def test_cpsat_matches_brute_force():
    p = small_problem()
    best = math.inf
    for perm in itertools.permutations(range(4), 3):
        if all(perm[i] in p["items"][i]["allowed"] for i in range(3)):
            best = min(best, cost(p, list(perm)))
    out = optimize(p, time_limit=5, workers=1)
    assert out["ok"] and out["optimal"]
    assert abs(out["cost"] - best) < 1e-6, (out["cost"], best)
    assert len(set(out["assign"])) == 3


def test_infeasible_is_reported():
    p = small_problem()
    p["items"][0]["allowed"] = [0]
    p["items"][1]["allowed"] = [0]
    out = optimize(p, time_limit=2, workers=1)
    assert not out["ok"] and out["error"] == "infeasible"


def line():
    # Capacities per hour: A 120, B 60, C 180 (two machines). B is the bottleneck.
    return [
        {"id": "A", "name": "Saw", "cycle": 30, "quantity": 1, "operators": 1, "buffer": 5},
        {"id": "B", "name": "Mill", "cycle": 60, "quantity": 1, "operators": 1, "buffer": 5},
        {"id": "C", "name": "Paint", "cycle": 40, "quantity": 2, "operators": 2, "buffer": 5},
    ]


def test_bottleneck_and_throughput_match_hand_calculation():
    out = simulate(line())
    assert out["ok"] and out["bottleneck"] == "B"
    assert abs(out["theoreticalPerHour"] - 60) < 1e-9
    # 8 h at 60 per hour, minus the pipeline still filling at the start and the part in flight at the end.
    assert 8 * 60 - 3 <= out["completed"] <= 8 * 60
    b = next(s for s in out["stations"] if s["id"] == "B")
    assert b["utilization"] > 0.98
    a = next(s for s in out["stations"] if s["id"] == "A")
    assert a["blocked"] > 0.4  # the saw is twice as fast as the mill and waits with a full buffer

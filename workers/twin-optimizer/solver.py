"""
Layout optimizer and shift simulator for the factory twin.

optimize(problem):  OR-Tools CP-SAT (Apache-2.0) places machines on the slot
grid the browser built, minimising the same objective the browser evaluates:
sum of weight times Manhattan distance, from the depot and between
consecutive process steps. Distances are scaled to integer centimetres.

simulate(stations): SimPy (MIT) runs the same serial line with finite buffers
as src/twin/simulate.js: a machine takes a part from its input buffer, holds
one operator while it works for the cycle time, then pushes the part into the
next station's buffer and waits (blocked) when that buffer is full.
"""

from __future__ import annotations

import math
import time
from typing import Any

import simpy
from ortools.sat.python import cp_model

SCALE = 100  # metres to integer centimetres


def _manhattan(ax: float, az: float, bx: float, bz: float) -> float:
    return abs(ax - bx) + abs(az - bz)


def cost(problem: dict[str, Any], assign: list[int]) -> float:
    slots = problem["slots"]
    depot = problem["depot"]
    total = 0.0
    for i, item in enumerate(problem["items"]):
        s = slots[assign[i]]
        total += item["depotWeight"] * _manhattan(s["x"], s["z"], depot["x"], depot["z"])
    for a, b, w in problem["edges"]:
        p, q = slots[assign[a]], slots[assign[b]]
        total += w * _manhattan(p["x"], p["z"], q["x"], q["z"])
    for i, x, z, w in problem.get("anchors", []):
        s = slots[assign[i]]
        total += w * _manhattan(s["x"], s["z"], x, z)
    return total


def optimize(problem: dict[str, Any], time_limit: float = 10.0, workers: int = 4) -> dict[str, Any]:
    slots = problem["slots"]
    items = problem["items"]
    depot = problem["depot"]
    n_slots = len(slots)
    t0 = time.monotonic()

    model = cp_model.CpModel()
    # pos[i] is the slot index of item i; one machine per slot.
    pos = []
    for i, item in enumerate(items):
        allowed = sorted(set(int(s) for s in item["allowed"]))
        if not allowed:
            return {"ok": False, "error": "infeasible", "message": f"{item['uid']} has no allowed slot"}
        pos.append(model.NewIntVarFromDomain(cp_model.Domain.FromValues(allowed), f"pos{i}"))
    model.AddAllDifferent(pos)

    def d_slot(s: int, t: int) -> int:
        return int(round(_manhattan(slots[s]["x"], slots[s]["z"], slots[t]["x"], slots[t]["z"]) * SCALE))

    terms = []
    for i, item in enumerate(items):
        w = float(item["depotWeight"])
        if w <= 0:
            continue
        table = [int(round(_manhattan(s["x"], s["z"], depot["x"], depot["z"]) * SCALE * w)) for s in slots]
        v = model.NewIntVar(0, max(table), f"dep{i}")
        model.AddElement(pos[i], table, v)
        terms.append(v)
    for k, (a, b, w) in enumerate(problem["edges"]):
        # Index into the flattened distance matrix: pos[a] * n_slots + pos[b].
        flat = [int(round(d_slot(s, t) * float(w))) for s in range(n_slots) for t in range(n_slots)]
        idx = model.NewIntVar(0, n_slots * n_slots - 1, f"idx{k}")
        model.Add(idx == pos[a] * n_slots + pos[b])
        v = model.NewIntVar(0, max(flat), f"edge{k}")
        model.AddElement(idx, flat, v)
        terms.append(v)
    for k, (i, x, z, w) in enumerate(problem.get("anchors", [])):
        table = [int(round(_manhattan(s["x"], s["z"], x, z) * SCALE * float(w))) for s in slots]
        v = model.NewIntVar(0, max(table), f"anc{k}")
        model.AddElement(pos[i], table, v)
        terms.append(v)
    model.Minimize(sum(terms) if terms else 0)

    hint = problem.get("hint")
    if hint and len(hint) == len(items):
        for var, s in zip(pos, hint):
            model.AddHint(var, int(s))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit)
    solver.parameters.num_workers = int(workers)
    solver.parameters.random_seed = 7
    status = solver.Solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {"ok": False, "error": "infeasible", "message": "No placement satisfies the constraints."}
    assign = [int(solver.Value(v)) for v in pos]
    return {
        "ok": True,
        "engine": "ortools-cpsat",
        "assign": assign,
        "cost": cost(problem, assign),
        "optimal": status == cp_model.OPTIMAL,
        "bound": solver.BestObjectiveBound() / SCALE,
        "ms": int((time.monotonic() - t0) * 1000),
    }


def _servers(s: dict[str, Any]) -> int:
    quantity = int(s.get("quantity", 1))
    operators = int(s.get("operators", quantity))
    return max(1, min(quantity, operators))


def simulate(stations: list[dict[str, Any]], shift_seconds: float = 8 * 3600, bucket_seconds: float = 300) -> dict[str, Any]:
    if not stations:
        return {"ok": False, "error": "no_stations", "message": "No process rows."}
    n = len(stations)
    env = simpy.Environment()
    caps = [max(1, int(s.get("buffer", 5))) for s in stations]
    # buffers[k] is the input buffer of station k; station 0 always has material.
    buffers = [None] + [simpy.Store(env, capacity=caps[k]) for k in range(1, n)]
    operators = [simpy.Resource(env, capacity=_servers(s)) for s in stations]
    busy = [0.0] * n
    blocked = [0.0] * n
    n_buckets = math.ceil(shift_seconds / bucket_seconds)
    b_busy = [[0.0] * n for _ in range(n_buckets)]
    b_block = [[0.0] * n for _ in range(n_buckets)]
    b_done = [0] * n_buckets
    completed = [0]

    def add(table: list[list[float]], k: int, start: float, end: float) -> None:
        start, end = min(start, shift_seconds), min(end, shift_seconds)
        b = int(start // bucket_seconds)
        while start < end and b < n_buckets:
            hi = min(end, (b + 1) * bucket_seconds)
            table[b][k] += hi - start
            start = hi
            b += 1

    def machine(k: int):
        cycle = float(stations[k]["cycle"])
        while True:
            if k > 0:
                yield buffers[k].get()
            with operators[k].request() as req:
                yield req
                t = env.now
                yield env.timeout(cycle)
                busy[k] += min(env.now, shift_seconds) - min(t, shift_seconds)
                add(b_busy, k, t, env.now)
            t = env.now
            if k == n - 1:
                completed[0] += 1
                if env.now <= shift_seconds:
                    b_done[min(n_buckets - 1, int(env.now // bucket_seconds))] += 1
            else:
                yield buffers[k + 1].put(1)
                blocked[k] += min(env.now, shift_seconds) - min(t, shift_seconds)
                add(b_block, k, t, env.now)

    for k in range(n):
        for _ in range(_servers(stations[k])):
            env.process(machine(k))
    env.run(until=shift_seconds)

    out = []
    for k, s in enumerate(stations):
        srv = _servers(s)
        denom = srv * shift_seconds
        util = busy[k] / denom
        blk = blocked[k] / denom
        out.append({
            "id": s["id"],
            "name": s.get("name", s["id"]),
            "servers": srv,
            "cycle": float(s["cycle"]),
            "buffer": caps[k],
            "capacityPerHour": 3600.0 * srv / float(s["cycle"]),
            "utilization": util,
            "blocked": blk,
            "starved": max(0.0, 1.0 - util - blk),
        })
    best = 0
    for k in range(1, n):
        a, b = out[k], out[best]
        if a["utilization"] > b["utilization"] + 1e-6 or (
            abs(a["utilization"] - b["utilization"]) <= 1e-6 and a["capacityPerHour"] < b["capacityPerHour"]
        ):
            best = k
    cum = 0
    timeline = []
    for i in range(n_buckets):
        cum += b_done[i]
        stations_t = []
        for k in range(n):
            denom = _servers(stations[k]) * bucket_seconds
            bu = b_busy[i][k] / denom
            bl = b_block[i][k] / denom
            stations_t.append({"busy": bu, "blocked": bl, "starved": max(0.0, 1.0 - bu - bl)})
        timeline.append({"t": i * bucket_seconds, "completed": cum, "stations": stations_t})
    return {
        "ok": True,
        "engine": "simpy",
        "shiftSeconds": shift_seconds,
        "bucketSeconds": bucket_seconds,
        "completed": completed[0],
        "throughputPerHour": completed[0] * 3600.0 / shift_seconds,
        "theoreticalPerHour": min(o["capacityPerHour"] for o in out),
        "bottleneck": out[best]["id"],
        "stations": out,
        "timeline": timeline,
    }

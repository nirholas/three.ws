"""Runs the drop check on one OpenUSD asset and returns its report.

    python simulate.py asset.usd [--seed 0] [--time-limit 6]

Prints the report as JSON. Exit code: 0 passed, 1 failed, 2 nothing was checked
(the file cannot be judged, there is nothing to drop, or the engine failed).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import resource
import subprocess
import sys
import time
from dataclasses import asdict, replace

import checks
import engine_newton
import stage_io

log = logging.getLogger("sim-validate")

DEFAULT_SEED = 0
TIMEOUT_SECONDS = float(os.environ.get("CHECK_TIMEOUT_SECONDS", "600"))
MEMORY_BYTES = int(os.environ.get("CHECK_MEMORY_BYTES", str(8 * 1024 * 1024 * 1024)))


def simulate_isolated(asset_path: str, seed: int = DEFAULT_SEED) -> dict:
    """The same report from a separate process with limits, for files from strangers.

    A few kilobytes of USD can crash the parser or describe millions of prims.
    """
    def limit() -> None:
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

    env = {k: v for k, v in os.environ.items() if k.startswith(("PATH", "HOME", "LANG", "LC_", "TMPDIR", "PYTHON", "WARP_"))}
    command = [sys.executable, os.path.abspath(__file__), asset_path, "--seed", str(seed), "--self-contained"]
    try:
        proc = subprocess.run(command, capture_output=True, text=True, timeout=TIMEOUT_SECONDS, env=env, preexec_fn=limit)
    except subprocess.TimeoutExpired as exc:
        raise ValueError(f"checking this file took longer than {TIMEOUT_SECONDS:g} seconds") from exc
    if proc.stdout.strip():
        return json.loads(proc.stdout)
    marker = f"cannot check {asset_path}: "
    if proc.returncode == 2 and marker in proc.stderr:
        raise ValueError(proc.stderr.split(marker, 1)[1].strip().replace(os.path.dirname(asset_path) + os.sep, ""))
    log.warning("the check stopped with exit code %s: %s", proc.returncode, proc.stderr[-500:])
    raise ValueError("the check stopped while reading this file; it may be nested too deeply or need too much memory")


def simulate(asset_path: str, seed: int = DEFAULT_SEED, time_limit: float | None = None) -> dict:
    """The report for one asset. Raises ValueError when the file cannot be judged."""
    started = time.monotonic()
    body, info = stage_io.read_asset(asset_path)
    report = {"checker": checks.CHECKER_VERSION, "status": "not_applicable", "causes": [], "advice": [],
              "asset": asdict(info)}
    if body is None:
        report["reason"] = ("the rigid body is kinematic: animation moves it, so it is not dropped" if info.kinematic
                            else "the default prim has no enabled rigid body, so there is nothing to drop")
        return report

    placements = checks.place_drops(body, checks.drop_orientations(seed))
    try:
        out = engine_newton.run(asset_path, placements, time_limit=time_limit)
    except Exception as exc:  # an engine fault says nothing about the asset, so it is not a failure
        log.exception("the engine failed")
        return report | {"status": "unavailable", "reason": f"newton: {exc}"[:600]}

    # Values the file leaves to the engine are taken from the engine.
    imported = out["imported"]
    body = replace(
        body,
        center_of_mass=imported["center_of_mass"] if body.center_of_mass is None else body.center_of_mass,
        inertia=imported["inertia"] if body.inertia is None else body.inertia,
    )
    drops = [{"orientation": p.orientation.name,
              "quat_xyzw": [round(v, 6) for v in p.orientation.quat_xyzw],
              "start_position_m": [round(v, 4) for v in p.position],
              **checks.analyze_drop(body, trace)} for p, trace in zip(placements, out["traces"])]
    causes = {c for d in drops for c in d["causes"]}
    if any(abs(m - body.mass_kg) > 1e-3 * max(1.0, body.mass_kg) for m in imported["mass_kg"]):
        causes.add("mass_not_imported")
    causes = sorted(causes)
    return report | {
        "status": "failed" if causes else "passed",
        "causes": causes,
        "advice": checks.advice_for(causes),
        "body": {"mass_kg": round(body.mass_kg, 4), "extent_m": [round(float(v), 4) for v in body.extent],
                 "center_of_mass_m": [round(float(v), 4) for v in body.center_of_mass]},
        "engine": out["engine"],
        "seed": seed,
        "summary": checks.summarize(drops),
        "drops": drops,
        "thresholds": checks.thresholds_record(),
        "seconds": round(time.monotonic() - started, 1),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("usd")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--time-limit", type=float, default=None, help="seconds of simulated time per drop")
    ap.add_argument("--self-contained", action="store_true", help="refuse a file that uses files outside its folder")
    a = ap.parse_args(argv)
    try:
        if a.self_contained:
            stage_io.refuse_outside_files(a.usd)
        report = simulate(a.usd, a.seed, a.time_limit)
    except Exception as exc:  # any error means no verdict, and exit code 1 is a verdict
        print(f"cannot check {a.usd}: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2))
    return {"passed": 0, "failed": 1}.get(report["status"], 2)


if __name__ == "__main__":
    sys.exit(main())

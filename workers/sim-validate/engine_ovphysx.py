"""Drop the asset in NVIDIA ovphysx (PhysX 5 through ovstage) and return one trace per drop.

ovphysx loads the physics scene stage_io.write_physics_scene authored (the
asset referenced once per drop orientation over a static ground box), steps
it at the checker's fixed timestep in PhysX CPU mode, and reads every rigid
body's pose and velocities after each step.

CPU mode is chosen for determinism: the PhysX CPU pipeline gives the same
result for the same scene and step sequence, which the GPU pipeline does not
promise. The process still runs on the GPU service: the ovphysx binaries are
licensed solely to run on systems with NVIDIA GPUs (NVIDIA Software License
Agreement, Product Specific Terms for AI Products, section 8.15).

ovstage carries its own USD build, and one process may load only one USD
image, so the simulation runs in a child process (`python engine_ovphysx.py
--spec ... --out ...`) and never shares a process with pxr.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from importlib import metadata
from pathlib import Path

import numpy as np

from checks import THRESHOLDS, Placement, Trace

READ_ATTRIBUTES = ["position", "orientation", "linearVelocity", "angularVelocity"]
POSE_TOLERANCE = 1e-3  # m and quaternion units: how closely the first read must match the authored pose


def installed_version() -> str | None:
    try:
        return metadata.version("ovphysx")
    except metadata.PackageNotFoundError:
        return None


def run(scene_path: str, body_paths: list[str], placements: list[Placement], work_dir: str,
        time_limit: float | None = None, timeout_s: float = 900.0) -> dict:
    """Run the child process and turn its output into traces."""
    spec = {
        "scene": scene_path,
        "bodies": body_paths,
        "positions": [list(p.position) for p in placements],
        "quats_xyzw": [list(p.orientation.quat_xyzw) for p in placements],
        "timestep": THRESHOLDS["timestep"].value,
        "time_limit": time_limit if time_limit is not None else THRESHOLDS["time_limit"].value,
        "rest_window": THRESHOLDS["rest_window"].value,
        "rest_linear": THRESHOLDS["rest_linear_speed"].value,
        "rest_angular": THRESHOLDS["rest_angular_speed"].value,
    }
    spec_path = Path(work_dir) / "ovphysx-spec.json"
    out_path = Path(work_dir) / "ovphysx-out.json"
    spec_path.write_text(json.dumps(spec))
    started = time.monotonic()
    proc = subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), "--spec", str(spec_path), "--out", str(out_path)],
        capture_output=True, text=True, timeout=timeout_s, cwd=work_dir,
        env={**os.environ, "WARP_CACHE_PATH": os.environ.get("WARP_CACHE_PATH", str(Path(work_dir) / "warp-cache"))},
    )
    if proc.returncode != 0 or not out_path.exists():
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-6:]
        raise RuntimeError("ovphysx run failed: " + " | ".join(tail)[:600])
    out = json.loads(out_path.read_text())
    t = np.asarray(out["t"], dtype=np.float64)
    traces = []
    for b in out["bodies"]:
        traces.append(Trace.from_lists(t, b["pos"], b["quat"], b["lin_vel"], b["ang_vel"]))
    return {
        "traces": traces,
        "engine": {
            "name": "ovphysx",
            "version": out["version"],
            "device": "cpu",
            "solver": {"type": "PhysX 5 (ovphysx defaults)", "timestep_s": spec["timestep"],
                       "cpu_mode": True, "quaternion_order": out["quaternion_order"]},
            "simulated_s": round(float(t[-1]), 3),
            # Timing is kept for our own capacity planning and is never published:
            # the NVIDIA SLA (section 8.9) bars disclosing performance data without consent.
            "wall_s_internal": round(time.monotonic() - started, 2),
        },
    }


# ---------------------------------------------------------------- child process

def _match_order(raw_quats: np.ndarray, expected_xyzw: np.ndarray) -> str:
    """Which component order the engine reports, proven against the authored start poses."""
    def close(a, b):
        return np.minimum(np.abs(a - b).max(axis=1), np.abs(a + b).max(axis=1)).max() <= POSE_TOLERANCE
    if close(raw_quats, expected_xyzw):
        return "xyzw"
    if close(raw_quats[:, [1, 2, 3, 0]], expected_xyzw):
        return "wxyz"
    raise RuntimeError("the engine's start orientations match the authored poses in neither xyzw nor wxyz order")


def _child(spec_path: str, out_path: str) -> int:
    import ovphysx
    import ovstage
    from ovphysx import PhysX
    from ovphysx.population import physics_population_descs
    from ovphysx.samples.python_samples.schema_support import physx_schema_paths
    from ovphysx.types import ObjectScope, SimObjectType

    spec = json.loads(Path(spec_path).read_text())
    wanted = spec["bodies"]
    dt = float(spec["timestep"])
    frames = int(round(float(spec["time_limit"]) / dt))

    PhysX.set_cpu_mode(True)
    physx = PhysX()
    schemas = [str(p) for p in physx_schema_paths()]
    try:
        schemas.append(str(ovphysx.newton_schema_root()))
    except FileNotFoundError:
        pass  # the Newton schema package is optional for a pure UsdPhysics scene
    ovstage.population.register_usd_schemas(schemas)
    stage = ovstage.Stage("threews-sim-validate")

    def read() -> dict[str, np.ndarray]:
        cols: dict[str, np.ndarray] = {}
        with physx.read_sync(SimObjectType.RIGID_BODY, READ_ATTRIBUTES, scope=ObjectScope.ALL) as result:
            paths = result.dictionary
            for group in result.groups:
                if group.is_delete or group.is_array or not group.tensors:
                    continue
                name = paths.token_to_string(group.attribute)
                rows = paths.get_path_strings(group.prim_list)
                arr = np.array(group.tensors[0].numpy(), dtype=np.float64).reshape(len(rows), -1)
                index = {p: i for i, p in enumerate(rows)}
                missing = [p for p in wanted if p not in index]
                if missing:
                    raise RuntimeError(f"ovphysx did not simulate {missing[0]} as a rigid body")
                cols[name] = arr[[index[p] for p in wanted]]
        for need in READ_ATTRIBUTES:
            if need not in cols:
                raise RuntimeError(f"ovphysx returned no {need} column")
        return cols

    try:
        ovstage.population.open_usd_with_desc(
            stage, spec["scene"], ordinal=1, time=ovstage.population.DEFAULT_TIME,
            descs=physics_population_descs(rendering=True))
        stage.advance_write_floor(ordinal=1).wait()
        physx.wait_task(physx.attach_ovstage(stage, read_ordinal=1))

        first = read()
        expected_pos = np.asarray(spec["positions"], dtype=np.float64)
        if np.abs(first["position"] - expected_pos).max() > POSE_TOLERANCE:
            raise RuntimeError("ovphysx start positions do not match the authored drop poses")
        order = _match_order(first["orientation"], np.asarray(spec["quats_xyzw"], dtype=np.float64))

        def to_xyzw(q: np.ndarray) -> np.ndarray:
            return q if order == "xyzw" else q[:, [1, 2, 3, 0]]

        t_hist = [0.0]
        hist = {k: [first[k] if k != "orientation" else to_xyzw(first[k])] for k in READ_ATTRIBUTES}
        rest_since = None
        for f in range(1, frames + 1):
            physx.step_sync(dt)
            cols = read()
            t = f * dt
            t_hist.append(t)
            for k in READ_ATTRIBUTES:
                hist[k].append(to_xyzw(cols[k]) if k == "orientation" else cols[k])
            lin = np.linalg.norm(cols["linearVelocity"], axis=1)
            ang = np.linalg.norm(cols["angularVelocity"], axis=1)
            if t > 0.5 and (lin < spec["rest_linear"]).all() and (ang < spec["rest_angular"]).all():
                rest_since = t if rest_since is None else rest_since
                if t - rest_since >= spec["rest_window"] + dt:
                    break
            else:
                rest_since = None
    finally:
        try:
            physx.wait_task(physx.detach_ovstage())
        finally:
            physx.destroy()
            stage.destroy()

    stacked = {k: np.stack(v) for k, v in hist.items()}  # (F, n, c)
    out = {
        "version": installed_version(),
        "quaternion_order": order,
        "t": t_hist,
        "bodies": [{
            "path": p,
            "pos": stacked["position"][:, i].tolist(),
            "quat": stacked["orientation"][:, i].tolist(),
            "lin_vel": stacked["linearVelocity"][:, i].tolist(),
            "ang_vel": stacked["angularVelocity"][:, i].tolist(),
        } for i, p in enumerate(wanted)],
    }
    Path(out_path).write_text(json.dumps(out))
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    sys.exit(_child(a.spec, a.out))

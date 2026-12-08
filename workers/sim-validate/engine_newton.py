"""Drop the asset in Newton (Apache-2.0, Warp based) and return one trace per drop.

Newton is the second, independent engine: it parses UsdPhysics from the
exported file itself (RigidBodyAPI, MassAPI, convex-hull CollisionAPI,
PhysicsMaterialAPI) and builds its own scene, so it shares no scene file and
no code path with the ovphysx run. When the two disagree the report keeps
both.

Runs on CUDA when Warp sees a GPU, otherwise on CPU, with the XPBD solver in
Warp's run-to-run deterministic mode, so a fixed seed gives the same verdict.
"""

from __future__ import annotations

import time

import numpy as np

from checks import THRESHOLDS, Placement, Trace

ITERATIONS = 10
SUBSTEPS = 4  # XPBD needs substeps for stiff contact; 4 x 240 Hz matches the exporter drop test's 960 Hz.


def _rest_reached(lin: np.ndarray, ang: np.ndarray) -> np.ndarray:
    return (np.linalg.norm(lin, axis=1) < THRESHOLDS["rest_linear_speed"].value) & (
        np.linalg.norm(ang, axis=1) < THRESHOLDS["rest_angular_speed"].value)


def run(asset_path: str, placements: list[Placement], time_limit: float | None = None,
        device: str | None = None) -> dict:
    import warp as wp

    wp.config.quiet = True
    import newton

    dev = device or ("cuda:0" if wp.is_cuda_available() else "cpu")
    dt = THRESHOLDS["timestep"].value
    limit = time_limit if time_limit is not None else THRESHOLDS["time_limit"].value
    window = THRESHOLDS["rest_window"].value

    builder = newton.ModelBuilder()
    builder.add_ground_plane()
    roots = []
    for p in placements:
        first = builder.body_count
        builder.add_usd(asset_path, xform=wp.transform(p.position, wp.quat(*p.orientation.quat_xyzw)),
                        floating=True, load_visual_shapes=False)
        if builder.body_count == first:
            raise ValueError("Newton found no rigid body in the asset")
        roots.append(first)
    model = builder.finalize(device=dev)
    masses = model.body_mass.numpy()[roots]

    solver = newton.solvers.SolverXPBD(model, iterations=ITERATIONS,
                                       deterministic=wp.DeterministicMode.RUN_TO_RUN)
    s0, s1 = model.state(), model.state()
    control = model.control()
    sub_dt = dt / SUBSTEPS
    frames = int(round(limit / dt))
    n = len(roots)
    t_hist, q_hist, qd_hist = [], [], []
    rest_since = None
    started = time.monotonic()

    def sample(t: float) -> None:
        q = s0.body_q.numpy()[roots]
        qd = s0.body_qd.numpy()[roots]
        t_hist.append(t)
        q_hist.append(q.copy())
        qd_hist.append(qd.copy())

    sample(0.0)
    for f in range(1, frames + 1):
        for _ in range(SUBSTEPS):
            s0.clear_forces()
            contacts = model.collide(s0)
            solver.step(s0, s1, control, contacts, sub_dt)
            s0, s1 = s1, s0
        t = f * dt
        sample(t)
        qd = qd_hist[-1]
        # Stop early once every body has rested for a full window after it could have landed.
        if t > 0.5 and _rest_reached(qd[:, :3], qd[:, 3:]).all():
            rest_since = t if rest_since is None else rest_since
            if t - rest_since >= window + dt:
                break
        else:
            rest_since = None

    q = np.stack(q_hist)    # (F, n, 7): px py pz qx qy qz qw
    qd = np.stack(qd_hist)  # (F, n, 6): linear(com) angular, world
    t_arr = np.asarray(t_hist)
    traces = [Trace(t_arr, q[:, i, :3], q[:, i, 3:7], qd[:, i, :3], qd[:, i, 3:]) for i in range(n)]
    return {
        "traces": traces,
        "imported_mass_kg": [float(m) for m in masses],
        "engine": {
            "name": "newton",
            "version": newton.__version__,
            "warp": wp.__version__,
            "device": "cuda" if dev.startswith("cuda") else "cpu",
            "solver": {"type": "XPBD", "iterations": ITERATIONS, "substeps": SUBSTEPS,
                       "timestep_s": dt, "deterministic": "run_to_run"},
            "simulated_s": round(float(t_arr[-1]), 3),
            "wall_s": round(time.monotonic() - started, 2),
        },
    }

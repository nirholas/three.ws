"""Drops the asset in Newton and returns one trace per drop.

Newton reads UsdPhysics from the file itself: RigidBodyAPI, MassAPI, colliders
and PhysicsMaterialAPI. It runs on CUDA when Warp sees a GPU, otherwise on the
CPU, in Warp's run-to-run deterministic mode so that a fixed seed gives the
same verdict.
"""

from __future__ import annotations

import time

import numpy as np

from checks import THRESHOLDS, Placement, Trace

ITERATIONS = 10
SUBSTEPS = 4  # XPBD needs substeps for stiff contact


def _rest_reached(lin: np.ndarray, ang: np.ndarray) -> np.ndarray:
    return (np.linalg.norm(lin, axis=1) < THRESHOLDS["rest_linear_speed"].value) & (
        np.linalg.norm(ang, axis=1) < THRESHOLDS["rest_angular_speed"].value)


def run(asset_path: str, placements: list[Placement], time_limit: float | None = None,
        device: str | None = None) -> dict:
    import warp as wp

    wp.config.log_level = wp.LOG_WARNING  # Warp logs to stdout, where the CLI prints its report
    import newton

    dev = device or ("cuda:0" if wp.is_cuda_available() else "cpu")
    dt = THRESHOLDS["timestep"].value
    limit = time_limit if time_limit is not None else THRESHOLDS["time_limit"].value
    window = THRESHOLDS["rest_window"].value

    # Newton applies a drop pose on top of the transform the file puts on its
    # root, so that transform is read first and cancelled out.
    probe = newton.ModelBuilder()
    probe.add_usd(asset_path, floating=True, load_visual_shapes=False)
    if not probe.body_count:
        raise ValueError("Newton found no rigid body in the asset")
    undo_root = wp.transform_inverse(wp.transform(*probe.body_q[0]))

    builder = newton.ModelBuilder()
    builder.add_ground_plane()
    roots = []
    for p in placements:
        roots.append(builder.body_count)
        pose = wp.transform(p.position, wp.quat(*p.orientation.quat_xyzw))
        builder.add_usd(asset_path, xform=pose * undo_root, floating=True, load_visual_shapes=False)
    model = builder.finalize(device=dev)
    # Every drop is the same body, so the first one speaks for the values the engine derived.
    imported = {
        "mass_kg": [float(m) for m in model.body_mass.numpy()[roots]],
        "center_of_mass": np.asarray(model.body_com.numpy()[roots[0]], dtype=np.float64),
        "inertia": np.asarray(model.body_inertia.numpy()[roots[0]], dtype=np.float64),
    }

    solver = newton.solvers.SolverXPBD(model, iterations=ITERATIONS,
                                       deterministic=wp.DeterministicMode.RUN_TO_RUN)
    s0, s1 = model.state(), model.state()
    control = model.control()
    pipeline = newton.CollisionPipeline(model)
    contacts = pipeline.contacts()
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
            pipeline.collide(s0, contacts)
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
        "imported": imported,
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

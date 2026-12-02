"""Physics hinge test: do an exported building's doors swing on their hinges?

    python hinge_test.py path/to/asset.usd [--torque 25] [--seconds 2]

Loads the exported USD into Newton (NVIDIA's open-source, Warp-based physics
engine, which reads UsdPhysics directly: RigidBodyAPI, MassAPI, CollisionAPI,
RevoluteJoint with its limits and DriveAPI) on CPU. For every articulated part
the exporter listed in the stage metadata it pushes the leaf closed with a
torque about the hinge, pushes it fully open, then gives it a short kick
toward closed and lets it coast, stepping the XPBD solver throughout. The walls are the asset's static collider, so the leaf
also has to clear the jambs. Nothing is re-specified here: mass, joint frame,
limits and damping all come from the exported file.

Pass criteria per part, printed as JSON:
  * imported mass equals the authored physics:mass
  * pushed closed, the leaf reaches its lower limit and stops there (within 3 degrees)
  * pushed open, the leaf reaches its upper limit and stops there (within 3 degrees)
  * the hinge stays put: the anchor drifts less than 1 cm
  * kicked and released, the hinge damping stops it partway: it comes to rest
    (angular speed below 0.05 rad/s) more than 5 degrees inside both limits.
    An undamped leaf would swing on into the closed stop.

This is a Warp/Newton check, not Isaac Sim. Isaac Sim's PhysX reads the same
schemas; the asset-side contract (joint frames, limits, convex hulls, mass) is
identical.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import math
import sys

import numpy as np

# Length of the push toward closed before the leaf coasts on its own.
KICK_S = 0.25


def _parts(stage) -> list[dict]:
    meta = stage.GetDefaultPrim().GetCustomDataByKey("threews") or {}
    raw = (meta.get("physics") or {}).get("articulated")
    return json.loads(raw) if isinstance(raw, str) else list(raw or [])


def _rotate(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    x, y, z, w = q  # warp quat is x, y, z, w
    u = np.array([x, y, z])
    return v + 2 * np.cross(u, np.cross(u, v) + w * v)


def run(path: str, torque: float = 25.0, seconds: float = 2.0, fps: int = 60, substeps: int = 10,
        trace: str | None = None) -> dict:
    import warp as wp

    wp.config.quiet = True
    import newton
    from pxr import Usd, UsdPhysics

    stage = Usd.Stage.Open(path)
    parts = _parts(stage)
    if not parts:
        raise SystemExit(f"{path} has no articulated parts (stage metadata physics.articulated is empty)")

    builder = newton.ModelBuilder()
    builder.add_usd(path, load_visual_shapes=False)
    model = builder.finalize(device="cpu")
    labels = list(model.body_label)
    solver = newton.solvers.SolverXPBD(model, iterations=12)
    s0, s1 = model.state(), model.state()
    control = model.control()
    newton.eval_fk(model, model.joint_q, model.joint_qd, s0)
    dt = 1.0 / fps / substeps
    masses = model.body_mass.numpy()
    start_q = s0.body_q.numpy().copy()

    bodies = []
    for p in parts:
        idx = next((i for i, lab in enumerate(labels) if lab == p["path"] or lab.endswith(p["path"])), None)
        if idx is None:
            raise SystemExit(f"Newton did not import a body for {p['path']} (bodies: {labels})")
        authored = UsdPhysics.MassAPI(stage.GetPrimAtPath(p["path"])).GetMassAttr().Get()
        anchor = np.array(p["anchor_m"])
        # The anchor in the body's own frame at the start pose, to track hinge drift.
        q0 = start_q[idx]
        local_anchor = _rotate(q0[3:7] * np.array([-1, -1, -1, 1]), anchor - q0[:3])
        bodies.append({"part": p, "idx": idx, "axis": np.array(p["axis"]), "anchor": anchor,
                       "local_anchor": local_anchor, "authored": float(authored), "q0": q0,
                       "angles": [], "drift": 0.0, "speed": []})

    def angle(b, q) -> float:
        # Relative rotation from the start pose, projected on the hinge axis.
        q0 = b["q0"][3:7]
        inv0 = q0 * np.array([-1, -1, -1, 1])
        x1, y1, z1, w1 = q
        x0, y0, z0, w0 = inv0
        rel = np.array([w1 * x0 + x1 * w0 + y1 * z0 - z1 * y0,
                        w1 * y0 - x1 * z0 + y1 * w0 + z1 * x0,
                        w1 * z0 + x1 * y0 - y1 * x0 + z1 * w0,
                        w1 * w0 - x1 * x0 - y1 * y0 - z1 * z0])
        return math.degrees(2 * math.atan2(float(np.dot(rel[:3], b["axis"])), float(rel[3])))

    phases = (("close", -torque, seconds), ("open", torque, seconds), ("kick", -torque, KICK_S), ("coast", 0.0, seconds))
    marks = {}
    rows = []
    for name, tau, length in phases:
        start = len(bodies[0]["angles"])
        # body_f is a world-frame wrench (force, torque) at the centre of mass;
        # it holds for the whole phase, on both state buffers.
        f = np.zeros((model.body_count, 6), dtype=np.float32)
        for b in bodies:
            f[b["idx"], 3:6] = tau * b["axis"]
        s0.body_f.assign(f)
        s1.body_f.assign(f)
        for _ in range(int(round(length * fps))):
            contacts = model.collide(s0)
            for _ in range(substeps):
                solver.step(s0, s1, control, contacts, dt)
                s0, s1 = s1, s0
            bq, bqd = s0.body_q.numpy(), s0.body_qd.numpy()
            for b in bodies:
                q = bq[b["idx"]]
                drift = float(np.linalg.norm(q[:3] + _rotate(q[3:7], b["local_anchor"]) - b["anchor"]))
                b["angles"].append(angle(b, q[3:7]))
                b["drift"] = max(b["drift"], drift)
                b["speed"].append(float(np.linalg.norm(bqd[b["idx"], 3:6])))
                if trace:
                    rows.append({"phase": name, "frame": len(b["angles"]) - 1, "part": b["part"]["path"],
                                 "angle_deg": round(b["angles"][-1], 3), "speed": round(b["speed"][-1], 4),
                                 "drift_m": round(drift, 5), "contacts": int(contacts.rigid_contact_count.numpy()[0])})
        marks[name] = (start, len(bodies[0]["angles"]))

    if trace:
        with open(trace, "w") as fh:
            fh.writelines(json.dumps(r) + "\n" for r in rows)

    results = []
    for b in bodies:
        lo, hi = b["part"]["limits_deg"]
        a0, a1 = marks["close"]
        closed = b["angles"][a1 - 1]
        o0, o1 = marks["open"]
        opened = b["angles"][o1 - 1]
        r0, r1 = marks["coast"]
        tail = b["speed"][r1 - int(0.5 * fps):r1]
        rest = b["angles"][r1 - 1]
        imported = float(masses[b["idx"]])
        r = {
            "part": b["part"]["path"],
            "label": b["part"]["label"],
            "limits_deg": [lo, hi],
            "authored_mass_kg": round(b["authored"], 4),
            "imported_mass_kg": round(imported, 4),
            "closed_angle_deg": round(closed, 2),
            "min_angle_deg": round(min(b["angles"][a0:a1]), 2),
            "open_angle_deg": round(opened, 2),
            "max_angle_deg": round(max(b["angles"][o0:o1]), 2),
            "hinge_drift_m": round(b["drift"], 5),
            "rest_angle_after_kick_deg": round(rest, 2),
            "settled_max_angular_speed_last_0_5s": round(max(tail), 5),
        }
        r["checks"] = {
            "mass_imported": abs(imported - b["authored"]) <= 1e-3 * max(1.0, b["authored"]),
            "closes_to_lower_limit": abs(closed - lo) <= 3.0 and r["min_angle_deg"] >= lo - 3.0,
            "opens_to_upper_limit": abs(opened - hi) <= 3.0 and r["max_angle_deg"] <= hi + 3.0,
            "hinge_holds": b["drift"] < 0.01,
            "damping_settles": max(tail) < 0.05 and lo + 5.0 < rest < hi - 5.0,
        }
        r["passed"] = all(r["checks"].values())
        results.append(r)

    return {
        "engine": f"Newton {newton.__version__} (Warp {wp.__version__}, XPBD, CPU)",
        "asset": path,
        "torque_n_m": torque,
        "seconds_per_phase": seconds,
        "bodies": len(labels),
        "joints": int(model.joint_count),
        "static_shapes": int(sum(1 for s in model.shape_body.numpy() if s == -1)),
        "parts": results,
        "passed": all(r["passed"] for r in results),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("usd")
    ap.add_argument("--torque", type=float, default=25.0, help="push about each hinge, N m")
    ap.add_argument("--seconds", type=float, default=2.0, help="length of the close, open and coast phases")
    ap.add_argument("--trace", help="write one JSON line per frame and part (angle, speed, drift, contacts)")
    args = ap.parse_args(argv)
    # Warp prints its init banner and kernel loads to stdout; keep stdout pure JSON.
    with contextlib.redirect_stdout(sys.stderr):
        res = run(args.usd, args.torque, args.seconds, trace=args.trace)
    print(json.dumps(res, indent=2))
    return 0 if res["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())

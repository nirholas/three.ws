"""Engine-agnostic drop-test analysis for an exported three.ws OpenUSD asset.

Every physics engine the service runs (ovphysx, Newton) produces the same
trace: per drop and per sampled frame, the body origin position, its
orientation quaternion (x, y, z, w), the linear velocity of the center of mass
and the angular velocity, all in world space (Z up, meters, seconds). This
module turns traces into verdicts. It is pure numpy so it runs, and is
tested, without any engine installed.

The thresholds below are the whole contract. Each states why it has the value
it has; change one only with a reason of the same kind.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Iterable, Optional

import numpy as np

CHECKER_VERSION = "threews.sim.check.v2"
GRAVITY_M_S2 = 9.81


@dataclass(frozen=True)
class Threshold:
    value: float
    unit: str
    reason: str


THRESHOLDS: dict[str, Threshold] = {
    "drop_clearance": Threshold(
        0.20, "m",
        "The lowest collision point starts 20 cm above the floor: a table-edge drop. Enough impact "
        "to expose a bad hull or a wrong mass, small enough that the landing impulse does not "
        "dominate and every well-formed asset can come to rest."),
    "timestep": Threshold(
        1.0 / 240.0, "s",
        "240 Hz. A 20 cm drop lands at about 2 m/s, so one step moves the body under 1 cm, below "
        "the thinnest hull CoACD produces at the exporter's settings. The 60 Hz engine default lets "
        "small props pass through the floor in a single step."),
    "time_limit": Threshold(
        6.0, "s",
        "Landing takes 0.2 s and tipping or sliding with friction 0.4 or more ends within about 3 s "
        "for furniture-scale bodies. A body still moving after 6 s is rocking or rolling "
        "indefinitely, which is the failure this check reports."),
    "rest_window": Threshold(
        0.5, "s",
        "Speeds must stay under the rest limits for a continuous half second, so the instant of "
        "zero velocity at the top of a bounce or a rock is not mistaken for rest. Same window as "
        "the exporter's Newton drop test."),
    "rest_linear_speed": Threshold(
        0.05, "m/s",
        "Under 1 mm of travel per 60 fps frame: not visible as motion at furniture scale. Same "
        "limit as the exporter's Newton drop test."),
    "rest_angular_speed": Threshold(
        0.05, "rad/s",
        "Under 0.05 degrees of turn per 60 fps frame: a resting body, not a slow roll. Same limit "
        "as the exporter's Newton drop test."),
    "max_penetration": Threshold(
        0.01, "m",
        "Read at rest, over the final half second: contact solvers keep a few millimeters of slop, "
        "so a body resting more than 1 cm below the floor is sunk into it, not compliant. For "
        "bodies whose smallest side is under 10 cm the limit shrinks to 10% of that side. The "
        "depth is not read at the instant of impact: v1 did, and failed a figure that went 1.4 cm "
        "under for a few frames while toppling at 1.6 m/s and then rested 2 mm under."),
    "pass_through": Threshold(
        0.25, "fraction of the smallest side",
        "At any instant, including impact. A quarter of the body's thinnest side below the floor is "
        "a part passing through it (a hull thinner than one step of travel), even if the solver "
        "pushes it back out afterwards. Never tighter than the rest limit."),
    "min_penetration_limit": Threshold(
        0.002, "m",
        "Floor of the size-scaled penetration limit: 2 mm, the solver slop itself. A tighter "
        "limit would fail tiny props for contact compliance rather than tunnelling."),
    "energy_growth": Threshold(
        0.10, "fraction",
        "A body dropped from rest can only lose energy (friction, restitution 0.05 to 0.6). Total "
        "energy rising more than 10% above the start, measured against the start potential "
        "energy above the floor, means the solver is pushing overlapping or inverted hulls apart: "
        "the asset explodes."),
    "upright_tilt": Threshold(
        15.0, "deg",
        "A body whose authored up axis ends within 15 degrees of world up is reported upright. "
        "Informational only: a bottle or ball resting on its side is valid physics."),
}


def _t(name: str) -> float:
    return THRESHOLDS[name].value


def penetration_limit(extent_m: Iterable[float]) -> float:
    """The penetration limit for a body with these axis-aligned extents."""
    smallest = float(min(extent_m))
    return max(_t("min_penetration_limit"), min(_t("max_penetration"), 0.1 * smallest))


def pass_through_limit(extent_m: Iterable[float]) -> float:
    """The deepest any instant may go below the floor before it counts as a part passing through."""
    extent = list(extent_m)
    return max(penetration_limit(extent), _t("pass_through") * float(min(extent)))


# ---------------------------------------------------------------- orientations

@dataclass(frozen=True)
class Orientation:
    name: str
    quat_xyzw: tuple[float, float, float, float]


def _axis_angle(axis: tuple[float, float, float], deg: float) -> tuple[float, float, float, float]:
    a = np.asarray(axis, dtype=np.float64)
    a = a / np.linalg.norm(a)
    h = math.radians(deg) / 2.0
    s = math.sin(h)
    return (float(a[0] * s), float(a[1] * s), float(a[2] * s), float(math.cos(h)))


def _uniform_quat(rng: np.random.Generator) -> tuple[float, float, float, float]:
    """A rotation drawn uniformly from SO(3) (Shoemake's method)."""
    u1, u2, u3 = rng.random(3)
    a, b = math.sqrt(1.0 - u1), math.sqrt(u1)
    x = a * math.sin(2 * math.pi * u2)
    y = a * math.cos(2 * math.pi * u2)
    z = b * math.sin(2 * math.pi * u3)
    w = b * math.cos(2 * math.pi * u3)
    return (x, y, z, w)


def drop_orientations(seed: int = 0, random_count: int = 2) -> list[Orientation]:
    """The fixed drop set plus `random_count` rotations drawn from `seed`.

    Upright is how the asset is meant to stand. The 17 degree tilt is the
    exporter's existing drop test. Side and upside-down are the poses a real
    object is knocked into. The seeded random rotations catch hull defects on
    faces the fixed poses never land on. Same seed, same set.
    """
    fixed = [
        Orientation("upright", (0.0, 0.0, 0.0, 1.0)),
        Orientation("tilt_17_x", _axis_angle((1, 0, 0), 17.0)),
        Orientation("side_x", _axis_angle((1, 0, 0), 90.0)),
        Orientation("side_y", _axis_angle((0, 1, 0), 90.0)),
        Orientation("upside_down", _axis_angle((1, 0, 0), 180.0)),
    ]
    rng = np.random.default_rng(seed)
    return fixed + [Orientation(f"random_{i}", _uniform_quat(rng)) for i in range(random_count)]


# ---------------------------------------------------------------- rotations

def quat_to_matrix(q_xyzw) -> np.ndarray:
    x, y, z, w = (float(v) for v in q_xyzw)
    n = math.sqrt(x * x + y * y + z * z + w * w)
    if not n or not math.isfinite(n):
        raise ValueError("quaternion has no rotation")
    x, y, z, w = x / n, y / n, z / n, w / n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def quats_to_matrices(q: np.ndarray) -> np.ndarray:
    q = np.asarray(q, dtype=np.float64)
    q = q / np.linalg.norm(q, axis=-1, keepdims=True)
    x, y, z, w = q[..., 0], q[..., 1], q[..., 2], q[..., 3]
    return np.stack([
        np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
        np.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
        np.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1),
    ], -2)


# ---------------------------------------------------------------- body

@dataclass
class BodyProps:
    """What the exported file says about the body, in its own frame."""
    hull_points: np.ndarray            # (N, 3) collision mesh points, body frame
    mass_kg: float
    center_of_mass: np.ndarray         # (3,) body frame
    diagonal_inertia: np.ndarray       # (3,) kg m^2 along the principal axes
    principal_axes_xyzw: tuple = (0.0, 0.0, 0.0, 1.0)

    @property
    def extent(self) -> np.ndarray:
        return self.hull_points.max(axis=0) - self.hull_points.min(axis=0)

    def inertia_body(self) -> np.ndarray:
        r = quat_to_matrix(self.principal_axes_xyzw)
        return r @ np.diag(self.diagonal_inertia) @ r.T


@dataclass
class Placement:
    orientation: Orientation
    position: tuple[float, float, float]   # body origin in world


def place_drops(body: BodyProps, orientations: list[Orientation]) -> list[Placement]:
    """Lay the drops out on a row far enough apart that no two bodies can touch.

    Each body is lifted so its lowest collision point sits exactly
    `drop_clearance` above the floor in its own orientation, so every pose
    falls the same distance.
    """
    radius = float(np.linalg.norm(body.hull_points, axis=1).max())
    spacing = 4.0 * radius + 1.0
    out = []
    for i, o in enumerate(orientations):
        lowest = float((body.hull_points @ quat_to_matrix(o.quat_xyzw).T)[:, 2].min())
        out.append(Placement(o, (i * spacing, 0.0, _t("drop_clearance") - lowest)))
    return out


# ---------------------------------------------------------------- traces

@dataclass
class Trace:
    """One drop as an engine reports it, sampled every `dt` seconds."""
    t: np.ndarray        # (F,)
    pos: np.ndarray      # (F, 3) body origin, world
    quat: np.ndarray     # (F, 4) x, y, z, w
    lin_vel: np.ndarray  # (F, 3) center-of-mass velocity, world
    ang_vel: np.ndarray  # (F, 3) world

    @classmethod
    def from_lists(cls, t, pos, quat, lin_vel, ang_vel) -> "Trace":
        return cls(*(np.asarray(a, dtype=np.float64) for a in (t, pos, quat, lin_vel, ang_vel)))


def _finite(trace: Trace) -> bool:
    return all(np.isfinite(a).all() for a in (trace.pos, trace.quat, trace.lin_vel, trace.ang_vel))


def _rest_since(t: np.ndarray, at_rest: np.ndarray, window: float) -> Optional[float]:
    """Start time of the first continuous run of rest lasting `window`, if any."""
    start = None
    for ti, ok in zip(t, at_rest):
        if ok:
            if start is None:
                start = ti
            if ti - start >= window - 1e-9:
                return float(start)
        else:
            start = None
    return None


def analyze_drop(body: BodyProps, trace: Trace) -> dict:
    """Verdict for one drop: fell, settled, penetration, energy, rest pose."""
    if len(trace.t) < 2:
        raise ValueError("a drop trace needs at least two samples")
    limit = penetration_limit(body.extent)
    through = pass_through_limit(body.extent)
    if not _finite(trace):
        return {"passed": False, "causes": ["exploded"], "exploded": True, "finite": False,
                "settled": False, "fell": False, "penetration_m": None, "peak_penetration_m": None,
                "penetration_limit_m": round(limit, 4), "pass_through_limit_m": round(through, 4)}

    rots = quats_to_matrices(trace.quat)                          # (F, 3, 3)
    world_pts_z = np.einsum("fij,nj->fni", rots, body.hull_points)[..., 2] + trace.pos[:, None, 2]
    lowest = world_pts_z.min(axis=1)                              # (F,)
    com_z = (np.einsum("fij,j->fi", rots, body.center_of_mass) + trace.pos)[:, 2]

    lin_speed = np.linalg.norm(trace.lin_vel, axis=1)
    ang_speed = np.linalg.norm(trace.ang_vel, axis=1)
    i_body = body.inertia_body()
    i_world = np.einsum("fij,jk,flk->fil", rots, i_body, rots)
    ke_rot = 0.5 * np.einsum("fi,fij,fj->f", trace.ang_vel, i_world, trace.ang_vel)
    ke_lin = 0.5 * body.mass_kg * lin_speed ** 2
    energy = ke_lin + ke_rot + body.mass_kg * GRAVITY_M_S2 * com_z
    e0 = float(energy[0])
    e_ref = max(body.mass_kg * GRAVITY_M_S2 * float(com_z[0]), 1e-9)
    growth = float((energy.max() - e0) / e_ref)

    contact_band = limit + 0.005
    contact_idx = np.nonzero(lowest <= contact_band)[0]
    fell = bool(len(contact_idx))
    rest_mask = (lin_speed < _t("rest_linear_speed")) & (ang_speed < _t("rest_angular_speed"))
    rest_from = _rest_since(trace.t, rest_mask, _t("rest_window")) if fell else None
    if rest_from is not None and contact_idx[0] < len(trace.t) and rest_from < trace.t[contact_idx[0]]:
        # Still at rest on the starting frames means it never fell; rest only counts after contact.
        after = trace.t >= trace.t[contact_idx[0]]
        rest_from = _rest_since(trace.t[after], rest_mask[after], _t("rest_window"))
    settled = rest_from is not None
    # Depth at rest: over the final window, which is the rest itself for a body that settled
    # (the engines stop a window after every body rests) and the last motion for one that did not.
    final = trace.t >= trace.t[-1] - _t("rest_window")
    penetration = max(0.0, -float(lowest[final].min()))
    peak = max(0.0, -float(lowest.min()))
    exploded = growth > _t("energy_growth")

    final_rot = rots[-1]
    up_world = final_rot[:, 2]
    tilt = math.degrees(math.acos(max(-1.0, min(1.0, float(up_world[2])))))
    axes = {"+x": final_rot[:, 0], "-x": -final_rot[:, 0], "+y": final_rot[:, 1], "-y": -final_rot[:, 1],
            "+z": final_rot[:, 2], "-z": -final_rot[:, 2]}
    resting_on = min(axes, key=lambda k: float(axes[k][2]))

    causes = []
    if not fell:
        causes.append("did_not_fall")
    if exploded:
        causes.append("exploded")
    if penetration > limit or peak > through:
        causes.append("penetrated_floor")
    if fell and not settled:
        causes.append("did_not_settle")
    return {
        "passed": not causes,
        "causes": causes,
        "fell": fell,
        "first_contact_s": round(float(trace.t[contact_idx[0]]), 4) if fell else None,
        "settled": settled,
        "time_to_rest_s": round(rest_from, 3) if settled else None,
        "penetration_m": round(penetration, 5),
        "penetration_limit_m": round(limit, 4),
        "peak_penetration_m": round(peak, 5),
        "pass_through_limit_m": round(through, 4),
        "exploded": exploded,
        "energy_growth": round(growth, 4),
        "max_linear_speed_m_s": round(float(lin_speed.max()), 4),
        "final_linear_speed_m_s": round(float(lin_speed[-1]), 5),
        "final_angular_speed_rad_s": round(float(ang_speed[-1]), 5),
        "rest_tilt_deg": round(tilt, 2),
        "rest_upright": tilt <= _t("upright_tilt"),
        "rest_on_local_axis": resting_on,
        "final_lowest_point_m": round(float(lowest[-1]), 5),
        "finite": True,
    }


# ---------------------------------------------------------------- verdicts

ADVICE = {
    "did_not_fall": (
        "The engine did not move the body.",
        "The file has no dynamic rigid body the engine accepted. Re-export it; if the model is a "
        "building, terrain or tree it is a static collider by design and this check does not apply."),
    "exploded": (
        "The body gained energy after landing: overlapping or inverted collision hulls are being "
        "pushed apart.",
        "Re-export after simplifying the model (fewer thin or intersecting parts), or export it as a "
        "static prop if it never needs to move."),
    "penetrated_floor": (
        "Part of the body rested below the floor, or went far through it on impact.",
        "At impact it means a collision hull is thinner than one simulation step of travel: thicken "
        "thin parts (blades, sheets, legs) and export again. At rest it usually means the collision "
        "hulls carry more than 64 vertices, which physics engines cut down, so the hull that is "
        "simulated is smaller than the one in the file: export again with fewer, simpler parts."),
    "did_not_settle": (
        "The body kept rocking or rolling for the whole time limit.",
        "Round or very narrow bases never come to rest. That is expected for balls and wheels; for "
        "anything meant to stand, give it a flat base and export again."),
    "mass_not_imported": (
        "The second engine read a different mass than the file states.",
        "The MassAPI values in the file are not where the OpenUSD physics schema expects them. Export "
        "the asset again; if it repeats, report the export id."),
    "label_missing": (
        "The camera ring did not see the asset's class label in enough views.",
        "Check that the label names what the object is, then export again so the label is written "
        "onto the asset's root prim."),
    "no_frames": (
        "The renderer returned no camera frames.",
        "This is a fault in the check, not in the asset. Run the check again."),
    "asset_has_no_label": (
        "The file carries no semantic class label, so a perception pipeline cannot name it.",
        "Give the asset a label (what the object is) and export again."),
    "renderer_ignores_usd_semantics": (
        "The renderer read the label only when it was written in the older Omniverse SemanticsAPI "
        "form, not the OpenUSD UsdSemantics form the exporter writes.",
        "This is a renderer limit, not a fault in the asset. Pipelines on that renderer need the "
        "legacy label; the asset itself is correct."),
}


def summarize_engine(drops: list[dict], engine: dict) -> dict:
    """Aggregate per-orientation results for one engine."""
    causes = sorted({c for d in drops for c in d["causes"]})
    return {
        **engine,
        "passed": bool(drops) and all(d["passed"] for d in drops),
        "drops_passed": sum(1 for d in drops if d["passed"]),
        "drops": len(drops),
        "causes": causes,
        "max_penetration_m": max((d["penetration_m"] or 0.0) for d in drops) if drops else None,
        "max_peak_penetration_m": max((d.get("peak_penetration_m") or 0.0) for d in drops) if drops else None,
        "max_energy_growth": max((d.get("energy_growth") or 0.0) for d in drops) if drops else None,
        "upright_rests": sum(1 for d in drops if d.get("rest_upright")),
    }


def advice_for(causes) -> list[dict]:
    """What each failure cause means and what to try, in cause order."""
    return [{"cause": c, "what": ADVICE[c][0], "try": ADVICE[c][1]} for c in causes if c in ADVICE]


def combine_engines(engines: dict[str, dict]) -> dict:
    """One physics verdict from every engine that ran.

    Passes only when every engine passes. When they disagree both results are
    kept and `agreement` is false, so a disagreement is visible rather than
    averaged away.
    """
    ran = {k: v for k, v in engines.items() if v.get("status") == "ran"}
    if not ran:
        return {"status": "unavailable", "agreement": None, "causes": [],
                "reason": "; ".join(f"{k}: {v.get('reason', 'did not run')}" for k, v in engines.items())}
    verdicts = {k: v["passed"] for k, v in ran.items()}
    causes = sorted({c for v in ran.values() for c in v["causes"]})
    return {
        "status": "passed" if all(verdicts.values()) else "failed",
        "agreement": len(set(verdicts.values())) == 1,
        "verdicts": verdicts,
        "causes": causes,
        "advice": advice_for(causes),
    }


def not_applicable(reason: str) -> dict:
    return {"status": "not_applicable", "reason": reason, "causes": []}


def thresholds_record() -> dict:
    return {k: asdict(v) for k, v in THRESHOLDS.items()}


# ---------------------------------------------------------------- sensors

def parse_semantic_label(raw: str) -> dict[str, list[str]]:
    """Parse a renderer label string such as 'class: vase; category: container;'.

    Returns {taxonomy: [labels]}. Unknown formatting is tolerated: a bare
    label with no taxonomy goes under 'class'.
    """
    out: dict[str, list[str]] = {}
    for part in (raw or "").split(";"):
        part = part.strip()
        if not part:
            continue
        if ":" in part:
            key, _, vals = part.partition(":")
        else:
            key, vals = "class", part
        for v in vals.split(","):
            v = v.strip()
            if v:
                out.setdefault(key.strip(), []).append(v)
    return out


@dataclass
class SensorView:
    name: str
    labels_in_view: dict[str, int] = field(default_factory=dict)  # class label -> pixel count
    pixels: int = 0


SENSOR_MIN_VIEWS_FRACTION = Threshold(
    0.75, "fraction",
    "The asset's class label must cover pixels in at least three of every four ring cameras. One "
    "view can legitimately see only the floor past a thin object edge-on; most views missing the "
    "label means the label did not survive into the render.")
SENSOR_MIN_PIXELS = Threshold(
    64, "pixels",
    "An 8x8 patch at the ring's resolution: enough that the label is attached to real geometry "
    "and not a few edge pixels of anti-aliasing.")


def sensor_verdict(expected_label: str, views: list[SensorView]) -> dict:
    """Did the semantic label come back from the renderer?"""
    if not views:
        return {"status": "failed", "causes": ["no_frames"], "expected_label": expected_label}
    hits = [v for v in views if v.labels_in_view.get(expected_label, 0) >= SENSOR_MIN_PIXELS.value]
    fraction = len(hits) / len(views)
    seen = sorted({k for v in views for k in v.labels_in_view})
    causes = [] if fraction >= SENSOR_MIN_VIEWS_FRACTION.value else ["label_missing"]
    return {
        "status": "passed" if not causes else "failed",
        "causes": causes,
        "expected_label": expected_label,
        "views_with_label": len(hits),
        "views": len(views),
        "labels_seen": seen,
        "coverage": {v.name: round(v.labels_in_view.get(expected_label, 0) / max(v.pixels, 1), 4) for v in views},
        "thresholds": {"min_views_fraction": asdict(SENSOR_MIN_VIEWS_FRACTION),
                       "min_pixels": asdict(SENSOR_MIN_PIXELS)},
    }


def overall_status(physics: dict, sensors: dict) -> str:
    """passed / failed / unavailable for the whole simulation section.

    Physics leads: a physics failure fails the asset. Sensor results add to
    it; a sensor stage that could not run does not fail an asset whose
    physics passed.
    """
    p = physics.get("status")
    s = sensors.get("status")
    if p == "failed" or s == "failed":
        return "failed"
    if p in ("passed", "not_applicable") and s in ("passed", "unavailable", "not_applicable", None):
        return "passed" if p == "passed" or s == "passed" else "unavailable"
    return "unavailable"

"""Run every simulation check on one exported asset and build its `simulation` section.

    python simulate.py path/to/asset.usd --out out_dir [--engines newton,ovphysx] [--no-sensors]

Physics: the asset is dropped from a fixed clearance in the fixed and seeded
orientations of checks.drop_orientations, in ovphysx (primary, NVIDIA PhysX)
and Newton (second, independent engine). Each drop is analyzed by
checks.analyze_drop; the engines' verdicts are combined, never averaged.

Sensors: ovrtx renders the camera ring and the asset's class label must come
back in the semantic segmentation. The ground carries a label in both
semantic schemas as a control. When the asset's label is missing but the
ground's is present, the ring is rendered once more with the asset's label
copied into the Omniverse SemanticsAPI form, which tells "the renderer does
not read UsdSemantics" apart from "the label is lost".

Static colliders (architecture, terrain, trees) and kinematic characters are
not dropped: their physics is not_applicable, and the sensor check still runs.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import asdict
from pathlib import Path

import checks
import engine_newton
import engine_ovphysx
import sensor_ovrtx
import stage_io

DEFAULT_SEED = 0
ENGINES = ("ovphysx", "newton")


def nvidia_gpu_present() -> bool:
    """True on a host with an NVIDIA GPU driver loaded (the NVIDIA engines' license condition)."""
    return os.path.exists("/dev/nvidiactl") or os.path.exists("/proc/driver/nvidia/version")


def _nvidia_unavailable_reason(package: str, version: str | None) -> str | None:
    if version is None:
        return f"{package} is not installed in this build"
    if not nvidia_gpu_present():
        return f"no NVIDIA GPU on this host; {package} is licensed to run only on NVIDIA platforms"
    return None


def run_physics(asset_path: str, body, info, work: Path, engines=ENGINES, seed: int = DEFAULT_SEED,
                time_limit: float | None = None) -> dict:
    if body is None:
        if info.kinematic:
            return checks.not_applicable("kinematic rigid body: an animated character is driven by its animation, not dropped")
        return checks.not_applicable("static collider by design (architecture, terrain or a tree never moves), so it is not dropped")
    orientations = checks.drop_orientations(seed)
    placements = checks.place_drops(body, orientations)
    results: dict[str, dict] = {}

    if "ovphysx" in engines:
        reason = _nvidia_unavailable_reason("ovphysx", engine_ovphysx.installed_version())
        if reason:
            results["ovphysx"] = {"status": "unavailable", "reason": reason}
        else:
            try:
                scene = str(work / "physics_scene.usda")
                bodies = stage_io.write_physics_scene(asset_path, placements, scene)
                out = engine_ovphysx.run(scene, bodies, placements, str(work), time_limit=time_limit)
                results["ovphysx"] = _engine_result(body, placements, out)
            except Exception as exc:  # an engine failure is reported, it never hides the other engine
                results["ovphysx"] = {"status": "error", "reason": str(exc)[:600]}

    if "newton" in engines:
        try:
            out = engine_newton.run(asset_path, placements, time_limit=time_limit)
            res = _engine_result(body, placements, out)
            imported = out["imported_mass_kg"]
            res["mass_imported"] = all(abs(m - body.mass_kg) <= 1e-3 * max(1.0, body.mass_kg) for m in imported)
            if not res["mass_imported"]:
                res["passed"] = False
                res["causes"] = sorted({*res["causes"], "mass_not_imported"})
            results["newton"] = res
        except Exception as exc:
            results["newton"] = {"status": "error", "reason": str(exc)[:600]}

    combined = checks.combine_engines(results)
    return {
        **combined,
        "engines": results,
        "seed": seed,
        "orientations": [{"name": p.orientation.name, "quat_xyzw": [round(v, 6) for v in p.orientation.quat_xyzw],
                          "start_position_m": [round(v, 4) for v in p.position]} for p in placements],
        "body": {"mass_kg": round(body.mass_kg, 4), "extent_m": [round(float(v), 4) for v in body.extent],
                 "collision_meshes": info.collision_meshes},
        "thresholds": checks.thresholds_record(),
    }


def _engine_result(body, placements, out: dict) -> dict:
    drops = []
    for p, trace in zip(placements, out["traces"]):
        drops.append({"orientation": p.orientation.name, **checks.analyze_drop(body, trace)})
    return {"status": "ran", **checks.summarize_engine(drops, out["engine"]), "per_orientation": drops}


def run_sensors(asset_path: str, body, info, work: Path) -> tuple[dict, list[Path]]:
    reason = _nvidia_unavailable_reason("ovrtx", sensor_ovrtx.installed_version())
    if reason:
        return {"status": "unavailable", "reason": reason, "causes": []}, []
    label = info.label
    if not label:
        return {"status": "failed", "causes": ["asset_has_no_label"], "expected_label": None,
                "reason": "the asset carries no semantic class label",
                "advice": checks.advice_for(["asset_has_no_label"])}, []
    points = body.hull_points if body is not None else stage_io.visual_points(asset_path)
    frames_dir = work / "frames"
    try:
        scene = str(work / "sensor_scene.usda")
        products = stage_io.write_sensor_scene(asset_path, points, scene)
        out = sensor_ovrtx.run(scene, products, str(frames_dir))
    except Exception as exc:
        return {"status": "error", "reason": str(exc)[:600], "causes": []}, []
    verdict = checks.sensor_verdict(label, out["views"])
    ground_seen = sum(1 for v in out["views"] if v.labels_in_view.get(stage_io.GROUND_LABEL, 0) > 0)
    verdict.update(renderer={"name": "ovrtx", "version": out["version"]}, cameras=len(products),
                   ground_control_views=ground_seen, depth_range_m=out["depth_range_m"],
                   frames=out["frames"])
    if verdict["status"] == "failed" and ground_seen:
        try:
            legacy_scene = str(work / "sensor_scene_legacy.usda")
            stage_io.write_sensor_scene(asset_path, points, legacy_scene, legacy_label=label)
            legacy = sensor_ovrtx.run(legacy_scene, products, str(work / "frames-legacy"))
            legacy_verdict = checks.sensor_verdict(label, legacy["views"])
            verdict["diagnosis"] = {
                "legacy_semantics_render": legacy_verdict["status"],
                "meaning": ("the renderer reads only the Omniverse SemanticsAPI label, not the OpenUSD "
                            "UsdSemantics label the exporter writes")
                if legacy_verdict["status"] == "passed" else
                "the label is missing in both schemas: the labelled geometry is not visible to the cameras",
            }
            if legacy_verdict["status"] == "passed":
                verdict["causes"] = sorted({*verdict["causes"], "renderer_ignores_usd_semantics"})
        except Exception as exc:
            verdict["diagnosis"] = {"legacy_semantics_render": "error", "meaning": str(exc)[:300]}
    verdict["advice"] = checks.advice_for(verdict["causes"])
    files = sorted(frames_dir.glob("*.png")) if frames_dir.exists() else []
    return verdict, files


def simulate(asset_path: str, work_dir: str, engines=ENGINES, sensors: bool = True,
             seed: int = DEFAULT_SEED, time_limit: float | None = None,
             on_stage=None) -> tuple[dict, list[Path]]:
    """The whole section for one asset. on_stage(name) is called as "physics" and "sensors" begin."""
    started = time.monotonic()
    work = Path(work_dir)
    work.mkdir(parents=True, exist_ok=True)
    body, info = stage_io.read_asset(asset_path)
    if on_stage:
        on_stage("physics")
    physics = run_physics(asset_path, body, info, work, engines, seed, time_limit)
    if sensors:
        if on_stage:
            on_stage("sensors")
        sensor_result, frames = run_sensors(asset_path, body, info, work)
    else:
        sensor_result, frames = {"status": "not_applicable", "reason": "sensor check not requested", "causes": []}, []
    section = {
        "checker": checks.CHECKER_VERSION,
        "status": checks.overall_status(physics, sensor_result),
        "asset": asdict(info),
        "physics": physics,
        "sensors": sensor_result,
        "seconds": round(time.monotonic() - started, 1),
    }
    return section, frames


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("usd")
    ap.add_argument("--out", required=True)
    ap.add_argument("--engines", default=",".join(ENGINES))
    ap.add_argument("--no-sensors", action="store_true")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--time-limit", type=float, default=None)
    a = ap.parse_args(argv)
    section, _ = simulate(a.usd, a.out, tuple(e for e in a.engines.split(",") if e), not a.no_sensors,
                          a.seed, a.time_limit)
    print(json.dumps(section, indent=2))
    return 0 if section["status"] in ("passed", "unavailable") else 1


if __name__ == "__main__":
    sys.exit(main())

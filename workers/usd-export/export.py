"""GLB bytes -> validated, simulation-ready OpenUSD package on disk.

    python export.py model.glb out_dir --prompt "wooden chair"

writes these into out_dir, over files of the same name, and leaves every other
file there alone:

    asset.usda        human-readable root layer
    asset.usd         the same stage as binary crate (what Omniverse opens fastest)
    asset.usdz        single self-contained package (crate + textures)
    textures/*.png|jpg
    asset.zip         asset.usd + asset.usda + textures/ for desktop tools
    report.json       classification, physics record, stats, both validator reports
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import zipfile
from dataclasses import dataclass
from typing import Callable, Optional
from urllib.parse import urlsplit

from pxr import Kind, Sdf, Usd, UsdSemantics, UsdUtils, Vt

import physics
import semantics
from gltf_reader import load_glb
from gltf_to_usd import Converter, ExportReport, build_stage
from validate import validate_files

EXPORTER_VERSION = "threews.usd.export.v1"
# Text and image to 3D models fit their output into a one or two unit box, so a
# native size says nothing about the real object. A prop keeps its native size
# only when it is already within this factor of its class's typical size;
# otherwise it is rescaled to it.
PLAUSIBLE_SIZE_FACTOR = 1.5
RIGGED_NATIVE_RANGE = (0.3, 3.0)


@dataclass
class ExportOptions:
    prompt: Optional[str] = None
    category: Optional[str] = None       # coarse category, used when the prompt names nothing known
    label: Optional[str] = None          # caller override of the semantic class label
    size_m: Optional[float] = None       # caller override of the longest dimension
    density_kg_m3: Optional[float] = None
    source_url: Optional[str] = None     # URL or path of the input, recorded without its private parts
    creation_id: Optional[str] = None
    physics: bool = True
    validate: bool = True
    hull_vertex_limit: Optional[int] = None  # cap each convex hull (physics.HULL_VERTEX_LIMIT); off by default


def source_name(source: Optional[str]) -> Optional[str]:
    """What an asset may say about where it came from.

    Exports get shared, so a URL loses its query and credentials (signed links
    keep their secret there) and a local path is cut to the file name.
    """
    if not source:
        return None
    if "://" not in source:
        return os.path.basename(source)
    parts = urlsplit(source)
    return f"{parts.scheme}://{parts.netloc.rpartition('@')[2]}{parts.path}"


def _scale_policy(cls, rigged: bool, opts: ExportOptions, record: dict):
    def scale_for(native_size):
        longest = float(max(native_size)) or 1.0
        if opts.size_m:
            record.update(method="caller-size", target_longest_m=opts.size_m)
            return opts.size_m / longest
        if rigged and RIGGED_NATIVE_RANGE[0] <= longest <= RIGGED_NATIVE_RANGE[1]:
            record.update(method="native", reason="rigged character already at a plausible human scale")
            return 1.0
        low, high = cls.plausible_m or (
            (cls.size_m / PLAUSIBLE_SIZE_FACTOR, cls.size_m * PLAUSIBLE_SIZE_FACTOR) if cls.size_m else (0, 0))
        if cls.size_m and not (low <= longest <= high):
            record.update(method="category-typical-size", target_longest_m=cls.size_m,
                          reason=f"native longest side {round(longest, 3)} m is implausible for a {cls.label}")
            return cls.size_m / longest
        record.update(method="native", reason="native size is plausible for the class" if cls.size_m
                      else "no typical size for the class, native size kept")
        return 1.0
    return scale_for


STAGES = ("converting", "physics", "packaging", "validating")


def export_glb(glb: bytes, out_dir: str, opts: ExportOptions,
               on_stage: Optional[Callable[[str], None]] = None) -> dict:
    """Run the whole export. `on_stage(name)` is called as each of STAGES begins."""
    t0 = time.monotonic()
    stage_cb = on_stage or (lambda _name: None)
    stage_cb("converting")
    os.makedirs(out_dir, exist_ok=True)
    gltf = load_glb(glb)
    report = ExportReport()
    conv = Converter(gltf, report)
    rigged = conv.is_rigged()
    cls_info = semantics.classify(opts.prompt, opts.category, rigged=rigged)
    if opts.label:
        # A caller label that names a known class ("building", "chair") is the
        # most explicit signal there is, so its physics wins over the prompt's:
        # a "building" is a static collider whatever the prompt said.
        by_label = semantics.classify(opts.label, None, rigged=rigged)
        if by_label.source == "prompt":
            cls_info = semantics.Classification(by_label.cls, "label", by_label.matched)
    cls = cls_info.cls
    if opts.label:
        cls = semantics.ObjectClass(**{**cls.to_dict(), "label": opts.label.strip()[:64]})
    if opts.density_kg_m3:
        cls = semantics.ObjectClass(**{**cls.to_dict(), "density": float(opts.density_kg_m3)})
    scale_record: dict = {}
    usda = os.path.join(out_dir, "asset.usda")
    if os.path.exists(usda):
        os.remove(usda)
    root_name = semantics.asset_name(opts.prompt, cls.label)
    fixed_parts = (None if opts.physics and cls.static_body else
                   "physics is off" if not opts.physics else
                   f"a {cls.label} is one moving rigid body; joints are articulated only on static assets such as buildings")
    result = build_stage(conv, root_name=root_name, scale_for=_scale_policy(cls, rigged, opts, scale_record),
                         out_layer_path=usda, fixed_parts_reason=fixed_parts)
    stage = result.stage
    root = stage.GetPrimAtPath(result.root_path)

    # identity: kind, asset info, semantics
    Usd.ModelAPI(root).SetKind(Kind.Tokens.component)
    Usd.ModelAPI(root).SetAssetName(root_name)
    Usd.ModelAPI(root).SetAssetIdentifier(Sdf.AssetPath("./asset.usd"))
    Usd.ModelAPI(root).SetAssetVersion(EXPORTER_VERSION)
    for instance, value in (("class", cls.label), ("category", cls.group)):
        labels = UsdSemantics.LabelsAPI.Apply(root, instance)
        labels.CreateLabelsAttr([value])
    for part in result.parts:
        UsdSemantics.LabelsAPI.Apply(stage.GetPrimAtPath(part.path), "class").CreateLabelsAttr([part.spec["label"]])

    phys_record = None
    if opts.physics:
        stage_cb("physics")
        phys_record = physics.author_physics(stage, result.root_path, result.collision_points,
                                             result.collision_tris, cls, kinematic=result.rigged,
                                             parts=result.parts, hull_vertex_limit=opts.hull_vertex_limit)

    for rel, data in result.textures.items():
        path = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(data)

    meta = {
        "exporter": EXPORTER_VERSION,
        "source": {k: v for k, v in {"url": source_name(opts.source_url), "creation_id": opts.creation_id,
                                     "sha256": hashlib.sha256(glb).hexdigest()}.items() if v},
        "prompt": opts.prompt,
        "semantics": {**cls_info.to_dict(), "label": cls.label, "density": cls.density},
        "scale": scale_record,
        "physics": phys_record,
        "coordinate_system": {"upAxis": "Z", "metersPerUnit": 1.0, "from": "glTF Y-up meters"},
        "unmapped_material_features": report.unmapped,
    }
    root.SetCustomDataByKey("threews", _vt_safe(meta))
    layer = stage.GetRootLayer()
    layer.customLayerData = {"threews": _vt_safe(meta)}
    layer.documentation = (f"Exported from glTF to simulation-ready OpenUSD by {EXPORTER_VERSION}: "
                           f"{cls.label} ({cls.group}), Z-up meters, UsdPhysics collision and mass, "
                           "UsdSemantics labels" + (", UsdSkel skeleton" if result.rigged else "") + ".")
    layer.Save()

    stage_cb("packaging")
    crate = os.path.join(out_dir, "asset.usd")
    layer.Export(crate, args={"format": "usdc"})
    usdz = os.path.join(out_dir, "asset.usdz")
    if os.path.exists(usdz):
        os.remove(usdz)
    if not UsdUtils.CreateNewUsdzPackage(Sdf.AssetPath(crate), usdz):
        raise RuntimeError("USDZ packaging failed")
    zpath = os.path.join(out_dir, "asset.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(crate, "asset.usd")
        zf.write(usda, "asset.usda")
        for rel in sorted(result.textures):
            zf.write(os.path.join(out_dir, rel), rel)

    out = {
        **meta,
        "stats": report.stats,
        "warnings": report.warnings,
        "rigged": result.rigged,
        "animated": result.animated,
        "files": {name: os.path.getsize(os.path.join(out_dir, name))
                  for name in ("asset.usda", "asset.usd", "asset.usdz", "asset.zip")},
        "textures": sorted(result.textures),
    }
    if opts.validate:
        stage_cb("validating")
        out["validation"] = validate_files({"usd": crate, "usdz": usdz})
    out["seconds"] = round(time.monotonic() - t0, 2)
    with open(os.path.join(out_dir, "report.json"), "w") as fh:
        json.dump(out, fh, indent=2, default=str)
    return out


def _vt_safe(value):
    """Drop None and coerce to types Sdf dictionaries accept."""
    if isinstance(value, dict):
        return {str(k): _vt_safe(v) for k, v in value.items() if v is not None}
    if isinstance(value, (list, tuple)):
        items = [_vt_safe(v) for v in value if v is not None]
        if items and all(isinstance(v, str) for v in items):
            return Vt.StringArray(items)
        if items and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in items):
            return Vt.DoubleArray([float(v) for v in items])
        # Mixed or nested lists (the articulated parts) are kept as JSON text
        # of the plain values; the converted items hold Vt arrays.
        return json.dumps([v for v in value if v is not None], default=str)
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return float(value)
    return str(value)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Export a GLB as simulation-ready OpenUSD")
    ap.add_argument("glb")
    ap.add_argument("out_dir")
    ap.add_argument("--prompt")
    ap.add_argument("--category")
    ap.add_argument("--label")
    ap.add_argument("--size-m", type=float)
    ap.add_argument("--density", type=float)
    ap.add_argument("--no-validate", action="store_true")
    ap.add_argument("--hull-vertex-limit", type=int,
                    help="cap each convex collision hull at this many vertices (64 is what engines simulate)")
    args = ap.parse_args(argv)
    with open(args.glb, "rb") as fh:
        glb = fh.read()
    from gltf_meshopt import decode_if_meshopt
    try:
        glb, _ = decode_if_meshopt(glb, ".glb")
        out = export_glb(glb, args.out_dir, ExportOptions(
            prompt=args.prompt, category=args.category, label=args.label, size_m=args.size_m,
            density_kg_m3=args.density, source_url=args.glb, validate=not args.no_validate,
            hull_vertex_limit=args.hull_vertex_limit))
    except ValueError as exc:  # InputFormatError, a failed meshopt decode, a mesh with no volume
        print(f"input error: {exc}", file=sys.stderr)
        return 2
    v = out.get("validation", {})
    summary = {
        "label": out["semantics"]["label"], "size_m": out["stats"]["size_m"],
        "mass_kg": (out["physics"] or {}).get("mass_kg"), "hulls": ((out["physics"] or {}).get("collision") or {}).get("hulls"),
        "passed": v.get("passed"), "seconds": out["seconds"],
    }
    for kind in ("usd", "usdz"):
        if kind in v:
            summary[kind] = {t: (len(v[kind][t]["errors"]), len(v[kind][t]["warnings"])) for t in ("usdchecker", "asset_validator")}
    print(json.dumps(summary))
    return 0 if v.get("passed", True) else 1


if __name__ == "__main__":
    sys.exit(main())

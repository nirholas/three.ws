"""Render the camera ring with NVIDIA ovrtx and report which semantic labels came back.

ovrtx (the Omniverse RTX renderer as a library) opens the sensor scene that
stage_io.write_sensor_scene authored: the asset standing on a labelled
ground box, eight cameras on a ring, and one RenderProduct per camera with
LdrColor, SemanticSegmentation, SemanticIdMap and DistanceToImagePlaneSD.
For every camera it writes three PNGs (color, semantic classes, depth) and
counts the pixels of each class label, which checks.sensor_verdict turns into
a verdict.

ovrtx needs an NVIDIA RTX GPU and is licensed solely to run on NVIDIA
platforms. Like ovphysx it brings its own USD through ovstage, so it runs in
a child process (`python sensor_ovrtx.py --spec ... --out ...`). Product
telemetry is switched off before the library loads.
"""

from __future__ import annotations

import argparse
import colorsys
import json
import os
import subprocess
import sys
from importlib import metadata
from pathlib import Path

import numpy as np

from checks import SensorView, parse_semantic_label

WARMUP_STEPS = 8  # path-traced color converges over a few frames; labels and depth are exact from the first
UNLABELLED_IDS = (0, 1)  # class pixel 0 is background, 1 is geometry with no label


def installed_version() -> str | None:
    try:
        return metadata.version("ovrtx")
    except metadata.PackageNotFoundError:
        return None


def run(scene_path: str, products: list[str], out_dir: str, timeout_s: float = 900.0) -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    spec_path = out / "ovrtx-spec.json"
    result_path = out / "ovrtx-out.json"
    spec_path.write_text(json.dumps({"scene": scene_path, "products": products, "out_dir": str(out)}))
    proc = subprocess.run(
        [sys.executable, str(Path(__file__).resolve()), "--spec", str(spec_path), "--out", str(result_path)],
        capture_output=True, text=True, timeout=timeout_s, cwd=str(out),
        env={**os.environ, "NVIDIA_OMNIVERSE_PRODUCT_TELEMETRY_DISABLED": "1"},
    )
    if proc.returncode != 0 or not result_path.exists():
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-6:]
        raise RuntimeError("ovrtx render failed: " + " | ".join(tail)[:600])
    data = json.loads(result_path.read_text())
    spec_path.unlink(missing_ok=True)
    result_path.unlink(missing_ok=True)
    views = [SensorView(v["name"], v["labels_in_view"], v["pixels"]) for v in data["views"]]
    return {"views": views, "frames": [v["files"] for v in data["views"]], "version": data["version"],
            "depth_range_m": data.get("depth_range_m")}


# ---------------------------------------------------------------- child process

def decode_id_map(fields: dict[str, np.ndarray]) -> dict[int, str]:
    """Semantic class id (the first of the four id words) to its label string."""
    ids = np.asarray(fields["id"])
    offsets = np.asarray(fields["label_offsets"]).astype(np.int64)
    blob = np.asarray(fields["label_data"], dtype=np.uint8)
    if ids.ndim != 2 or len(offsets) != len(ids) + 1 or offsets[-1] != len(blob):
        raise ValueError("the renderer returned a malformed SemanticIdMap")
    out = {}
    for row, start, end in zip(ids, offsets[:-1], offsets[1:]):
        out[int(row[0])] = blob[start:end].tobytes().decode("utf-8").rstrip("\x00 ")
    return out


def _class_color(class_id: int) -> tuple[int, int, int]:
    if class_id in UNLABELLED_IDS:
        return (0, 0, 0)
    r, g, b = colorsys.hsv_to_rgb((class_id * 0.618034) % 1.0, 0.65, 0.95)
    return (int(r * 255), int(g * 255), int(b * 255))


def _write_pngs(out: Path, name: str, color: np.ndarray, seg: np.ndarray, depth: np.ndarray | None) -> dict:
    from PIL import Image

    files = {}
    rgb = color[..., :3] if color.ndim == 3 else np.repeat(color[..., None], 3, axis=2)
    Image.fromarray(np.ascontiguousarray(rgb.astype(np.uint8))).save(out / f"{name}_color.png", optimize=True)
    files["color"] = f"{name}_color.png"
    vis = np.zeros((*seg.shape, 3), dtype=np.uint8)
    for cid in np.unique(seg):
        vis[seg == cid] = _class_color(int(cid))
    Image.fromarray(vis).save(out / f"{name}_semantic.png", optimize=True)
    files["semantic"] = f"{name}_semantic.png"
    if depth is not None:
        finite = np.isfinite(depth) & (depth > 0)
        img = np.zeros(depth.shape, dtype=np.uint8)
        if finite.any():
            lo, hi = float(depth[finite].min()), float(depth[finite].max())
            img[finite] = (255 * (1.0 - (depth[finite] - lo) / max(hi - lo, 1e-6))).astype(np.uint8)
        Image.fromarray(img).save(out / f"{name}_depth.png", optimize=True)
        files["depth"] = f"{name}_depth.png"
    return files


def _child(spec_path: str, out_path: str) -> int:
    os.environ["NVIDIA_OMNIVERSE_PRODUCT_TELEMETRY_DISABLED"] = "1"
    import ovrtx
    import ovstage

    if hasattr(ovrtx, "library_telemetry_opt_out"):
        ovrtx.library_telemetry_opt_out()
    spec = json.loads(Path(spec_path).read_text())
    out = Path(spec["out_dir"])
    products = spec["products"]

    renderer = ovrtx.Renderer()
    stage = ovstage.Stage("threews-sim-sensors")
    views = []
    depth_range = None
    try:
        renderer.attach_ovstage(stage)
        ovstage.population.open_usd(stage, spec["scene"], ordinal=1)
        stage.advance_write_floor(1, ovstage.Scope.ALL).wait()
        for _ in range(WARMUP_STEPS):
            renderer.step(render_products=set(products), delta_time=1.0 / 60.0, ordinal=1)
        frames = renderer.step(render_products=set(products), delta_time=1.0 / 60.0, ordinal=1)

        def grab(frame, product: str, var: str):
            with frame.render_vars[f"{product}/{var}"].map(device=ovrtx.Device.CPU) as mapped:
                if var == "SemanticIdMap":
                    return {k: np.from_dlpack(mapped[k]).copy() for k in mapped}
                return np.from_dlpack(mapped).copy()

        for product in products:
            frame = frames[product].frames[0]
            color = np.squeeze(grab(frame, product, "LdrColor"))
            seg = np.squeeze(grab(frame, product, "SemanticSegmentation"))
            if seg.ndim == 3:
                seg = seg[..., 0]  # class pixels carry the id in the first word
            labels = decode_id_map(grab(frame, product, "SemanticIdMap"))
            try:
                depth = np.squeeze(grab(frame, product, "DistanceToImagePlaneSD")).astype(np.float32)
            except KeyError:
                depth = None
            counts: dict[str, int] = {}
            ids, n = np.unique(seg, return_counts=True)
            for cid, count in zip(ids.tolist(), n.tolist()):
                if cid in UNLABELLED_IDS or cid not in labels:
                    continue
                for label in parse_semantic_label(labels[cid]).get("class", []):
                    counts[label] = counts.get(label, 0) + int(count)
            name = product.rsplit("/", 1)[-1]
            files = _write_pngs(out, name, color, seg, depth)
            if depth is not None:
                finite = depth[np.isfinite(depth) & (depth > 0)]
                if finite.size:
                    lo, hi = float(finite.min()), float(finite.max())
                    depth_range = [min(lo, depth_range[0]), max(hi, depth_range[1])] if depth_range else [lo, hi]
            views.append({"name": name, "pixels": int(seg.size), "labels_in_view": counts, "files": files})
    finally:
        try:
            renderer.detach_ovstage()
        finally:
            stage.destroy()
            renderer.destroy()

    Path(out_path).write_text(json.dumps({
        "version": installed_version(), "views": views,
        "depth_range_m": [round(v, 4) for v in depth_range] if depth_range else None}))
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    sys.exit(_child(a.spec, a.out))

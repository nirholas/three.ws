"""Style eval: every subject through the pipeline, graded, written up as a table with thumbnails.

Modes
  --mode local   no xAI key needed. Photo -> image-to-3D backend -> turntable -> STL. This grades the
                 3D, render and print path on real licensed photos; styles are not applied (Imagine
                 applies them), so every row is the "as photographed" baseline.
  --mode live    needs XAI_API_KEY. For every subject x style: Imagine reference -> 3D -> render, then
                 Grok vision grades identity and style against the input photo. Stops at --budget USD.

Automatic checks on every row (both modes):
  mesh_ok       >= 2,000 faces and the largest part holds >= 80% of them (no floating debris)
  loop_ok       the jump from the last frame back to the first is no bigger than 1.5x the mean of
                the 3 steps on each side of it (a seamless loop; real 3D renders cannot warp)
  print_ok      the STL is one watertight, positive-volume body
  framing_ok    the model fills 5-80% of the still

Output: eval/out/<run>/report.md (+ stills, strips, contact sheet, results.json)

    python eval/run_eval.py --mode local --backend-url http://127.0.0.1:8090
    XAI_API_KEY=... python eval/run_eval.py --mode live --budget 15
"""

from __future__ import annotations

import argparse
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from forge_bot import styles  # noqa: E402
from forge_bot.render.printable import make_printable  # noqa: E402
from forge_bot.render.quality import mesh_quality  # noqa: E402
from forge_bot.render.turntable import Renderer, contact_sheet  # noqa: E402
from forge_bot.three_d.local_http import LocalHttp  # noqa: E402

HERE = Path(__file__).resolve().parent

GRADE_SYSTEM = (
    "You grade a 3D model made from a photo. Image 1 is the original photo, image 2 is a render of the model. "
    "Answer only with JSON. identity: 1-5, is it clearly the same subject (shape, proportions, colors, key details)? "
    "style: 1-5, does the model read as the requested style? defects: short list of visible problems."
)
GRADE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["identity", "style", "defects"],
    "properties": {"identity": {"type": "integer"}, "style": {"type": "integer"},
                   "defects": {"type": "array", "items": {"type": "string"}}},
}


# What one live row costs before it runs: an Imagine edit ($0.07) plus a grok-4.3 grade (~$0.005). Live rows on
# 2026-12-19 cost $0.074-0.075; the old fixed $0.06 let a run end up to one row past --budget.
ROW_ESTIMATE_USD = 0.08
GRADE_ESTIMATE_USD = 0.01  # a row that reuses a reference pays only for its grade ($0.004-0.005 measured)


def next_row_cost(results: list[dict]) -> float:
    """The most a new live row is expected to cost: the larger of the estimate and the dearest row so far."""
    paid = [float(r["cost_usd"]) for r in results
            if isinstance(r.get("cost_usd"), (int, float)) and not r.get("reused_reference")]
    return max([ROW_ESTIMATE_USD, *paid])


def frames_metrics(video: bytes) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "v.mp4"
        path.write_bytes(video)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-vf", "scale=180:-2", "-f", "rawvideo",
                              "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
        probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                                "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True).stdout
    w, h = map(int, probe.strip().split(","))
    h2 = round(h * 180 / w / 2) * 2
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, h2, 180).astype(np.float32)
    steps = [float(np.abs(frames[i + 1] - frames[i]).mean()) for i in range(len(frames) - 1)]
    wrap = float(np.abs(frames[0] - frames[-1]).mean())
    median = float(np.median(steps)) if steps else 0.0
    # A seamless loop's wrap looks like the steps on either side of it. The whole-spin median is the
    # wrong yardstick: a model's front changes more per frame than its sides, and the spin starts
    # on the front, so the steps next to the wrap run above the median even when the loop is exact.
    local = float(np.mean(steps[:3] + steps[-3:])) if len(steps) >= 6 else median
    return {"frames": len(frames), "median_step": round(median, 3), "local_step": round(local, 3),
            "wrap_step": round(wrap, 3), "loop_ok": bool(local == 0 or wrap <= 1.5 * local)}


def mesh_metrics(glb: bytes) -> dict:
    q = mesh_quality(glb)  # the same gate the bot applies before delivering a model
    return {"faces": q.faces, "parts": q.parts, "largest_share": q.largest_share, "mesh_ok": q.ok}


def framing(still: bytes) -> dict:
    im = np.asarray(Image.open(io.BytesIO(still)).convert("RGB")).astype(np.int16)
    bg = im[0:8, 0:8].reshape(-1, 3).mean(axis=0)
    fg = (np.abs(im - bg).sum(axis=2) > 40).mean()
    return {"coverage": round(float(fg), 3), "framing_ok": bool(0.05 <= fg <= 0.80)}


def strip(video: bytes, out: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "v.mp4"
        p.write_bytes(video)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(p), "-vf",
                        "select='not(mod(n\\,36))',scale=160:-1,tile=4x1", "-frames:v", "1", str(out)], check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["local", "live"], default="local")
    ap.add_argument("--backend-url", default=os.environ.get("LOCAL3D_URL", "http://127.0.0.1:8090"))
    ap.add_argument("--styles", default=",".join(s.id for s in styles.STYLES))
    ap.add_argument("--only", default="", help="comma-separated subject ids")
    ap.add_argument("--budget", type=float, default=15.0, help="live mode: stop before spending more than this")
    ap.add_argument("--out", default="")
    ap.add_argument("--retry-errors", action="store_true",
                    help="with --out <run>: keep that run's finished rows and re-run only the rows that errored, "
                         "reusing a reference image already paid for")
    ap.add_argument("--references", default="", metavar="RUN",
                    help="live mode: use the reference images of eval/out/<RUN> instead of paying for new ones, to test "
                         "a change after the Imagine step (about $0.005 a row, the grade); a missing one is made")
    ap.add_argument("--rescore", default="", help="re-run the automatic checks of eval/out/<run> from its saved files")
    args = ap.parse_args()
    if args.rescore:
        rescore(HERE / "out" / args.rescore)
        return

    manifest = json.loads((HERE / "subjects" / "MANIFEST.json").read_text())
    if args.only:
        keep = set(args.only.split(","))
        manifest = [m for m in manifest if m["id"] in keep]
    run = args.out or time.strftime("%Y%m%d-%H%M%S") + f"-{args.mode}"
    out = HERE / "out" / run
    out.mkdir(parents=True, exist_ok=True)
    backend = LocalHttp(args.backend_url, os.environ.get("LOCAL3D_TOKEN", ""), timeout=1800)
    renderer = Renderer()
    xai = None
    if args.mode == "live":
        from forge_bot.xai import Xai

        key = os.environ.get("XAI_API_KEY", "")
        if not key:
            raise SystemExit("live mode needs XAI_API_KEY")
        # Same models as the bot (forge_bot/config.py), overridable the same way.
        xai = Xai(key, os.environ.get("XAI_API_BASE", "https://api.x.ai"),
                  vision_model=os.environ.get("XAI_VISION_MODEL", "grok-4.3"),
                  image_model=os.environ.get("XAI_IMAGE_MODEL", "grok-imagine-image-2.0"),
                  video_model=os.environ.get("XAI_VIDEO_MODEL", "grok-imagine-video-1.5-lite"),
                  price_vision=0.005, price_image=0.07, price_video_second=0.035)
    style_ids = args.styles.split(",") if args.mode == "live" else ["photo"]
    spent = 0.0
    results: list[dict] = []
    stills = []
    prior: dict[tuple[str, str], dict] = {}
    if args.retry_errors:
        if not args.out or not (out / "results.json").exists():
            raise SystemExit("--retry-errors needs --out <an existing run>")
        doc = json.loads((out / "results.json").read_text())
        if doc["mode"] != args.mode:
            raise SystemExit(f"that run is mode {doc['mode']}")
        spent = float(doc["spent_usd"])  # what the earlier rows already paid
        prior = {(r["subject"], r["style"]): r for r in doc["results"]}
    for subject in manifest:
        photo = (HERE / "subjects" / f"{subject['id']}.jpg").read_bytes()
        for style_id in style_ids:
            row = {"subject": subject["id"], "category": subject["category"], "style": style_id}
            old = prior.get((subject["id"], style_id))
            if old is not None and not old.get("error"):
                results.append(old)  # finished in the earlier run: kept as it was
                still_file = out / f"{subject['id']}-{style_id}.jpg"
                if still_file.exists():
                    stills.append((f"{subject['id']} {style_id}", still_file.read_bytes()))
                continue
            ref_file = out / f"{subject['id']}-{style_id}-ref.jpg"
            t0 = time.time()
            try:
                if xai is not None:
                    saved = HERE / "out" / args.references / ref_file.name if args.references else None
                    reuse = saved is not None and saved.exists()
                    if spent + (GRADE_ESTIMATE_USD if reuse else next_row_cost(results)) > args.budget:
                        row["error"] = "budget reached"
                        results.append(row)
                        continue
                    if old is not None and ref_file.exists():
                        # Paid for in the earlier run (its cost is already in `spent`); the saved copy
                        # is a JPEG re-encode of the Imagine output.
                        reference = ref_file.read_bytes()
                        row["cost_usd"] = old.get("cost_usd", 0.0)
                        row["cost_actual"] = bool(old.get("cost_actual", False))
                        row["reused_reference"] = True
                    elif saved is not None and reuse:
                        reference = saved.read_bytes()  # paid for by that run
                        ref_file.write_bytes(reference)
                        row.update({"cost_usd": 0.0, "cost_actual": True, "reused_reference": True})
                    else:
                        style = styles.BY_ID[style_id]
                        reference, cost = xai.image(styles.photo_prompt(style, False), reference=photo)
                        spent += cost.usd
                        row["cost_usd"] = round(cost.usd, 4)
                        row["cost_actual"] = cost.actual
                        row["t_reference"] = round(time.time() - t0, 1)
                        Image.open(io.BytesIO(reference)).convert("RGB").save(ref_file, quality=90)
                else:
                    reference = photo
                t1 = time.time()
                mesh = backend.generate(reference)
                row["t_mesh"] = round(time.time() - t1, 1)
                (out / f"{subject['id']}-{style_id}.glb").write_bytes(mesh.glb)
                row.update(mesh_metrics(mesh.glb))
                t2 = time.time()
                tt = renderer.turntable(mesh.glb)
                row["t_render"] = round(time.time() - t2, 1)
                (out / f"{subject['id']}-{style_id}.mp4").write_bytes(tt.video)
                (out / f"{subject['id']}-{style_id}.jpg").write_bytes(tt.still)
                strip(tt.video, out / f"{subject['id']}-{style_id}-strip.jpg")
                row.update(frames_metrics(tt.video))
                row.update(framing(tt.still))
                t3 = time.time()
                printable = make_printable(mesh.glb, 80)
                row["t_print"] = round(time.time() - t3, 1)
                row["print_ok"] = printable.watertight
                row["stl_faces"] = printable.faces
                if xai is not None:
                    grade, cost = xai.classify(GRADE_SYSTEM, f"Requested style: {styles.BY_ID[style_id].label}",
                                               [photo, tt.still], GRADE_SCHEMA)
                    spent += cost.usd
                    row["cost_usd"] = round(row.get("cost_usd", 0) + cost.usd, 4)
                    row["cost_actual"] = bool(row.get("cost_actual", True) and cost.actual)
                    row.update({"identity": grade.get("identity"), "style_score": grade.get("style"),
                                "defects": grade.get("defects")})
                checks = [row.get("mesh_ok"), row.get("loop_ok"), row.get("print_ok"), row.get("framing_ok")]
                if xai is not None:
                    checks += [(row.get("identity") or 0) >= 3, (row.get("style_score") or 0) >= 3]
                row["pass"] = all(bool(c) for c in checks)
                stills.append((f"{subject['id']} {style_id}", tt.still))
            except Exception as err:  # noqa: BLE001 - a failed row is a result, not a crash
                row["error"] = f"{type(err).__name__}: {str(err)[:120]}"
                row["pass"] = False
            row["t_total"] = round(time.time() - t0, 1)
            results.append(row)
            print(json.dumps(row), flush=True)
            (out / "results.json").write_text(json.dumps({"mode": args.mode, "spent_usd": round(spent, 4),
                                                          "results": results}, indent=2))
    if stills:
        (out / "contact-sheet.jpg").write_bytes(contact_sheet(stills))
    write_report(out, args.mode, results, spent, manifest)
    print(f"report: {out / 'report.md'}")


def rescore(out: Path) -> None:
    """Recompute the automatic checks from the files a run saved; the Grok grades and costs stay."""
    doc = json.loads((out / "results.json").read_text())
    live = doc["mode"] == "live"
    for row in doc["results"]:
        stem = out / f"{row['subject']}-{row['style']}"
        if not stem.with_suffix(".mp4").exists():
            continue
        row.update(frames_metrics(stem.with_suffix(".mp4").read_bytes()))
        row.update(mesh_metrics(stem.with_suffix(".glb").read_bytes()))
        row.update(framing(stem.with_suffix(".jpg").read_bytes()))
        checks = [row.get("mesh_ok"), row.get("loop_ok"), row.get("print_ok"), row.get("framing_ok")]
        if live:
            checks += [(row.get("identity") or 0) >= 3, (row.get("style_score") or 0) >= 3]
        row["pass"] = all(bool(c) for c in checks)
    (out / "results.json").write_text(json.dumps(doc, indent=2))
    manifest = json.loads((HERE / "subjects" / "MANIFEST.json").read_text())
    write_report(out, doc["mode"], doc["results"], doc["spent_usd"], manifest)
    print(f"rescored: {out / 'report.md'}")


def write_report(out: Path, mode: str, results: list[dict], spent: float, manifest: list[dict]) -> None:
    lic = {m["id"]: (m["license"], m["page"]) for m in manifest}
    lines = [f"# Eval run `{out.name}` ({mode})", "",
             f"Spend: ${spent:.2f}. Rows: {len(results)}. "
             f"Pass: {sum(1 for r in results if r.get('pass'))}/{len(results)}.", "",
             "| subject | style | pass | faces | parts | loop | print | framing | mesh s | render s | print s | strip |",
             "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in results:
        sid, st = r["subject"], r["style"]
        img = f"![{sid}]({sid}-{st}-strip.jpg)" if (out / f"{sid}-{st}-strip.jpg").exists() else r.get("error", "")
        lines.append(
            f"| [{sid}]({lic.get(sid, ('', ''))[1]}) | {st} | {'yes' if r.get('pass') else 'no'} | {r.get('faces', '')} | "
            f"{r.get('parts', '')} | {'ok' if r.get('loop_ok') else 'no'} | {'ok' if r.get('print_ok') else 'no'} | "
            f"{r.get('coverage', '')} | {r.get('t_mesh', '')} | {r.get('t_render', '')} | {r.get('t_print', '')} | {img} |"
        )
    by_style: dict[str, list[bool]] = {}
    for r in results:
        by_style.setdefault(r["style"], []).append(bool(r.get("pass")))
    lines += ["", "| style | pass rate |", "|---|---|"]
    for st, v in by_style.items():
        lines.append(f"| {st} | {sum(v)}/{len(v)} ({100 * sum(v) / len(v):.0f}%) |")
    lines += ["", "Subjects: Wikimedia Commons, CC0 or public domain (see eval/subjects/MANIFEST.json)."]
    (out / "report.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()

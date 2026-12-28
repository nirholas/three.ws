"""report.html: one self-contained page with everything a run produced.

Images are embedded as data URIs, so the file can be mailed or opened offline.
Every string that came from the model or the person is HTML-escaped: the
report must not run anything a photo or a reply smuggled in.
"""

from __future__ import annotations

import base64
from html import escape
from pathlib import Path
from typing import Any

CSS = """
:root { --bg:#f6f7f9; --card:#fff; --ink:#1d232b; --muted:#5d6876; --line:#dde2e8;
  --pass:#1f7a4d; --warn:#9a6400; --fail:#b3261e; --accent:#2f5d8a; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg:#14181d; --card:#1c2229; --ink:#e6eaef;
  --muted:#9aa5b1; --line:#2d353f; --pass:#5cc595; --warn:#e2b04a; --fail:#f2857c;
  --accent:#8db8e3; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin:0; padding:24px 16px 64px; background:var(--bg); color:var(--ink);
  font:15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1120px; margin: 0 auto; }
h1 { font-size: 28px; margin: 0 0 4px; } h2 { font-size: 19px; margin: 32px 0 12px; }
h3 { font-size: 16px; margin: 0 0 8px; }
.muted { color: var(--muted); } .badge { display:inline-block; padding:2px 8px; border-radius:99px;
  font-size:12px; font-weight:600; border:1px solid currentColor; }
.pass { color: var(--pass); } .warn { color: var(--warn); } .fail { color: var(--fail); }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px; }
.grid { display:grid; gap:12px; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
.pair { display:grid; gap:12px; grid-template-columns: 1fr 1fr; }
@media (max-width: 640px) { .pair { grid-template-columns: 1fr; } }
figure { margin:0; } figure img { width:100%; border-radius:8px; border:1px solid var(--line);
  background:#f4f5f7; display:block; }
figcaption { font-size:13px; color:var(--muted); margin-top:4px; }
.table { overflow-x:auto; } table { border-collapse: collapse; width:100%; font-size:14px; }
th, td { text-align:left; padding:6px 10px; border-bottom:1px solid var(--line);
  vertical-align: top; }
th { color: var(--muted); font-weight:600; }
code, pre { font-family: ui-monospace, Menlo, monospace; font-size:13px; }
pre { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:12px;
  overflow-x:auto; }
.stats { display:flex; flex-wrap:wrap; gap:12px; margin-top:16px; }
.stat { background:var(--card); border:1px solid var(--line); border-radius:10px;
  padding:10px 14px; min-width:140px; }
.stat b { display:block; font-size:20px; }
.credit { font-weight:600; }
.note { border-left:3px solid var(--warn); padding:8px 12px; background:var(--card);
  border-radius:6px; }
"""


SEVERITY_CLASS = {"high": "fail", "medium": "warn"}


def _img(out_dir: Path, relative: str) -> str:
    """A data URL for an image in the run folder. ``relative`` comes from report.json, which a
    rebuild reads back from disk, so refuse anything outside the folder and any symlink."""
    root = out_dir.resolve()
    path = (out_dir / relative).resolve()
    if not path.is_relative_to(root) or (out_dir / relative).is_symlink():
        return ""
    if not path.is_file() or path.stat().st_size > 50 * 1024 * 1024:
        return ""
    kind = "png" if path.suffix == ".png" else "jpeg"
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/{kind};base64,{data}"


def _figure(out_dir: Path, relative: str, caption: str) -> str:
    src = _img(out_dir, relative)
    if not src:
        return ""
    text = escape(caption)
    return f'<figure><img src="{src}" alt="{text}"><figcaption>{text}</figcaption></figure>'


def _table(headers: list[str], rows: list[list[str]]) -> str:
    head = "".join(f"<th>{escape(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in rows)
    table = f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"
    return f'<div class="table">{table}</div>'


def _fit_line(fit: dict[str, Any] | None) -> str:
    """What sliding the model's edges onto the photos' edges changed in a round."""
    if not fit:
        return ""
    if not fit["used"]:
        return f'<p class="muted">Sizes not fitted to the photos: {escape(fit["note"])}.</p>'
    changes = "; ".join(map(escape, fit["changes"])) or "no size needed to change"
    return (
        f"<p><b>Fitted to the photos</b> ({fit['on_edge']:.0%} of the model's edges lie on edges "
        f"there): {changes}.</p>"
    )


def render_html(out_dir: Path, report: dict[str, Any]) -> str:
    e = escape
    spec = report["spec"]
    usage = report["usage"]["total"]
    printability = report.get("printability") or {}
    final = report.get("final_round")
    rounds = report["rounds"]
    sections: list[str] = []

    replay = ""
    if report.get("replayed_from_fixtures"):
        replay = (
            '<p class="note">This run replayed recorded model answers from fixtures, not live API '
            "calls. Costs are estimates from token counts.</p>"
        )
    credit = (
        '<p class="credit">Written with Grok: the CAD code in <code>part.py</code>, and the part '
        "built from it, were written by Grok from your photos.</p>"
        if report.get("written_with_grok")
        else ""
    )
    rebuilds = report.get("rebuilds") or []
    if rebuilds:
        changes = "; ".join(
            ", ".join(f"{k} = {v:g}" for k, v in r["set"].items()) for r in rebuilds
        )
        replay += (
            f'<p class="note">Rebuilt without the model ({e(changes)}). The files, the four views, '
            "the parameters and the printability below are from the rebuild; the rounds show the "
            "original run.</p>"
        )
    if report.get("network_isolation") == "none":
        replay += (
            '<p class="note">The sandbox ran without network isolation: neither unshare nor '
            "sandbox-exec worked on this machine. The other sandbox layers still applied.</p>"
        )
    if report.get("stopped"):
        kept = [r for r in rounds if r["number"] == final]
        unreviewed = bool(kept) and kept[0].get("review") is None
        replay += (
            f'<p class="note">This run stopped before it was finished: {e(report["stopped"])}. '
            "The part below is the best round built by then"
            + ("; no review has compared it with the photos" if unreviewed else "")
            + ".</p>"
        )
    estimate = printability.get("estimate", {})
    status = (
        '<span class="badge pass">printable</span>'
        if printability.get("printable")
        else '<span class="badge warn">needs attention</span>'
    )
    known = "; ".join(e(k["text"]) for k in report["known"])
    cost_label = "estimated cost" if usage["cost_source"] != "api" else "API cost"
    sections.append(
        f"""<header><h1>{e(spec["name"])}</h1>
<p class="muted">{e(spec["purpose"])}</p>
<p>{status} &nbsp; Material {e(report["material"]["name"])} &middot; known: {known} &middot;
final round {final} of {len(rounds)} &middot; model <code>{e(report["model"])}</code></p>
{credit}{replay}
<div class="stats">
<div class="stat"><b>{estimate.get("grams", "-")} g</b><span class="muted">filament</span></div>
<div class="stat"><b>{estimate.get("minutes", "-")} min</b>
<span class="muted">print time</span></div>
<div class="stat"><b>${usage["cost_usd"]:.3f}</b><span class="muted">{cost_label}</span></div>
<div class="stat"><b>{report["seconds"]} s</b><span class="muted">pipeline time</span></div>
</div></header>"""
    )

    # Photos next to the final renders.
    final_round = next((r for r in rounds if r["number"] == final), None)
    pairs = []
    for i, photo in enumerate(report["photos"], start=1):
        render_rel = (report.get("photo_renders") or {}).get(f"photo-{i}") or (
            final_round or {}
        ).get("renders", {}).get(f"photo-{i}", "")
        pairs.append(
            '<div class="pair">'
            + _figure(out_dir, photo, f"Photo {i}")
            + (
                _figure(out_dir, render_rel, f"Final model from the angle of photo {i}")
                if render_rel
                else ""
            )
            + "</div>"
        )
    views = "".join(
        _figure(out_dir, rel, name.upper()) for name, rel in (report.get("renders") or {}).items()
    )
    sections.append(
        f"<h2>Photos and the final model</h2>{''.join(pairs)}"
        f'<div class="grid" style="margin-top:12px">{views}</div>'
    )

    # Sizes the photos don't settle.
    if report.get("to_measure"):
        now = {p["name"]: p["value"] for p in report.get("parameters") or []}
        rows = [
            [
                f"<code>{e(d['name'])}</code>",
                f"{now.get(d['name'], d['value_mm']):g}",
                e(d["source"]),
                f"{d['confidence']:.2f}",
                e(d["basis"]),
            ]
            for d in report["to_measure"]
        ]
        sections.append(
            '<h2>Measure these before you print</h2><p class="muted">The photos don\'t settle '
            "these sizes. Check them on the real part, then rebuild with "
            "<code>--set name=value</code>.</p>"
            + _table(["Name", "mm", "Source", "Confidence", "Basis"], rows)
        )

    # Printability.
    if printability:
        rows = [
            [
                e(c["name"]),
                f'<span class="{e(c["status"])}">{e(c["status"])}</span>',
                e(c["value"]),
                e(c["detail"]),
            ]
            for c in printability["checks"]
        ]
        turned = (
            " <code>part-print.stl</code> is already turned this way."
            if "part-print.stl" in (report.get("outputs") or {})
            else ""
        )
        regions = printability.get("overhangs_best_pose") or []
        region_text = (
            "; ".join(
                f"{r['area_mm2']:.0f} mm2 at ({', '.join(f'{c:.0f}' for c in r['center_mm'])})"
                for r in regions[:5]
            )
            or "none"
        )
        sections.append(
            "<h2>Printability</h2>"
            + _table(["Check", "Result", "Value", "Detail"], rows)
            + '<div class="card" style="margin-top:12px"><h3>Orientation</h3>'
            + f"<p>{e(printability['orientation_reason'])}{turned}</p>"
            + (f"<p>{e(bigger)}</p>" if (bigger := printability.get("bigger_bed")) else "")
            + '<p class="muted">Overhang regions in that pose, centred at (x, y, z) in the '
            + f"model's coordinates: {e(region_text)}.</p>"
            + f'<p class="muted">Estimate: {estimate.get("printed_volume_mm3")} mm3 printed, '
            + f"{estimate.get('filament_m')} m of 1.75 mm filament, "
            + f"{estimate.get('layers')} layers at 0.2 mm, "
            + "two perimeters and 20% infill; supports not included.</p></div>"
        )

    # Parameters.
    params = report.get("parameters") or []
    if params:
        rows = [
            [f"<code>{e(p['name'])}</code>", f"{p['value']:g}", e(p["comment"])] for p in params
        ]
        sections.append(
            '<h2>Parameters</h2><p class="muted">'
            "Change any of these and rebuild without the model: "
            "<code>photo-to-part rebuild part.py --set name=value</code></p>"
            + _table(["Name", "mm", "Source and basis"], rows)
        )

    # Rounds.
    blocks = []
    for r in rounds:
        review = r.get("review") or {}
        mismatch_rows = [
            [
                e(m["feature"]),
                e(m["kind"]),
                f'<span class="{SEVERITY_CLASS.get(m["severity"], "muted")}">'
                f"{e(m['severity'])}</span>",
                e(m["description"]),
                e(
                    f"{m['parameter']} -> {m['suggested_value_mm']:g} mm"
                    if m["parameter"] and m["suggested_value_mm"] is not None
                    else "code change"
                ),
            ]
            for m in review.get("mismatches", [])
        ]
        figures = "".join(_figure(out_dir, rel, key) for key, rel in r.get("renders", {}).items())
        build = (
            f"built in {r['build_seconds']:.1f} s"
            + (f" after {r['fixes']} fix(es)" if r["fixes"] else "")
            if r["built"]
            else f"did not build: {e(r['error'][:400])}"
        )
        changes = "".join(f"<li>{e(c)}</li>" for c in r.get("changes", []))
        kept_back = "".join(
            f"<li>Not applied: {e(note)}</li>"
            for note in [*r.get("fit_notes", []), *r.get("wall_notes", [])]
        )
        blocks.append(
            f'<div class="card" style="margin-bottom:12px"><h3>Round {r["number"]}'
            + (" (kept)" if r["number"] == final else "")
            + f'</h3><p class="muted">{build}. {e(review.get("summary", ""))}</p>'
            + _fit_line(r.get("fit"))
            + f'<div class="grid">{figures}</div>'
            + (
                _table(["Feature", "Kind", "Severity", "What", "Fix"], mismatch_rows)
                if mismatch_rows
                else "<p>No mismatches.</p>"
            )
            + (f"<p><b>Next:</b> {e(r['next_step'])}</p>" if r.get("next_step") else "")
            + (f"<ul>{changes}{kept_back}</ul>" if changes or kept_back else "")
            + "</div>"
        )
    sections.append("<h2>Every round</h2>" + "".join(blocks))

    # What Grok read from the photos.
    dim_rows = []
    for feature in spec["features"]:
        for d in feature["dimensions"]:
            dim_rows.append(
                [
                    e(feature["id"]),
                    f"<code>{e(d['name'])}</code>",
                    f"{d['value_mm']:g}",
                    e(d["source"]),
                    f"{d['confidence']:.2f}",
                    e(d["basis"]),
                ]
            )
    questions = "".join(f"<li>{e(q)}</li>" for q in spec.get("questions", []))
    sections.append(
        "<h2>What Grok read from the photos</h2>"
        + _table(["Feature", "Dimension", "mm", "Source", "Confidence", "Basis"], dim_rows)
        + f'<p class="muted">Symmetry: {e("; ".join(spec["symmetry"]) or "none")}. '
        + f"Load: {e(spec['load_axis'])}, {e(spec['load_note'])} "
        + f"Stressed along: {e(', '.join(spec.get('stress_axes', [])) or 'nothing much')}.</p>"
        + (f"<h3>Open questions</h3><ul>{questions}</ul>" if questions else "")
    )

    # Cost.
    step_rows = [
        [
            e(s["step"]),
            f"{s['prompt_text_tokens']:,}",
            f"{s['prompt_image_tokens']:,}",
            f"{s['completion_tokens'] + s['reasoning_tokens']:,}",
            f"${s['cost_usd']:.4f}",
            e(s["cost_source"]),
        ]
        for s in report["usage"]["steps"]
    ]
    step_rows.append(
        [
            "<b>total</b>",
            f"{usage['prompt_text_tokens']:,}",
            f"{usage['prompt_image_tokens']:,}",
            f"{usage['completion_tokens'] + usage['reasoning_tokens']:,}",
            f"<b>${usage['cost_usd']:.4f}</b>",
            e(usage["cost_source"]),
        ]
    )
    sections.append(
        "<h2>Cost</h2>"
        + _table(["Step", "Text in", "Image in", "Out + reasoning", "USD", "Source"], step_rows)
    )

    files = " &middot; ".join(f"<code>{e(f)}</code>" for f in (report.get("outputs") or {}))
    sections.append(
        f"<h2>Files</h2><p>{files} &middot; <code>report.json</code> "
        "&middot; <code>rounds/</code></p>"
    )

    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f"<title>{e(spec['name'])}: printable part report</title><style>{CSS}</style></head>"
        f"<body><main>{''.join(sections)}</main></body></html>\n"
    )


def write_html(out_dir: Path, report: dict[str, Any]) -> Path:
    path = out_dir / "report.html"
    path.write_text(render_html(out_dir, report), encoding="utf-8")
    return path

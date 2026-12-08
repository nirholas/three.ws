"""Run the simulation check over many real OpenUSD exports and report pass rates by class.

    # 1. (optional) pick public Forge creations balanced across the exporter's
    #    classes, and export them, through the site API or the worker directly:
    python eval_exports.py sample --per-group 25 --out sample.json
    python eval_exports.py export --creations sample.json --api https://three.ws --tasks-out tasks.txt
    USD_EXPORT_KEY=... python eval_exports.py export --creations sample.json \\
        --worker https://usd-export-service-....run.app --tasks-out tasks.txt
    #    (then pass --tasks tasks.txt to `check`)

    # 2a. every engine and the renderer, on the deployed GPU service:
    SIM_KEY=... python eval_exports.py check --service https://sim-validate-....run.app \\
        --bucket three-ws-avatar-reconstructions --out eval.json

    # 2b. Newton only, on this host (CPU is fine), physics without sensors:
    python eval_exports.py check --local --engines newton --no-sensors \\
        --bucket three-ws-avatar-reconstructions --out eval.json

    # 3. the markdown tables for docs/nvidia/evals/:
    python eval_exports.py report eval.json

Exports are found by listing `usd/<task>/` in the public bucket and reading each
public status.json (class label, group, body type). Classes are the exporter's
group (furniture, vehicle, container, ...) with the label underneath.

Timing: only Newton's own wall time is reported, and only for local runs. Any
timing that includes ovphysx or ovrtx is never written to the result file or
the report: the NVIDIA Software License Agreement (section 8, item 9) bars
disclosing performance data relating to that software without NVIDIA's
written permission.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

GCS = "https://storage.googleapis.com"
LIST_API = "https://storage.googleapis.com/storage/v1/b/{bucket}/o"
POLL_S = 10.0
CHECK_DEADLINE_S = 1800.0


# ---------------------------------------------------------------- finding exports

def list_tasks(client: httpx.Client, bucket: str) -> list[str]:
    """Every export task id under usd/ in a publicly listable bucket."""
    tasks, token = [], None
    while True:
        params = {"prefix": "usd/", "delimiter": "/", "maxResults": 1000}
        if token:
            params["pageToken"] = token
        r = client.get(LIST_API.format(bucket=bucket), params=params)
        r.raise_for_status()
        body = r.json()
        tasks += [p.split("/")[1] for p in body.get("prefixes", []) if p.count("/") == 2]
        token = body.get("nextPageToken")
        if not token:
            return tasks


def load_export(client: httpx.Client, bucket: str, task: str) -> dict | None:
    """The finished export's facts, or None when it is not a finished export."""
    r = client.get(f"{GCS}/{bucket}/usd/{task}/status.json")
    if r.status_code != 200:
        return None
    s = r.json()
    if s.get("status") != "done" or not (s.get("files") or {}).get("usd"):
        return None
    summary = s.get("summary") or {}
    return {
        "task": task,
        "usd_url": s["files"]["usd"],
        "label": summary.get("label") or "unlabelled",
        "group": summary.get("group") or summary.get("label") or "other",
        "body": summary.get("body"),
        "rigged": bool(summary.get("rigged")),
        "hulls": summary.get("hulls"),
        "mass_kg": summary.get("mass_kg"),
        "creation_id": (s.get("request") or {}).get("creation_id"),
    }


# ---------------------------------------------------------------- running checks

# What a failed drop keeps: which orientation, why, and the numbers that say how
# far it was from passing (a creeping roll versus a hull through the floor).
DROP_KEYS = ("orientation", "causes", "penetration_m", "penetration_limit_m", "peak_penetration_m",
             "final_linear_speed_m_s", "final_angular_speed_rad_s")


def _row(export: dict, section: dict | None, error: str | None = None) -> dict:
    """One result row. Keeps verdicts and causes; drops every NVIDIA-inclusive timing."""
    row = {**export, "status": "error" if error else section["status"], "error": error}
    if section is None:
        return row
    physics, sensors = section.get("physics") or {}, section.get("sensors") or {}
    row["physics"] = {
        "status": physics.get("status"),
        "reason": physics.get("reason"),
        "agreement": physics.get("agreement"),
        "verdicts": physics.get("verdicts"),
        "causes": physics.get("causes") or [],
        "engines": {
            name: {k: e.get(k) for k in ("status", "reason", "version", "passed", "drops", "drops_passed",
                                         "causes", "max_penetration_m", "max_peak_penetration_m",
                                         "max_energy_growth", "upright_rests")
                   if k in e}
            for name, e in (physics.get("engines") or {}).items()
        },
    }
    for name, e in (physics.get("engines") or {}).items():
        failed = [{k: d.get(k) for k in DROP_KEYS if k in d} for d in e.get("per_orientation") or []
                  if not d.get("passed")]
        if failed:
            row["physics"]["engines"][name]["failed_drops"] = failed
    newton = (physics.get("engines") or {}).get("newton") or {}
    if newton.get("wall_s") is not None:
        row["physics"]["engines"]["newton"]["wall_s"] = newton["wall_s"]
        row["physics"]["engines"]["newton"]["device"] = newton.get("device")
    row["sensors"] = {k: sensors.get(k) for k in ("status", "reason", "causes", "views", "views_with_label",
                                                  "diagnosis") if k in sensors}
    return row


def check_local(export: dict, engines: tuple[str, ...], sensors: bool, seed: int) -> dict:
    import simulate  # pxr, numpy and the engines load only for local runs

    work = Path(tempfile.mkdtemp(prefix="sim-eval-"))
    try:
        with httpx.Client(timeout=120.0, follow_redirects=True) as client:
            r = client.get(export["usd_url"])
            r.raise_for_status()
        asset = work / "asset.usd"
        asset.write_bytes(r.content)
        section, _ = simulate.simulate(str(asset), str(work / "run"), engines=engines, sensors=sensors, seed=seed)
        return _row(export, section)
    except Exception as exc:  # one bad asset is a row, never the end of the run
        return _row(export, None, f"{type(exc).__name__}: {exc}"[:400])
    finally:
        shutil.rmtree(work, ignore_errors=True)


def check_service(export: dict, base: str, key: str, seed: int) -> dict:
    headers = {"authorization": f"Bearer {key}"}
    deadline = time.monotonic() + CHECK_DEADLINE_S
    try:
        with httpx.Client(timeout=120.0) as client:
            r = client.post(f"{base}/check", headers=headers,
                            json={"usd_url": export["usd_url"], "export_task_id": export["task"], "seed": seed})
            r.raise_for_status()
            record = r.json()
            while record.get("status") not in ("done", "error"):
                if time.monotonic() > deadline:
                    return _row(export, None, f"check {record.get('check_id')} still {record.get('status')} after 30 min")
                time.sleep(POLL_S)
                r = client.get(f"{base}/checks/{record['check_id']}", headers=headers)
                r.raise_for_status()
                record = r.json()
            if record["status"] == "error":
                return _row(export, None, record.get("error") or "check errored")
            # The full section (status.json keeps a compact copy) for the per-engine numbers.
            full = client.get(record["files"]["simulation"])
            full.raise_for_status()
            return _row(export, full.json())
    except Exception as exc:
        return _row(export, None, f"{type(exc).__name__}: {exc}"[:400])


# ---------------------------------------------------------------- report

def _rate(n: int, d: int) -> str:
    return f"{n}/{d} ({100.0 * n / d:.0f}%)" if d else "n/a"


def report(rows: list[dict], meta: dict) -> str:
    by_group: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_group[r["group"]].append(r)

    def physics_status(r):
        return (r.get("physics") or {}).get("status") or r["status"]

    out = [
        f"Checker `{meta.get('checker')}`, seed {meta.get('seed')}, engines: {', '.join(meta['engines'])}; "
        f"sensors: {'on' if meta['sensors'] else 'off'}; mode: {meta['mode']}; {len(rows)} exports.",
        "",
        "| class (exporter group) | exports | labels | physics passed | failed | not applicable | "
        "unavailable or error | sensors passed |",
        "|---|---|---|---|---|---|---|---|",
    ]
    totals = Counter()
    for group in sorted(by_group):
        rs = by_group[group]
        ps = Counter(physics_status(r) for r in rs)
        dropped = ps["passed"] + ps["failed"]
        sensed = [r for r in rs if (r.get("sensors") or {}).get("status") in ("passed", "failed")]
        sp = sum(1 for r in sensed if r["sensors"]["status"] == "passed")
        labels = ", ".join(sorted({r["label"] for r in rs}))
        out.append(f"| {group} | {len(rs)} | {labels} | {_rate(ps['passed'], dropped)} | {ps['failed']} | "
                   f"{ps['not_applicable']} | {ps['unavailable'] + ps['error']} | {_rate(sp, len(sensed))} |")
        totals.update(ps)
        totals["sensed"] += len(sensed)
        totals["sensed_passed"] += sp
    out.append(f"| **all** | {len(rows)} | | {_rate(totals['passed'], totals['passed'] + totals['failed'])} | "
               f"{totals['failed']} | {totals['not_applicable']} | {totals['unavailable'] + totals['error']} | "
               f"{_rate(totals['sensed_passed'], totals['sensed'])} |")

    causes = Counter(c for r in rows for c in (r.get("physics") or {}).get("causes", []))
    causes.update(c for r in rows for c in (r.get("sensors") or {}).get("causes", []))
    out += ["", "| failure cause | exports |", "|---|---|"]
    out += [f"| `{c}` | {n} |" for c, n in causes.most_common()] or ["| none | 0 |"]

    by_drop: dict[tuple[str, str], Counter] = defaultdict(Counter)
    for r in rows:
        for name, e in ((r.get("physics") or {}).get("engines") or {}).items():
            for d in e.get("failed_drops") or []:
                by_drop[(name, d["orientation"])]["drops"] += 1
                by_drop[(name, d["orientation"])].update(d.get("causes") or [])
    if by_drop:
        out += ["", "| engine | drop orientation | failed drops | causes |", "|---|---|---|---|"]
        for (name, orientation), c in sorted(by_drop.items()):
            why = ", ".join(f"{k} {n}" for k, n in sorted(c.items()) if k != "drops")
            out.append(f"| {name} | {orientation} | {c['drops']} | {why} |")

    out += ["", "| export | class | label | physics | causes | drops passed |", "|---|---|---|---|---|---|"]
    for r in sorted(rows, key=lambda r: (r["group"], r["label"], r["task"])):
        p = r.get("physics") or {}
        drops = "; ".join(f"{n} {e.get('drops_passed')}/{e.get('drops')}" for n, e in (p.get("engines") or {}).items()
                          if e.get("status") == "ran")
        why = ", ".join(p.get("causes") or []) or (p.get("reason") or r.get("error") or "")
        out.append(f"| `{r['task'][:12]}` | {r['group']} | {r['label']} | {physics_status(r)} | {why} | {drops} |")

    newton_s = [r["physics"]["engines"]["newton"]["wall_s"] for r in rows
                if ((r.get("physics") or {}).get("engines") or {}).get("newton", {}).get("wall_s") is not None]
    if newton_s:
        newton_s.sort()
        device = next(r["physics"]["engines"]["newton"].get("device") for r in rows
                      if (r.get("physics") or {}).get("engines", {}).get("newton", {}).get("wall_s") is not None)
        out += ["", f"Newton time per asset ({device}, seven 6 s drops at 960 Hz substeps): median "
                f"{newton_s[len(newton_s) // 2]:.0f} s, max {newton_s[-1]:.0f} s over {len(newton_s)} assets. "
                "No ovphysx or ovrtx timing is published (NVIDIA SLA section 8, item 9)."]
    return "\n".join(out)


# ---------------------------------------------------------------- picking creations

ARCHIVE_PATH = "/api/forge-gallery"
CREATION_PATH = "/api/forge-creation"


def _exporter_classify():
    """The exporter's own classifier (workers/usd-export/semantics.py), so the
    sample is balanced over the classes the exporter will actually assign."""
    sibling = Path(__file__).resolve().parent.parent / "usd-export"
    if str(sibling) not in sys.path:
        sys.path.insert(0, str(sibling))
    from semantics import classify  # noqa: PLC0415  (only the sample step needs it)

    return classify


def balance(creations: list[dict], classify, per_group: int) -> list[dict]:
    """At most per_group creations per exporter group, newest first, one per
    distinct prompt, skipping prompts the exporter cannot classify (they all
    land in the generic `object` class and say nothing about a class)."""
    picked: dict[str, list[dict]] = defaultdict(list)
    seen_prompts: set[str] = set()
    for c in creations:
        prompt = (c.get("prompt") or "").strip()
        key = prompt.lower()
        if not prompt or key in seen_prompts:
            continue
        cls = classify(prompt, c.get("model_category"))
        group = cls.cls.group
        if cls.source == "default" or len(picked[group]) >= per_group:
            continue
        seen_prompts.add(key)
        picked[group].append({"id": c["id"], "prompt": prompt, "category": c.get("model_category"),
                              "label": cls.cls.label, "group": group})
    return [c for group in sorted(picked) for c in picked[group]]


def sample_creations(api: str, per_group: int, pages: int) -> list[dict]:
    """Public Forge creations from the archive, balanced across exporter groups."""
    classify = _exporter_classify()
    creations, cursor = [], None
    with httpx.Client(timeout=30.0) as client:
        for _ in range(pages):
            params = {"scope": "archive", "sort": "fresh"}
            if cursor:
                params["cursor"] = cursor
            r = client.get(f"{api}{ARCHIVE_PATH}", params=params)
            r.raise_for_status()
            body = r.json()
            creations += body.get("creations") or []
            cursor = body.get("next_cursor")
            if not cursor:
                break
    return balance(creations, classify, per_group)


# ---------------------------------------------------------------- export step

def _read_ids(path: str) -> list[dict]:
    """A sample file (JSON list from `sample`) or one creation id per line."""
    text = Path(path).read_text()
    if text.lstrip().startswith("["):
        return json.loads(text)
    return [{"id": l.strip()} for l in text.splitlines() if l.strip()]


def export_creations(items: list[dict], api: str, workers: int, worker: str | None = None,
                     worker_key: str = "") -> list[dict]:
    """Export each Forge creation and wait for it.

    Through the site API (`/api/forge/export-usd`, needs the export switched on
    and an account), or straight to the usd-export worker with its bearer key,
    sending exactly what api/_lib/usd-export.js sends for a creation id: the
    stored glb_url, prompt and model_category. Either way the files land in the
    public bucket under usd/<task>/ where `check` finds them.
    """
    def via_api(item: dict, client: httpx.Client) -> dict:
        r = client.post(f"{api}/api/forge/export-usd", json={"id": item["id"]})
        if r.status_code >= 400:
            return {"status": "refused", "error": f"{r.status_code} {r.text[:200]}"}
        job = r.json()
        deadline = time.monotonic() + 900
        while job.get("status") in ("queued", "running") and time.monotonic() < deadline:
            time.sleep(POLL_S)
            job = client.get(f"{api}/api/forge/export-usd", params={"job": job["job"]}).json()
        return {"status": job.get("status"), "task": job.get("job"), "error": job.get("error")}

    def via_worker(item: dict, client: httpx.Client) -> dict:
        r = client.get(f"{api}{CREATION_PATH}", params={"id": item["id"]})
        creation = (r.json() or {}).get("creation") if r.status_code == 200 else None
        if not creation or not creation.get("glb_url"):
            return {"status": "refused", "error": f"no public finished creation ({r.status_code})"}
        glb = creation["glb_url"]
        payload = {"glb_url": glb if not glb.startswith("/") else f"{api}{glb}",
                   "prompt": creation.get("prompt") or None, "creation_id": item["id"]}
        if creation.get("model_category"):
            payload["category"] = creation["model_category"]
        headers = {"authorization": f"Bearer {worker_key}"}
        r = client.post(f"{worker}/export", json=payload, headers=headers)
        if r.status_code >= 400:
            return {"status": "refused", "error": f"{r.status_code} {r.text[:200]}"}
        task = r.json()
        deadline = time.monotonic() + 900
        while task.get("status") in ("queued", "running") and time.monotonic() < deadline:
            time.sleep(POLL_S)
            task = client.get(f"{worker}/tasks/{task['task_id']}", headers=headers).json()
        return {"status": task.get("status"), "task": task.get("task_id"), "error": task.get("error")}

    def one(item: dict) -> dict:
        try:
            with httpx.Client(timeout=60.0) as client:
                result = via_worker(item, client) if worker else via_api(item, client)
        except Exception as exc:  # one creation is a row, never the end of the run
            result = {"status": "error", "error": f"{type(exc).__name__}: {exc}"[:300]}
        return {**item, **result}

    results = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for row in pool.map(one, items):
            results.append(row)
            print(f"{row['id']} {row.get('group', '')} {row['status']} {row.get('task') or row.get('error') or ''}",
                  flush=True)
    return results


# ---------------------------------------------------------------- CLI

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    sm = sub.add_parser("sample", help="pick public Forge creations balanced across exporter classes")
    sm.add_argument("--api", default="https://three.ws")
    sm.add_argument("--per-group", type=int, default=25)
    sm.add_argument("--pages", type=int, default=150, help="archive pages to read (24 creations each)")
    sm.add_argument("--out", required=True)

    ex = sub.add_parser("export", help="export Forge creations (site API, or the usd-export worker directly)")
    ex.add_argument("--creations", required=True, help="a `sample` JSON file, or one creation id per line")
    ex.add_argument("--api", default="https://three.ws")
    ex.add_argument("--worker", help="usd-export worker base URL (bearer key in $USD_EXPORT_KEY)")
    ex.add_argument("--workers", type=int, default=2)
    ex.add_argument("--tasks-out", help="write the finished export task ids here, for `check --tasks`")

    ck = sub.add_parser("check", help="check every finished export")
    ck.add_argument("--bucket", default="three-ws-avatar-reconstructions")
    ck.add_argument("--tasks", help="file with one export task id per line (default: every export in the bucket)")
    ck.add_argument("--limit", type=int, default=0)
    mode = ck.add_mutually_exclusive_group(required=True)
    mode.add_argument("--service", help="deployed sim-validate base URL (bearer key in $SIM_KEY)")
    mode.add_argument("--local", action="store_true", help="run simulate.simulate in this process")
    ck.add_argument("--engines", default="ovphysx,newton")
    ck.add_argument("--no-sensors", action="store_true")
    ck.add_argument("--seed", type=int, default=0)
    ck.add_argument("--workers", type=int, default=1)
    ck.add_argument("--out", required=True)

    rp = sub.add_parser("report", help="print the markdown tables for a result file")
    rp.add_argument("result")

    a = ap.parse_args(argv)

    if a.cmd == "sample":
        picked = sample_creations(a.api.rstrip("/"), a.per_group, a.pages)
        Path(a.out).write_text(json.dumps(picked, indent=1))
        for group, n in sorted(Counter(c["group"] for c in picked).items()):
            print(f"{group}: {n}", file=sys.stderr)
        print(f"{len(picked)} creations", file=sys.stderr)
        return 0

    if a.cmd == "export":
        worker_key = os.environ.get("USD_EXPORT_KEY", "")
        if a.worker and not worker_key:
            print("set USD_EXPORT_KEY to the usd-export worker's bearer key", file=sys.stderr)
            return 2
        results = export_creations(_read_ids(a.creations), a.api.rstrip("/"), a.workers,
                                   a.worker.rstrip("/") if a.worker else None, worker_key)
        done = [r["task"] for r in results if r["status"] == "done" and r.get("task")]
        if a.tasks_out:
            Path(a.tasks_out).write_text("\n".join(done) + "\n")
        print(f"{len(done)} of {len(results)} exported", file=sys.stderr)
        return 0

    if a.cmd == "report":
        data = json.loads(Path(a.result).read_text())
        print(report(data["rows"], data["meta"]))
        return 0

    with httpx.Client(timeout=30.0) as client:
        tasks = ([l.strip() for l in Path(a.tasks).read_text().splitlines() if l.strip()]
                 if a.tasks else list_tasks(client, a.bucket))
        if a.limit:
            tasks = tasks[: a.limit]
        exports = [e for e in (load_export(client, a.bucket, t) for t in tasks) if e]
    print(f"{len(exports)} finished exports of {len(tasks)} listed", file=sys.stderr)

    import checks

    engines = tuple(e for e in a.engines.split(",") if e)
    meta = {"checker": checks.CHECKER_VERSION, "seed": a.seed, "engines": list(engines),
            "sensors": not a.no_sensors if a.local else True, "mode": "service" if a.service else "local",
            "bucket": a.bucket, "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if a.service:
        key = os.environ.get("SIM_KEY", "")
        if not key:
            print("set SIM_KEY to the service's bearer key", file=sys.stderr)
            return 2
        meta["engines"] = ["ovphysx", "newton"]
        run = lambda e: check_service(e, a.service.rstrip("/"), key, a.seed)  # noqa: E731
    else:
        run = lambda e: check_local(e, engines, not a.no_sensors, a.seed)  # noqa: E731

    rows = []
    out = Path(a.out)
    with ThreadPoolExecutor(max_workers=max(1, a.workers)) as pool:
        for row in pool.map(run, exports):
            rows.append(row)
            print(f"{row['task'][:12]} {row['group']}/{row['label']}: {row['status']} "
                  f"{(row.get('physics') or {}).get('causes') or row.get('error') or ''}", file=sys.stderr, flush=True)
            out.write_text(json.dumps({"meta": meta, "rows": rows}, indent=1))
    print(report(rows, meta))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Send photos through the deployed lane one after another and record the result.

    export TRELLIS_URL=https://<workspace>--three-ws-trellis-web.modal.run
    export TRELLIS_KEY=...            # the API_KEY in the Modal secret
    python smoke.py photos/ --out smoke-result.json

The folder needs 20 photos (png, jpg or webp). This spends money: about $0.06 a
photo. Exits 1 unless every photo became a model.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import statistics
import sys
import time
from pathlib import Path

import httpx

import settings

TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def data_uri(path: Path) -> str:
    return f"data:{TYPES[path.suffix.lower()]};base64,{base64.b64encode(path.read_bytes()).decode()}"


def one(client, key: str, photo: Path, tier: str, wait_s: float, sleep=time.sleep) -> dict:
    headers = {"authorization": f"Bearer {key}"}
    started = time.monotonic()
    row = {"photo": photo.name, "ok": False}
    try:
        res = client.post("/infer", json={"images": [data_uri(photo)], "tier": tier}, headers=headers)
        if res.status_code != 202:
            return {**row, "error": f"submit answered {res.status_code}: {res.text[:200]}"}
        row["task_id"] = res.json()["task_id"]
        while True:
            if time.monotonic() - started > wait_s:
                return {**row, "error": f"no result after {wait_s:.0f} s"}
            res = client.get(f"/tasks/{row['task_id']}", headers=headers)
            task = res.json() if res.status_code == 200 else {}
            if task.get("status") == "failed":
                return {**row, "error": task.get("error")}
            if task.get("status") == "done":
                break
            sleep(3)
        model = client.get(task["result_url"])
        if model.status_code != 200 or model.content[:4] != b"glTF":
            return {**row, "error": f"model download answered {model.status_code}, not a GLB"}
        return {**row, "ok": True, "bytes": len(model.content), "job_s": task.get("elapsed_ms", 0) / 1000}
    except httpx.HTTPError as exc:
        return {**row, "error": f"{type(exc).__name__}: {exc}"}


def summarize(rows: list[dict], total_s: float) -> dict:
    jobs = [r["job_s"] for r in rows if r["ok"]]
    # Photos run one at a time, so one GPU is up for the whole run plus its idle tail.
    cost = (total_s + settings.IDLE_BEFORE_SHUTDOWN_S) * settings.price_per_second()
    return {
        "photos": len(rows),
        "finished": len(jobs),
        "median_job_s": round(statistics.median(jobs), 1) if jobs else None,
        "slowest_job_s": round(max(jobs), 1) if jobs else None,
        "total_s": round(total_s, 1),
        "estimated_cost_usd": round(cost, 3),
        "estimated_cost_per_model_usd": round(cost / len(jobs), 4) if jobs else None,
        "note": "Cost is an estimate from list prices. Record the figure on Modal's usage page.",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path)
    parser.add_argument("--count", type=int, default=20)
    parser.add_argument("--tier", default="high", choices=["draft", "standard", "high", "max"])
    parser.add_argument("--wait", type=float, default=1500, help="seconds to wait per photo")
    parser.add_argument("--out", type=Path, default=Path("smoke-result.json"))
    args = parser.parse_args()
    photos = sorted(p for p in args.folder.iterdir() if p.suffix.lower() in TYPES)[: args.count]
    if len(photos) < args.count:
        parser.error(f"{args.folder} has {len(photos)} photos, {args.count} needed")

    rows, started = [], time.monotonic()
    with httpx.Client(base_url=os.environ["TRELLIS_URL"], timeout=120) as client:
        for number, photo in enumerate(photos, 1):
            photo_started = time.monotonic()
            row = one(client, os.environ["TRELLIS_KEY"], photo, args.tier, args.wait)
            row["wall_s"] = round(time.monotonic() - photo_started, 1)
            rows.append(row)
            print(f"{number}/{len(photos)} {photo.name}: {'ok' if row['ok'] else row['error']}", flush=True)
    summary = summarize(rows, time.monotonic() - started)
    args.out.write_text(json.dumps({"summary": summary, "photos": rows}, indent=2) + "\n")
    print(json.dumps(summary, indent=2))
    return 0 if summary["finished"] == len(photos) else 1


if __name__ == "__main__":
    sys.exit(main())

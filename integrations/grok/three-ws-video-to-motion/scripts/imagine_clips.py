"""Generate test clips with Grok Imagine (xAI video API) for the live Grok Bot flow test.

Reads the key from the XAI_API_KEY environment variable only (never from the command line), keeps a hard
spending cap, and writes a manifest with each clip's prompt, request id, the temporary video URL, the
downloaded file and the cost the API reported.

    set -a; . ~/.config/xai/env; set +a
    python scripts/imagine_clips.py scripts/imagine_prompts.json OUT_DIR --cap-usd 1

The prompts file is a list of {"name", "prompt", "duration"?, "resolution"?, "aspect_ratio"?}.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.x.ai/v1"
MODEL = "grok-imagine-video-1.5-lite"
# What the API charged for the lite model at 720p on 2026-12-19: $0.24 per 8 s clip. (This script first assumed
# $0.02 a second, and the run it guarded cost half as much again as its cap; the price is re-measured in
# docs/BUILD-NOTES.md, "Live run of the Grok Bot template through the xAI API".) The estimate
# only plans the run: each clip is started after the previous one has reported its real cost, and the rate used for
# the next check is the highest seen so far, so a wrong price can overshoot by at most one clip.
PRICE_PER_SECOND_USD = 0.03
TICKS_PER_USD = 10_000_000_000


def rate_per_second(clips: list[dict]) -> float:
    """The highest price per second seen in finished clips, and never below the configured price."""
    seen = [c["cost_usd"] / c["duration_s"] for c in clips if c.get("cost_usd") and c.get("duration_s")]
    return max([PRICE_PER_SECOND_USD, *seen])


def may_start(spent: float, duration_s: float, rate: float, cap: float) -> bool:
    """True when one more clip of duration_s seconds at rate dollars a second keeps the total within cap."""
    return spent + duration_s * rate <= cap + 1e-9


def _request(method: str, path: str, key: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(  # noqa: S310 - fixed https host
        API + path,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": "v2m-live-test/1",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310
            return json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        detail = e.read()[:500].decode("utf-8", "replace")
        raise RuntimeError(f"{method} {path}: HTTP {e.code}: {detail}") from None


def _download(url: str, dest: Path) -> int:
    req = urllib.request.Request(url, headers={"User-Agent": "v2m-live-test/1"})  # noqa: S310
    with urllib.request.urlopen(req, timeout=120) as resp, dest.open("wb") as f:  # noqa: S310
        n = 0
        while chunk := resp.read(1 << 16):
            n += len(chunk)
            if n > 300 * 1024 * 1024:
                raise RuntimeError("video larger than 300 MB")
            f.write(chunk)
    return n


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("prompts", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--cap-usd", type=float, required=True, help="hard limit on the total reported cost")
    ap.add_argument("--only", nargs="*", help="names to generate (default: all not already in the manifest)")
    args = ap.parse_args()

    key = os.environ.get("XAI_API_KEY", "")
    if not key:
        print("XAI_API_KEY is not set", file=sys.stderr)
        return 2
    prompts = json.loads(args.prompts.read_text())
    args.out.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"clips": []}
    done = {c["name"] for c in manifest["clips"] if c.get("file")}
    todo = [p for p in prompts if p["name"] not in done and (not args.only or p["name"] in args.only)]

    spent = sum(c.get("cost_usd") or 0 for c in manifest["clips"])
    rate = rate_per_second(manifest["clips"])
    worst = sum(p.get("duration", 8) * rate for p in todo)
    print(f"already spent ${spent:.3f}; this run about ${worst:.3f} at ${rate:.3f}/s; cap ${args.cap_usd:.2f}")
    if spent + worst > args.cap_usd + 1e-9:
        print("refusing: the run could exceed the cap", file=sys.stderr)
        return 3

    # One clip at a time: each is started only when the cost reported so far, plus this clip at the highest rate
    # seen, stays within the cap.
    for p in todo:
        spent = sum(c.get("cost_usd") or 0 for c in manifest["clips"])
        rate = rate_per_second(manifest["clips"])
        if not may_start(spent, p.get("duration", 8), rate, args.cap_usd):
            print(f"{p['name']}: not started, ${spent:.3f} spent and ${rate:.3f}/s would pass the cap", file=sys.stderr)
            manifest["total_cost_usd"] = round(spent, 4)
            manifest_path.write_text(json.dumps(manifest, indent=2))
            return 3
        body = {
            "model": MODEL,
            "prompt": p["prompt"],
            "duration": p.get("duration", 8),
            "resolution": p.get("resolution", "720p"),
            "aspect_ratio": p.get("aspect_ratio", "16:9"),
        }
        r = _request("POST", "/videos/generations", key, body)
        rid = r.get("request_id")
        if not rid:
            raise RuntimeError(f"no request_id in {r!r}")
        print(f"{p['name']}: started {rid}")
        t0 = time.time()
        entry: dict = {"name": p["name"], "prompt": p["prompt"], "request": {k: v for k, v in body.items() if k != "prompt"},
                       "request_id": rid}
        while True:
            r = _request("GET", f"/videos/{rid}", key)
            status = r.get("status")
            if status in ("done", "failed", "expired"):
                break
            if time.time() - t0 > 900:
                status = "timeout"
                break
            time.sleep(5)
        entry["status"] = status
        entry["generation_s"] = round(time.time() - t0, 1)
        usage = r.get("usage") or (r.get("response") or {}).get("usage") or {}
        if "cost_in_usd_ticks" in usage:
            entry["cost_usd"] = usage["cost_in_usd_ticks"] / TICKS_PER_USD
        else:
            # Unknown cost: count the clip at the planning rate so the cap still holds.
            entry["cost_usd"] = body["duration"] * rate
            entry["cost_estimated"] = True
        video = r.get("video") or (r.get("response") or {}).get("video") or {}
        entry["respect_moderation"] = video.get("respect_moderation")
        entry["duration_s"] = video.get("duration") or body["duration"]
        if r.get("error"):
            entry["error"] = r["error"]
        url = video.get("url")
        if status == "done" and url:
            entry["video_url"] = url
            dest = args.out / f"{p['name']}.mp4"
            entry["bytes"] = _download(url, dest)
            entry["file"] = dest.name
        print(f"{p['name']}: {status} in {entry['generation_s']} s, cost ${entry.get('cost_usd', 0):.3f}, "
              f"file {entry.get('file')}")
        manifest["clips"] = [c for c in manifest["clips"] if c["name"] != p["name"]] + [entry]
        manifest_path.write_text(json.dumps(manifest, indent=2))

    total = sum(c.get("cost_usd") or 0 for c in manifest["clips"])
    manifest["total_cost_usd"] = round(total, 4)
    manifest_path.write_text(json.dumps(manifest, indent=2))
    print(f"total reported cost ${total:.3f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

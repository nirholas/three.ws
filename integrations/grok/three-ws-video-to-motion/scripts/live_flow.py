"""Live run of the Grok Bot flow against a running stack: what the Mocap Studio bot does after Imagine films a clip.

    python scripts/live_flow.py MCP_URL MANIFEST.json OUT_DIR [--avatar-url URL] [--source url|file --files-base URL]

MANIFEST.json is written by scripts/imagine_clips.py. For each clip it:
1. create_motion_from_video(video_url=<Imagine's https link>, rig="mannequin", loop=true), as the bot is told to
   (loop=false for the names given with --no-loop: the template sets loop only for idles, dances and cycles);
   with --source file it uses <files-base>/<file> instead (a local copy, for when Imagine's link has expired),
2. polls get_motion_job, recording every status, the plain-language warnings and the quality numbers,
3. downloads every output and checks its type,
4. make_loop(motion_id) and retarget_motion onto the other bundled character (and --avatar-url if given).
Failures are recorded, not raised, so one bad clip does not hide the others. Writes OUT_DIR/live-flow.json.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time

import httpx
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

MAGIC = {".glb": b"glTF", ".png": b"\x89PNG", ".webm": b"\x1a\x45\xdf\xa3", ".bvh": b"HIERARCHY", ".json": b"{"}


def structured(res) -> dict:
    sc = getattr(res, "structured_content", None) or getattr(res, "structuredContent", None)
    if sc:
        return sc
    for c in res.content:
        if getattr(c, "type", "") == "text":
            txt = c.text
            try:
                return json.loads(txt[txt.index("{"):])
            except ValueError:
                return {"text": txt}
    return {}


async def call(s: ClientSession, name: str, args: dict) -> tuple[dict, object, bool]:
    res = await s.call_tool(name, args)
    return structured(res), res, bool(getattr(res, "is_error", None) or getattr(res, "isError", None))


async def poll(s: ClientSession, job_id: str, log: list, timeout: float = 1200) -> dict:
    t0 = time.time()
    last = None
    while time.time() - t0 < timeout:
        body, res, err = await call(s, "get_motion_job", {"job_id": job_id})
        if err:
            return {"status": "error", "error": body}
        key = (body.get("status"), body.get("stage"))
        if key != last:
            log.append({"t": round(time.time() - t0, 1), "status": body.get("status"), "stage": body.get("stage"),
                        "progress": body.get("progress")})
            print(f"    {time.time() - t0:6.1f}s {body.get('status'):10s} {body.get('stage') or ''}", flush=True)
            last = key
        if body.get("status") in ("done", "failed", "cancelled"):
            body["_image_content"] = any(getattr(c, "type", "") == "image" for c in res.content)
            body["_wait_s"] = round(time.time() - t0, 1)
            return body
        await asyncio.sleep(min(5, body.get("poll_after_s", 5)))
    return {"status": "timeout"}


def download(files: dict, out: str, prefix: str) -> dict:
    got = {}
    with httpx.Client(timeout=120) as c:
        for label, url in files.items():
            r = c.get(url)
            ext = os.path.splitext(httpx.URL(url).path)[1]
            ok = r.status_code == 200 and (ext not in MAGIC or r.content.startswith(MAGIC[ext]))
            if ok:
                with open(os.path.join(out, f"{prefix}-{label}{ext}"), "wb") as f:
                    f.write(r.content)
            got[label] = {"bytes": len(r.content), "ok": ok}
    return got


async def finish(s: ClientSession, body: dict, err: bool, log: list) -> dict:
    if err:
        return {"status": "error", "error": body}
    if body.get("status") not in ("done", "failed", "cancelled"):
        return await poll(s, body["job_id"], log)
    return body


async def run_clip(s: ClientSession, clip: dict, video_url: str, a, out: str) -> dict:
    name = clip["name"]
    rec: dict = {"name": name, "source": a.source, "log": []}
    print(f"== {name}", flush=True)
    t0 = time.time()
    loop = name not in (a.no_loop or [])
    rec["loop_requested"] = loop
    body, _, err = await call(s, "create_motion_from_video", {"video_url": video_url, "rig": "mannequin", "loop": loop,
                                                              "idempotency_key": f"live-{name}-{a.source}"})
    if err:
        rec["create_error"] = body
        print(f"   create failed: {body}")
        return rec
    rec["estimated_seconds"] = body.get("estimated_seconds")
    done = await poll(s, body["job_id"], rec["log"])
    rec["total_wait_s"] = round(time.time() - t0, 1)
    rec["status"] = done.get("status")
    for k in ("message", "error_code", "warnings", "tracked_share", "jitter_mm", "foot_slip_mm_s", "loop",
              "preview_url", "motion_id", "duration_s", "_image_content"):
        if k in done:
            rec[k] = done[k]
    if done.get("status") != "done":
        print(f"   {done.get('status')}: {done.get('message') or done.get('error')}")
        return rec
    rec["downloads"] = download(done["files"], out, name)
    report_url = done["files"].get("quality_report") or done["files"].get("report")
    if report_url:
        rec["report"] = httpx.get(report_url, timeout=60).json()

    lb, _, lerr = await call(s, "make_loop", {"motion_id": done["motion_id"]})
    lb = await finish(s, lb, lerr, rec["log"])
    rec["make_loop"] = {k: lb.get(k) for k in ("status", "loop", "message", "preview_url", "warnings")}
    if lb.get("status") == "done":
        rec["make_loop"]["downloads"] = download({"character_glb": lb["files"]["character_glb"]}, out, f"{name}-loop")

    rb, _, rerr = await call(s, "retarget_motion", {"motion_id": done["motion_id"], "rig": "blocky"})
    rb = await finish(s, rb, rerr, rec["log"])
    rec["retarget_blocky"] = {k: rb.get(k) for k in ("status", "mapping_source", "message", "preview_url", "warnings")}
    if rb.get("status") == "done":
        rec["retarget_blocky"]["downloads"] = download(
            {k: v for k, v in rb["files"].items() if k.endswith("glb")}, out, f"{name}-blocky")

    if a.avatar_url:
        ab, _, aerr = await call(s, "retarget_motion", {"motion_id": done["motion_id"], "avatar_url": a.avatar_url})
        ab = await finish(s, ab, aerr, rec["log"])
        rec["retarget_avatar"] = {k: ab.get(k) for k in ("status", "mapping_source", "message", "preview_url", "warnings")}
        if ab.get("status") == "done":
            rec["retarget_avatar"]["downloads"] = download({"avatar_glb": ab["files"]["avatar_glb"]}, out, f"{name}-avatar")
    return rec


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("mcp_url")
    ap.add_argument("manifest")
    ap.add_argument("out")
    ap.add_argument("--avatar-url")
    ap.add_argument("--source", choices=["url", "file"], default="url")
    ap.add_argument("--files-base", help="base URL serving the manifest's files (with --source file)")
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--no-loop", nargs="*", help="clip names captured with loop=false (not an idle, dance or cycle)")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    clips = [c for c in json.load(open(a.manifest))["clips"] if c.get("file") and (not a.only or c["name"] in a.only)]
    results = []
    async with streamable_http_client(a.mcp_url) as (read, write, *_):
        async with ClientSession(read, write) as s:
            await s.initialize()
            for clip in clips:
                url = clip["video_url"] if a.source == "url" else f"{a.files_base.rstrip('/')}/{clip['file']}"
                try:
                    results.append(await run_clip(s, clip, url, a, a.out))
                except Exception as e:  # noqa: BLE001 - recorded, the run continues
                    results.append({"name": clip["name"], "exception": repr(e)})
    path = os.path.join(a.out, f"live-flow-{a.source}.json")
    with open(path, "w") as f:
        json.dump(results, f, indent=1)
    print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

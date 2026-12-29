"""End-to-end MCP client flow against a running service.

    python tests/e2e/mcp_flow.py MCP_URL VIDEO_URL [AVATAR_URL] [--out DIR]

1. initialize + tools/list
2. create_motion_from_video(video_url) -> job_id
3. poll get_motion_job until done (prints progress)
4. download every output file and check its type (GLB magic, BVH header, JSON, PNG, WebM)
5. make_loop(motion_id) -> loop job, download its GLB
6. retarget_motion(motion_id, avatar_url) -> avatar GLB
Exit code 0 only if everything succeeded. Prints a JSON summary.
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
            return json.loads(txt[txt.index("{"):])
    return {}


async def call(s: ClientSession, name: str, args: dict) -> tuple[dict, object]:
    res = await s.call_tool(name, args)
    body = structured(res)
    is_err = getattr(res, "is_error", None) or getattr(res, "isError", None)
    if is_err:
        raise RuntimeError(f"{name} failed: {body}")
    return body, res


async def poll(s: ClientSession, job_id: str, timeout: float = 900) -> tuple[dict, object]:
    t0 = time.time()
    while time.time() - t0 < timeout:
        body, res = await call(s, "get_motion_job", {"job_id": job_id})
        print(f"  {time.time() - t0:6.1f}s {body['status']:10s} {body.get('stage') or ''} {body.get('progress', 0):.0%}", flush=True)
        if body["status"] == "done":
            return body, res
        if body["status"] in ("failed", "cancelled"):
            raise RuntimeError(f"job {job_id} {body['status']}: {body.get('message')}")
        await asyncio.sleep(min(5, body.get("poll_after_s", 5)))
    raise TimeoutError(job_id)


def download(files: dict, out: str) -> dict:
    got = {}
    with httpx.Client(timeout=60) as c:
        for label, url in files.items():
            r = c.get(url)
            r.raise_for_status()
            ext = os.path.splitext(httpx.URL(url).path)[1]
            if ext in MAGIC and not r.content.startswith(MAGIC[ext]):
                raise RuntimeError(f"{label}: wrong file type")
            path = os.path.join(out, label + ext)
            with open(path, "wb") as f:
                f.write(r.content)
            got[label] = len(r.content)
    return got


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("mcp_url")
    ap.add_argument("video_url")
    ap.add_argument("avatar_url", nargs="?")
    ap.add_argument("--out", default="e2e-out")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    summary: dict = {}
    async with streamable_http_client(a.mcp_url) as (read, write, *_):
        async with ClientSession(read, write) as s:
            init = await s.initialize()
            summary["server"] = {"name": init.server_info.name, "version": init.server_info.version,
                                 "protocol": init.protocol_version}
            tools = await s.list_tools()
            summary["tools"] = sorted(t.name for t in tools.tools)
            body, _ = await call(s, "create_motion_from_video", {"video_url": a.video_url})
            job = body["job_id"]
            summary["created"] = {k: body[k] for k in ("job_id", "status", "estimated_seconds")}
            t0 = time.time()
            done, res = await poll(s, job)
            summary["capture_seconds"] = round(time.time() - t0, 1)
            summary["image_content"] = any(getattr(c, "type", "") == "image" for c in res.content)
            summary["warnings"] = done.get("warnings")
            summary["quality"] = {k: done.get(k) for k in ("tracked_share", "jitter_mm", "foot_slip_mm_s")}
            summary["downloads"] = download(done["files"], a.out)
            summary["preview_url"] = done["preview_url"]
            lbody, _ = await call(s, "make_loop", {"motion_id": done["motion_id"]})
            if lbody["status"] != "done":
                lbody, _ = await poll(s, lbody["job_id"])
            summary["loop"] = lbody.get("loop")
            summary["loop_downloads"] = download({"loop_character_glb": lbody["files"]["character_glb"]}, a.out)
            summary["loop_preview_url"] = lbody["preview_url"]
            if a.avatar_url:
                rbody, _ = await call(s, "retarget_motion", {"motion_id": done["motion_id"], "avatar_url": a.avatar_url})
                if rbody["status"] != "done":
                    rbody, _ = await poll(s, rbody["job_id"])
                summary["retarget"] = {k: rbody.get(k) for k in ("mapping_source",)}
                summary["retarget_downloads"] = download({"avatar_glb": rbody["files"]["avatar_glb"]}, a.out)
                summary["retarget_preview_url"] = rbody["preview_url"]
    print(json.dumps(summary, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

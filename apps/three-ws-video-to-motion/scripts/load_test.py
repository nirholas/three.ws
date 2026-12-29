"""Load test: N capture jobs against a running stack, each from its own MCP session (as separate agent users).

Every job uploads the same clip through create_upload_url + PUT (so no outbound fetch is needed) and asks for a
short trim window. With V2M_QUEUE_CAP=20 and N=25, the first 20 are accepted and the rest must get a clean
"busy, retry in N s" answer. Then all accepted jobs are polled to the end.

    python scripts/load_test.py http://127.0.0.1:8080/mcp CLIP.webm --jobs 25 --trim 3 --out load.json

Prints and writes a JSON summary: accepted, busy answers (with retry_after_s), final statuses, per-job wall time,
and the total time to drain the queue. Exit code 0 only if no job failed for an internal reason.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time

import httpx
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client


def body_of(res) -> dict:
    sc = getattr(res, "structured_content", None) or getattr(res, "structuredContent", None)
    if sc:
        return dict(sc)
    txt = res.content[0].text
    return json.loads(txt[txt.index("{"):])


async def submit(url: str, data: bytes, trim: float, i: int) -> dict:
    async with streamable_http_client(url) as (read, write, *_):
        async with ClientSession(read, write) as s:
            await s.initialize()
            up = body_of(await s.call_tool("create_upload_url", {"kind": "video"}))
            async with httpx.AsyncClient(timeout=120) as h:
                r = await h.put(up["upload_url"], content=data)
                r.raise_for_status()
            t = time.time()
            res = await s.call_tool("create_motion_from_video", {"upload_id": up["upload_id"], "trim": {"start": 0, "end": trim}})
            b = body_of(res)
            return {"i": i, "submitted_at": t, "error": b.get("error"), "retry_after_s": b.get("retry_after_s"),
                    "job_id": b.get("job_id"), "estimated_seconds": b.get("estimated_seconds"), "message": b.get("message")}


async def wait_all(url: str, jobs: list[dict], timeout: float) -> None:
    pending = {j["job_id"]: j for j in jobs if j["job_id"]}
    t0 = time.time()
    async with streamable_http_client(url) as (read, write, *_), ClientSession(read, write) as s:
        await s.initialize()
        while pending and time.time() - t0 < timeout:
            for jid in list(pending):
                b = body_of(await s.call_tool("get_motion_job", {"job_id": jid}))
                if b["status"] in ("done", "failed", "cancelled"):
                    j = pending.pop(jid)
                    j.update({"status": b["status"], "finished_at": time.time(), "code": b.get("error"),
                              "wall_s": round(time.time() - j["submitted_at"], 1)})
            print(f"{time.time() - t0:7.1f}s  {len(pending)} pending", flush=True)
            await asyncio.sleep(10)


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("mcp_url")
    ap.add_argument("clip")
    ap.add_argument("--jobs", type=int, default=25)
    ap.add_argument("--trim", type=float, default=3.0)
    ap.add_argument("--timeout", type=float, default=3600)
    ap.add_argument("--out")
    a = ap.parse_args()
    data = open(a.clip, "rb").read()
    t0 = time.time()
    jobs = []
    for i in range(a.jobs):  # one after another, as fast as possible: the queue fills while the worker runs
        jobs.append(await submit(a.mcp_url, data, a.trim, i))
        j = jobs[-1]
        print(i, j["job_id"] or f"{j['error']}: {j['message']}", flush=True)
    accepted = [j for j in jobs if j["job_id"]]
    busy = [j for j in jobs if j["error"] == "busy"]
    await wait_all(a.mcp_url, accepted, a.timeout)
    statuses: dict[str, int] = {}
    for j in accepted:
        statuses[j.get("status", "unfinished")] = statuses.get(j.get("status", "unfinished"), 0) + 1
    summary = {
        "jobs_submitted": a.jobs, "accepted": len(accepted), "busy_answers": len(busy),
        "busy_retry_after_s": [j["retry_after_s"] for j in busy], "other_rejections": [j for j in jobs if j["error"] not in (None, "busy")],
        "statuses": statuses, "failure_codes": sorted({j.get("code") for j in accepted if j.get("status") == "failed"} - {None}),
        "total_s": round(time.time() - t0, 1),
        "wall_s": [j.get("wall_s") for j in accepted],
        "first_estimate_s": accepted[0]["estimated_seconds"] if accepted else None,
        "last_estimate_s": accepted[-1]["estimated_seconds"] if accepted else None,
    }
    print(json.dumps(summary, indent=1))
    if a.out:
        json.dump({"summary": summary, "jobs": jobs}, open(a.out, "w"), indent=1)
    bad = statuses.get("unfinished", 0) or any(c in ("internal", "crashed", "worker_lost") for c in summary["failure_codes"])
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))

"""Time one capture job through a running Docker stack: wall time and the worker container's CPU time.

    python scripts/time_one_job.py http://127.0.0.1:8080/mcp http://files:8000/clip.mp4

Reads the motion-worker container's cgroup cpu.stat before and after (needs the docker CLI).
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time

from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client


def worker_cpu_s() -> float:
    out = subprocess.run(["docker", "exec", "motion-worker", "cat", "/sys/fs/cgroup/cpu.stat"],
                         capture_output=True, text=True, check=True).stdout
    stats = dict(line.split() for line in out.splitlines())
    return int(stats["usage_usec"]) / 1e6


async def main(url: str, video: str) -> None:
    async with streamable_http_client(url) as (read, write, *_), ClientSession(read, write) as s:
        await s.initialize()
        c0, t0 = worker_cpu_s(), time.time()
        created = dict((await s.call_tool("create_motion_from_video", {"video_url": video})).structured_content)
        while True:
            st = dict((await s.call_tool("get_motion_job", {"job_id": created["job_id"]})).structured_content)
            if st["status"] in ("done", "failed", "cancelled"):
                break
            await asyncio.sleep(1)
        wall, cpu = time.time() - t0, worker_cpu_s() - c0
        print(json.dumps({"status": st["status"], "estimate_s": created["estimated_seconds"], "wall_s": round(wall, 1),
                          "worker_cpu_s": round(cpu, 1), "duration_s": st.get("duration_s"),
                          "tracked": st.get("tracked_share"), "jitter_mm": st.get("jitter_mm"),
                          "foot_slip_mm_s": st.get("foot_slip_mm_s"), "load1": round(os.getloadavg()[0], 1)}))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], sys.argv[2]))

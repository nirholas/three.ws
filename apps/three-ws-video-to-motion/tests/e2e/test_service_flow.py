"""The whole service from the outside: an MCP client against the real API process and a real worker process.

A local HTTP server plays the part of the internet (the test allow-lists it with V2M_FETCH_ALLOW_HOSTS, the only way
the SSRF guard lets a loopback http:// address through). The flow:

1. initialize + tools/list (names, schemas, annotations)
2. create_motion_from_video(video_url) with a real clip -> job_id, estimate, preview link
3. poll get_motion_job until done; the result carries a thumbnail as MCP image content
4. download every output and check it (GLB magic + re-parse, BVH header, report JSON, PNG, WebM)
5. the input video is gone from the inbox and the URL is gone from the job record
6. make_loop(motion_id) -> loop job with a measured seam
7. retarget_motion(motion_id, avatar_url) onto a user GLB with Unreal-style bone names
8. the preview page answers 200 with a valid link and 403 with a forged one
9. delete_motion removes the files at once
10. idempotency: the same key returns the same job

Needs ffmpeg, the pose models (V2M_MODELS) and the test clips (V2M_CLIPS, see scripts/fetch_test_clips.py).
"""

from __future__ import annotations

import asyncio
import functools
import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time

import httpx
import pytest

from tests.e2e.mcp_flow import MAGIC, call, poll, structured

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLIPS = os.environ.get("V2M_CLIPS", os.path.join(ROOT, ".cache", "clips"))
MODELS = os.environ.get("V2M_MODELS", os.path.join(ROOT, "models"))
CLIP = "6-step-example.webm"

pytestmark = [
    pytest.mark.e2e,
    pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed"),
    pytest.mark.skipif(not os.path.exists(os.path.join(CLIPS, CLIP)), reason="test clips not downloaded"),
    pytest.mark.skipif(not os.path.exists(os.path.join(MODELS, "pose_landmarker_full.task")), reason="pose models missing"),
]


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def _wait_port(port: int, timeout: float = 30.0) -> None:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            return
        except OSError:
            time.sleep(0.1)
    raise TimeoutError(port)


def _unreal_avatar(path: str) -> None:
    """The bundled mannequin with its bones renamed to Unreal's names: a 'user' avatar."""
    from tests.unit.test_motion import UE, _renamed

    with open(path, "wb") as f:
        f.write(_renamed(UE).to_bytes())


@pytest.fixture(scope="module")
def stack(tmp_path_factory):
    data = str(tmp_path_factory.mktemp("data"))
    www = str(tmp_path_factory.mktemp("www"))
    shutil.copy(os.path.join(CLIPS, CLIP), os.path.join(www, "clip.webm"))
    _unreal_avatar(os.path.join(www, "hero.glb"))
    files_port, api_port = _free_port(), _free_port()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=www)
    handler.log_message = lambda *a, **k: None  # type: ignore[method-assign]
    files = http.server.ThreadingHTTPServer(("127.0.0.1", files_port), handler)
    threading.Thread(target=files.serve_forever, daemon=True).start()
    env = {**os.environ, "V2M_DATA": data, "V2M_PUBLIC_URL": f"http://127.0.0.1:{api_port}", "V2M_MODELS": MODELS,
           "V2M_FETCH_ALLOW_HOSTS": f"127.0.0.1:{files_port}", "V2M_PORT": str(api_port), "V2M_HOST": "127.0.0.1",
           "V2M_WORKERS": "1", "V2M_QUEUE_CAP": "20", "PYTHONPATH": os.path.join(ROOT, "src") + os.pathsep + ROOT}
    logs = open(os.path.join(data, "..", "stack.log"), "w")
    api = subprocess.Popen([sys.executable, "-m", "v2m.service.server"], env=env, stdout=logs, stderr=subprocess.STDOUT)
    worker = subprocess.Popen([sys.executable, "-m", "v2m.service.worker"], env=env, stdout=logs, stderr=subprocess.STDOUT)
    try:
        _wait_port(api_port)
        yield {"mcp": f"http://127.0.0.1:{api_port}/mcp", "base": f"http://127.0.0.1:{api_port}",
               "files": f"http://127.0.0.1:{files_port}", "data": data}
    finally:
        for p in (api, worker):
            p.terminate()
        for p in (api, worker):
            try:
                p.wait(timeout=15)
            except subprocess.TimeoutExpired:
                p.kill()
        files.shutdown()
        logs.close()


async def _flow(stack) -> dict:
    from mcp.client.session import ClientSession
    from mcp.client.streamable_http import streamable_http_client

    out: dict = {}
    async with streamable_http_client(stack["mcp"]) as (read, write, *_):
        async with ClientSession(read, write) as s:
            init = await s.initialize()
            out["protocol"] = init.protocol_version
            out["server"] = init.server_info.name
            tools = (await s.list_tools()).tools
            out["tools"] = {t.name: t for t in tools}
            body, _ = await call(s, "create_motion_from_video",
                                 {"video_url": f"{stack['files']}/clip.webm", "loop": True, "idempotency_key": "e2e-1"})
            out["created"] = body
            again, _ = await call(s, "create_motion_from_video",
                                  {"video_url": f"{stack['files']}/clip.webm", "loop": True, "idempotency_key": "e2e-1"})
            out["again"] = again
            done, res = await poll(s, body["job_id"], timeout=900)
            out["done"] = done
            out["image"] = [c for c in res.content if getattr(c, "type", "") == "image"]
            loop, _ = await call(s, "make_loop", {"motion_id": done["motion_id"]})
            out["loop_token"] = loop["delete_token"]
            if loop["status"] != "done":
                loop, _ = await poll(s, loop["job_id"])
            out["loop"] = loop
            ret, _ = await call(s, "retarget_motion", {"motion_id": done["motion_id"], "avatar_url": f"{stack['files']}/hero.glb"})
            if ret["status"] != "done":
                ret, _ = await poll(s, ret["job_id"])
            out["retarget"] = ret
            bad = await s.call_tool("create_motion_from_video", {"video_url": "https://169.254.169.254/latest/meta-data"})
            out["blocked"] = structured(bad)
            out["sample_list"], _ = await call(s, "list_sample_motions", {})
            out["rigs"], _ = await call(s, "list_rigs", {})
            # an upload instead of a link, in the same session
            up, _ = await call(s, "create_upload_url", {"kind": "video"})
            with open(os.path.join(CLIPS, CLIP), "rb") as f:
                put = httpx.put(up["upload_url"], content=f.read(), timeout=60)
            out["upload_put"] = put.status_code
            out["upload_again"] = httpx.put(up["upload_url"], content=b"x" * 64, timeout=60).status_code
            up_job, _ = await call(s, "create_motion_from_video", {"upload_id": up["upload_id"], "trim": {"start": 0, "end": 2}})
            out["upload_job"] = up_job
            await call(s, "cancel_motion_job", {"job_id": up_job["job_id"]})
    out["delete_target"] = loop["job_id"]
    # Another session (someone who only has a shared preview link) cannot delete; the creator's token can.
    async with streamable_http_client(stack["mcp"]) as (read, write, *_):
        async with ClientSession(read, write) as s2:
            await s2.initialize()
            out["stranger_delete"] = structured(await s2.call_tool("delete_motion", {"job_id": loop["job_id"]}))
            out["deleted"], _ = await call(s2, "delete_motion", {"job_id": loop["job_id"], "delete_token": out["loop_token"]})
    return out


@pytest.fixture(scope="module")
def flow(stack):
    return asyncio.run(_flow(stack))


def test_tools_listed_with_schemas(flow):
    tools = flow["tools"]
    for name in ("create_motion_from_video", "get_motion_job", "retarget_motion", "make_loop", "list_rigs",
                 "list_sample_motions", "create_upload_url", "cancel_motion_job", "delete_motion"):
        assert name in tools, name
        assert tools[name].description and len(tools[name].description) > 40
    props = tools["create_motion_from_video"].input_schema["properties"]
    for p in ("video_url", "person", "trim", "fps", "rig", "loop", "quality"):
        assert p in props, p
    assert props["quality"]["enum"] == ["best", "fast"] and props["quality"]["default"] == "best"
    assert tools["get_motion_job"].annotations.read_only_hint is True
    assert flow["protocol"] >= "2025-06-18"


def test_capture_job_completes_with_files(flow):
    c = flow["created"]
    assert c["job_id"].startswith("job_") and c["estimated_seconds"] > 0 and "/m/" in c["preview_url"]
    assert flow["again"]["job_id"] == c["job_id"] and flow["again"]["created"] is False  # idempotency key
    d = flow["done"]
    assert d["status"] == "done"
    assert set(d["files"]) >= {"character_glb", "animation_only_glb", "bvh", "quality_report", "thumbnail", "preview_video"}
    assert d["tracked_share"] > 0.9
    assert isinstance(d["warnings"], list)
    assert flow["image"] and flow["image"][0].mime_type == "image/png"


def test_downloads_are_real_files(flow):
    from v2m.io.gltf import GLB

    for label, url in flow["done"]["files"].items():
        r = httpx.get(url, timeout=60)
        assert r.status_code == 200, label
        ext = os.path.splitext(httpx.URL(url).path)[1]
        assert r.content.startswith(MAGIC[ext]), label
        if ext == ".glb":
            g = GLB.parse(r.content)
            anims = g.json.get("animations", [])
            assert anims and len(anims[0]["channels"]) >= 20, label
        if ext == ".json":
            rep = json.loads(r.content)
            for k in ("tracked_share", "jitter_mm", "foot_slip_mm_s", "low_confidence_frames", "warnings"):
                assert k in rep, k


def _glb_seconds(data: bytes) -> float:
    from v2m.io.gltf import GLB

    g = GLB.parse(data)
    acc = g.json["accessors"]
    return max(acc[s["input"]]["max"][0] for s in g.json["animations"][0]["samplers"])


def test_capture_with_loop_keeps_the_whole_performance(flow):
    """loop=true (what the bot sets for dances) adds loop files; it must not replace the capture with the loop."""
    d = flow["done"]
    assert {"loop_character_glb", "loop_animation_glb", "loop_bvh"} <= set(d["files"])
    full = _glb_seconds(httpx.get(d["files"]["character_glb"], timeout=60).content)
    looped = _glb_seconds(httpx.get(d["files"]["loop_character_glb"], timeout=60).content)
    assert abs(full - d["duration_s"]) < 0.1  # the main files hold the whole clip
    assert abs(looped - d["loop"]["duration_s"]) < 0.1 and looped < full - 0.5
    assert _glb_seconds(httpx.get(d["files"]["loop_animation_glb"], timeout=60).content) == pytest.approx(looped, abs=0.05)
    bvh = httpx.get(d["files"]["loop_bvh"], timeout=60).text
    assert bvh.startswith("HIERARCHY") and "MOTION" in bvh
    assert "loop_*" in d["next"]


def test_input_deleted_and_url_forgotten(flow, stack):
    jid = flow["done"]["job_id"]
    assert not [n for n in os.listdir(os.path.join(stack["data"], "inbox")) if n.startswith(jid)]
    import sqlite3

    c = sqlite3.connect(os.path.join(stack["data"], "v2m.sqlite3"))
    params = json.loads(c.execute("SELECT params FROM jobs WHERE id=?", (jid,)).fetchone()[0])
    c.close()
    assert "url" not in params


def test_loop_and_retarget(flow):
    loop = flow["loop"]
    assert loop["status"] == "done" and loop["loop"]["seam_jump_deg"] <= 3 * loop["loop"]["typical_frame_step_deg"] + 1
    assert loop["motion_id"] != flow["done"]["motion_id"]
    ret = flow["retarget"]
    assert ret["status"] == "done"
    assert ret["mapping_source"] == "names"
    r = httpx.get(ret["files"]["avatar_glb"], timeout=60)
    assert r.content.startswith(b"glTF")


def test_ssrf_blocked_at_call_time(flow):
    assert flow["blocked"]["error"] in ("bad_url", "blocked_address")


def test_preview_links_signed(flow):
    url = flow["done"]["preview_url"]
    assert httpx.get(url, timeout=30).status_code == 200
    assert httpx.get(url.replace("sig=", "sig=0"), timeout=30).status_code == 403


def test_upload_path_and_one_put_per_link(flow):
    assert flow["upload_put"] == 200 and flow["upload_again"] == 409
    assert flow["upload_job"]["job_id"].startswith("job_") and flow["upload_job"]["status"] == "queued"


def test_delete_motion_needs_owner_or_token(flow, stack):
    assert flow["stranger_delete"]["error"] == "forbidden"
    assert flow["deleted"]["deleted"] is True
    assert not os.path.exists(os.path.join(stack["data"], "jobs", flow["delete_target"]))


def test_health_ready_metrics(flow, stack):
    assert httpx.get(stack["base"] + "/health").json()["ok"] is True
    assert httpx.get(stack["base"] + "/ready").json()["ready"] is True
    m = httpx.get(stack["base"] + "/metrics").text
    assert 'v2m_jobs_finished_total{kind="capture",status="done"} 1' in m
    assert "v2m_job_seconds_sum" in m


def test_sample_motions_listed_and_served(flow):
    samples = flow["sample_list"]["samples"]
    assert len(samples) >= 3
    for smp in samples:
        assert smp["license"] == "CC0-1.0" and smp["motion_id"].startswith("sample_")
        assert httpx.get(smp["preview_url"], timeout=30).status_code == 200
        r = httpx.get(smp["files"]["character.glb"], timeout=30)
        assert r.status_code == 200 and r.content.startswith(b"glTF")

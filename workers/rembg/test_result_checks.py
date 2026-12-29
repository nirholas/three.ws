"""The task pipeline with a stand-in for the model call, so no weights are
needed: python test_result_checks.py

A removal that found nothing, or cut nothing away, must be a failed task.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

FILES = Path(tempfile.mkdtemp(prefix="rembg-test-"))
os.environ.setdefault("API_KEY", "result-checks-test")
os.environ.pop("GCS_BUCKET", None)
os.environ["FILES_DIR"] = str(FILES)
os.environ["MODEL"] = "u2net"

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

import main  # noqa: E402

PASS = 0
AUTH = {"Authorization": f"Bearer {os.environ['API_KEY']}"}


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def photo_data_uri() -> str:
    img = Image.new("RGB", (480, 360), (232, 236, 240))
    ImageDraw.Draw(img).ellipse([170, 80, 310, 280], fill=(198, 86, 60))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def nothing_kept(img, model_name):
    out = img.copy()
    out.putalpha(0)
    return out


def everything_kept(img, model_name):
    out = img.copy()
    out.putalpha(255)
    return out


def one_subject(img, model_name):
    alpha = Image.new("L", img.size, 0)
    ImageDraw.Draw(alpha).ellipse([170, 80, 310, 280], fill=255)
    out = img.copy()
    out.putalpha(alpha)
    return out


main._bucket = main.result_store.open_bucket()
main._sem = asyncio.Semaphore(2)
client = TestClient(main.app)  # no lifespan: no model is loaded


def cutout_path(task_id: str) -> Path:
    return FILES / "rembg" / f"{task_id}.png"


def run(removal):
    main._run_removal = removal
    resp = client.post("/remove", json={"image": photo_data_uri()}, headers=AUTH)
    check(f"{removal.__name__}: submit answers 202", resp.status_code == 202, resp.text)
    task_id = resp.json()["task_id"]
    poll = client.get(f"/tasks/{task_id}", headers=AUTH).json()
    record = json.loads((FILES / "rembg" / "tasks" / f"{task_id}.json").read_text())
    return task_id, poll, record


# BiRefNet needs over 6 GB a run, so its runs take turns. Others may overlap.
def overlap(model: str) -> int:
    """How many removals ran at the same moment, out of three started together."""
    running, peak, count = 0, 0, threading.Lock()

    def slow_remove(img, session):
        nonlocal running, peak
        with count:
            running += 1
            peak = max(peak, running)
        time.sleep(0.2)
        with count:
            running -= 1
        return img

    main._sessions[model] = object()
    with mock.patch("rembg.remove", slow_remove), ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda _: main._run_removal(None, model), range(3)))
    main._sessions.clear()
    return peak


check("BiRefNet runs one at a time", overlap("birefnet-general-lite") == 1)
check("other models may overlap", overlap("isnet-general-use") > 1)

with mock.patch("rembg.new_session") as new_session:
    main._get_session("u2net")
main._sessions.clear()
check("models give memory back after a run",
      new_session.call_args.kwargs["sess_opts"].enable_cpu_mem_arena is False)

check("the Google libraries are not loaded without a bucket",
      not [name for name in sys.modules if name.startswith("google.cloud")])

task_id, poll, record = run(nothing_kept)
check("an empty mask fails the task", poll["status"] == "failed", str(poll))
check("and says no subject was found", "no subject" in (poll.get("error") or ""), str(poll))
check("and names the reason", poll.get("reason") == "empty", str(poll))
check("an empty cut-out is never published", not cutout_path(task_id).exists())
check("the failed state reaches other instances", record["status"] == "failed", str(record))

task_id, poll, record = run(everything_kept)
check("a whole-frame mask fails the task", poll["status"] == "failed", str(poll))
check("and says the whole picture was kept", "whole picture" in (poll.get("error") or ""), str(poll))
check("and names the reason", poll.get("reason") == "whole_frame", str(poll))
check("an untouched photo is never published as a cut-out", not cutout_path(task_id).exists())

# PNG compression is slow on a large photo, so it must not run on the event loop.
encode_threads, loop_threads = [], []
real_encode, real_persist = main._encode_png, main._persist


def encode_spy(img):
    encode_threads.append(threading.get_ident())
    return real_encode(img)


async def persist_spy(task):
    loop_threads.append(threading.get_ident())
    await real_persist(task)


main._encode_png, main._persist = encode_spy, persist_spy
task_id, poll, record = run(one_subject)
check("a real subject still completes", poll["status"] == "done", str(poll))
check("the PNG is encoded off the event loop",
      len(encode_threads) == 1 and encode_threads[0] not in loop_threads)
cutout = Image.open(cutout_path(task_id))
check("the published cut-out keeps its alpha channel", cutout.mode == "RGBA", cutout.mode)
check("and is the source size, never upscaled", cutout.size == (480, 360), str(cutout.size))

# MODEL decides what a request without a model gets.
check("a request without a model uses MODEL", poll["model"] == "u2net", str(poll))
resp = client.post("/remove", json={"image": photo_data_uri(), "model": "silueta"}, headers=AUTH)
check("a named model still wins", resp.json()["model"] == "silueta", resp.text)
resp = client.post("/remove", json={"image": photo_data_uri(), "model": "no-such-model"}, headers=AUTH)
check("an unknown model uses MODEL", resp.json()["model"] == "u2net", resp.text)

# /health needs no key, so it may only say what is safe to tell anyone.
check("health exposes only these fields",
      set(client.get("/health").json()) == {
          "ok", "service", "models_loaded", "models_available", "default_model",
          "tasks_tracked", "task_retention_s", "max_tasks"})
check("submitting needs the key",
      client.post("/remove", json={"image": photo_data_uri()}).status_code == 401)

print(f"\n{PASS} checks passed")

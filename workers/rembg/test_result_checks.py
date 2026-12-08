"""A removal that found nothing, or cut nothing away, is a failed task.

    API_KEY=x GCS_BUCKET=x python3 workers/rembg/test_result_checks.py

Runs the real FastAPI app and task pipeline (real decode, real PNG encode, the
real result check) with the GCS bucket swapped for a dict and only the model
call replaced, so it needs no ONNX weights: each case hands back the alpha a
real model can produce (nothing kept, everything kept, one subject). The real
model runs in test_rembg_smoke.py and test_task_routes.py.

Before this check a fully transparent PNG and an untouched photo were both
reported "done", so the Workbench sent the 3D lane an empty image or a photo
with its table still attached instead of falling back to the original.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import sys

os.environ.setdefault("API_KEY", "result-checks-test")
os.environ.setdefault("GCS_BUCKET", "result-checks-test")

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


class _Blob:
    def __init__(self, bucket, name):
        self.bucket, self.name = bucket, name

    def upload_from_string(self, data, content_type=None):
        self.bucket.objects[self.name] = data if isinstance(data, bytes) else data.encode()


class Bucket:
    def __init__(self):
        self.objects = {}

    def blob(self, name):
        return _Blob(self, name)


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


bucket = Bucket()
main._bucket = bucket
main._sem = asyncio.Semaphore(2)
client = TestClient(main.app)  # no lifespan: no real GCS client is built


def run(removal):
    main._run_removal = removal
    resp = client.post("/remove", json={"image": photo_data_uri()}, headers=AUTH)
    check(f"{removal.__name__}: submit answers 202", resp.status_code == 202, resp.text)
    task_id = resp.json()["task_id"]
    poll = client.get(f"/tasks/{task_id}", headers=AUTH).json()
    record = json.loads(bucket.objects[f"rembg/tasks/{task_id}.json"])
    return task_id, poll, record


task_id, poll, record = run(nothing_kept)
check("an empty mask fails the task", poll["status"] == "failed", str(poll))
check("and says no subject was found", "no subject" in (poll.get("error") or ""), str(poll))
check("and names the reason for callers", poll.get("reason") == "empty", str(poll))
check("an empty cut-out is never published", f"rembg/{task_id}.png" not in bucket.objects)
check("the failed state reaches other instances", record["status"] == "failed", str(record))

task_id, poll, record = run(everything_kept)
check("a whole-frame mask fails the task", poll["status"] == "failed", str(poll))
check("and says the whole picture was kept", "whole picture" in (poll.get("error") or ""), str(poll))
check("and names the reason for callers", poll.get("reason") == "whole_frame", str(poll))
check("an untouched photo is never published as a cut-out", f"rembg/{task_id}.png" not in bucket.objects)

task_id, poll, record = run(one_subject)
check("a real subject still completes", poll["status"] == "done", str(poll))
check("its cut-out is published", f"rembg/{task_id}.png" in bucket.objects)
cutout = Image.open(io.BytesIO(bucket.objects[f"rembg/{task_id}.png"]))
check("the published cut-out keeps its alpha channel", cutout.mode == "RGBA", cutout.mode)
check("and is the source size, never upscaled", cutout.size == (480, 360), str(cutout.size))

print(f"\n{PASS} checks passed")

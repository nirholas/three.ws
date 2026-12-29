"""The HTTP routes end to end with the real default model and local storage:
python test_task_routes.py
"""

from __future__ import annotations

import base64
import io
import os
import sys
import tempfile
from pathlib import Path

FILES = Path(tempfile.mkdtemp(prefix="rembg-test-"))
os.environ.setdefault("API_KEY", "routes-test")
os.environ.pop("GCS_BUCKET", None)
os.environ["FILES_DIR"] = str(FILES)
os.environ["PUBLIC_FILES_BASE"] = "https://rembg.example/files"

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

import main  # noqa: E402

PASS = 0
AUTH = {"Authorization": f"Bearer {os.environ['API_KEY']}"}
UNKNOWN = "8a1d2c3b-0000-4000-8000-000000000000"


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def portrait_data_uri() -> str:
    img = Image.new("RGB", (480, 360), (232, 236, 240))
    draw = ImageDraw.Draw(img)
    draw.ellipse([170, 40, 310, 180], fill=(198, 86, 60))
    draw.rounded_rectangle([140, 170, 340, 350], radius=30, fill=(44, 90, 156))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


class BrokenBucket:
    def blob(self, name):
        raise ConnectionError("storage is down")


with TestClient(main.app) as client:
    health = client.get("/health").json()
    check("the default model is loaded at startup", health["models_loaded"] == [health["default_model"]], str(health))

    # ── submit, then poll from an instance that never saw the job ────────────
    resp = client.post("/remove", json={"image": portrait_data_uri()}, headers=AUTH)
    check("submit answers 202", resp.status_code == 202, resp.text)
    task_id = resp.json()["task_id"]

    main._tasks.clear()  # this process now plays another instance
    resp = client.get(f"/tasks/{task_id}", headers=AUTH)
    check("a poll on another instance finds the job", resp.status_code == 200, resp.text)
    task = resp.json()
    check("the job is done", task["status"] == "done", str(task))
    check("retention bookkeeping stays private", not {"created_at", "finished_at"} & set(task), str(task))
    check("the result URL is under PUBLIC_FILES_BASE",
          task["result_url"] == f"https://rembg.example/files/rembg/{task_id}.png", str(task))

    # ── the result, without a key ────────────────────────────────────────────
    resp = client.get(f"/files/rembg/{task_id}.png")
    check("the cutout is served", resp.status_code == 200, resp.text[:200])
    cutout = Image.open(io.BytesIO(resp.content))
    check("as a PNG with a transparent background",
          (cutout.format, cutout.mode, cutout.size) == ("PNG", "RGBA", (480, 360))
          and cutout.getpixel((0, 0))[3] <= 16 and cutout.getpixel((240, 110))[3] >= 200)
    check("the task record is not", client.get(f"/files/rembg/tasks/{task_id}.json").status_code == 404)

    # ── refusals ─────────────────────────────────────────────────────────────
    check("polls need the key", client.get(f"/tasks/{task_id}").status_code == 401)
    check("an unknown id is a 404", client.get(f"/tasks/{UNKNOWN}", headers=AUTH).status_code == 404)
    check("a malformed id is a 404", client.get("/tasks/not-a-uuid", headers=AUTH).status_code == 404)

    main._bucket = BrokenBucket()
    check("a storage outage is a retryable 503, not a false 404",
          client.get(f"/tasks/{UNKNOWN}", headers=AUTH).status_code == 503)

print(f"\n{PASS} checks passed")

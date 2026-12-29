"""The HTTP routes end to end, with stand-ins for UniRig and SkinTokens and local
storage. No GPU: python test_service.py
"""

from __future__ import annotations

import atexit
import functools
import json
import logging
import os
import shutil
import sys
import tempfile
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(tempfile.mkdtemp(prefix="rig-test-")).resolve()
atexit.register(shutil.rmtree, ROOT, ignore_errors=True)
SECRET = "service-test-key"
os.environ.pop("GCS_BUCKET", None)
os.environ.update({
    "API_KEY": SECRET,
    "FILES_DIR": str(ROOT / "files"),
    "PUBLIC_FILES_BASE": "https://rig.example/files",
    "UNIRIG_DIR": str(ROOT / "unirig"),
    "SKINTOKENS_DIR": str(ROOT / "skintokens"),
    "MAX_WAITING": "2",
    "ALLOW_LOCAL_URLS": "1",
    # The stand-in for demo.py runs as `python3` and needs numpy.
    "PATH": os.path.dirname(sys.executable) + os.pathsep + os.environ.get("PATH", os.defpath),
})

import httpx  # noqa: E402
import trimesh  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import download_models  # noqa: E402
import main  # noqa: E402
import worker_security  # noqa: E402
from glb_fixtures import QUADRUPED, SKINTOKENS_TRIM_SCRIPT, unweighted_merge_glb  # noqa: E402
from skin_seed import skin_joint_count  # noqa: E402
from test_mesh_check import join, split  # noqa: E402

PASS = 0
AUTH = {"Authorization": f"Bearer {SECRET}"}
UNKNOWN = "8a1d2c3b-0000-4000-8000-000000000000"


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def wait_for(client, task_id: str, seconds: float = 30) -> dict:
    ends = time.monotonic() + seconds
    while time.monotonic() < ends:
        task = client.get(f"/tasks/{task_id}", headers=AUTH).json()
        if task["status"] in ("done", "failed"):
            return task
        time.sleep(0.05)
    check("the job ends", False, str(task))


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Lines(logging.Handler):
    def __init__(self):
        super().__init__()
        self.seen = []

    def emit(self, record):
        self.seen.append(record.getMessage())


logged = Lines()
logging.getLogger().addHandler(logged)

# ── the model files must be there ───────────────────────────────────────────────

(ROOT / "unirig/launch/inference").mkdir(parents=True)
(ROOT / "skintokens").mkdir()
try:
    with TestClient(main.app):
        check("it does not start without the model files", False)
except RuntimeError as exc:
    check("it does not start without the model files", "download_models.py" in str(exc), str(exc))
for item in download_models.FILES:
    path = main.FOLDERS[item.engine] / item.path
    path.parent.mkdir(parents=True)
    path.write_bytes(b"x")
download_models.write_opt_config(main.FOLDERS["unirig"])

# ── every redirect is checked ───────────────────────────────────────────────────

asked = []


async def _fine():
    yield b"fine"  # a stream, as from a real server


def redirecting(request):
    asked.append(request.url.host)
    if request.url.path == "/ok":
        return httpx.Response(200, content=_fine())
    return httpx.Response(302, headers={"location": request.url.params["to"]})


async def fetch(to: str) -> bytes:
    async with httpx.AsyncClient(transport=httpx.MockTransport(redirecting)) as web_client:
        url = str(httpx.URL("https://1.1.1.1/", params={"to": to}))
        return await worker_security.fetch_remote_bytes_async(web_client, url, max_bytes=100)


check("a redirect to a public address is followed", main.asyncio.run(fetch("https://8.8.8.8/ok")) == b"fine")
asked.clear()
for target in ("https://127.0.0.1/ok", "https://169.254.169.254/ok", "http://8.8.8.8/ok"):
    try:
        main.asyncio.run(fetch(target))
        refused = False
    except worker_security.UnsafeUrlError:
        refused = True
    check(f"a redirect to {target} is refused", refused and set(asked) == {"1.1.1.1"}, str(asked))

# ── stand-ins ───────────────────────────────────────────────────────────────────

unweighted_merge_glb(ROOT / "merged.glb")
gate = ROOT / "gate"  # the skeleton step waits until this file exists
gate.write_text("")
(ROOT / "unirig/launch/inference/generate_skeleton.sh").write_text(
    f'while [ ! -e "{gate}" ]; do sleep 0.05; done\necho skeleton > "$4"\n')
(ROOT / "unirig/launch/inference/merge.sh").write_text(f'cp "{ROOT}/merged.glb" "$6"\n')
(ROOT / "skintokens/demo.py").write_text(SKINTOKENS_TRIM_SCRIPT)

web = ROOT / "web"
web.mkdir()
(web / "fox.glb").write_bytes(trimesh.Scene({"a": trimesh.creation.icosphere()}).export(file_type="glb"))
(web / "text.glb").write_bytes(b"this is not a model, it is a line of text")
(web / "big.glb").write_bytes(b"glTF" + b"\0" * 2000)
# The path from each mesh up to the top takes seconds to walk.
doc, body = split((web / "fox.glb").read_bytes())
mesh = next(node["mesh"] for node in doc["nodes"] if "mesh" in node)
doc["nodes"] = [{"mesh": mesh, "children": [i + 1]} for i in range(1399)] + [{"mesh": mesh}]
doc["scenes"] = [{"nodes": [0]}]
(web / "slow.glb").write_bytes(join(doc, body))
files = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(web)))
threading.Thread(target=files.serve_forever, daemon=True).start()
WEB = f"http://127.0.0.1:{files.server_port}"

with TestClient(main.app) as client:
    def submit(url: str):
        return client.post("/rig", json={"glb_url": url}, headers=AUTH)

    # ── one job from start to end ───────────────────────────────────────────────
    resp = submit(f"{WEB}/fox.glb")
    check("submit answers 202", resp.status_code == 202, resp.text)
    task_id = resp.json()["task_id"]
    task = wait_for(client, task_id)
    check("the job is done", task["status"] == "done", str(task))
    check("the result URL is under PUBLIC_FILES_BASE",
          task["result_url"] == f"https://rig.example/files/rigs/{task_id}.glb", str(task))
    check("bookkeeping stays private", set(task) == {"task_id", "status", "result_url", "elapsed_ms"}, str(task))
    resp = client.get(f"/files/rigs/{task_id}.glb")
    check("the result is served without a key", resp.status_code == 200 and resp.content[:4] == b"glTF")
    (ROOT / "result.glb").write_bytes(resp.content)
    check("it has every joint of the skeleton", skin_joint_count(ROOT / "result.glb") == len(QUADRUPED))
    check("the task record is not served", client.get(f"/files/rigs/tasks/{task_id}.json").status_code == 404)
    main._tasks.clear()  # as after a restart
    check("a finished job can still be polled after a restart",
          client.get(f"/tasks/{task_id}", headers=AUTH).json() == task)

    # ── bad input ───────────────────────────────────────────────────────────────
    main.MAX_GLB_BYTES = 1500
    big = wait_for(client, submit(f"{WEB}/big.glb?token=s3cret").json()["task_id"])
    main.MAX_GLB_BYTES = 64 * 1024 * 1024
    check("a file over the limit is refused", "exceeded 1500 bytes" in big["error"], str(big))
    text = wait_for(client, submit(f"{WEB}/text.glb").json()["task_id"])
    check("a file that is not a GLB is refused", "not a binary glTF" in text["error"], str(text))
    gone = wait_for(client, submit(f"{WEB}/none.glb?token=s3cret").json()["task_id"])
    check("a dead link is named without its query", gone["error"] == "glb_url returned HTTP 404", str(gone))
    main.ALLOW_LOCAL_URLS = False
    for url in (f"{WEB}/fox.glb", "https://127.0.0.1/a.glb", "https://169.254.169.254/a.glb", "file:///etc/passwd"):
        task = wait_for(client, submit(url).json()["task_id"])
        check(f"{url.split('//')[0]} address inside the network is refused",
              task["error"].startswith("refused to fetch glb_url"), str(task))
    main.ALLOW_LOCAL_URLS = True

    # ── a slow download cannot hold the queue ───────────────────────────────────
    async def endless(url):
        await main.asyncio.sleep(60)
    real, main._download, main.FETCH_TIMEOUT_S = main._download, endless, 0.2
    slow = wait_for(client, submit(f"{WEB}/fox.glb").json()["task_id"], seconds=10)
    main._download, main.FETCH_TIMEOUT_S = real, 120.0
    check("a download has a total time limit", "took longer" in slow["error"], str(slow))

    main.TASK_TIMEOUT_S = 1.5
    slow = wait_for(client, submit(f"{WEB}/slow.glb").json()["task_id"], seconds=30)
    main.TASK_TIMEOUT_S = 1200.0
    check("the job's time limit covers the check of the file",
          "to check" in slow["error"] and slow["elapsed_ms"] < 10_000, str(slow))

    main._download, main.TASK_TIMEOUT_S = endless, 0.5
    slow = wait_for(client, submit(f"{WEB}/fox.glb").json()["task_id"], seconds=10)
    main._download, main.TASK_TIMEOUT_S = real, 1200.0
    check("and the download", "took longer" in slow["error"], str(slow))

    # ── one at a time, and a limited queue ──────────────────────────────────────
    gate.unlink()
    first, second = (submit(f"{WEB}/fox.glb").json()["task_id"] for _ in range(2))
    ends = time.monotonic() + 10
    while main._tasks[first]["status"] != "running" and time.monotonic() < ends:
        time.sleep(0.02)
    time.sleep(0.3)
    check("the second job waits for the first",
          (main._tasks[first]["status"], main._tasks[second]["status"]) == ("running", "queued"))
    check("health answers while a job runs", client.get("/health").json()["waiting"] == 2)
    check("a full queue answers 429", submit(f"{WEB}/fox.glb").status_code == 429)
    gate.write_text("")
    check("both finish", [wait_for(client, t)["status"] for t in (first, second)] == ["done", "done"])

    # ── the time limit covers the whole job ─────────────────────────────────────
    gate.unlink()
    # Without the check of the file, which could use up the time on a slow machine.
    real_check, main.check_glb = main.check_glb, lambda data, target, **limits: target.write_bytes(data)
    main.TASK_TIMEOUT_S = 3.0
    late = wait_for(client, submit(f"{WEB}/fox.glb").json()["task_id"], seconds=30)
    main.check_glb, main.TASK_TIMEOUT_S = real_check, 1200.0
    check("a job over the limit fails", late["status"] == "failed" and "timed out" in late["error"], str(late))
    gate.write_text("")
    check("and the next one runs", wait_for(client, submit(f"{WEB}/fox.glb").json()["task_id"])["status"] == "done")

    # ── refusals ────────────────────────────────────────────────────────────────
    check("submitting needs the key", client.post("/rig", json={"glb_url": "https://x/a.glb"}).status_code == 401)
    wrong = {"Authorization": f"Bearer {SECRET}x"}
    check("a wrong key is refused", client.get(f"/tasks/{task_id}", headers=wrong).status_code == 401
          and client.post("/rig", json={"glb_url": "https://x/a.glb"}, headers=wrong).status_code == 401)
    check("a large body is refused before the key is looked at",
          client.post("/rig", content=b"x" * 20_000).status_code == 413)
    pieces, answers = [], []

    async def receive():
        pieces.append(1)
        return {"type": "http.request", "body": b"x" * 1024, "more_body": len(pieces) < 1000}

    async def send(message):
        answers.append(message)
    main.asyncio.run(main.BodyLimit(None)({"type": "http"}, receive, send))
    check("the rest of it is not read", answers[0]["status"] == 413 and len(pieces) == 17, str(len(pieces)))
    check("polling needs the key", client.get(f"/tasks/{task_id}").status_code == 401)
    check("an unknown id is a 404", client.get(f"/tasks/{UNKNOWN}", headers=AUTH).status_code == 404)
    check("a malformed id is a 404", client.get("/tasks/not-a-uuid", headers=AUTH).status_code == 404)

    class BrokenBucket:
        def blob(self, name):
            raise ConnectionError(f"storage is down, key {SECRET}")

    good, main._bucket = main._bucket, BrokenBucket()
    check("a storage outage is a 503, not a false 404",
          client.get(f"/tasks/{UNKNOWN}", headers=AUTH).status_code == 503)
    broken = wait_for(client, submit(f"{WEB}/fox.glb").json()["task_id"])
    check("an unexpected error is opaque", broken["error"].startswith("internal error (ref "), str(broken))
    main._bucket = good

    # ── shutdown ────────────────────────────────────────────────────────────────
    gate.unlink()
    last = submit(f"{WEB}/fox.glb").json()["task_id"]
    ends = time.monotonic() + 10
    while "[unirig-skeleton] started" not in logged.seen[-1] and time.monotonic() < ends:
        time.sleep(0.02)
    began = time.monotonic()
check("stopping the service ends the running job", time.monotonic() - began < 10
      and "unirig-skeleton was stopped" in main._tasks[last].get("error", ""), str(main._tasks[last]))
records = [json.loads(p.read_text()) for p in (ROOT / "files/rigs/tasks").glob("*.json")]
check("no task record holds a secret", bool(records) and not any(
    word in json.dumps(records) for word in (SECRET, "s3cret")))

check("no log line holds a caller's URL", bool(logged.seen) and not any("s3cret" in line for line in logged.seen))

print(f"\n{PASS} checks passed")

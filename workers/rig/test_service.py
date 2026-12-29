"""The HTTP service end to end, with the real child processes and a stand-in
for the model: python test_service.py

Nothing leaves this machine.
"""

from __future__ import annotations

import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

WORK = Path(tempfile.mkdtemp(prefix="rig-test-"))
HANG = WORK / "hang"
TMP = WORK / "tmp"
TMP.mkdir()
tempfile.tempdir = str(TMP)
os.environ.pop("GCS_BUCKET", None)
os.environ.update(
    API_KEY="service-test", RIG_NONHUMAN_API_KEY="other-key", FILES_DIR=str(WORK / "files"),
    PUBLIC_FILES_BASE="https://rig.example/files", ALLOW_LOCAL_URLS="1", MAX_QUEUED="4",
    ARKIT_TEMPLATE=str(WORK / "template.npz"), FAKE_ENGINE_HANG=str(HANG), TMPDIR=str(TMP),
)

import pygltflib  # noqa: E402
import trimesh  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import children  # noqa: E402
import main  # noqa: E402
import prepare  # noqa: E402
import worker_security  # noqa: E402
from fixtures import save_template, textured_avatar_glb  # noqa: E402

children.ENGINE_COMMAND = [sys.executable, str(children.HERE / "fake_engine.py")]
main.NONHUMAN_POLL_INTERVAL_S = 0.05
save_template(WORK / "template.npz")
AUTH = {"Authorization": "Bearer service-test"}
AVATAR, _ = textured_avatar_glb()
CUBE = trimesh.Scene(trimesh.creation.box()).export(file_type="glb")
PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


class Neighbour(http.server.BaseHTTPRequestHandler):
    """Hosts the models, and plays the service for other shapes."""

    files = {"/avatar.glb": AVATAR, "/cube.glb": CUBE, "/page.glb": b"<!doctype html>"}
    state = {"status": "running"}
    asked: list = []

    def _send(self, code: int, body: bytes) -> None:
        self.send_response(code)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/moved.glb":
            self.send_response(302)
            self.send_header("location", f"http://localhost:{self.server.server_port}/avatar.glb")
            self.send_header("content-length", "0")
            return self.end_headers()
        if self.path == "/tasks/t1":
            return self._send(200, json.dumps(self.state).encode())
        body = self.files.get(self.path.split("?")[0])
        self._send(200 if body else 404, body or b"")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        self.asked.append((body, self.headers["authorization"]))
        self._send(202, b'{"task_id": "t1", "status": "queued"}')

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Neighbour)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{server.server_port}"


def submit(client, path: str, **body):
    return client.post("/rig", json={"glb_url": BASE + path, **body}, headers=AUTH)


def task(client, task_id: str) -> dict:
    return client.get(f"/tasks/{task_id}", headers=AUTH).json()


def finish(client, resp) -> dict:
    check("submit answers 202", resp.status_code == 202, resp.text)
    ends = time.monotonic() + 60
    while time.monotonic() < ends:
        state = task(client, resp.json()["task_id"])
        if state["status"] in ("done", "failed"):
            return state
        time.sleep(0.05)
    raise AssertionError("the task did not finish")


def start_of_a_large_request(client, headers: str) -> int:
    """The status for a request that announces 1 GB and sends 20 KB of it. A
    service that waits for the whole body never answers."""
    with socket.create_connection((client.base_url.host, client.base_url.port), timeout=15) as s:
        s.sendall(f"POST /rig HTTP/1.1\r\nHost: test\r\nContent-Type: application/json\r\n{headers}"
                  "Content-Length: 1000000000\r\n\r\n".encode() + b" " * 20_000)
        try:
            return int(s.recv(4096).split()[1])
        except TimeoutError:
            return 0


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


# A plain client runs background tasks before it returns the answer, so real
# requests go through a server thread.
class Live:
    def __init__(self):
        import uvicorn

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.server = uvicorn.Server(uvicorn.Config(main.app, port=port, log_level="warning"))
        self.url = f"http://127.0.0.1:{port}"

    def __enter__(self):
        import httpx

        self.thread = threading.Thread(target=self.server.run)
        self.thread.start()
        while not self.server.started:
            if not self.thread.is_alive():
                raise SystemExit("the service did not start")
            time.sleep(0.05)
        self.client = httpx.Client(base_url=self.url, timeout=30)
        return self.client

    def __exit__(self, *exc):
        self.client.close()
        self.server.should_exit = True
        self.thread.join(30)


OLD = WORK / "files" / "rigged" / "old.glb"
OLD.parent.mkdir(parents=True)
OLD.write_bytes(b"old")
os.utime(OLD, (time.time() - 73 * 3600,) * 2)

try:
    with Live() as client:
        # ── access ───────────────────────────────────────────────────────────
        for headers in ({}, {"Authorization": "Bearer wrong"}):
            check("a request without the key is refused",
                  client.post("/rig", json={"glb_url": BASE}, headers=headers).status_code == 401
                  and client.get("/tasks/x", headers=headers).status_code == 401)
        check("an unknown task is 404", client.get("/tasks/x", headers=AUTH).status_code == 404)
        check("a file path is not a glb_url", client.post(
            "/rig", json={"glb_url": "file:///etc/passwd"}, headers=AUTH).status_code == 422)
        check("a bad body without the key is 401, not 422", client.post("/rig", content=b"{").status_code == 401)
        check("a large body without the key is not read", start_of_a_large_request(client, "") == 401)
        check("nor is all of it read with the key",
              start_of_a_large_request(client, "Authorization: Bearer service-test\r\n") == 413)
        resp = client.post("/rig", json={"glb_url": "ftp://host/a.glb?sig=secret"}, headers=AUTH)
        check("a refused address is not sent back",
              resp.status_code == 422 and "https" in resp.text and "secret" not in resp.text, resp.text)
        check("the API description still lists the fields", "glb_url" in json.dumps(
            client.get("/openapi.json").json()["paths"]["/rig"]["post"]["requestBody"]))
        health = client.get("/health").json()
        check("health reports the engine", health["model_loaded"] and health["device"] == "none (test)", str(health))

        # ── a model, start to finish ─────────────────────────────────────────
        done = finish(client, submit(client, "/avatar.glb"))
        check("the job is done", done["status"] == "done", str(done))
        check("only documented fields are returned",
              set(done) == {"task_id", "status", "result_url", "elapsed_ms"}, str(done))
        path = done["result_url"].removeprefix("https://rig.example")
        check("the result link is under PUBLIC_FILES_BASE", path == f"/files/rigged/{done['task_id']}.glb", str(done))
        resp = client.get(path)
        glb = pygltflib.GLTF2.load_from_bytes(resp.content)
        check("the result has 52 joints", resp.status_code == 200 and len(glb.skins[0].joints) == 52)
        check("and 52 face shapes", [len(p.targets or []) for m in glb.meshes for p in m.primitives] == [52, 0])
        check("and the texture", len(glb.images) == 1)
        check("a result past FILES_TTL_HOURS is deleted", not OLD.exists())
        hidden = OLD.with_name(".hidden.glb")
        hidden.write_bytes(b"unfinished")
        check("a dot file is never served", client.get("/files/rigged/.hidden.glb").status_code == 404)
        check("the job's folder is deleted", [p.name for p in TMP.glob("rig-*") if "rig-engine-" not in p.name] == [])
        check("a path out of the folder is 404", client.get("/files/..%2f..%2ftemplate.npz").status_code == 404)

        bare = finish(client, submit(client, "/avatar.glb", blendshapes=False))
        glb = pygltflib.GLTF2.load_from_bytes(client.get(bare["result_url"].removeprefix("https://rig.example")).content)
        check("face shapes can be left out", not any(p.targets for m in glb.meshes for p in m.primitives))

        # ── input that cannot work, named ────────────────────────────────────
        for path, expected in (("/page.glb", "not a binary glTF"), ("/none.glb?sig=secret", "HTTP 404")):
            bad = finish(client, submit(client, path))
            check(f"{path.split('?')[0]} fails with the reason",
                  bad["status"] == "failed" and expected in bad["error"] and "secret" not in bad["error"], str(bad))

        real_store = main._store

        def broken_store(*args):
            raise RuntimeError("private detail")

        main._store = broken_store
        fault = finish(client, submit(client, "/avatar.glb"))
        main._store = real_store
        check("the text of an internal error stays in the log",
              fault["error"].startswith("internal error (ref ") and "private" not in fault["error"], str(fault))

        # ── a job that hangs is stopped, and the next one runs ───────────────
        pid = main._engine._proc.pid
        main.TASK_TIMEOUT_S = 0.5
        HANG.touch()
        late = finish(client, submit(client, "/avatar.glb"))
        check("a hanging job times out", late["status"] == "failed" and "timed out" in late["error"], str(late))
        check("its process is gone", not alive(pid))
        check("health says the model is not loaded", client.get("/health").json()["model_loaded"] is False)
        HANG.unlink()
        main.TASK_TIMEOUT_S = 60
        check("the next job runs", finish(client, submit(client, "/avatar.glb"))["status"] == "done")

        # ── other shapes ─────────────────────────────────────────────────────
        main.RIG_NONHUMAN_URL = BASE
        waiting = submit(client, "/cube.glb")
        while not Neighbour.asked:
            time.sleep(0.05)
        check("the other service gets the address and its own key",
              Neighbour.asked[0] == ({"glb_url": BASE + "/cube.glb"}, "Bearer other-key"), str(Neighbour.asked))
        human = finish(client, submit(client, "/avatar.glb"))
        check("a human is rigged while the other service works", human["status"] == "done"
              and task(client, waiting.json()["task_id"])["status"] == "running")
        Neighbour.state = {"status": "failed", "error": "this mesh has no volume"}
        lost = finish(client, waiting)
        check("the other service's message is passed on", lost["error"] == "this mesh has no volume", str(lost))
        Neighbour.state = {"status": "done", "result_url": "https://other.example/x.glb"}
        sent = finish(client, submit(client, "/avatar.glb", subject="creature"))
        check("subject outranks the shape", sent.get("result_url") == "https://other.example/x.glb", str(sent))
        main.RIG_NONHUMAN_URL = "http://127.0.0.1:9"
        down = finish(client, submit(client, "/cube.glb"))
        check("a missing service is named without its address",
              "ConnectError" in down["error"] and "127.0.0.1" not in down["error"], str(down))
        main.RIG_NONHUMAN_URL = ""

        # ── limits ───────────────────────────────────────────────────────────
        HANG.touch()
        jobs = [submit(client, "/avatar.glb") for _ in range(4)]
        check("more unfinished tasks than MAX_QUEUED are refused",
              submit(client, "/avatar.glb").status_code == 429)
        old_ttl, main.TASK_TTL_S = main.TASK_TTL_S, -1.0
        submit(client, "/avatar.glb")
        main.TASK_TTL_S = old_ttl
        check("finished tasks are forgotten, unfinished ones are not",
              set(main._tasks) == {j.json()["task_id"] for j in jobs}, str(main._tasks))
        HANG.unlink()
        check("they all finish", [finish(client, j)["status"] for j in jobs] == ["done"] * 4)
        slow, children.PREPARE_TIMEOUT_S = children.PREPARE_TIMEOUT_S, 0.01
        check("a slow download is stopped", "took longer" in finish(client, submit(client, "/avatar.glb"))["error"])
        children.PREPARE_TIMEOUT_S = 10
        real_command, started = children.PREPARE_COMMAND, WORK / "started"
        children.PREPARE_COMMAND = [sys.executable, "-c", (
            "import pathlib, sys, tempfile, time\n"
            "pathlib.Path(sys.argv[1]).write_text(tempfile.mkdtemp())\n"
            "time.sleep(60)"), str(started)]
        check("a download that hangs is stopped", "took longer" in finish(client, submit(client, "/avatar.glb"))["error"]
              and started.exists())
        check("and leaves no temporary files", not Path(started.read_text()).exists(), started.read_text())
        children.PREPARE_COMMAND = real_command
        children.PREPARE_TIMEOUT_S = slow
        main.ALLOW_LOCAL_URLS = False
        check("http is refused unless allowed", submit(client, "/avatar.glb").status_code == 422)
        resp = client.post("/rig", json={"glb_url": "https://127.0.0.1/a.glb"}, headers=AUTH)
        check("private addresses are refused", "disallowed address" in finish(client, resp)["error"])
        pid = main._engine._proc.pid

    check("the engine stops with the service", not alive(pid))
    check("no working files are left", not list(TMP.glob("rig-*")), str(list(TMP.iterdir())))

    env = children.prepare_env(str(TMP))
    check("the download process gets no keys", not {"API_KEY", "RIG_NONHUMAN_API_KEY"} & set(env))

    # ── limits of the download process ───────────────────────────────────────
    greedy = ("import numpy, prepare\n"
              "prepare.prepare = lambda *args: numpy.zeros(prepare.MEMORY_BYTES, numpy.uint8) is None\n"
              "prepare.main()")
    out = subprocess.run([sys.executable, "-c", greedy], cwd=children.HERE, env=env, capture_output=True,
                         input=b'{"url": "", "folder": ""}', timeout=60).stdout
    check("it cannot use more memory than its limit", b"more memory" in out, str(out))
    prepare.MAX_GLB_BYTES = len(AVATAR) - 1
    try:
        prepare.fetch(BASE + "/avatar.glb", True)
        check("a local download has a size limit", False)
    except ValueError as exc:
        check("a local download has a size limit", "exceeded" in str(exc), str(exc))
    # Only the first address is let through, so the refusal is about the second.
    real_check = worker_security._resolve_safe_host
    worker_security._resolve_safe_host = lambda host: None if host == "127.0.0.1" else real_check(host)
    try:
        worker_security.fetch_remote_bytes(BASE + "/moved.glb", allow_http=True)
        check("a redirect to a private address is refused", False)
    except worker_security.UnsafeUrlError as exc:
        check("a redirect to a private address is refused", "disallowed address" in str(exc), str(exc))
    worker_security._resolve_safe_host = real_check

    # ── a wrong setup stops the start ────────────────────────────────────────
    children.ENGINE_COMMAND = [sys.executable, "-c", "raise SystemExit('no model')"]
    try:
        with TestClient(main.app):
            check("a broken engine stops the start", False)
    except RuntimeError as exc:
        check("a broken engine stops the start", "did not start" in str(exc), str(exc))
finally:
    shutil.rmtree(WORK, ignore_errors=True)

print(f"\n{PASS} checks passed")

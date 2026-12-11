"""Run one CAD build inside an E2B microVM.

The E2B template (scripts/build-e2b-cad-template.mjs) is this worker's own
image with the server started at template build time: uvicorn listens on
loopback only, the warm pool has build123d imported, and E2B snapshots the VM
in that state. Every sandbox the API creates resumes from the snapshot, so a
build pays no interpreter or OpenCascade start-up.

The API writes the job to JOB, runs this script as root, then reads RESULT:

  JOB     {"code": "<build123d program>"}
  RESULT  the worker's /build response body, byte for byte

Exit codes, so the API can tell the builder's failures from the program's
(a failing program is still exit 0 with {"ok": false, ...} in RESULT):

  0  the worker answered 200; RESULT holds its verdict
  2  the job file is missing or malformed
  3  the worker answered a non-200 status (printed to stderr)
  4  the worker never answered

The bearer key lives in KEY_FILE (root, mode 0600). It is generated when the
template is built, so the sandbox children (uid nobody, scrubbed env) cannot
read it, and it never leaves the VM.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

URL = os.environ.get("CAD_FORGE_LOCAL_URL", "http://127.0.0.1:8080").rstrip("/")
KEY_FILE = os.environ.get("CAD_FORGE_KEY_FILE", "/etc/cad-forge/key")
JOB = os.environ.get("CAD_FORGE_JOB", "/tmp/cad-job.json")
RESULT = os.environ.get("CAD_FORGE_RESULT", "/tmp/cad-result.json")
# The worker's own wall-clock kill is BUILD_TIMEOUT_S (60 s); this covers it
# plus exporting the drawings.
BUILD_TIMEOUT_S = float(os.environ.get("CAD_FORGE_CLIENT_TIMEOUT_S", "90"))
# How long to wait for a worker that is still coming up (not listening yet, or
# answering 503 while it refills the warm pool).
STARTUP_WAIT_S = float(os.environ.get("CAD_FORGE_STARTUP_WAIT_S", "20"))


def fail(code: int, message: str) -> None:
    print(message, file=sys.stderr)
    sys.exit(code)


def read_job() -> bytes:
    try:
        with open(JOB, "rb") as f:
            job = json.load(f)
    except (OSError, ValueError) as exc:
        fail(2, f"job file {JOB} is unreadable: {exc}")
    code = job.get("code") if isinstance(job, dict) else None
    if not isinstance(code, str) or not code.strip():
        fail(2, f"job file {JOB} has no program in 'code'")
    return json.dumps({"code": code}).encode()


def read_key() -> str:
    try:
        with open(KEY_FILE, encoding="utf-8") as f:
            key = f.read().strip()
    except OSError as exc:
        fail(3, f"worker key {KEY_FILE} is unreadable: {exc}")
    if not key:
        fail(3, f"worker key {KEY_FILE} is empty")
    return key


def post(body: bytes, key: str) -> bytes:
    deadline = time.monotonic() + STARTUP_WAIT_S
    while True:
        req = urllib.request.Request(
            f"{URL}/build",
            data=body,
            method="POST",
            headers={"authorization": f"Bearer {key}", "content-type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=BUILD_TIMEOUT_S) as res:
                return res.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read()[:300].decode("utf-8", "replace")
            if exc.code == 503 and time.monotonic() < deadline:
                time.sleep(0.5)
                continue
            fail(3, f"worker answered {exc.code}: {detail}")
        except (urllib.error.URLError, ConnectionError, TimeoutError) as exc:
            reason = getattr(exc, "reason", exc)
            if not isinstance(reason, TimeoutError) and time.monotonic() < deadline:
                time.sleep(0.5)
                continue
            fail(4, f"worker did not answer at {URL}: {reason}")


def main() -> None:
    body = read_job()
    verdict = post(body, read_key())
    fd = os.open(RESULT, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(verdict)


if __name__ == "__main__":
    main()

"""End-to-end: the xchat-agent-skeleton bot against the playground's X Chat simulation.

The bot runs as a separate process (`python -m xchat_bot.main`), unmodified
except for the base-URL patch in this directory, so every request it makes
goes to the playground. A small local stub stands in for the xAI API so the
test needs no credentials and no network.

A simulated user (driven through the playground's /xchat management API,
which itself only uses the X Chat API routes) sends the bot encrypted text and
an encrypted photo; the bot decrypts them, answers through the stub, and the
simulated user decrypts and verifies the replies, including an image the bot
uploads with /imagine.

Environment:
  XCHAT_SKELETON_DIR     checkout of xdevplatform/xchat-agent-skeleton with
                         xchat-agent-skeleton-base-url.patch applied (required);
                         with xchat-agent-skeleton-inbound-attachments.patch
                         also applied, the photo test checks the bot saw the
                         photo, otherwise it checks the known text-only reply
  XCHAT_SKELETON_PYTHON  Python with the skeleton's dependencies
                         (chatxdk 0.5.x and xdk); default: this interpreter
  XCHAT_PLAYGROUND_BIN   playground binary; default: built with `go build`
  XCHAT_OPENAPI_SPEC     X API OpenAPI JSON to seed the spec cache; default:
                         internal/playground/testdata/xchat_openapi.json
  XCHAT_E2E_TRANSCRIPT   optional path: write a readable transcript there
  XCHAT_E2E_ECHO         set to print the transcript lines as they happen
  XCHAT_E2E_TIMEOUT      seconds to wait for each bot reply (default 90)
  XCHAT_E2E_KEEP         set to keep the temporary directory (logs, state)

Run: python3 -I scripts/xchat/e2e/test_skeleton_e2e.py -v
"""

from __future__ import annotations

import base64
import hashlib
import http.server
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zlib

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SKELETON = os.environ.get("XCHAT_SKELETON_DIR", "")
SKELETON_PY = os.environ.get("XCHAT_SKELETON_PYTHON", sys.executable)
TRANSCRIPT = os.environ.get("XCHAT_E2E_TRANSCRIPT", "")
TIMEOUT = float(os.environ.get("XCHAT_E2E_TIMEOUT", "90"))
ECHO = bool(os.environ.get("XCHAT_E2E_ECHO"))


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """A valid solid-colour PNG."""

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


USER_PHOTO = png(64, 48, (30, 144, 255))
IMAGINED = png(32, 32, (220, 20, 60))


class FakeXAI(http.server.BaseHTTPRequestHandler):
    """Deterministic stand-in for api.x.ai."""

    def log_message(self, *args) -> None:  # quiet
        pass

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if self.path == "/v1/chat/completions":
            last = body["messages"][-1]["content"]
            if isinstance(last, list):
                texts = [p.get("text", "") for p in last if p.get("type") == "text"]
                images = []
                for p in last:
                    if p.get("type") == "image_url":
                        data = p["image_url"]["url"].split(",", 1)[1]
                        images.append(hashlib.sha256(base64.b64decode(data)).hexdigest())
                answer = "ECHO: " + " ".join(texts) + "".join(f" [image sha256={h}]" for h in images)
            else:
                answer = "ECHO: " + last
            out = {"choices": [{"message": {"role": "assistant", "content": answer}}]}
        elif self.path in ("/v1/images/generations", "/v1/images/edits"):
            out = {"data": [{"b64_json": base64.b64encode(IMAGINED).decode()}]}
        else:
            self.send_response(404)
            self.end_headers()
            return
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class SkeletonE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not SKELETON or not os.path.isfile(os.path.join(SKELETON, "xchat_bot", "main.py")):
            raise unittest.SkipTest("set XCHAT_SKELETON_DIR to a patched xchat-agent-skeleton checkout")
        cls.tmp = tempfile.mkdtemp(prefix="xchat-e2e-")
        cls.log = []
        home = os.path.join(cls.tmp, "home")
        os.makedirs(home)
        # Seed the playground's caches so it never fetches the OpenAPI spec or
        # the pricing table, and route any stray outbound request to a closed
        # port: the whole run stays on this machine.
        spec = os.environ.get("XCHAT_OPENAPI_SPEC") or os.path.join(
            REPO, "internal", "playground", "testdata", "xchat_openapi.json"
        )
        shutil.copyfile(spec, os.path.join(home, ".playground-openapi-cache.json"))
        os.makedirs(os.path.join(home, ".playground"))
        with open(os.path.join(home, ".playground", ".playground-pricing-cache.json"), "w") as f:
            json.dump({"eventTypePricing": {"Post": 0.005}, "requestTypePricing": {}, "defaultCost": 0}, f)
        offline = {
            "HTTP_PROXY": "http://127.0.0.1:9", "HTTPS_PROXY": "http://127.0.0.1:9",
            "http_proxy": "http://127.0.0.1:9", "https_proxy": "http://127.0.0.1:9",
            "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost",
        }

        binary = os.environ.get("XCHAT_PLAYGROUND_BIN", "")
        if not binary:
            binary = os.path.join(cls.tmp, "playground")
            subprocess.run(["go", "build", "-o", binary, "./cmd/playground"], cwd=REPO, check=True)
        port = free_port()
        cls.base = f"http://127.0.0.1:{port}"
        cls.pg_log = open(os.path.join(cls.tmp, "playground.log"), "w")
        cls.pg = subprocess.Popen(
            [binary, "start", "--port", str(port), "--host", "127.0.0.1"],
            env={**os.environ, **offline, "HOME": home}, stdout=cls.pg_log, stderr=subprocess.STDOUT,
        )
        cls.wait_http(cls.base + "/health")

        # Does this skeleton read Chat XDK's attachment union? (Fixed by
        # xchat-agent-skeleton-inbound-attachments.patch.)
        probe = (
            "from xchat_bot.chat import event_attachments as f;"
            "a = f({'content': {'attachments': [{'media': {'media_hash_key': 'k'}}]}});"
            "print(bool(a and a[0].get('media_hash_key') == 'k'))"
        )
        out = subprocess.run([SKELETON_PY, "-c", probe], cwd=SKELETON, capture_output=True, text=True)
        cls.attachments_fixed = out.stdout.strip() == "True"
        cls.note(f"skeleton reads attachment unions: {cls.attachments_fixed}")

        cls.xai = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeXAI)
        threading.Thread(target=cls.xai.serve_forever, daemon=True).start()

        # The skeleton runs chatxdk 0.5.x, which reads only v0 messages, so the
        # simulated users send v0 (as clients do when v1_send is off).
        cls.manage("PUT", "/xchat/config", {"features": {"v1_send": False}, "stream_keepalive_ms": 1000})
        cls.bot = cls.manage("POST", "/xchat/users", {"username": "skeletonbot", "name": "Skeleton Bot"})
        cls.alice = cls.manage("POST", "/xchat/users", {"username": "alice", "name": "Alice"})
        cls.manage("POST", "/xchat/follows", {"source_user_id": cls.bot["user_id"], "target_user_id": cls.alice["user_id"]})
        app = cls.manage("POST", "/xchat/tokens", {"app_only": True})
        cls.note(f"bot @skeletonbot id={cls.bot['user_id']} key_version={cls.bot['public_key_version']}")
        cls.note(f"user @alice id={cls.alice['user_id']}")

        env = {
            **os.environ,
            **offline,
            "CHAT_XDK_API_BASE_URL": cls.base,
            "X_API_BASE_URL": cls.base,
            "XAI_API_BASE_URL": f"http://127.0.0.1:{cls.xai.server_address[1]}",
            "X_ACCESS_TOKEN": cls.bot["access_token"],
            "X_BEARER_TOKEN": app["bearer_token"],
            "CHAT_BOT_USER_ID": cls.bot["user_id"],
            "CHAT_PRIVATE_KEYS_B64": cls.bot["private_keys_b64"],
            "CHAT_SIGNING_KEY_VERSION": cls.bot["public_key_version"],
            "XAI_API_KEY": "playground-test-not-a-key",
            "POLL_INTERVAL": "1",
            "DB_PATH": os.path.join(cls.tmp, "bot.sqlite"),
            "PYTHONUNBUFFERED": "1",
        }
        cls.bot_log = open(os.path.join(cls.tmp, "bot.log"), "w")
        cls.proc = subprocess.Popen(
            [SKELETON_PY, "-m", "xchat_bot.main"], cwd=SKELETON, env=env,
            stdout=cls.bot_log, stderr=subprocess.STDOUT,
        )
        time.sleep(1.5)
        if cls.proc.poll() is not None:
            raise RuntimeError("bot exited:\n" + open(os.path.join(cls.tmp, "bot.log")).read())

    @classmethod
    def tearDownClass(cls) -> None:
        for name in ("proc", "pg"):
            p = getattr(cls, name, None)
            if p is not None and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    p.kill()
        if getattr(cls, "xai", None):
            cls.xai.shutdown()
        if TRANSCRIPT and getattr(cls, "log", None):
            with open(TRANSCRIPT, "w") as f:
                f.write("\n".join(cls.log) + "\n")
        if getattr(cls, "tmp", None):
            if os.environ.get("XCHAT_E2E_KEEP"):
                print("kept", cls.tmp, file=sys.stderr)
            else:
                shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def note(cls, line: str) -> None:
        cls.log.append(time.strftime("%H:%M:%S ") + line)
        if ECHO:
            print("    " + cls.log[-1], file=sys.stderr, flush=True)

    @staticmethod
    def wait_http(url: str) -> None:
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                urllib.request.urlopen(url, timeout=2).read()
                return
            except Exception:
                time.sleep(0.2)
        raise RuntimeError(f"{url} did not come up")

    @classmethod
    def manage(cls, method: str, path: str, body: dict | None = None) -> dict:
        req = urllib.request.Request(
            cls.base + path, method=method,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as err:
            raise AssertionError(f"{method} {path}: {err.code} {err.read().decode()}") from None

    def alice_view(self) -> list[dict]:
        out = self.manage("GET", f"/xchat/users/{self.alice['user_id']}/conversations/{self.bot['user_id']}/messages")
        return out["data"]

    def wait_reply(self, after_seq: str, predicate, what: str) -> dict:
        deadline = time.time() + TIMEOUT
        while time.time() < deadline:
            for m in self.alice_view():
                if (
                    m.get("sender_id") == self.bot["user_id"]
                    and m.get("type") == "Message"
                    and int(m["sequence_id"]) > int(after_seq)
                    and predicate(m)
                ):
                    return m
            if self.proc.poll() is not None:
                break
            time.sleep(0.5)
        self.bot_log.flush()
        raise AssertionError(
            f"no bot reply ({what}) within {TIMEOUT}s\n--- bot log ---\n"
            + open(os.path.join(self.tmp, "bot.log")).read()[-6000:]
        )

    def send(self, **body) -> dict:
        sent = self.manage("POST", f"/xchat/users/{self.alice['user_id']}/messages", {"to": self.bot["user_id"], **body})
        self.assertTrue(sent["encrypted"])
        self.assertEqual(sent["format"], "v0")
        return sent

    def test_1_text_round_trip(self) -> None:
        sent = self.send(text="hello from the playground")
        self.note(f"alice -> bot (encrypted text, seq {sent['id']}): hello from the playground")
        reply = self.wait_reply(sent["id"], lambda m: "hello from the playground" in m.get("text", ""), "text")
        self.note(f"bot -> alice (decrypted by alice, verified={reply['verified']}): {reply['text']}")
        self.assertTrue(reply["verified"])
        self.assertEqual(reply["text"], "ECHO: hello from the playground")

    def test_2_photo_round_trip(self) -> None:
        sent = self.send(text="what is in this photo?", image_base64=base64.b64encode(USER_PHOTO).decode())
        digest = hashlib.sha256(USER_PHOTO).hexdigest()
        self.note(f"alice -> bot (encrypted photo {len(USER_PHOTO)} B, media {sent['media_hash_key']}, sha256 {digest[:16]}...)")
        reply = self.wait_reply(sent["id"], lambda m: "what is in this photo?" in m.get("text", ""), "photo")
        self.assertTrue(reply["verified"])
        if self.attachments_fixed:
            self.note(f"bot -> alice: {reply['text'][:60]}...{reply['text'][-24:]}")
            self.assertIn(f"[image sha256={digest}]", reply["text"], "the bot decrypted the photo byte-for-byte")
        else:
            # The unpatched skeleton reads content.attachments[i].media_hash_key,
            # but Chat XDK decodes content.attachments as the Thrift union
            # ({"media": {...}}), so the photo is dropped before download (the
            # same happens against the real API). The reply proves the message
            # arrived and decrypted; see xchat-agent-skeleton-inbound-attachments.patch.
            self.note(f"bot -> alice: {reply['text']} (unpatched skeleton drops the photo)")
            self.assertEqual(reply["text"], "ECHO: what is in this photo?")

    def test_3_imagine_image_round_trip(self) -> None:
        sent = self.send(text="/imagine a red square")
        self.note(f"alice -> bot (seq {sent['id']}): /imagine a red square")
        reply = self.wait_reply(sent["id"], lambda m: bool(m.get("attachments")), "image")
        att = reply["attachments"][0]
        media = self.manage(
            "GET",
            f"/xchat/users/{self.alice['user_id']}/conversations/{self.bot['user_id']}/media/{att['media_hash_key']}",
        )
        got = base64.b64decode(media["data"])
        self.note(
            f"bot -> alice (encrypted image {att['filename']} {att.get('width')}x{att.get('height')}, "
            f"media {att['media_hash_key']}): alice decrypted {len(got)} B, sha256 {hashlib.sha256(got).hexdigest()[:16]}..."
        )
        self.assertTrue(reply["verified"])
        self.assertEqual(got, IMAGINED)
        self.assertEqual((att.get("width"), att.get("height")), (32, 32))


if __name__ == "__main__":
    unittest.main()

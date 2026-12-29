"""Shared fixtures: a whole world (X Chat simulator, xAI stand-in, a 3D worker stand-in, the bot)."""

from __future__ import annotations

import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import pytest
import trimesh
from PIL import Image

from forge_bot.budget import Budget
from forge_bot.config import Settings
from forge_bot.conversation import Conversation
from forge_bot.pipeline import Pipeline, Workers
from forge_bot.render.turntable import Renderer
from forge_bot.safety import Safety
from forge_bot.store import Store
from forge_bot.three_d.base import make_backend
from forge_bot.xai import Xai
from forge_bot.xchat.api import XApi
from forge_bot.xchat.crypto import Crypto
from forge_bot.xchat.transport import Transport
from sim.peer import SimUser, make_identity
from sim.server import SimServer
from sim.threews_sim import ThreeWsSim
from sim.xai_sim import XaiSim

BOT = "1000000001"
ALICE = "2000000002"
BOB = "3000000003"
ADMIN = "9000000009"

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def colored_glb(faces_hint: int = 4) -> bytes:
    mesh = trimesh.creation.icosphere(subdivisions=faces_hint)
    mesh.apply_scale([0.6, 1.0, 0.6])
    mesh.visual.vertex_colors = (np.c_[(mesh.vertices + 1) * 110, np.full(len(mesh.vertices), 255)]).astype(np.uint8)
    return trimesh.Scene(mesh).export(file_type="glb")


def reference_jpeg() -> bytes:
    path = FIXTURES / "reference.jpg"
    if path.exists():
        return path.read_bytes()
    buf = io.BytesIO()
    Image.new("RGB", (512, 512), (180, 120, 90)).save(buf, "JPEG")
    return buf.getvalue()


class Fake3D:
    """Test-only stand-in for the TripoSR worker. Never used in production code paths."""

    def __init__(self) -> None:
        self.glb = colored_glb()
        self.calls = 0
        self.fail = 0
        self.status = 500
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a) -> None:
                return

            def do_GET(self) -> None:
                body = b'{"ok": true}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self) -> None:
                self.rfile.read(int(self.headers.get("Content-Length") or 0))
                outer.calls += 1
                if outer.fail > 0:
                    outer.fail -= 1
                    self.send_response(outer.status)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "model/gltf-binary")
                self.send_header("Content-Length", str(len(outer.glb)))
                self.send_header("X-Forge-Stats", json.dumps({"faces": 1280}))
                self.end_headers()
                self.wfile.write(outer.glb)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        host, port = self.httpd.server_address[:2]
        host = host.decode() if isinstance(host, bytes) else host
        return f"http://{host}:{port}"

    def stop(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


class World:
    def __init__(self, tmp: Path, **env_overrides: str) -> None:
        self.tmp = tmp
        self.sim = SimServer().start()
        self.sim.state.tokens["app-bearer"] = "app"
        bot = make_identity(self.sim, BOT, "forge3dbot", token="bot-token")
        self.xai_sim = XaiSim(reference_jpeg())
        self.fake3d = Fake3D()
        self.threews = ThreeWsSim(colored_glb())
        env = {
            "X_ACCESS_TOKEN": "bot-token",
            "X_BEARER_TOKEN": "app-bearer",
            "X_API_BASE": self.sim.url,
            "CHAT_BOT_USER_ID": BOT,
            "CHAT_PRIVATE_KEYS_B64": bot.blob_b64,
            "CHAT_SIGNING_KEY_VERSION": "1",
            "XAI_API_KEY": "test-xai-key",
            "XAI_API_BASE": self.xai_sim.url,
            "FORGE_3D_BACKEND": "local",
            "LOCAL3D_URL": self.fake3d.url,
            "THREEWS_API_KEY": self.threews.key,
            "THREEWS_API_BASE": self.threews.url,
            "DATA_DIR": str(tmp / "data"),
            "ADMIN_USER_ID": ADMIN,
            "DAILY_SPEND_CAP_USD": "5",
            "FOLLOWUP_WINDOW_MIN": "30",
            "FILES_IN_CHAT": "true",
        }
        env.update(env_overrides)
        self.settings = Settings.from_env(env)
        self.store = Store(self.settings.db_path)
        api = XApi(self.sim.url, "bot-token", "app-bearer")
        crypto = Crypto.from_blob(bot.blob_b64, BOT, "1")
        self.transport = Transport(api, crypto, self.store, BOT, self.settings.tmp_dir, sleep=lambda s: None)
        s = self.settings
        self.xai = Xai(s.xai_api_key, s.xai_api_base, vision_model=s.xai_vision_model, image_model=s.xai_image_model,
                       video_model=s.xai_video_model, price_vision=s.price_vision_call_usd, price_image=s.price_image_usd,
                       price_video_second=s.price_video_second_usd, sleep=lambda x: None)
        self.alerts: list[str] = []
        self.budget = Budget(self.store, s, alert=self.alerts.append)
        self.transport.meter = self.budget.meter_x
        self.backend = make_backend(s)
        if self.backend.name == "threews":
            self.backend.sleep = lambda _s: None  # type: ignore[attr-defined]
        self.conversation = Conversation(s, self.store, self.transport, Safety(self.xai), self.budget,
                                         examples=[(reference_jpeg(), "dog.jpg", 512, 512)],
                                         forget_remote=getattr(self.backend, "forget", None),
                                         posts=api)
        self.renderer = Renderer(width=240, height=426, fps=8, seconds=1.0, workers=1)
        self.pipeline = Pipeline(s, self.store, self.transport, self.xai, self.backend, self.renderer, self.budget)
        self.workers = Workers(self.store, self.pipeline, 1, self.pipeline.lease_s)
        self.users: dict[str, SimUser] = {}

    def user(self, user_id: str = ALICE, handle: str = "alice") -> SimUser:
        if user_id not in self.users:
            ident = make_identity(self.sim, user_id, handle)
            self.users[user_id] = SimUser(self.sim, ident, BOT, self.tmp)
        return self.users[user_id]

    def step(self, *, jobs: bool = True) -> None:
        """One synchronous pass: read inbound, handle it, run every ready job."""
        self.transport._next_sweep = 0
        self.transport.tick(sweep_every=0)
        for row in self.store.inbox_pending():
            self.conversation.handle(row)
            self.store.inbox_done(row["id"])
        if jobs:
            while self.workers.run_one():
                pass

    def stop(self) -> None:
        for u in self.users.values():
            u.store.close()
        self.store.close()
        self.sim.stop()
        self.xai_sim.stop()
        self.fake3d.stop()
        self.threews.stop()


@pytest.fixture()
def world(tmp_path):
    w = World(tmp_path)
    yield w
    w.stop()


@pytest.fixture()
def make_world(tmp_path):
    made: list[World] = []

    def factory(**env):
        w = World(tmp_path / f"w{len(made)}", **env)
        made.append(w)
        return w

    yield factory
    for w in made:
        w.stop()

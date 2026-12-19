"""scripts/provision_bot.py against the simulator: create the bot, register keys, chat with it."""

from __future__ import annotations

import os
import stat
import subprocess
import sys
from pathlib import Path

from forge_bot.config import load_dotenv
from forge_bot.store import Store
from forge_bot.xchat.api import XApi
from forge_bot.xchat.crypto import Crypto
from forge_bot.xchat.transport import Outbound, Transport
from sim.peer import SimUser, make_identity
from sim.server import SimServer

ROOT = Path(__file__).resolve().parent.parent


def run_provision(sim, env_file, handle="forge3dbot"):
    env = {**os.environ, "X_API_BASE": sim.url, "X_APP_BEARER": "app-bearer"}
    return subprocess.run([sys.executable, str(ROOT / "scripts" / "provision_bot.py"), "--handle", handle,
                           "--env-file", str(env_file)], env=env, capture_output=True, text=True, timeout=60)


def test_provision_then_chat(tmp_path):
    sim = SimServer().start()
    sim.state.tokens["app-bearer"] = "app"
    env_file = tmp_path / "cfg" / "bot.env"
    try:
        out = run_provision(sim, env_file)
        assert out.returncode == 0, out.stderr
        assert "xcbot_" not in out.stdout and "registered X Chat key version 1" in out.stdout
        assert stat.S_IMODE(os.stat(env_file).st_mode) == 0o600
        env: dict[str, str] = {}
        load_dotenv(env_file, env)
        assert env["X_ACCESS_TOKEN"].startswith("xcbot_") and env["CHAT_SIGNING_KEY_VERSION"] == "1"

        # Re-running keeps the key (no second registration) and rotates the token.
        again = run_provision(sim, env_file)
        assert again.returncode == 0 and "already has 1 X Chat key" in again.stdout
        env2: dict[str, str] = {}
        load_dotenv(env_file, env2)
        assert env2["X_ACCESS_TOKEN"] != env["X_ACCESS_TOKEN"] and env2["CHAT_PRIVATE_KEYS_B64"] == env["CHAT_PRIVATE_KEYS_B64"]

        bot_id = env2["CHAT_BOT_USER_ID"]
        api = XApi(sim.url, env2["X_ACCESS_TOKEN"])
        crypto = Crypto.from_blob(env2["CHAT_PRIVATE_KEYS_B64"], bot_id, "1")
        assert crypto.fingerprint() == env2["CHAT_FINGERPRINT"]
        store = Store(tmp_path / "bot.sqlite")
        transport = Transport(api, crypto, store, bot_id, tmp_path / "tmp", sleep=lambda s: None)
        alice = SimUser(sim, make_identity(sim, "2000000002", "alice"), bot_id, tmp_path)
        alice.send_text("hello bot")
        transport.sweep()
        row = store.inbox_pending()[0]
        assert row["payload"]["text"] == "hello bot"
        transport.send(row["conversation_id"], Outbound(text="hi alice"))
        assert alice.wait_for(lambda g: len(g) >= 1, timeout=10)[0].text == "hi alice"
    finally:
        sim.stop()

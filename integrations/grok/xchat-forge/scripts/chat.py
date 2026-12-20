"""Chat with the bot yourself, in the terminal, over the local X Chat simulator.

The real bot code runs against the simulator in sim/ (real chatxdk encryption on both ends). Type a
line and press Enter; the bot's replies are printed, and any image, video, GLB or STL it sends is
saved under --out. No X account and no keys are needed: by default xAI is the local stand-in
(sim/xai_sim.py: a FAKE safety check that allows ordinary photos, and a simulated bill) and the 3D
model is a test shape. --backend-url uses a real image-to-3D worker (docs/LIVE-TESTING.md), and
--live sends the xAI steps to the real API with XAI_API_KEY from the environment (it costs money).

    python scripts/chat.py
    you> a mug
    you> :tap clay
    you> print
    you> :photo eval/subjects/teapot.jpg can u make this 3d
    you> :quit

Lines starting with ":" are for this script; everything else (including /help) goes to the bot:
    :photo PATH [caption]   send a photo, with an optional caption
    :tap ID|N               tap a button on the bot's last message with buttons (by id, label or number)
    :burst N TEXT           send TEXT N times at once, the way a spammer would ({i} counts 1..N)
    :spend                  what the bot has recorded as spent today
    :quit                   stop (Ctrl-D works too)
"""

from __future__ import annotations

import argparse
import os
import shlex
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _buttons(r) -> list[dict]:
    req = (r.quick_reply or {}).get("request") or {}
    return list((req.get("options") or {}).get("options") or [])


class Chat:
    def __init__(self, args: argparse.Namespace) -> None:
        from tests.conftest import World

        env: dict[str, str] = {"RATE_LIMIT_PER_MIN": "8", "JOB_TIMEOUT_S": "1800"}
        for pair in args.env or []:
            key, _, value = pair.partition("=")
            env[key.strip()] = value
        self.live = args.live
        self.backend_url = args.backend_url
        if args.live:
            key = os.environ.get("XAI_API_KEY", "")
            if not key:
                raise SystemExit("--live needs XAI_API_KEY in the environment (see docs/LIVE-TESTING.md)")
            env.update({"XAI_API_KEY": key, "XAI_API_BASE": "https://api.x.ai",
                        "DAILY_SPEND_CAP_USD": str(args.budget)})
        if args.backend_url:
            env.update({"LOCAL3D_URL": args.backend_url, "LOCAL3D_TOKEN": os.environ.get("LOCAL3D_TOKEN", "")})
        self.tmp = tempfile.TemporaryDirectory(prefix="forge-chat-")
        self.world = World(Path(self.tmp.name), **env)
        if args.live:
            self.world.xai.sleep = time.sleep  # real video polling waits between polls
        if args.backend_url:
            from forge_bot.render.turntable import Renderer
            from forge_bot.three_d.local_http import LocalHttp

            self.world.pipeline.renderer = Renderer()  # the real 720x1280, 6 s turntable
            self.world.pipeline.backend = LocalHttp(args.backend_url, os.environ.get("LOCAL3D_TOKEN", ""), timeout=1800)
        self.out = Path(args.out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.user = self.world.user()
        self.last_buttons: list[dict] = []
        self.last_request = ""
        self.n = 0

    def banner(self) -> str:
        xai = "LIVE xAI (paid, capped by --budget)" if self.live else \
            "local stand-in (FAKE safety check, simulated bill, nothing charged)"
        model = f"the worker at {self.backend_url}" if self.backend_url else "a test shape (no 3D worker)"
        return (f"Chatting with the bot over the local X Chat simulator. xAI: {xai}. 3D: {model}.\n"
                f"Files go to {self.out}/. Type :help for commands, :quit to stop.")

    def show(self) -> None:
        for r in self.user.inbox():
            print(f"bot> {r.text}" if r.text else "bot>", flush=True)
            buttons = _buttons(r)
            if buttons:
                self.last_buttons = buttons
                self.last_request = str((((r.quick_reply or {}).get("request") or {}).get("options") or {}).get("id"))
                print("     buttons: " + "  ".join(f"[{i}] {b['label']} ({b['id']})" for i, b in enumerate(buttons, 1)),
                      flush=True)
            for m in r.media:
                self.n += 1
                name = f"{self.n:02d}_{m['kind']}_{m.get('filename') or 'file'}"
                (self.out / name).write_bytes(m["data"])
                print(f"     {m['kind']} saved: {self.out / name} ({len(m['data']):,} bytes)", flush=True)

    def run_bot(self) -> None:
        started = time.time()
        self.world.step()
        if time.time() - started > 5:
            print(f"     ({time.time() - started:.0f} s)", flush=True)
        self.show()

    def tap(self, which: str) -> None:
        if not self.last_buttons:
            print("     no buttons to tap", flush=True)
            return
        pick = None
        if which.isdigit() and 1 <= int(which) <= len(self.last_buttons):
            pick = self.last_buttons[int(which) - 1]
        for b in self.last_buttons:
            if which.lower() in (str(b["id"]).lower(), str(b["label"]).lower()):
                pick = b
        if pick is None:
            print("     no such button; try " + ", ".join(str(b["id"]) for b in self.last_buttons), flush=True)
            return
        self.user.send_text(str(pick["label"]), selection=(self.last_request, str(pick["id"])))
        self.run_bot()

    def handle(self, line: str) -> bool:
        line = line.strip()
        if not line:
            return True
        if not sys.stdin.isatty():
            print(f"you> {line}", flush=True)
        if line in (":quit", ":q", ":exit"):
            return False
        if line == ":help":
            print(__doc__.split("Lines starting", 1)[1].strip(), flush=True)
            return True
        if line == ":spend":
            for row in self.world.store.spend_breakdown():
                print(f"     {row['provider']} {row['item']}: {row['n']} = ${row['usd']:.4f}", flush=True)
            print(f"     total ${self.world.store.spent():.4f}"
                  + ("" if self.live else " (simulated: nothing was charged)"), flush=True)
            return True
        if line.startswith(":tap"):
            self.tap(line[4:].strip())
            return True
        if line.startswith(":photo"):
            parts = shlex.split(line[6:].strip())
            if not parts or not Path(parts[0]).is_file():
                print("     usage: :photo PATH [caption]", flush=True)
                return True
            photo = Path(parts[0]).read_bytes()
            if not self.live:
                self.world.xai_sim.reference_image = photo  # the stand-in's "Imagine" hands your photo back
            self.user.send_photo(photo, caption=" ".join(parts[1:]), filename=Path(parts[0]).name)
            self.run_bot()
            return True
        if line.startswith(":burst"):
            count, _, text = line[6:].strip().partition(" ")
            if not count.isdigit() or not text:
                print("     usage: :burst N TEXT", flush=True)
                return True
            for i in range(int(count)):
                self.user.send_text(text.replace("{i}", str(i + 1)))
            self.run_bot()
            return True
        if line.startswith(":"):
            print("     unknown command; :help lists them", flush=True)
            return True
        self.user.send_text(line)
        self.run_bot()
        return True

    def close(self) -> None:
        self.world.stop()
        self.tmp.cleanup()


def main() -> None:
    ap = argparse.ArgumentParser(description="Chat with the bot over the local X Chat simulator.")
    ap.add_argument("--out", default="chat-out", help="where the bot's images, videos, GLB and STL files are saved")
    ap.add_argument("--backend-url", default="", help="a real image-to-3D worker, e.g. http://127.0.0.1:8090 "
                    "(token from LOCAL3D_TOKEN)")
    ap.add_argument("--live", action="store_true", help="real xAI calls with XAI_API_KEY from the environment (paid)")
    ap.add_argument("--budget", type=float, default=0.5, help="with --live: the bot's daily spend cap in USD")
    ap.add_argument("--env", action="append", metavar="KEY=VALUE", help="override a bot setting (.env.example)")
    args = ap.parse_args()
    chat = Chat(args)
    print(chat.banner(), flush=True)
    try:
        while True:
            try:
                line = input("you> " if sys.stdin.isatty() else "")
            except EOFError:
                break
            if not chat.handle(line):
                break
    except KeyboardInterrupt:
        pass
    finally:
        chat.close()


if __name__ == "__main__":
    main()

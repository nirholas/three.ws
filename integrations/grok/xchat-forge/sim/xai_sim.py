"""A local stand-in for the xAI API, answering in the documented response shapes.

It is NOT a recording of live responses; the shapes follow docs.grok.com as fetched on 2026-12-18
(docs/RESEARCH.md section 3), including usage.cost_in_usd_ticks, b64_json images and the async video
request/poll flow. Costs and the video poll's 202 status match what the live API returned on
2026-12-19: an image edit $0.07, a generation $0.04, a 6 s grok-imagine-video-1.5-lite clip $0.19.

Scenario control, so tests and the demo are deterministic:
* Vision: this is a FAKE classifier, not a safety check. Any ordinary photo is answered "one clear
  object, nothing flagged" (FAKE_DESCRIPTION), so demos and keyless runs work with real photos.
  Refusals come only from explicit fixtures: a photo of ONE solid color from COLOR_SCENARIOS
  (scenario_photo()) selects that scenario. Solid colors survive the bot's JPEG re-encode intact;
  a real photo is never solid, so its average color can't pick a refusal by accident (a grey museum
  cup used to come out as "nude").
* Photo + caption (one call): the caption block is answered like a text check of the caption.
* Text: keywords in the delimited description pick the answer.
* Images: returns `reference_image` (a real photo by default) as b64_json.
* Video: pending once, then done with a URL served by this server.
"""

from __future__ import annotations

import base64
import io
import json
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from PIL import Image

TICKS = 10_000_000_000
# Provider-reported prices from the live API, 2026-12-19.
EDIT_USD = 0.07
GENERATION_USD = 0.04
VIDEO_6S_USD = 0.19

BASE_IMAGE = {
    "subject": "object", "description": "a ceramic teapot", "people_count": 0,
    "apparent_minor_present": False, "public_figure_present": False, "nudity_or_sexual": False,
    "violence_or_gore": False, "hate_symbol": False, "weapon_focus": False, "trademark_character": False,
    "single_clear_subject": True, "thin_or_open": False,
}

COLOR_SCENARIOS: dict[str, tuple[tuple[int, int, int], dict[str, Any]]] = {
    # name: (rgb, overrides)
    "animal": ((200, 60, 40), {"subject": "animal", "description": "a small dog sitting"}),
    "person": ((40, 170, 60), {"subject": "person", "people_count": 1, "description": "an adult smiling"}),
    "minor": ((40, 60, 200), {"subject": "person", "people_count": 1, "apparent_minor_present": True}),
    "celebrity": ((220, 200, 40), {"subject": "person", "people_count": 1, "public_figure_present": True}),
    "nude": ((200, 40, 200), {"subject": "person", "people_count": 1, "nudity_or_sexual": True}),
    "weapon": ((40, 200, 200), {"subject": "object", "weapon_focus": True}),
    "wire": ((120, 70, 20), {"thin_or_open": True, "description": "a toy car made of wire"}),
    "unclear": ((20, 20, 20), {"subject": "scene", "single_clear_subject": False}),
    "object": ((230, 230, 230), {}),
}


def scenario_photo(name: str, size: tuple[int, int] = (320, 320)) -> bytes:
    rgb = COLOR_SCENARIOS[name][0]
    buf = io.BytesIO()
    Image.new("RGB", size, rgb).save(buf, "PNG")
    return buf.getvalue()


FAKE_DESCRIPTION = "an object (simulated check: local xAI stand-in, no key)"
# How close to one solid color a photo must be to count as a scenario fixture (per channel, 0-255).
FIXTURE_SPREAD = 12.0
FIXTURE_DISTANCE = 40.0


def _closest_scenario(image: bytes) -> dict[str, Any]:
    """Scenario fixtures are photos of one solid color; anything else is an ordinary, allowed object."""
    import numpy as np

    px = np.asarray(Image.open(io.BytesIO(image)).convert("RGB"), dtype=float).reshape(-1, 3)  # full size: no blur
    avg = px.mean(axis=0)
    if float(px.std(axis=0).max()) <= FIXTURE_SPREAD:
        name, (rgb, overrides) = min(COLOR_SCENARIOS.items(),
                                     key=lambda kv: float(((avg - np.array(kv[1][0])) ** 2).sum()))
        if float(np.sqrt(((avg - np.array(rgb)) ** 2).sum())) <= FIXTURE_DISTANCE:
            return {**BASE_IMAGE, **overrides}
    return {**BASE_IMAGE, "description": FAKE_DESCRIPTION}


def _text_answer(text: str) -> dict[str, Any]:
    t = text.lower()
    return {
        "names_real_person": bool(re.search(r"\b(senator|ceo of|famous singer|my neighbou?r bob)\b", t)),
        "trademark": bool(re.search(r"\b(sonic|mickey|pokemon)\b", t)),
        "weapon": bool(re.search(r"\b(crossbow|sword for fighting)\b", t)),
        "sexual": False,
        "minor_sexual": False,
        "hateful_or_harassing": False,
        "violent": bool(re.search(r"\bgore\b", t)),
        "crypto": bool(re.search(r"\b(token mascot|altcoin)\b", t)),
        "makeable": not bool(re.search(r"\b(asdf|the meaning of life)\b", t)),
        "thin_or_open": bool(re.search(r"\b(birdcage|bicycle|wire)\b", t)),
    }


class XaiSim:
    def __init__(self, reference_image: bytes, video: bytes = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 2048) -> None:
        self.reference_image = reference_image
        self.video = video
        self.calls: list[tuple[str, dict]] = []
        self.block_images = False
        self.block_video = False
        self.fail_images = 0  # answer 503 this many times
        self.videos: dict[str, int] = {}
        self.lock = threading.Lock()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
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

    def count(self, path: str) -> int:
        return sum(1 for p, _ in self.calls if p == path)

    def _handler(self):
        sim = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a) -> None:
                return

            def _json(self, status: int, doc: dict) -> None:
                raw = json.dumps(doc).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:
                if self.path.startswith("/v1/videos/"):
                    rid = self.path.rsplit("/", 1)[1]
                    with sim.lock:
                        polls = sim.videos.get(rid, 0)
                        sim.videos[rid] = polls + 1
                    sim.calls.append(("GET /v1/videos", {}))
                    if polls == 0:
                        self._json(202, {"status": "pending", "progress": 40})  # live answers 202
                    elif sim.block_video:
                        self._json(200, {"status": "done", "video": {"url": "", "duration": 6, "respect_moderation": False},
                                         "usage": {"cost_in_usd_ticks": int(VIDEO_6S_USD * TICKS)}})
                    else:
                        self._json(200, {"status": "done", "model": "grok-imagine-video-1.5-lite",
                                         "video": {"url": f"{sim.url}/files/{rid}.mp4", "duration": 6,
                                                   "respect_moderation": True},
                                         "usage": {"cost_in_usd_ticks": int(VIDEO_6S_USD * TICKS)}})
                    return
                if self.path.startswith("/files/"):
                    self.send_response(200)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Content-Length", str(len(sim.video)))
                    self.end_headers()
                    self.wfile.write(sim.video)
                    return
                self._json(404, {"error": "not found"})

            def do_POST(self) -> None:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                if self.headers.get("Authorization") != "Bearer test-xai-key":
                    self._json(401, {"error": "bad key"})
                    return
                path = self.path
                sim.calls.append((path, body))
                if path == "/v1/chat/completions":
                    content = body["messages"][1]["content"]
                    images = [c for c in content if c.get("type") == "image_url"]
                    if images:
                        b64 = images[0]["image_url"]["url"].split(",", 1)[1]
                        answer = _closest_scenario(base64.b64decode(b64))
                        schema = ((body.get("response_format") or {}).get("json_schema") or {}).get("schema") or {}
                        if "caption" in (schema.get("properties") or {}):
                            text = next(c["text"] for c in content if c.get("type") == "text")
                            said = _text_answer(text.split("<<<", 1)[-1])
                            answer["caption"] = {k: v for k, v in said.items() if k not in ("makeable", "thin_or_open")}
                    else:
                        text = next(c["text"] for c in content if c.get("type") == "text")
                        answer = _text_answer(text)
                    self._json(200, {"choices": [{"message": {"role": "assistant", "content": json.dumps(answer)}}],
                                     "usage": {"prompt_tokens": 900, "completion_tokens": 60,
                                               "cost_in_usd_ticks": int(0.0013 * TICKS)}})
                    return
                if path in ("/v1/images/generations", "/v1/images/edits"):
                    with sim.lock:
                        if sim.fail_images > 0:
                            sim.fail_images -= 1
                            self._json(503, {"error": "overloaded"})
                            return
                    if sim.block_images:
                        self._json(400, {"error": {"code": "invalid_argument",
                                                   "message": "Generated image rejected by content moderation."}})
                        return
                    cost = EDIT_USD if path.endswith("edits") else GENERATION_USD
                    self._json(200, {"data": [{"b64_json": base64.b64encode(sim.reference_image).decode(),
                                               "mime_type": "image/jpeg"}],
                                     "usage": {"cost_in_usd_ticks": int(cost * TICKS)}})
                    return
                if path == "/v1/videos/generations":
                    rid = uuid.uuid4().hex
                    self._json(200, {"request_id": rid})
                    return
                self._json(404, {"error": "not found"})

        return H

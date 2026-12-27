"""
SDXL inpainting on a Hugging Face ZeroGPU Space, for the CPU region worker
(region_app.py).

The Space diffusers/stable-diffusion-xl-inpainting runs the same checkpoint the
GPU worker loads (diffusers/stable-diffusion-xl-1.0-inpainting-0.1) behind a
Gradio app any Hugging Face account may call within its daily ZeroGPU quota.
Its one endpoint, /predict, takes an image-editor value: a background image and
paint layers, where the mask is the first layer's alpha channel. It returns an
image slider of (input, output).

The Gradio queue protocol, the one gradio_client speaks:
    GET  /config                                -> api_prefix, dependencies (api_name -> fn_index)
    POST {prefix}/upload                        multipart files -> ["/tmp/gradio/.../x.png"]
    POST {prefix}/queue/join  {data, fn_index, session_hash} -> {event_id}
    GET  {prefix}/queue/data?session_hash=...   -> SSE: ... process_completed {success, output}
Not the shorter /call/predict route: it reports every failure as a bare null,
so a spent ZeroGPU quota could not be told from a crash (measured 2026-12-27).

Plain httpx rather than gradio_client: three requests do not need a client
library whose upgrades move under the worker.
"""

from __future__ import annotations

import io
import json
import re
import uuid
from typing import Optional

import httpx
from PIL import Image

DEFAULT_SPACE = "diffusers/stable-diffusion-xl-inpainting"
PREFIX = "/gradio_api"
QUOTA_TEXT = re.compile(r"quota|runs limit|exceeded your gpu", re.I)
RESET_TEXT = re.compile(r"try again in (?:(\d+) days?,? )?(\d+):(\d{2}):(\d{2})", re.I)


class SpaceError(RuntimeError):
    def __init__(self, message: str, quota: bool = False, reset_seconds: Optional[int] = None):
        super().__init__(message)
        self.quota = quota
        self.reset_seconds = reset_seconds


def reset_seconds(text: str) -> Optional[int]:
    m = RESET_TEXT.search(text or "")
    if not m:
        return None
    s = int(m.group(1) or 0) * 86400 + int(m.group(2)) * 3600 + int(m.group(3)) * 60 + int(m.group(4))
    return s or None


def space_url(slug: str) -> str:
    return "https://" + re.sub(r"[^a-z0-9]+", "-", slug.lower()) + ".hf.space"


def _png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def mask_layer(mask: Image.Image) -> Image.Image:
    """The editor layer the Space reads its mask from: white, alpha = mask."""
    layer = Image.new("RGBA", mask.size, (255, 255, 255, 0))
    layer.putalpha(mask.convert("L"))
    return layer


def _file_nodes(value) -> list[dict]:
    """Every FileData in an output value, in order."""
    out: list[dict] = []
    if isinstance(value, dict):
        if isinstance(value.get("path"), str) or isinstance(value.get("url"), str):
            out.append(value)
        else:
            for v in value.values():
                out.extend(_file_nodes(v))
    elif isinstance(value, (list, tuple)):
        for v in value:
            out.extend(_file_nodes(v))
    return out


def read_queue(lines, event_id: str) -> tuple[list, Optional[str]]:
    """Read the queue stream until `event_id` completes: (output data, error or None).
    /predict is not a generator, so only the final message's data matters."""
    for line in lines:
        line = line.rstrip("\r")
        if not line.startswith("data:"):
            continue
        try:
            msg = json.loads(line[5:])
        except ValueError:
            continue
        if not isinstance(msg, dict):
            continue
        if msg.get("msg") == "close_stream":
            return [], "the Space closed the stream"
        if msg.get("event_id") not in (None, event_id):
            continue
        if msg.get("message") == "Server stopped unexpectedly.":
            return [], msg["message"]
        if msg.get("msg") == "process_completed":
            output = msg.get("output") or {}
            if msg.get("success") is False or output.get("error") is not None:
                err = output.get("error")
                return [], str(err) if err else "the Space reported an error without detail"
            data = output.get("data")
            return (data if isinstance(data, list) else []), None
    return [], "the Space closed the stream without a result"


class InpaintSpace:
    def __init__(self, space: str = DEFAULT_SPACE, token: Optional[str] = None, timeout_s: float = 300.0,
                 client: Optional[httpx.Client] = None):
        self.space = space
        self.base = space_url(space)
        self.token = token
        self.timeout_s = timeout_s
        self.client = client or httpx.Client(timeout=httpx.Timeout(timeout_s, connect=30.0), follow_redirects=True)
        self._prefix: Optional[str] = None
        self._fn_index: Optional[int] = None

    def _headers(self) -> dict:
        return {"authorization": f"Bearer {self.token}"} if self.token else {}

    def _fail(self, message: str, text: str = "", status: int = 0) -> SpaceError:
        quota = status in (402, 429) or bool(QUOTA_TEXT.search(text or ""))
        return SpaceError(message, quota=quota, reset_seconds=reset_seconds(text))

    def _config(self, api: str = "predict") -> tuple[str, int]:
        if self._prefix is None:
            r = self.client.get(f"{self.base}/config", headers=self._headers())
            if r.status_code != 200:
                raise SpaceError(f"the Space's config answered {r.status_code}")
            cfg = r.json()
            self._prefix = str(cfg.get("api_prefix") or "").rstrip("/")
            for i, dep in enumerate(cfg.get("dependencies") or []):
                if dep.get("api_name") in (api, "/" + api):
                    self._fn_index = dep["id"] if isinstance(dep.get("id"), int) else i
                    break
            if self._fn_index is None:
                raise SpaceError(f'the Space has no "{api}" endpoint (it may have been changed)')
        return self._prefix, self._fn_index

    def upload(self, data: bytes, name: str) -> dict:
        prefix, _ = self._config()
        r = self.client.post(f"{self.base}{prefix}/upload", headers=self._headers(),
                             files={"files": (name, data, "image/png")})
        if r.status_code != 200:
            raise self._fail(f"the Space refused the upload ({r.status_code})", r.text, r.status_code)
        paths = r.json()
        if not isinstance(paths, list) or not paths or not isinstance(paths[0], str):
            raise SpaceError("the Space returned no path for the upload")
        return {"path": paths[0], "orig_name": name, "meta": {"_type": "gradio.FileData"}}

    def inpaint(self, image: Image.Image, mask: Image.Image, prompt: str, negative_prompt: str,
                strength: float, steps: int = 40, guidance: float = 7.5) -> Image.Image:
        """Inpaint `image` where `mask` is white. Both at the size the model runs at."""
        background = self.upload(_png(image.convert("RGB")), "atlas.png")
        layer = self.upload(_png(mask_layer(mask)), "mask.png")
        editor = {"background": background, "layers": [layer], "composite": None, "id": None}
        data = [editor, prompt or "", negative_prompt or "", float(guidance), float(steps),
                float(min(0.99, max(0.2, strength))), "EulerDiscreteScheduler"]
        prefix, fn_index = self._config()
        session = uuid.uuid4().hex[:11]
        body = {"data": data, "fn_index": fn_index, "session_hash": session, "event_data": None, "trigger_id": None}
        r = self.client.post(f"{self.base}{prefix}/queue/join", headers={**self._headers(), "content-type": "application/json"},
                             content=json.dumps(body))
        if r.status_code != 200:
            raise self._fail(f"the Space refused the job ({r.status_code}): {r.text[:200]}", r.text, r.status_code)
        event_id = (r.json() or {}).get("event_id")
        if not event_id:
            raise SpaceError("the Space returned no event id")
        with self.client.stream("GET", f"{self.base}{prefix}/queue/data", params={"session_hash": session},
                                headers={**self._headers(), "accept": "text/event-stream"}) as stream:
            if stream.status_code != 200:
                raise SpaceError(f"the Space's result stream answered {stream.status_code}")
            output, error = read_queue(stream.iter_lines(), event_id)
        if error:
            raise self._fail(f"the Space failed: {error[:300]}", error)
        nodes = _file_nodes(output)
        if not nodes:
            raise SpaceError("the Space finished without an image")
        # The slider is (input, output): the last image is the painted one.
        return Image.open(io.BytesIO(self.download(nodes[-1]))).convert("RGB")

    def download(self, node: dict) -> bytes:
        candidates = []
        path = node.get("path")
        if isinstance(path, str):
            if path.startswith("https://"):
                candidates.append(path)
            else:
                candidates.append(f"{self.base}{self._prefix or PREFIX}/file={path}")
        if isinstance(node.get("url"), str) and node["url"].startswith("https://"):
            candidates.append(node["url"])
        last = "no address"
        for url in candidates:
            r = self.client.get(url, headers=self._headers())
            if r.status_code == 200 and r.content:
                if len(r.content) > 64 * 1024 * 1024:
                    raise SpaceError("the Space's image is over 64 MiB")
                return r.content
            last = str(r.status_code)
        raise SpaceError(f"could not download the Space's image ({last})")


def inpaint_with_fallback(image, mask, prompt, negative_prompt, strength, *, space: str, token: Optional[str],
                          steps: int = 40, make=InpaintSpace) -> Image.Image:
    """Inpaint on the account's quota; if that is spent, once more on this
    server's own anonymous quota. A SpaceError with quota=True means both are."""
    try:
        return make(space=space, token=token).inpaint(image, mask, prompt, negative_prompt, strength, steps)
    except SpaceError as exc:
        if not (exc.quota and token):
            raise
    return make(space=space, token=None).inpaint(image, mask, prompt, negative_prompt, strength, steps)

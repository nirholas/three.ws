"""SDXL inpainting on a Hugging Face Space, for a machine without a GPU.

The Space diffusers/stable-diffusion-xl-inpainting runs the same checkpoint as
sdxl_engine.py behind a Gradio app. Its endpoint, "predict", takes an
image-editor value: a background image and paint layers, where the mask is the
first layer's alpha channel. It returns an image slider of (input, output).

The Gradio queue protocol, the one gradio_client speaks:
    GET  /config                                -> api_prefix, dependencies (api_name -> fn_index)
    POST {prefix}/upload                        multipart files -> ["/tmp/gradio/.../x.png"]
    POST {prefix}/queue/join  {data, fn_index, session_hash} -> {event_id}
    GET  {prefix}/queue/data?session_hash=...   -> SSE: ... process_completed {success, output}
Not the shorter /call/predict route, which reports every failure as a bare null.

The Space is someone else's server. The token only ever goes to its own
address, redirects are not followed, and every answer has a size limit.
"""

from __future__ import annotations

import io
import json
import re
import time
import uuid
from typing import Iterable, Iterator, Optional

import httpx
from PIL import Image

from inputs import InputError, open_image

DEFAULT_SPACE = "diffusers/stable-diffusion-xl-inpainting"
MAX_ANSWER_BYTES = 4 * 1024 * 1024
MAX_IMAGE_BYTES = 64 * 1024 * 1024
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


def _lines(chunks: Iterable[bytes]) -> Iterator[str]:
    rest = b""
    for chunk in chunks:
        *lines, rest = (rest + chunk).split(b"\n")
        for line in lines:
            yield line.decode("utf-8", "replace")
    if rest:
        yield rest.decode("utf-8", "replace")


class InpaintSpace:
    """One inpaint. Everything together must end within timeout_s."""

    def __init__(self, client: httpx.Client, space: str, token: Optional[str], timeout_s: float):
        self.client = client
        self.base = space_url(space)
        self.headers = {"authorization": f"Bearer {token}"} if token else {}
        self.timeout_s = timeout_s
        self.deadline = time.monotonic() + timeout_s

    def _read(self, response: httpx.Response, limit: int) -> Iterator[bytes]:
        total = 0
        for chunk in response.iter_bytes():  # as they arrive: a chunk size would hold events back
            if time.monotonic() > self.deadline:
                raise SpaceError(f"the Space took longer than {self.timeout_s:g} s")
            total += len(chunk)
            if total > limit:
                raise SpaceError(f"the Space's answer is over {limit} bytes")
            yield chunk

    def _send(self, method: str, path: str, limit: int = MAX_ANSWER_BYTES, **kwargs) -> bytes:
        with self.client.stream(method, self.base + path, headers=self.headers, **kwargs) as response:
            body = b"".join(self._read(response, limit))
        if response.status_code != 200:
            text = body[:2000].decode("utf-8", "replace")
            raise self._fail(f"the Space answered {response.status_code}: {text[:200]}", text, response.status_code)
        return body

    def _send_json(self, method: str, path: str, **kwargs):
        try:
            return json.loads(self._send(method, path, **kwargs))
        except ValueError as exc:
            raise SpaceError("the Space's answer is not JSON") from exc

    @staticmethod
    def _fail(message: str, text: str, status: int = 0) -> SpaceError:
        quota = status in (402, 429) or bool(QUOTA_TEXT.search(text))
        return SpaceError(message, quota=quota, reset_seconds=reset_seconds(text))

    def _config(self) -> tuple[str, int]:
        config = self._send_json("GET", "/config")
        prefix = str(config.get("api_prefix") or "").rstrip("/")
        # It is put right after the host name, where "@other.host" would lead away.
        if not re.fullmatch(r"(/[A-Za-z0-9_-]+)*", prefix):
            raise SpaceError("the Space's api_prefix is not a path")
        for i, dependency in enumerate(config.get("dependencies") or []):
            if dependency.get("api_name") in ("predict", "/predict"):
                return prefix, dependency["id"] if isinstance(dependency.get("id"), int) else i
        raise SpaceError('the Space has no "predict" endpoint')

    def _upload(self, prefix: str, data: bytes, name: str) -> dict:
        paths = self._send_json("POST", f"{prefix}/upload", files={"files": (name, data, "image/png")})
        if not isinstance(paths, list) or not paths or not isinstance(paths[0], str):
            raise SpaceError("the Space returned no path for the upload")
        return {"path": paths[0], "orig_name": name, "meta": {"_type": "gradio.FileData"}}

    def _download(self, prefix: str, node: dict) -> bytes:
        for address in (node.get("path"), node.get("url")):
            if not isinstance(address, str):
                continue
            if "://" not in address:
                return self._send("GET", f"{prefix}/file={address}", MAX_IMAGE_BYTES)
            if address.startswith(self.base + "/"):
                return self._send("GET", address[len(self.base):], MAX_IMAGE_BYTES)
        raise SpaceError("the Space's image is on another server")

    def inpaint(self, image: Image.Image, mask: Image.Image, prompt: str, negative_prompt: str,
                strength: float, steps: int, guidance: float = 7.5) -> Image.Image:
        prefix, fn_index = self._config()
        background = self._upload(prefix, _png(image.convert("RGB")), "atlas.png")
        layer = self._upload(prefix, _png(mask_layer(mask)), "mask.png")
        editor = {"background": background, "layers": [layer], "composite": None, "id": None}
        data = [editor, prompt, negative_prompt, float(guidance), float(steps),
                float(min(0.99, strength)), "EulerDiscreteScheduler"]
        session = uuid.uuid4().hex[:11]
        joined = self._send_json("POST", f"{prefix}/queue/join", json={
            "data": data, "fn_index": fn_index, "session_hash": session, "event_data": None, "trigger_id": None})
        event_id = joined.get("event_id") if isinstance(joined, dict) else None
        if not event_id:
            raise SpaceError("the Space returned no event id")
        with self.client.stream("GET", f"{self.base}{prefix}/queue/data", params={"session_hash": session},
                                headers={**self.headers, "accept": "text/event-stream"}) as stream:
            if stream.status_code != 200:
                raise SpaceError(f"the Space's result stream answered {stream.status_code}")
            output, error = read_queue(_lines(self._read(stream, MAX_ANSWER_BYTES)), event_id)
        if error:
            raise self._fail(f"the Space failed: {error[:300]}", error)
        nodes = _file_nodes(output)
        if not nodes:
            raise SpaceError("the Space finished without an image")
        try:
            # The slider is (input, output): the last image is the painted one.
            return open_image(self._download(prefix, nodes[-1])).convert("RGB")
        except InputError as exc:
            raise SpaceError(f"the Space's result: {exc}") from exc


def inpaint(image: Image.Image, mask: Image.Image, prompt: str, negative_prompt: str, strength: float, *,
            space: str = DEFAULT_SPACE, token: Optional[str] = None, steps: int = 30, timeout_s: float = 300.0,
            transport: Optional[httpx.BaseTransport] = None) -> Image.Image:
    """Inpaint `image` where `mask` is white. Both at the size the model runs at."""
    # A waiting Space sends a heartbeat every few seconds.
    with httpx.Client(timeout=60.0, follow_redirects=False, transport=transport) as client:
        try:
            return InpaintSpace(client, space, token, timeout_s).inpaint(
                image, mask, prompt, negative_prompt, strength, steps)
        except httpx.HTTPError as exc:
            raise SpaceError(f"could not reach the Space: {type(exc).__name__}") from exc
        except (AttributeError, KeyError, TypeError) as exc:
            raise SpaceError("the Space's answer has an unexpected form") from exc

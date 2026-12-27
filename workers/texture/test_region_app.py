"""
Tests for the CPU Magic Brush worker (region_app.py) and its Space client
(space_inpaint.py). No GPU, no network: the GLB is built here, the Space is an
httpx MockTransport that speaks the Gradio protocol.

    API_KEY=test FILES_DIR=/tmp/x PUBLIC_FILES_BASE=https://t.example/files python3 test_region_app.py
"""

from __future__ import annotations

import base64
import io
import json
import os
import struct
import sys
import tempfile

os.environ.setdefault("API_KEY", "test-key")
_files = tempfile.mkdtemp()
os.environ.setdefault("FILES_DIR", _files)
os.environ.setdefault("PUBLIC_FILES_BASE", "https://texture.example/files")
os.environ.pop("GCS_BUCKET", None)

import httpx  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import glb_region  # noqa: E402
import region_app  # noqa: E402
import inpaint_space  # noqa: E402

PASS = 0


def check(name, cond, detail=""):
    global PASS
    if not cond:
        print(f"FAIL {name} {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok   {name}")


def png(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def textured_quad_glb(color=(0, 0, 255)) -> bytes:
    """One quad with UVs and a 64x64 base colour texture, as a real GLB."""
    binbuf = bytearray()
    views, accessors = [], []

    def view(data):
        while len(binbuf) % 4:
            binbuf.append(0)
        views.append({"buffer": 0, "byteOffset": len(binbuf), "byteLength": len(data)})
        binbuf.extend(data)
        return len(views) - 1

    def acc(arr, kind, comp):
        a = {"bufferView": view(arr.tobytes()), "componentType": comp, "count": int(arr.shape[0]), "type": kind}
        if kind == "VEC3":
            a["min"], a["max"] = arr.min(axis=0).tolist(), arr.max(axis=0).tolist()
        accessors.append(a)
        return len(accessors) - 1

    pos = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], dtype=np.float32)
    uv = np.array([[0, 0], [1, 0], [0, 1], [1, 1]], dtype=np.float32)
    idx = np.array([0, 1, 2, 1, 3, 2], dtype=np.uint16)
    p, t, i = acc(pos, "VEC3", 5126), acc(uv, "VEC2", 5126), acc(idx, "SCALAR", 5123)
    image_view = view(png(Image.new("RGB", (64, 64), color)))
    gltf = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "quad"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": p, "TEXCOORD_0": t}, "indices": i, "material": 0}]}],
        "materials": [{"name": "paint", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
        "textures": [{"source": 0}], "images": [{"bufferView": image_view, "mimeType": "image/png"}],
        "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": 0}],
    }
    while len(binbuf) % 4:
        binbuf.append(0)
    gltf["buffers"][0]["byteLength"] = len(binbuf)
    js = json.dumps(gltf).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(binbuf)
    return (struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js
            + struct.pack("<II", len(binbuf), 0x004E4942) + bytes(binbuf))


def atlas_of(glb: bytes) -> np.ndarray:
    gltf, binchunk = glb_region.read_glb(glb)
    v = gltf["bufferViews"][gltf["images"][0]["bufferView"]]
    start = v.get("byteOffset", 0)
    return np.asarray(Image.open(io.BytesIO(binchunk[start:start + v["byteLength"]])).convert("RGB"))


# Left half of the UV square painted: the mask the editor would send.
mask_img = Image.new("L", (256, 256), 0)
mask_img.paste(255, (0, 0, 128, 256))
MASK_B64 = base64.b64encode(png(mask_img)).decode()
SOURCE = textured_quad_glb()

# ── the edit itself, with the Space call stubbed ─────────────────────────────
region_app.fetch_remote_bytes = lambda url, timeout=60, max_bytes=0: SOURCE
seen = {}


def red_inpaint(image, mask, prompt, negative_prompt, strength, steps=30):
    seen.update(size=image.size, mask=mask.size, prompt=prompt, strength=strength)
    return Image.new("RGB", image.size, (255, 0, 0))


body = region_app.RegionTextureRequest(mesh="https://cdn.example/m.glb", prompt="red paint", mask_b64=MASK_B64, texture_size=512, feather=4, color="#ff0000")
out = region_app.run_region_edit(body, inpaint=red_inpaint)
check("the Space sees the SDXL-native 1024 square", seen["size"] == (1024, 1024) and seen["mask"] == (1024, 1024), str(seen))
check("the colour joins the prompt", seen["prompt"] == "red paint, predominantly #ff0000 colour", seen["prompt"])
atlas = atlas_of(out)
h, w, _ = atlas.shape
left = atlas[:, : w // 4].reshape(-1, 3).mean(axis=0)
right = atlas[:, 3 * w // 4:].reshape(-1, 3).mean(axis=0)
check("the painted half turned red", left[0] > 200 and left[2] < 60, str(left))
check("the other half is untouched blue", right[2] > 200 and right[0] < 20, str(right))
gin, _ = glb_region.read_glb(SOURCE)
gout, _ = glb_region.read_glb(out)
check("nodes, meshes and accessors are unchanged", gin["nodes"] == gout["nodes"] and gin["meshes"] == gout["meshes"] and len(gin["accessors"]) == len(gout["accessors"]))

try:
    region_app.run_region_edit(region_app.RegionTextureRequest(mesh="https://cdn.example/m.glb", prompt="", mask_b64=MASK_B64), inpaint=red_inpaint)
    check("a request with neither prompt nor colour is refused", False)
except ValueError:
    check("a request with neither prompt nor colour is refused", True)


# ── the Space client against a mock Gradio queue ─────────────────────────────
def gradio(quota_for=frozenset(), calls=None):
    """A fake Space speaking Gradio's queue protocol, the way the real one
    answers: a spent quota arrives as a failed process_completed."""
    calls = calls if calls is not None else []

    def handler(request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("authorization")
        path = request.url.path
        calls.append((request.method, path, auth))
        if path == "/config":
            return httpx.Response(200, json={"api_prefix": "/gradio_api", "dependencies": [{"id": 3, "api_name": "predict"}]})
        if path == "/gradio_api/upload":
            name = "layer.png" if b"mask.png" in request.content else "background.png"
            return httpx.Response(200, json=[f"/tmp/gradio/x/{name}"])
        if path == "/gradio_api/queue/join":
            body = json.loads(request.content)
            assert body["fn_index"] == 3 and len(body["data"]) == 7 and body["data"][6] == "EulerDiscreteScheduler", body
            return httpx.Response(200, json={"event_id": "e1"})
        if path == "/gradio_api/queue/data":
            if auth in quota_for:
                done = {"msg": "process_completed", "event_id": "e1", "success": False,
                        "output": {"error": "You have exceeded your ZeroGPU quota (60s requested vs. 0s left). Try again in 0:12:00."}}
            else:
                done = {"msg": "process_completed", "event_id": "e1", "success": True,
                        "output": {"data": [[{"path": "/tmp/gradio/x/background.png"}, {"path": "/tmp/gradio/c/result.webp"}]]}}
            return httpx.Response(200, text=f"data: {json.dumps({'msg': 'estimation', 'event_id': 'e1'})}\n\ndata: {json.dumps(done)}\n\n")
        if "/file=" in path:
            return httpx.Response(200, content=png(Image.new("RGB", (1024, 1024), (0, 255, 0))))
        return httpx.Response(404)

    return httpx.MockTransport(handler), calls


def maker(transport):
    return lambda space, token: inpaint_space.InpaintSpace(space=space, token=token, client=httpx.Client(transport=transport))


img = Image.new("RGB", (1024, 1024), (10, 10, 10))
msk = Image.new("L", (1024, 1024), 255)
transport, calls = gradio()
res = inpaint_space.inpaint_with_fallback(img, msk, "p", "n", 0.85, space="diffusers/stable-diffusion-xl-inpainting", token="hf_x", make=maker(transport))
check("the Space's inpainted image comes back", res.size == (1024, 1024) and res.getpixel((5, 5)) == (0, 255, 0))
check("the account token is used first", [c[2] for c in calls if c[1] == "/gradio_api/queue/join"] == ["Bearer hf_x"])

transport, calls = gradio(quota_for=frozenset({"Bearer hf_x"}))
res = inpaint_space.inpaint_with_fallback(img, msk, "p", "n", 0.85, space="s/s", token="hf_x", make=maker(transport))
check("a spent account quota retries anonymously", [c[2] for c in calls if c[1] == "/gradio_api/queue/join"] == ["Bearer hf_x", None])

transport, _ = gradio(quota_for=frozenset({"Bearer hf_x", None}))
try:
    inpaint_space.inpaint_with_fallback(img, msk, "p", "n", 0.85, space="s/s", token="hf_x", make=maker(transport))
    check("both quotas spent raises a quota SpaceError", False)
except inpaint_space.SpaceError as exc:
    check("both quotas spent raises a quota SpaceError with the reset time", exc.quota and exc.reset_seconds == 720, str(exc.reset_seconds))

# ── the HTTP surface ─────────────────────────────────────────────────────────
from fastapi.testclient import TestClient  # noqa: E402

with TestClient(region_app.app) as client:
    AUTH = {"authorization": "Bearer test-key"}
    check("a wrong key is refused", client.post("/retexture_region", json={"mesh": "https://x/m.glb", "prompt": "a", "mask_b64": MASK_B64}, headers={"authorization": "Bearer no"}).status_code == 401)
    check("a request without a mask is a 400", client.post("/retexture_region", json={"mesh": "https://x/m.glb", "prompt": "a"}, headers=AUTH).status_code == 400)
    check("the full retexture is the GPU worker's (501)", client.post("/texture", json={}, headers=AUTH).status_code == 501)
    check("health names the Space", client.get("/health").json()["inpaint"] == "space")
    check("an unknown task is a 404", client.get("/tasks/00000000-0000-4000-8000-000000000000", headers=AUTH).status_code == 404)

print(f"\n{PASS} checks passed")

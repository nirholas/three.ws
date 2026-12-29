"""Self-hosted image-to-3D worker built on TripoSR (MIT, code and weights).

    POST /v1/image-to-3d   body: PNG/JPEG/WebP bytes      -> model/gltf-binary (GLB)
    GET  /healthz                                        -> {"ok": true, ...}

Runs on CPU. The bot reaches it through the `local` backend (forge_bot/three_d/local_http.py).
Every request needs `Authorization: Bearer $LOCAL3D_TOKEN` when that variable is set.
Nothing is written to disk: the image and the mesh live in memory for the request only.

CLI (used by the eval harness and for smoke tests):
    python server.py --once input.jpg output.glb
"""

from __future__ import annotations

import argparse
import hmac
import io
import json
import logging
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "shim"))  # torchmcubes shim over scikit-image (BSD)

import numpy as np  # noqa: E402
import torch  # noqa: E402
import trimesh  # noqa: E402
from PIL import Image  # noqa: E402

sys.path.insert(0, str(HERE))
from orient import GLTF_FROM_TRIPOSR, srgb_to_linear_u8  # noqa: E402
from project import project_reference, without_ghosts  # noqa: E402

logger = logging.getLogger("triposr_worker")

MAX_BODY = 12 * 1024 * 1024
MAX_PIXELS = 40_000_000
SMOOTHING = 10  # Taubin steps
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


VIT_V5_NAMES = [
    # transformers 5 renamed the ViT internals; TripoSR's checkpoint uses the 4.x names.
    (re.compile(r"\.encoder\.layer\.(\d+)\.attention\.attention\.query\."), r".layers.\1.attention.q_proj."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.attention\.attention\.key\."), r".layers.\1.attention.k_proj."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.attention\.attention\.value\."), r".layers.\1.attention.v_proj."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.attention\.output\.dense\."), r".layers.\1.attention.o_proj."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.intermediate\.dense\."), r".layers.\1.mlp.fc1."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.output\.dense\."), r".layers.\1.mlp.fc2."),
    (re.compile(r"\.encoder\.layer\.(\d+)\.layernorm_(before|after)\."), r".layers.\1.layernorm_\2."),
]


def load_tsr(model_dir: str):
    """TSR.from_pretrained, plus a key remap when the installed transformers uses the 5.x ViT names."""
    from huggingface_hub import hf_hub_download
    from omegaconf import OmegaConf
    from tsr.system import TSR  # type: ignore

    if os.path.isdir(model_dir):
        config_path, weight_path = os.path.join(model_dir, "config.yaml"), os.path.join(model_dir, "model.ckpt")
    else:
        config_path = hf_hub_download(repo_id=model_dir, filename="config.yaml")
        weight_path = hf_hub_download(repo_id=model_dir, filename="model.ckpt")
    cfg = OmegaConf.load(config_path)
    OmegaConf.resolve(cfg)
    model = TSR(cfg)
    ckpt = torch.load(weight_path, map_location="cpu", weights_only=True)
    expected = set(model.state_dict())
    if not set(ckpt) <= expected:
        remapped = {}
        for key, value in ckpt.items():
            new = key
            for pattern, repl in VIT_V5_NAMES:
                new = pattern.sub(repl, new)
            remapped[new] = value
        ckpt = remapped
    model.load_state_dict(ckpt)
    return model


class Worker:
    def __init__(self, model_dir: str, mc_resolution: int, foreground_ratio: float) -> None:
        tsr_root = os.environ.get("TRIPOSR_SRC", str(HERE / "TripoSR"))
        sys.path.insert(0, tsr_root)
        torch.set_num_threads(max(1, int(os.environ.get("TORCH_THREADS", os.cpu_count() or 2))))
        self.model = load_tsr(model_dir)
        self.model.renderer.set_chunk_size(8192)
        self.model.to("cpu")
        self.mc_resolution = mc_resolution
        self.foreground_ratio = foreground_ratio
        self._lock = threading.Lock()  # one inference at a time; CPU-bound
        import rembg  # type: ignore

        self._rembg_session = rembg.new_session("u2net")
        self._rembg = rembg

    def _prepare(self, image_bytes: bytes) -> tuple[Image.Image, Image.Image]:
        """What TripoSR is given (the subject on gray), and the same picture as an RGBA cutout."""
        from tsr.utils import resize_foreground  # type: ignore

        image = Image.open(io.BytesIO(image_bytes))
        image.load()
        image = image.convert("RGBA")
        image.thumbnail((1024, 1024))
        alpha = np.asarray(image)[..., 3]
        if alpha.min() > 250:  # opaque: cut the subject out
            image = without_ghosts(self._rembg.remove(image, session=self._rembg_session))
        image = resize_foreground(image, self.foreground_ratio)
        arr = np.asarray(image).astype(np.float32) / 255.0
        rgb = arr[:, :, :3] * arr[:, :, 3:4] + (1 - arr[:, :, 3:4]) * 0.5
        return Image.fromarray((rgb * 255.0).astype(np.uint8)), image

    def run(self, image_bytes: bytes) -> tuple[bytes, dict]:
        started = time.monotonic()
        with self._lock:
            image, cutout = self._prepare(image_bytes)
            prepped = time.monotonic()
            with torch.no_grad():
                codes = self.model([image], device="cpu")
                meshes = self.model.extract_mesh(codes, True, resolution=self.mc_resolution)
            mesh: trimesh.Trimesh = meshes[0]
        # The density grid leaves fine ripples on smooth surfaces; Taubin smoothing keeps the volume.
        trimesh.smoothing.filter_taubin(mesh, iterations=SMOOTHING)
        if mesh.volume < 0:  # winding from the marching-cubes shim can come out inverted
            mesh.invert()
        # TripoSR: z-up, photo seen from +X. glTF: y-up, front at +Z (see orient.py).
        mesh.apply_transform(GLTF_FROM_TRIPOSR)
        if mesh.visual.kind == "vertex":  # sRGB samples -> glTF's linear COLOR_0 (see orient.py)
            mesh.visual.vertex_colors = srgb_to_linear_u8(np.asarray(mesh.visual.vertex_colors))
        # TripoSR's own colors are blurry: use the picture's on the side it shows (see project.py).
        fit = {"projected": 0.0, "overlap": 0.0}
        scene = trimesh.Scene(mesh)
        try:
            scene, fit = project_reference(mesh, cutout)
        except Exception as err:  # noqa: BLE001 - the mesh with TripoSR's own colors is still a model
            logger.warning("projection_failed kind=%s", type(err).__name__)
        glb = scene.export(file_type="glb", include_normals=True)
        stats = {
            "faces": int(len(mesh.faces)),
            "vertices": int(len(mesh.vertices)),
            **fit,
            "prep_s": round(prepped - started, 2),
            "total_s": round(time.monotonic() - started, 2),
        }
        return glb, stats


def make_handler(worker: Worker, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "forge-triposr"

        def log_message(self, fmt: str, *args) -> None:  # no request lines with paths/ips
            return

        def _json(self, code: int, body: dict) -> None:
            raw = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _authorized(self) -> bool:
            if not token:
                return True
            got = self.headers.get("Authorization", "")
            return hmac.compare_digest(got.encode(), f"Bearer {token}".encode())

        def do_GET(self) -> None:
            if self.path == "/healthz":
                self._json(200, {"ok": True, "model": "stabilityai/TripoSR", "license": "MIT"})
            else:
                self._json(404, {"error": "not_found"})

        def do_POST(self) -> None:
            if self.path != "/v1/image-to-3d":
                self._json(404, {"error": "not_found"})
                return
            if not self._authorized():
                self._json(401, {"error": "unauthorized"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                self._json(413, {"error": "bad_size"})
                return
            body = self.rfile.read(length)
            try:
                glb, stats = worker.run(body)
            except Image.DecompressionBombError:
                self._json(422, {"error": "image_too_large"})
                return
            except Exception as err:  # noqa: BLE001
                logger.warning("inference_failed kind=%s", type(err).__name__)
                self._json(500, {"error": "inference_failed"})
                return
            logger.info("generated faces=%d projected=%.2f overlap=%.2f total_s=%.1f", stats["faces"],
                        stats["projected"], stats["overlap"], stats["total_s"])
            self.send_response(200)
            self.send_header("Content-Type", "model/gltf-binary")
            self.send_header("Content-Length", str(len(glb)))
            self.send_header("X-Forge-Stats", json.dumps(stats))
            self.end_headers()
            self.wfile.write(glb)

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", default=os.environ.get("TRIPOSR_MODEL", "stabilityai/TripoSR"))
    parser.add_argument("--mc-resolution", type=int, default=int(os.environ.get("MC_RESOLUTION", "192")))
    parser.add_argument("--foreground-ratio", type=float, default=0.85)
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))  # noqa: S104 - container-internal network only
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8090")))
    parser.add_argument("--once", nargs=2, metavar=("IMAGE", "OUT_GLB"))
    args = parser.parse_args()
    worker = Worker(args.model_dir, args.mc_resolution, args.foreground_ratio)
    if args.once:
        glb, stats = worker.run(Path(args.once[0]).read_bytes())
        Path(args.once[1]).write_bytes(glb)
        print(json.dumps(stats))
        return
    token = os.environ.get("LOCAL3D_TOKEN", "")
    if not token:
        logger.warning("LOCAL3D_TOKEN unset: the worker accepts unauthenticated requests")
    server = ThreadingHTTPServer((args.host, args.port), make_handler(worker, token))
    logger.info("triposr_worker_listening port=%d", args.port)
    server.serve_forever()


if __name__ == "__main__":
    main()

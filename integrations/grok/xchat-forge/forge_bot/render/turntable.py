"""Render a GLB as a vertical turntable video and a hero still, headless (OSMesa) on CPU.

The spin is a real 3D render of the delivered mesh, not a generated video, so it never warps
and always matches the file the user gets. Frame i shows angle 360*i/N, so the last frame flows
into the first and the clip loops seamlessly.
"""

from __future__ import annotations

import io
import os
import shutil
import subprocess
import threading
from dataclasses import dataclass

os.environ.setdefault("PYOPENGL_PLATFORM", "osmesa")

import numpy as np  # noqa: E402
import trimesh  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from forge_bot.render.upright import stand_upright  # noqa: E402

if "infty" not in np.__dict__:
    np.infty = np.inf  # type: ignore[attr-defined]  # pyrender 0.1.45 still uses the NumPy 1 alias

_RENDER_LOCK = threading.Lock()  # OSMesa contexts are not safe to use from two threads at once


class RenderError(Exception):
    pass


@dataclass
class Turntable:
    video: bytes
    width: int
    height: int
    duration_ms: int
    still: bytes  # JPEG hero image
    still_size: tuple[int, int]


def load_scene(glb: bytes) -> trimesh.Scene:
    try:
        loaded = trimesh.load(io.BytesIO(glb), file_type="glb", force="scene")
    except Exception as err:  # noqa: BLE001
        raise RenderError(f"unreadable GLB ({type(err).__name__})") from None
    if not isinstance(loaded, trimesh.Scene) or not loaded.geometry:
        raise RenderError("GLB has no geometry")
    total = sum(len(g.faces) for g in loaded.geometry.values() if hasattr(g, "faces"))
    if total == 0:
        raise RenderError("GLB has no faces")
    if total > 2_000_000:
        raise RenderError("mesh too large")
    return _vertex_colored(loaded)


def normalized(scene: trimesh.Scene, *, upright: bool = True) -> trimesh.Scene:
    """Stand it on its base (render/upright.py), center on the vertical axis, rest on y=0, scale to unit height."""
    if upright:
        scene, _ = stand_upright(scene)
    scene = scene.copy()
    lo, hi = scene.bounds
    size = hi - lo
    height = float(size[1]) if size[1] > 1e-9 else float(max(size))
    scale = 1.0 / max(height, float(max(size)) * 0.6, 1e-9)
    t = np.eye(4)
    t[:3, :3] *= scale
    t[:3, 3] = -np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]) * scale
    scene.apply_transform(t)
    return scene


def _vertex_colored(scene: trimesh.Scene) -> trimesh.Scene:
    """Vertex colors that come with a material but no texture, as plain vertex colors: trimesh keeps
    them as an extra attribute that a scene copy loses and pyrender doesn't draw, so the model came out white."""
    for mesh in scene.geometry.values():
        visual = getattr(mesh, "visual", None)
        if visual is None:
            continue
        colors = getattr(visual, "vertex_attributes", {}).get("color") if visual.kind == "texture" else None
        if colors is not None and getattr(visual.material, "baseColorTexture", None) is None:
            mesh.visual = trimesh.visual.ColorVisuals(mesh, vertex_colors=colors)
    return scene


def _gradient(width: int, height: int, top=(34, 36, 44), bottom=(14, 15, 19)) -> np.ndarray:
    ramp = np.linspace(0.0, 1.0, height)[:, None, None]
    img = (np.array(top)[None, None, :] * (1 - ramp) + np.array(bottom)[None, None, :] * ramp)
    return np.repeat(img, width, axis=1).astype(np.float32)


def _soften(mask: np.ndarray) -> np.ndarray:
    """3x3 box blur of a coverage mask: a cheap anti-aliased edge."""
    padded = np.pad(mask, 1, mode="edge")
    acc = sum(padded[dy : dy + mask.shape[0], dx : dx + mask.shape[1]] for dy in range(3) for dx in range(3))
    return np.asarray(acc, dtype=np.float32) / 9.0


def _shadow(radius: float, rings: int = 32, sections: int = 96):
    """A dark disc that fades out toward its rim, as ONE transparent surface.

    It used to be six stacked discs. pyrender draws transparent meshes in order of distance, and discs
    sharing a center tie, so the order (and the brightness of the stand) differed between the processes
    that render the spin: it jumped at every chunk boundary and where the loop closes."""
    import pyrender

    r = np.linspace(0.0, 1.0, rings + 1)
    fade = np.clip((r - 0.35) / 0.65, 0.0, 1.0)
    alpha = 0.37 * (1.0 - fade * fade * (3.0 - 2.0 * fade))
    theta = np.linspace(0.0, 2 * np.pi, sections, endpoint=False)
    points = np.stack([np.outer(r, np.cos(theta)), np.zeros((rings + 1, sections)), np.outer(r, np.sin(theta))], axis=-1)
    colors = np.zeros((rings + 1, sections, 4), dtype=np.float32)
    colors[..., 3] = alpha[:, None]
    i, j = np.meshgrid(np.arange(rings), np.arange(sections), indexing="ij")
    a, b = i * sections + j, i * sections + (j + 1) % sections
    c, d = a + sections, b + sections
    faces = np.concatenate([np.stack([a, b, d], axis=-1).reshape(-1, 3), np.stack([a, d, c], axis=-1).reshape(-1, 3)])
    return pyrender.Primitive(
        positions=(points.reshape(-1, 3) * radius + [0.0, 0.0008, 0.0]).astype(np.float32),
        normals=np.tile(np.array([[0.0, 1.0, 0.0]], dtype=np.float32), (points.shape[0] * sections, 1)),
        color_0=colors.reshape(-1, 4), indices=faces,
        material=pyrender.MetallicRoughnessMaterial(baseColorFactor=[1.0, 1.0, 1.0, 1.0], alphaMode="BLEND",
                                                    metallicFactor=0.0, roughnessFactor=1.0, doubleSided=True))


def _look_at(eye: np.ndarray, target: np.ndarray) -> np.ndarray:
    forward = eye - target
    forward /= np.linalg.norm(forward)
    right = np.cross([0.0, 1.0, 0.0], forward)
    right /= np.linalg.norm(right)
    up = np.cross(forward, right)
    pose = np.eye(4)
    pose[:3, 0], pose[:3, 1], pose[:3, 2], pose[:3, 3] = right, up, forward, eye
    return pose


class Renderer:
    def __init__(self, width: int = 720, height: int = 1280, fps: int = 24, seconds: float = 6.0,
                 workers: int | None = None) -> None:
        self.width, self.height, self.fps, self.seconds = width, height, fps, seconds
        self.workers = workers if workers is not None else max(1, min(4, (os.cpu_count() or 1)))
        if not shutil.which("ffmpeg"):
            raise RenderError("ffmpeg not found on PATH")

    def _build(self, scene: trimesh.Scene, width: int, height: int):
        import pyrender

        norm = normalized(scene)
        lo, hi = norm.bounds
        radius = float(max(hi[0] - lo[0], hi[2] - lo[2])) / 2
        pr = pyrender.Scene(bg_color=[0, 0, 0, 0], ambient_light=[0.35, 0.35, 0.38])
        spin = pyrender.Node(name="spin", matrix=np.eye(4))
        pr.add_node(spin)
        model = pyrender.Scene.from_trimesh_scene(norm)
        for node in list(model.get_nodes()):
            if node.mesh is not None:
                for prim in node.mesh.primitives:
                    if prim.material is not None:
                        prim.material.doubleSided = True
                        if prim.color_0 is not None:
                            # pyrender's stand-in material for vertex colors: a bit metallic, and drawn as
                            # transparent (so in distance order) even when every color is opaque.
                            prim.material.metallicFactor = 0.0
                            if prim.color_0.shape[1] < 4 or prim.color_0[:, 3].min() >= 1.0:
                                prim.material.alphaMode = "OPAQUE"
                pr.add(node.mesh, pose=model.get_pose(node), parent_node=spin)
        stand = trimesh.creation.cylinder(radius=max(radius * 1.25, 0.32), height=0.045, sections=96)
        stand.apply_translation([0, -0.0225 - 0.002, 0])
        stand.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0], [0, -0.0245, 0]))
        stand_mat = pyrender.MetallicRoughnessMaterial(baseColorFactor=[0.16, 0.17, 0.2, 1.0], metallicFactor=0.1,
                                                       roughnessFactor=0.55)
        pr.add(pyrender.Mesh.from_trimesh(stand, material=stand_mat, smooth=True), parent_node=spin)
        # Contact shadow on the stand under the model (cheaper than shadow maps).
        pr.add(pyrender.Mesh([_shadow(max(radius, 0.12) * 1.1)]), parent_node=spin)
        aspect = width / height
        fov = 0.62 if aspect < 1 else 0.5
        extent = max(1.0, radius * 2.4)
        dist = 1.45 * extent / np.tan(fov / 2) * (0.62 if aspect < 1 else 0.55)
        center = np.array([0.0, 0.48, 0.0])
        eye = center + np.array([0.0, 0.42, 1.0]) / np.linalg.norm([0.0, 0.42, 1.0]) * dist
        pr.add(pyrender.PerspectiveCamera(yfov=fov, aspectRatio=aspect, znear=0.05, zfar=50), pose=_look_at(eye, center))
        key = _look_at(np.array([2.0, 3.0, 2.5]), center)
        rim = _look_at(np.array([-2.5, 2.0, -2.0]), center)
        fill = _look_at(np.array([-2.5, 1.0, 2.0]), center)
        pr.add(pyrender.DirectionalLight(color=[1.0, 0.97, 0.92], intensity=3.2), pose=key)
        pr.add(pyrender.DirectionalLight(color=[0.75, 0.82, 1.0], intensity=2.0), pose=rim)
        pr.add(pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=1.1), pose=fill)
        return pr, spin

    def _frames(self, scene: trimesh.Scene, width: int, height: int, angles: list[float]):
        import pyrender

        with _RENDER_LOCK:
            pr, spin = self._build(scene, width, height)
            bg = _gradient(width, height)
            renderer = pyrender.OffscreenRenderer(width, height)
            try:
                for angle in angles:
                    pose = np.eye(4)
                    pose[:3, :3] = trimesh.transformations.rotation_matrix(angle, [0, 1, 0])[:3, :3]
                    pr.set_pose(spin, pose)
                    color, depth = renderer.render(pr, flags=pyrender.RenderFlags.NONE)
                    # OSMesa gives no alpha channel: the depth buffer is the coverage mask.
                    alpha = _soften((depth > 0).astype(np.float32))[..., None]
                    out = color[..., :3].astype(np.float32) * alpha + bg * (1 - alpha)
                    yield np.clip(out, 0, 255).astype(np.uint8)
            finally:
                renderer.delete()

    def still(self, glb: bytes, size: int = 1080, angle_deg: float = 28.0) -> bytes:
        scene = load_scene(glb)
        frame = next(self._frames(scene, size, size, [np.radians(angle_deg)]))
        buf = io.BytesIO()
        Image.fromarray(frame).save(buf, "JPEG", quality=92)
        return buf.getvalue()

    def turntable(self, glb: bytes) -> Turntable:
        """Render the spin and a still. Any failure surfaces as RenderError (the pipeline then
        delivers the design image and the GLB without a video); ffmpeg is always reaped."""
        try:
            return self._turntable(glb)
        except RenderError:
            raise
        except Exception as err:  # noqa: BLE001 - GL, process pool, timeouts, ...
            raise RenderError(f"render failed ({type(err).__name__})") from None

    def _turntable(self, glb: bytes) -> Turntable:
        import tempfile

        scene = load_scene(glb)
        n = int(round(self.fps * self.seconds))
        angles = [float(2 * np.pi * i / n + np.radians(28.0)) for i in range(n)]
        with tempfile.TemporaryDirectory(prefix="forge-render-") as tmp:
            os.chmod(tmp, 0o700)
            out_path = os.path.join(tmp, "turntable.mp4")
            cmd = [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{self.width}x{self.height}", "-r", str(self.fps),
                "-i", "pipe:0",
                "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p",
                "-profile:v", "high", "-movflags", "+faststart", out_path,
            ]
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            finished = False
            try:
                if self.workers > 1:
                    frames = _pool_frames(glb, self.width, self.height, angles, self.workers)
                else:
                    frames = (f.tobytes() for f in self._frames(scene, self.width, self.height, angles))
                for frame in frames:
                    proc.stdin.write(frame)  # type: ignore[union-attr]
                proc.stdin.close()  # type: ignore[union-attr]
                proc.wait(timeout=300)
                finished = True
            except BrokenPipeError:
                proc.wait(timeout=30)
                finished = True
            finally:
                if not finished:
                    proc.kill()
                    proc.wait(timeout=30)
            err = proc.stderr.read().decode(errors="replace")[:300] if proc.stderr else ""
            if proc.returncode != 0 or not os.path.exists(out_path):
                raise RenderError(f"ffmpeg failed: {err}")
            with open(out_path, "rb") as fh:
                video = fh.read()
        still = self.still(glb)
        return Turntable(video, self.width, self.height, int(self.seconds * 1000), still, (1080, 1080))


def _render_chunk(glb: bytes, width: int, height: int, angles: list[float]) -> list[bytes]:
    """Process-pool worker: render a run of frames in its own OSMesa context."""
    os.environ["LP_NUM_THREADS"] = "1"
    renderer = Renderer.__new__(Renderer)
    renderer.width, renderer.height = width, height
    scene = load_scene(glb)
    return [frame.tobytes() for frame in renderer._frames(scene, width, height, angles)]


def _pool_frames(glb: bytes, width: int, height: int, angles: list[float], workers: int):
    """Yield frames in order, rendered `workers` processes at a time."""
    import multiprocessing as mp
    from concurrent.futures import ProcessPoolExecutor

    chunk = max(4, len(angles) // (workers * 3))
    runs = [angles[i : i + chunk] for i in range(0, len(angles), chunk)]
    ctx = mp.get_context("spawn")  # never fork a process that holds a GL context
    with ProcessPoolExecutor(max_workers=workers, mp_context=ctx) as pool:
        futures = [pool.submit(_render_chunk, glb, width, height, run) for run in runs]
        for future in futures:
            yield from future.result(timeout=600)


def contact_sheet(stills: list[tuple[str, bytes]], cell: int = 256, cols: int = 4) -> bytes:
    """A labeled grid of stills (used by the eval report)."""
    rows = (len(stills) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell, rows * (cell + 22)), (20, 20, 24))
    draw = ImageDraw.Draw(sheet)
    for i, (label, data) in enumerate(stills):
        im = Image.open(io.BytesIO(data)).convert("RGB")
        im.thumbnail((cell, cell))
        x, y = (i % cols) * cell, (i // cols) * (cell + 22)
        sheet.paste(im, (x, y))
        draw.text((x + 6, y + cell + 4), label[:36], fill=(220, 220, 220))
    buf = io.BytesIO()
    sheet.save(buf, "JPEG", quality=88)
    return buf.getvalue()

"""Small GLB files for the tests, built in memory."""

from __future__ import annotations

import base64
import io
import json
import struct

import numpy as np
from PIL import Image


def png_bytes(size, rgba) -> bytes:
    w, h = (size, size) if isinstance(size, int) else size
    mode = "RGBA" if len(rgba) == 4 else "RGB"
    img = Image.new(mode, (w, h), tuple(rgba))
    if mode == "RGBA":
        # A real cutout: the left half transparent, the right half opaque.
        a = np.full((h, w), 255, dtype=np.uint8)
        a[:, : w // 2] = 0
        img.putalpha(Image.fromarray(a, mode="L"))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class Builder:
    """Writes a minimal but real glTF 2.0 binary."""

    def __init__(self):
        self.bin = bytearray()
        self.gltf = {
            "asset": {"version": "2.0"},
            "scene": 0,
            "scenes": [{"nodes": []}],
            "nodes": [],
            "meshes": [],
            "materials": [],
            "accessors": [],
            "bufferViews": [],
            "buffers": [{"byteLength": 0}],
        }

    def view(self, data: bytes) -> int:
        while len(self.bin) % 4:
            self.bin.append(0)
        self.gltf["bufferViews"].append(
            {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        )
        self.bin.extend(data)
        return len(self.gltf["bufferViews"]) - 1

    def accessor(self, arr: np.ndarray, kind: str, comp: int) -> int:
        count = arr.shape[0]
        acc = {"bufferView": self.view(arr.tobytes()), "componentType": comp, "count": count, "type": kind}
        if kind == "VEC3" and comp == 5126:
            acc["min"] = arr.min(axis=0).tolist()
            acc["max"] = arr.max(axis=0).tolist()
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def image(self, data: bytes, as_data_uri: bool = False) -> int:
        imgs = self.gltf.setdefault("images", [])
        if as_data_uri:
            imgs.append({"uri": "data:image/png;base64," + base64.b64encode(data).decode()})
        else:
            imgs.append({"bufferView": self.view(data), "mimeType": "image/png"})
        return len(imgs) - 1

    def texture(self, image: int) -> int:
        self.gltf.setdefault("samplers", [{"magFilter": 9729, "minFilter": 9987}])
        texs = self.gltf.setdefault("textures", [])
        texs.append({"source": image, "sampler": 0})
        return len(texs) - 1

    def material(self, name: str, texture=None, factor=None) -> int:
        pbr = {"metallicFactor": 0.0, "roughnessFactor": 0.7}
        if texture is not None:
            pbr["baseColorTexture"] = {"index": texture}
        if factor is not None:
            pbr["baseColorFactor"] = factor
        self.gltf["materials"].append({"name": name, "pbrMetallicRoughness": pbr})
        return len(self.gltf["materials"]) - 1

    def quad(self, material: int, *, uv: bool = True, verts: int = 4, rigged: bool = False) -> int:
        n = verts
        pos = np.array([[i % 2, i // 2, 0] for i in range(n)], dtype=np.float32)
        attrs = {"POSITION": self.accessor(pos, "VEC3", 5126)}
        if uv:
            attrs["TEXCOORD_0"] = self.accessor(pos[:, :2].copy(), "VEC2", 5126)
        if rigged:
            attrs["JOINTS_0"] = self.accessor(np.zeros((n, 4), dtype=np.uint16), "VEC4", 5123)
            w = np.zeros((n, 4), dtype=np.float32)
            w[:, 0] = 1
            attrs["WEIGHTS_0"] = self.accessor(w, "VEC4", 5126)
        idx = np.array([0, 1, 2, 1, 3, 2], dtype=np.uint16)
        prim = {"attributes": attrs, "indices": self.accessor(idx, "SCALAR", 5123), "material": material}
        self.gltf["meshes"].append({"primitives": [prim]})
        mesh = len(self.gltf["meshes"]) - 1
        self.gltf["nodes"].append({"mesh": mesh, "name": f"mesh{mesh}"})
        node = len(self.gltf["nodes"]) - 1
        self.gltf["scenes"][0]["nodes"].append(node)
        if rigged:
            self.gltf["nodes"].append({"name": "hips", "translation": [0, 1, 0]})
            hips = len(self.gltf["nodes"]) - 1
            self.gltf["scenes"][0]["nodes"].append(hips)
            ibm = self.accessor(np.eye(4, dtype=np.float32).reshape(1, 16), "MAT4", 5126)
            self.gltf.setdefault("skins", []).append({"joints": [hips], "inverseBindMatrices": ibm})
            self.gltf["nodes"][node]["skin"] = len(self.gltf["skins"]) - 1
            t = self.accessor(np.array([0, 1], dtype=np.float32), "SCALAR", 5126)
            v = self.accessor(np.array([[0, 1, 0], [0, 1.2, 0]], dtype=np.float32), "VEC3", 5126)
            self.gltf.setdefault("animations", []).append({
                "name": "idle",
                "samplers": [{"input": t, "output": v}],
                "channels": [{"sampler": 0, "target": {"node": hips, "path": "translation"}}],
            })
        return mesh

    def glb(self) -> bytes:
        while len(self.bin) % 4:
            self.bin.append(0)
        self.gltf["buffers"][0]["byteLength"] = len(self.bin)
        js = json.dumps(self.gltf).encode()
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        return (
            struct.pack("<III", 0x46546C67, 2, total)
            + struct.pack("<II", len(js), 0x4E4F534A) + js
            + struct.pack("<II", len(self.bin), 0x004E4942) + bytes(self.bin)
        )


def textured_quad(color=(0, 0, 255), size=64) -> bytes:
    b = Builder()
    b.quad(b.material("paint", texture=b.texture(b.image(png_bytes(size, color)))))
    return b.glb()

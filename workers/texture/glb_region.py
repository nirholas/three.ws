"""Repaint one material's base colour inside a GLB and leave the rest alone.

A mesh library would load the file and write a new one, which loses skeletons,
skin weights, animation clips and names. This module edits the glTF directly:

  - read the JSON and binary chunks,
  - choose the primitive to paint: one with UVs (TEXCOORD_0), if possible with a
    base colour texture, and of those the one with the most vertices,
  - decode that material's base colour texture, or build a flat one from its
    colour factor, resize it to region_atlas_size and hand it to `paint`,
  - write the painted pixels back as a PNG with the old alpha channel. If
    something else also uses the image or material, the painted one gets its own.

Nodes, meshes, accessors, skins and animations come out identical. Compressed
geometry (meshopt, Draco) is never decoded, so it stays as it is.
"""

from __future__ import annotations

import base64
import binascii
import contextlib
import copy
import io
import json
import struct
from typing import Callable, Optional

import numpy as np
from PIL import Image

from inputs import InputError, has_alpha, open_image

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942
MAX_ATLAS = 2048
MAX_JSON_BYTES = 16 * 1024 * 1024
IMAGE_FORMATS = ("PNG", "JPEG", "WEBP", "AVIF")
KTX2_REFUSAL = "this model's colour texture is GPU-compressed (KTX2) and cannot be repainted"
COMPRESSED_TEXTURE_EXTENSIONS = ("KHR_texture_basisu",)
DECODABLE_SOURCE_EXTENSIONS = ("EXT_texture_webp", "EXT_texture_avif")

PaintFn = Callable[[Image.Image, int], Image.Image]


@contextlib.contextmanager
def malformed_is_input_error():
    """A damaged file makes the code below trip over a missing key, a bad index
    or a wrong type. To the caller that is one thing: a bad file."""
    try:
        yield
    except InputError:
        raise
    except (AttributeError, IndexError, KeyError, RecursionError, TypeError, ValueError,
            OverflowError, struct.error) as exc:
        raise InputError("the model is not valid glTF") from exc


def region_atlas_size(requested: int, source_size: int) -> int:
    """The larger of the requested size and the source rounded up to a power of
    two, so the edit keeps the detail of the rest of the surface. A source above
    MAX_ATLAS is reduced to it."""
    if not source_size:
        return requested
    p = 1
    while p < source_size:
        p *= 2
    return max(requested, min(p, MAX_ATLAS))


def _no_constant(name: str):
    raise ValueError(f"{name} is not JSON")


def read_glb(data: bytes) -> tuple[dict, bytes]:
    if len(data) < 20 or struct.unpack_from("<I", data, 0)[0] != GLB_MAGIC:
        raise InputError("the model is not a GLB file")
    _, version, total = struct.unpack_from("<III", data, 0)
    if version != 2:
        raise InputError(f"GLB version {version} is not supported (need glTF 2.0)")
    off = 12
    gltf: Optional[dict] = None
    binchunk = b""
    end = min(total, len(data))
    while off + 8 <= end:
        length, kind = struct.unpack_from("<II", data, off)
        body = data[off + 8: off + 8 + length]
        if kind == CHUNK_JSON and gltf is None:
            if length > MAX_JSON_BYTES:
                raise InputError("the JSON part of the model is too large")
            with malformed_is_input_error():
                gltf = json.loads(body.decode("utf-8"), parse_constant=_no_constant)
        elif kind == CHUNK_BIN and not binchunk:
            binchunk = bytes(body)
        off += 8 + length
    if not isinstance(gltf, dict):
        raise InputError("the GLB has no JSON chunk")
    return gltf, binchunk


def write_glb(gltf: dict, binchunk: bytes) -> bytes:
    js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    binchunk = bytes(binchunk) + b"\0" * ((4 - len(binchunk) % 4) % 4)
    parts = [struct.pack("<II", len(js), CHUNK_JSON), js]
    if binchunk:
        parts += [struct.pack("<II", len(binchunk), CHUNK_BIN), binchunk]
    body = b"".join(parts)
    return struct.pack("<III", GLB_MAGIC, 2, 12 + len(body)) + body


def _base_texture_ref(gltf: dict, material: Optional[int]) -> Optional[dict]:
    if material is None:
        return None
    mats = gltf.get("materials", [])
    if material >= len(mats):
        return None
    return mats[material].get("pbrMetallicRoughness", {}).get("baseColorTexture")


def pick_target(gltf: dict) -> dict:
    """The primitive to paint, see the top of this file. The first in scene
    order wins between equals."""
    accessors = gltf.get("accessors", [])
    meshes = gltf.get("meshes", [])
    nodes = gltf.get("nodes", [])
    order: dict[int, None] = {}  # a set that remembers the order
    seen: set[int] = set()

    scenes = gltf.get("scenes", [])
    scene = scenes[gltf.get("scene", 0)] if scenes else {"nodes": list(range(len(nodes)))}
    # A stack instead of recursion: node chains can be deep.
    stack = list(reversed(scene.get("nodes", [])))
    while stack:
        n = stack.pop()
        if n in seen or n >= len(nodes):
            continue
        seen.add(n)
        node = nodes[n]
        if "mesh" in node:
            order.setdefault(node["mesh"])
        stack.extend(reversed(node.get("children", [])))

    candidates = []
    for mi in order:
        for pi, prim in enumerate(meshes[mi].get("primitives", [])):
            attrs = prim.get("attributes", {})
            if "TEXCOORD_0" not in attrs:
                continue
            pos = attrs.get("POSITION")
            verts = accessors[pos].get("count", 0) if pos is not None and pos < len(accessors) else 0
            material = prim.get("material")
            has_map = 1 if _base_texture_ref(gltf, material) is not None else 0
            candidates.append((has_map, verts, -len(candidates), {"mesh": mi, "primitive": pi, "material": material}))
    if not candidates:
        raise InputError("this model has no UV map, so a painted region cannot be placed on it")
    return max(candidates, key=lambda c: c[:3])[3]


def _image_index(gltf: dict, texture: int) -> int:
    tex = gltf.get("textures", [])[texture]
    ext = tex.get("extensions", {})
    if "source" in tex:
        return tex["source"]
    for name in DECODABLE_SOURCE_EXTENSIONS:
        if name in ext:
            return ext[name]["source"]
    if any(name in ext for name in COMPRESSED_TEXTURE_EXTENSIONS):
        raise InputError(KTX2_REFUSAL)
    raise InputError("the colour texture has no image")


def _image_bytes(gltf: dict, binchunk: bytes, image: int) -> bytes:
    img = gltf["images"][image]
    if "bufferView" in img:
        bv = gltf["bufferViews"][img["bufferView"]]
        if bv.get("buffer", 0) != 0:
            raise InputError("the colour texture lives in an external buffer")
        off = bv.get("byteOffset", 0)
        return binchunk[off: off + bv["byteLength"]]
    uri = img.get("uri", "")
    if uri.startswith("data:"):
        head, _, payload = uri.partition(",")
        if "ktx2" in head:
            raise InputError(KTX2_REFUSAL)
        try:
            return base64.b64decode(payload) if ";base64" in head else payload.encode()
        except binascii.Error as exc:
            raise InputError("the colour texture's embedded data is corrupt") from exc
    raise InputError("the colour texture is an external file, not embedded in the GLB")


def _linear_to_srgb8(value: float) -> int:
    """glTF colour factors are linear; colour textures are sRGB."""
    value = max(0.0, min(1.0, value))
    encoded = value * 12.92 if value <= 0.0031308 else 1.055 * value ** (1 / 2.4) - 0.055
    return int(round(encoded * 255))


def _flat_base(gltf: dict, material: Optional[int], size: int) -> Image.Image:
    factor = [1.0, 1.0, 1.0, 1.0]
    if material is not None and material < len(gltf.get("materials", [])):
        factor = gltf["materials"][material].get("pbrMetallicRoughness", {}).get("baseColorFactor", factor)
    rgb = tuple(_linear_to_srgb8(float(c)) for c in factor[:3])
    return Image.new("RGB", (size, size), rgb)


def _texture_users(gltf: dict) -> list[tuple[int, str, int]]:
    """Every (material, slot path, texture) reference, including extension slots."""
    out = []

    def walk(obj, path, mi):
        if isinstance(obj, dict):
            for k, v in obj.items():
                p = f"{path}.{k}" if path else k
                if k.endswith("Texture") and isinstance(v, dict) and isinstance(v.get("index"), int):
                    out.append((mi, p, v["index"]))
                walk(v, p, mi)
        elif isinstance(obj, list):
            for v in obj:
                walk(v, path, mi)

    for mi, mat in enumerate(gltf.get("materials", [])):
        walk(mat, "", mi)
    return out


def _can_repack(gltf: dict, binchunk: bytes) -> bool:
    """Whether the binary chunk can be rewritten view by view. Not when an
    extension holds byte offsets of its own (meshopt), and not when views
    overlap: each would get its own copy, and a small file could grow without
    limit."""
    total = 0
    for bv in gltf.get("bufferViews", []):
        if bv.get("extensions"):
            return False
        if bv.get("buffer", 0) == 0:
            if bv["byteLength"] < 0 or bv.get("byteOffset", 0) < 0:
                raise InputError("the model is not valid glTF")
            total += bv["byteLength"]
    return total <= len(binchunk)


def _repack(gltf: dict, binchunk: bytes, replace: dict[int, bytes]) -> bytes:
    """Rewrite buffer 0 view by view, substituting `replace[view]` bytes and
    dropping gaps. Offsets stay 4-byte aligned, which every accessor
    component type accepts."""
    out = bytearray()
    for i, bv in enumerate(gltf.get("bufferViews", [])):
        if bv.get("buffer", 0) != 0:
            continue
        if i in replace:
            data = replace[i]
        else:
            off = bv.get("byteOffset", 0)
            data = binchunk[off: off + bv["byteLength"]]
        while len(out) % 4:
            out.append(0)
        bv["byteOffset"] = len(out)
        bv["byteLength"] = len(data)
        out.extend(data)
    return bytes(out)


def _encode_png(rgb: Image.Image, alpha: Optional[Image.Image]) -> bytes:
    # A fresh image from the pixel array: no gAMA, iCCP or other tag from the
    # source can come along and make a viewer treat colour data as linear.
    arr = np.asarray(rgb.convert("RGB"), dtype=np.uint8)
    if alpha is not None:
        a = np.asarray(alpha.convert("L"), dtype=np.uint8)[..., None]
        img = Image.fromarray(np.concatenate([arr, a], axis=2), mode="RGBA")
    else:
        img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", compress_level=6)
    return buf.getvalue()


def _users_of(gltf: dict, material: int) -> int:
    return sum(prim.get("material") == material
               for mesh in gltf.get("meshes", []) for prim in mesh.get("primitives", []))


def repaint_base_color(glb: bytes, texture_size: int, paint: PaintFn) -> tuple[bytes, dict]:
    """Repaint the target material's base colour texture and return
    (new GLB bytes, {"material", "atlas", "source_size"}).

    `paint(base_rgb, work)` receives the RGB texture at work x work and returns
    the edited one at the same size."""
    with malformed_is_input_error():
        gltf, binchunk = read_glb(glb)
        if "uri" in (gltf.get("buffers") or [{}])[0]:
            raise InputError("the model keeps its data outside the GLB")
        target = pick_target(gltf)
        material = target["material"]
        ref = _base_texture_ref(gltf, material)
        if ref is not None and ref.get("texCoord", 0) != 0:
            raise InputError("the colour texture uses a second UV set, which cannot be repainted")
        source = None
        image_index = None
        if ref is not None:
            image_index = _image_index(gltf, ref["index"])
            source = open_image(_image_bytes(gltf, binchunk, image_index), IMAGE_FORMATS)

        work = region_atlas_size(texture_size, max(source.size) if source is not None else 0)
        alpha = None
        if source is not None:
            base = source.convert("RGB").resize((work, work), Image.LANCZOS)
            if has_alpha(source):
                alpha = source.convert("RGBA").getchannel("A").resize((work, work), Image.LANCZOS)
        else:
            base = _flat_base(gltf, material, work)

    painted = paint(base, work)
    if painted.size != (work, work):
        painted = painted.resize((work, work), Image.LANCZOS)
    png = _encode_png(painted, alpha)

    with malformed_is_input_error():
        out, material = _write_base_color(gltf, binchunk, target, ref, image_index, png)
    return out, {
        "material": material,
        "atlas": work,
        "source_size": max(source.size) if source is not None else 0,
    }


def _write_base_color(gltf: dict, binchunk: bytes, target: dict, ref: Optional[dict],
                      image_index: Optional[int], png: bytes) -> tuple[bytes, int]:
    material = target["material"]
    views = gltf.setdefault("bufferViews", [])
    images = gltf.setdefault("images", [])
    replace: dict[int, bytes] = {}

    def append_view(data: bytes) -> int:
        nonlocal binchunk
        pad = (4 - len(binchunk) % 4) % 4
        binchunk = binchunk + b"\0" * pad
        views.append({"buffer": 0, "byteOffset": len(binchunk), "byteLength": len(data)})
        binchunk = binchunk + data
        return len(views) - 1

    exclusive = False
    if ref is not None:
        textures_on_image = {
            ti for ti, t in enumerate(gltf.get("textures", []))
            if ti == ref["index"] or t.get("source") == image_index
            or any(e.get("source") == image_index for e in t.get("extensions", {}).values() if isinstance(e, dict))
        }
        users = [(mi, p) for mi, p, ti in _texture_users(gltf) if ti in textures_on_image]
        exclusive = all(u == (material, "pbrMetallicRoughness.baseColorTexture") for u in users)

    if ref is not None and exclusive:
        img = images[image_index]
        view = img.get("bufferView")
        view_users = sum(other.get("bufferView") == view for other in images)
        if view is not None and view_users == 1 and _can_repack(gltf, binchunk):
            replace[view] = png
        else:
            img.pop("uri", None)
            img["bufferView"] = append_view(png)
        img["mimeType"] = "image/png"
        tex = gltf["textures"][ref["index"]]
        tex["source"] = image_index
        # Another version of the image, which a viewer would prefer to this one.
        for name in DECODABLE_SOURCE_EXTENSIONS + COMPRESSED_TEXTURE_EXTENSIONS:
            tex.get("extensions", {}).pop(name, None)
        if "extensions" in tex and not tex["extensions"]:
            del tex["extensions"]
    else:
        images.append({"bufferView": append_view(png), "mimeType": "image/png"})
        new_tex: dict = {"source": len(images) - 1}
        if ref is not None and "sampler" in gltf["textures"][ref["index"]]:
            new_tex["sampler"] = gltf["textures"][ref["index"]]["sampler"]
        gltf.setdefault("textures", []).append(new_tex)
        tex_index = len(gltf["textures"]) - 1
        if ref is None and material is not None and _users_of(gltf, material) > 1:
            # Other parts share this plain colour and have UVs of their own.
            gltf["materials"].append(copy.deepcopy(gltf["materials"][material]))
            material = len(gltf["materials"]) - 1
            gltf["meshes"][target["mesh"]]["primitives"][target["primitive"]]["material"] = material
        if material is None:
            gltf.setdefault("materials", []).append({"pbrMetallicRoughness": {}})
            material = len(gltf["materials"]) - 1
            gltf["meshes"][target["mesh"]]["primitives"][target["primitive"]]["material"] = material
        pbr = gltf["materials"][material].setdefault("pbrMetallicRoughness", {})
        if ref is None:
            # The flat base already holds the factor's colour; keep only its
            # alpha so the new texture is not tinted a second time.
            a = pbr.get("baseColorFactor", [1.0, 1.0, 1.0, 1.0])
            pbr["baseColorFactor"] = [1.0, 1.0, 1.0, float(a[3]) if len(a) > 3 else 1.0]
            pbr["baseColorTexture"] = {"index": tex_index}
        else:
            pbr["baseColorTexture"] = {**ref, "index": tex_index}

    if replace:
        binchunk = _repack(gltf, binchunk, replace)
    if gltf.get("buffers"):
        gltf["buffers"][0]["byteLength"] = len(binchunk)
    else:
        gltf["buffers"] = [{"byteLength": len(binchunk)}]
    return write_glb(gltf, binchunk), material

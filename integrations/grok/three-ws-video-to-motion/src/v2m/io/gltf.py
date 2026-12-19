"""Minimal, strict glTF 2.0 binary (GLB) reading and writing.

Only what the service needs: parse a GLB (bounded sizes, embedded buffers
only), compute the node hierarchy's rest transforms, read accessors, append an
animation, and write a new GLB. Untrusted files (user avatars) go through the
same parser, so every size and index is checked before it is used.
"""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field

import numpy as np

from ..motion import quat as Q

MAX_GLB_BYTES = 64 * 1024 * 1024
MAX_JSON_BYTES = 8 * 1024 * 1024
MAX_NODES = 4096
GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942

_COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
_NP = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}


class GLTFError(ValueError):
    pass


@dataclass
class GLB:
    json: dict
    bin: bytearray = field(default_factory=bytearray)

    # -- parsing ----------------------------------------------------------
    @classmethod
    def parse(cls, data: bytes) -> GLB:
        if len(data) > MAX_GLB_BYTES:
            raise GLTFError(f"file larger than {MAX_GLB_BYTES // (1 << 20)} MB")
        if len(data) < 20:
            raise GLTFError("not a GLB file")
        magic, version, length = struct.unpack_from("<III", data, 0)
        if magic != GLB_MAGIC:
            raise GLTFError("not a GLB file (bad magic)")
        if version != 2:
            raise GLTFError("only glTF 2.0 is supported")
        if length > len(data):
            raise GLTFError("truncated GLB")
        off = 12
        js = None
        binchunk = bytearray()
        while off + 8 <= length:
            clen, ctype = struct.unpack_from("<II", data, off)
            off += 8
            if off + clen > length:
                raise GLTFError("truncated chunk")
            chunk = data[off:off + clen]
            off += clen + ((4 - clen % 4) % 4 if clen % 4 else 0)
            if ctype == CHUNK_JSON and js is None:
                if clen > MAX_JSON_BYTES:
                    raise GLTFError("JSON chunk too large")
                try:
                    js = json.loads(bytes(chunk).decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as e:
                    raise GLTFError("invalid JSON chunk") from e
            elif ctype == CHUNK_BIN and not binchunk:
                binchunk = bytearray(chunk)
        if not isinstance(js, dict):
            raise GLTFError("missing JSON chunk")
        g = cls(js, binchunk)
        g._validate()
        return g

    def _validate(self) -> None:
        j = self.json
        if str(j.get("asset", {}).get("version", "")).split(".")[0] != "2":
            raise GLTFError("asset.version must be 2.x")
        nodes = j.get("nodes", [])
        if not isinstance(nodes, list) or len(nodes) > MAX_NODES:
            raise GLTFError("too many nodes")
        for i, b in enumerate(j.get("buffers", [])):
            if "uri" in b:
                raise GLTFError("external or data-URI buffers are not allowed; use a self-contained .glb")
            if i > 0:
                raise GLTFError("only the GLB binary buffer is supported")
        for bv in j.get("bufferViews", []):
            start = int(bv.get("byteOffset", 0))
            if bv.get("buffer", 0) != 0 or start < 0 or start + int(bv["byteLength"]) > len(self.bin):
                raise GLTFError("bufferView out of range")
        for im in j.get("images", []):
            uri = im.get("uri")
            if uri is not None and not str(uri).startswith("data:"):
                raise GLTFError("external image URIs are not allowed; use a self-contained .glb")
        for n in nodes:
            for c in n.get("children", []):
                if not (isinstance(c, int) and 0 <= c < len(nodes)):
                    raise GLTFError("node child index out of range")
        # reject cycles / multiple parents
        parent = [-1] * len(nodes)
        for i, n in enumerate(nodes):
            for c in n.get("children", []):
                if parent[c] != -1 or c == i:
                    raise GLTFError("node hierarchy is not a tree")
                parent[c] = i
        for i in range(len(nodes)):
            seen = 0
            k = i
            while k != -1:
                k = parent[k]
                seen += 1
                if seen > len(nodes):
                    raise GLTFError("node hierarchy has a cycle")

    def to_bytes(self) -> bytes:
        js = json.dumps(self.json, separators=(",", ":")).encode("utf-8")
        js += b" " * ((4 - len(js) % 4) % 4)
        binb = bytes(self.bin) + b"\0" * ((4 - len(self.bin) % 4) % 4)
        if self.json.get("buffers"):
            self.json["buffers"][0]["byteLength"] = len(self.bin)
            js = json.dumps(self.json, separators=(",", ":")).encode("utf-8")
            js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + (8 + len(binb) if binb else 0)
        out = bytearray(struct.pack("<III", GLB_MAGIC, 2, total))
        out += struct.pack("<II", len(js), CHUNK_JSON) + js
        if binb:
            out += struct.pack("<II", len(binb), CHUNK_BIN) + binb
        return bytes(out)

    # -- accessors --------------------------------------------------------
    def read_accessor(self, idx: int) -> np.ndarray:
        acc = self.json["accessors"][idx]
        ct = int(acc["componentType"])
        if ct not in _COMP or acc.get("type") not in _NCOMP:
            raise GLTFError("accessor has an unknown type")
        ncomp = _NCOMP[acc["type"]]
        count = int(acc["count"])
        if not (1 <= count <= 10_000_000):
            raise GLTFError("accessor count out of range")
        if "bufferView" not in acc:
            return np.zeros((count, ncomp), dtype=np.float32)
        bv = self.json["bufferViews"][acc["bufferView"]]
        itemsize = _COMP[ct][1] * ncomp
        stride = int(bv.get("byteStride", itemsize))
        # glTF: 4 <= byteStride <= 252, a multiple of 4 (or the tight item size), never smaller than one item.
        if stride != itemsize and (stride < itemsize or stride > 252 or stride % 4):
            raise GLTFError("bufferView byteStride is invalid")
        bv_off, acc_off, bv_len = int(bv.get("byteOffset", 0)), int(acc.get("byteOffset", 0)), int(bv["byteLength"])
        if bv_off < 0 or acc_off < 0 or bv_len < 0:
            raise GLTFError("negative offset or length")
        start = bv_off + acc_off
        end = start + stride * (count - 1) + itemsize
        if end > bv_off + bv_len or end > len(self.bin):
            raise GLTFError("accessor out of range")
        # Plain reshape and slice of a copy of exactly [start, end) plus zero padding (no stride tricks), so nothing
        # outside the accessor's own bytes can ever be read.
        raw = bytes(self.bin[start:end]) + b"\0" * (stride - itemsize)
        arr = np.frombuffer(raw, dtype=np.uint8).reshape(count, stride)[:, :itemsize].copy()
        out = arr.view(_NP[ct]).reshape(count, ncomp)
        if acc.get("normalized"):
            info = np.iinfo(_NP[ct])  # type: ignore[type-var]
            out = np.maximum(out.astype(np.float32) / info.max, -1.0)
        return out

    def add_accessor(self, data: np.ndarray, type_: str, *, min_max: bool = False, target: int | None = None,
                     component: int = 5126) -> int:
        data = np.ascontiguousarray(data, dtype=_NP[component])
        while len(self.bin) % 4:
            self.bin.append(0)
        off = len(self.bin)
        self.bin += data.tobytes()
        self.json.setdefault("buffers", [{"byteLength": 0}])
        bvs = self.json.setdefault("bufferViews", [])
        bv = {"buffer": 0, "byteOffset": off, "byteLength": data.nbytes}
        if target is not None:
            bv["target"] = target
        bvs.append(bv)
        accs = self.json.setdefault("accessors", [])
        acc: dict = {"bufferView": len(bvs) - 1, "componentType": component, "count": int(data.shape[0]), "type": type_}
        if min_max:
            flat = data.reshape(data.shape[0], -1)
            acc["min"] = [float(v) for v in flat.min(axis=0)]
            acc["max"] = [float(v) for v in flat.max(axis=0)]
        accs.append(acc)
        return len(accs) - 1

    # -- nodes ------------------------------------------------------------
    def parents(self) -> list[int]:
        nodes = self.json.get("nodes", [])
        par = [-1] * len(nodes)
        for i, n in enumerate(nodes):
            for c in n.get("children", []):
                par[c] = i
        return par

    def local_trs(self, i: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        n = self.json["nodes"][i]
        if "matrix" in n:
            m = np.array(n["matrix"], dtype=np.float64).reshape(4, 4).T
            t = m[:3, 3].copy()
            sc = np.linalg.norm(m[:3, :3], axis=0)
            r = m[:3, :3] / np.where(sc > 1e-12, sc, 1.0)
            if np.linalg.det(r) < 0:
                sc[0] = -sc[0]
                r[:, 0] = -r[:, 0]
            return t, Q.from_matrix(r), sc
        return (np.array(n.get("translation", [0, 0, 0]), dtype=np.float64),
                Q.normalize(np.array(n.get("rotation", [0, 0, 0, 1]), dtype=np.float64)),
                np.array(n.get("scale", [1, 1, 1]), dtype=np.float64))

    def world_matrices(self) -> np.ndarray:
        nodes = self.json.get("nodes", [])
        par = self.parents()
        out = np.zeros((len(nodes), 4, 4))
        done = [False] * len(nodes)

        def m(i: int) -> np.ndarray:
            if done[i]:
                return out[i]
            t, r, s = self.local_trs(i)
            loc = np.eye(4)
            loc[:3, :3] = Q.to_matrix(r) * s[None, :]
            loc[:3, 3] = t
            out[i] = loc if par[i] < 0 else m(par[i]) @ loc
            done[i] = True
            return out[i]

        for i in range(len(nodes)):
            m(i)
        return out


def trs_matrix(t: np.ndarray, r: np.ndarray, s: np.ndarray) -> np.ndarray:
    m = np.eye(4)
    m[:3, :3] = Q.to_matrix(r) * s[None, :]
    m[:3, 3] = t
    return m


def rotation_of(m: np.ndarray) -> np.ndarray:
    """Rotation part of an affine 4x4 (scale removed)."""
    r = m[:3, :3]
    sc = np.linalg.norm(r, axis=0)
    r = r / np.where(sc > 1e-12, sc, 1.0)
    if np.linalg.det(r) < 0:
        r = r.copy()
        r[:, 0] = -r[:, 0]
    return Q.from_matrix(r)


def add_animation(g: GLB, name: str, times: np.ndarray, rotations: dict[int, np.ndarray],
                  translations: dict[int, np.ndarray] | None = None, replace: bool = True) -> int:
    """Append one animation. ``rotations[node] = (T, 4)``, ``translations[node] = (T, 3)``."""
    times = np.asarray(times, dtype=np.float32).reshape(-1, 1)
    t_acc = g.add_accessor(times, "SCALAR", min_max=True)
    samplers: list[dict] = []
    channels: list[dict] = []
    for node, q in rotations.items():
        q = Q.make_continuous(Q.normalize(np.asarray(q, dtype=np.float64)))
        out = g.add_accessor(q.astype(np.float32), "VEC4")
        samplers.append({"input": t_acc, "output": out, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": int(node), "path": "rotation"}})
    for node, tr in (translations or {}).items():
        out = g.add_accessor(np.asarray(tr, dtype=np.float32), "VEC3")
        samplers.append({"input": t_acc, "output": out, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": int(node), "path": "translation"}})
    anims = g.json.setdefault("animations", [])
    if replace:
        anims.clear()
    anims.append({"name": name, "samplers": samplers, "channels": channels})
    return len(anims) - 1


def read_animation(g: GLB, index: int = 0) -> tuple[np.ndarray, dict[tuple[int, str], np.ndarray]]:
    anim = g.json["animations"][index]
    times = None
    tracks = {}
    for ch in anim["channels"]:
        s = anim["samplers"][ch["sampler"]]
        t = g.read_accessor(s["input"])[:, 0]
        times = t if times is None else times
        tracks[(ch["target"]["node"], ch["target"]["path"])] = g.read_accessor(s["output"]).astype(np.float64)
    return np.asarray(times), tracks


def strip_for_output(g: GLB) -> None:
    """Remove fields we do not want to pass through from user files (extras that could carry data)."""
    g.json.pop("extras", None)
    asset = g.json.setdefault("asset", {})
    asset["generator"] = "three.ws Video to Motion"

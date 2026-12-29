"""Painting a whole model, with flat colours in place of the image model."""

import io
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
from PIL import Image

trimesh = pytest.importorskip("trimesh")

import gltf_meshopt
import retexture as rt
import texture_projection as tp
from fixtures import Builder, png_bytes, textured_quad
from glb_region import read_glb, write_glb
from gltf_meshopt import GLTFPACK_BIN
from inputs import InputError
from materials import MATERIALS

needs_gltfpack = pytest.mark.skipif(not shutil.which(GLTFPACK_BIN), reason="needs gltfpack")
COLORS = [(255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0)]  # front, right, back, left


def box(**extents) -> bytes:
    return trimesh.Scene(trimesh.creation.box(**extents)).export(file_type="glb")


def painter(calls=None):
    def paint_view(depth, size, seed):
        assert depth.size == (size, size) and depth.mode == "RGB"
        if calls is not None:
            calls.append((depth, seed))
        return Image.new("RGB", (size, size), COLORS[seed // 42 % 4])
    return paint_view


def test_each_side_of_a_box_gets_the_colour_of_its_view():
    calls = []
    out = rt.retexture(box(extents=(1, 2, 3)), 4, 512, MATERIALS["metal"], painter(calls))
    assert [seed for _, seed in calls] == [0, 42, 84, 126]

    gltf, _ = read_glb(out)
    assert len(gltf["meshes"]) == len(gltf["materials"]) == 1
    pbr = gltf["materials"][0]["pbrMetallicRoughness"]
    assert (pbr["metallicFactor"], pbr["roughnessFactor"]) == (0.9, 0.35)

    assert np.allclose(sorted(assert_sides_painted(out)), [1, 2, 3])


def assert_sides_painted(glb):
    """Check the colour in the middle of each side, and return the extents."""
    mesh = trimesh.load(io.BytesIO(glb), file_type="glb", force="mesh")
    atlas = np.asarray(mesh.visual.material.baseColorTexture.convert("RGB"))
    assert atlas.shape == (512, 512, 3)
    # At a common size: trimesh has no normals for tiny triangles.
    normals = trimesh.Trimesh(mesh.vertices / mesh.extents.max(), mesh.faces, process=False).face_normals
    for direction, color in zip(([0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]), COLORS):
        face = int(np.argmax(normals @ direction))
        u, v = mesh.visual.uv[mesh.faces[face]].mean(axis=0)
        assert tuple(atlas[int((1 - v) * 511), int(u * 511)]) == color, direction
    return mesh.extents


@pytest.mark.parametrize("scale", [1e-10, 1e-4, 1e30])
def test_a_model_of_any_size_is_painted(scale):
    gltf, binchunk = read_glb(box(extents=(1, 2, 3)))
    for node in gltf["nodes"]:
        if "mesh" in node:
            node.pop("matrix", None)
            node["scale"] = [scale] * 3
    views = []
    out = rt.retexture(write_glb(gltf, binchunk), 4, 512, MATERIALS["metal"], painter(views))
    assert all(np.asarray(depth).max() == 255 for depth, _ in views)
    assert np.allclose(assert_sides_painted(out) / scale, [1, 2, 3])


def full_picture_on_each_side() -> bytes:
    """A cube with the same UVs on all six sides."""
    b = Builder()
    points, uv, faces = [], [], []
    for normal in np.array([[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]], dtype=float):
        up = np.array([0, 1, 0]) if normal[1] == 0 else np.array([0, 0, 1])
        right, first = np.cross(up, normal), len(points)
        for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            points.append((normal + x * right + y * up) / 2)
            uv.append(((x + 1) / 2, (1 - y) / 2))
        faces += [[first, first + 1, first + 2], [first, first + 2, first + 3]]
    attributes = {"POSITION": b.accessor(np.array(points, np.float32), "VEC3", 5126),
                  "TEXCOORD_0": b.accessor(np.array(uv, np.float32), "VEC2", 5126)}
    indices = b.accessor(np.array(faces, np.uint16).ravel(), "SCALAR", 5123)
    b.gltf["meshes"].append({"primitives": [{"attributes": attributes, "indices": indices, "material": b.material("m")}]})
    b.gltf["nodes"].append({"mesh": 0})
    b.gltf["scenes"][0]["nodes"].append(0)
    return b.glb()


def test_sides_that_shared_uvs_get_their_own_colours():
    assert_sides_painted(rt.retexture(full_picture_on_each_side(), 4, 512, MATERIALS["metal"], painter()))


def test_the_depth_image_is_bright_near_and_black_outside():
    ball = trimesh.creation.icosphere(subdivisions=3)
    depth = np.asarray(rt.render_depth(ball, tp.OrthographicView([0, 0, 0], 1.0, 0, 0, 128)))[..., 0]
    assert depth[64, 64] > 240 and depth[0, 0] == 0 and depth[64, 64] > depth[64, 30] > 0


def test_two_threads_can_draw():
    ball = trimesh.creation.icosphere(subdivisions=4)
    view = tp.OrthographicView([0, 0, 0], 1.0, 0, 0, 512)
    with ThreadPoolExecutor(2) as pool:
        images = list(pool.map(lambda _: np.asarray(rt.render_depth(ball, view)), range(16)))
    assert all((image == images[0]).all() for image in images)


def test_good_uvs_are_kept():
    mesh = rt.load_mesh(textured_quad())
    assert len(mesh.vertices) == 4 and np.allclose(np.sort(mesh.visual.uv, axis=0), [[0, 0], [0, 0], [1, 1], [1, 1]])


def shifted_uvs() -> bytes:
    b = Builder()
    b.quad(b.material("m"))
    uv = b.gltf["bufferViews"][b.gltf["accessors"][1]["bufferView"]]["byteOffset"]
    values = np.frombuffer(bytes(b.bin[uv:uv + 32]), dtype=np.float32) + 1
    b.bin[uv:uv + 32] = values.tobytes()
    return b.glb()


def uvs_in_one_point() -> bytes:
    b = Builder()
    b.quad(b.material("m"))
    uv = b.gltf["bufferViews"][b.gltf["accessors"][1]["bufferView"]]["byteOffset"]
    b.bin[uv:uv + 32] = bytes(32)
    return b.glb()


def two_materials() -> bytes:
    b = Builder()
    b.quad(b.material("a"))
    b.quad(b.material("b"))
    b.gltf["nodes"][1]["translation"] = [3, 0, 0]
    return b.glb()


def placed_twice() -> bytes:
    b = Builder()
    b.quad(b.material("a"))
    b.gltf["nodes"].append({"mesh": 0, "translation": [3, 0, 0]})
    b.gltf["scenes"][0]["nodes"].append(1)
    return b.glb()


@pytest.mark.parametrize("model,faces", [
    (lambda: box(extents=(1, 1, 1)), 12), (shifted_uvs, 2), (two_materials, 4), (placed_twice, 4),
    (uvs_in_one_point, 2), (full_picture_on_each_side, 12)])
def test_missing_or_shared_uvs_are_made_new(model, faces):
    mesh = rt.load_mesh(model())
    uv = mesh.visual.uv
    assert len(mesh.faces) == faces and uv.min() >= 0 and uv.max() <= 1
    owner, _, covered = tp.uv_barycentric_map(uv, mesh.faces, 256)
    # Every face owns texels: none is painted over by another.
    assert set(owner) == set(range(faces))


@needs_gltfpack
@pytest.mark.parametrize("options", [[], ["-vpn"], ["-cc"], ["-cc", "-ce", "khr"]])
def test_compressed_and_quantized_models_load_at_their_size(tmp_path, options):
    (tmp_path / "in.glb").write_bytes(box(extents=(1, 2, 3)))
    subprocess.run([GLTFPACK_BIN, "-i", tmp_path / "in.glb", "-o", tmp_path / "out.glb", *options], check=True)
    mesh = rt.load_mesh((tmp_path / "out.glb").read_bytes())
    assert np.allclose(mesh.extents, [1, 2, 3], atol=0.01) and len(mesh.faces) == 12


# ── refusals ─────────────────────────────────────────────────────────────────


def edited(edit, **quad) -> bytes:
    b = Builder()
    b.quad(b.material("m"), **quad)
    edit(b.gltf)
    return b.glb()


@pytest.mark.parametrize("data", [
    edited(lambda g: None, rigged=True),
    edited(lambda g: g.update(animations=[{"channels": [], "samplers": []}])),
    edited(lambda g: g["meshes"][0]["primitives"][0].update(targets=[{"POSITION": 0}])),
])
def test_a_model_that_would_lose_its_rig_is_refused(data):
    with pytest.raises(InputError, match="skeleton, animations or morph targets"):
        rt.load_mesh(data)


def test_a_damaged_compressed_file_is_refused_without_the_servers_paths(monkeypatch):
    def fail(command, **kwargs):
        return subprocess.CompletedProcess(command, 2, b"", f"Error loading {command[2]}: invalid GLTF".encode())

    monkeypatch.setattr(gltf_meshopt.subprocess, "run", fail)
    with pytest.raises(InputError) as info:
        rt.load_mesh(edited(lambda g: g.update(extensionsUsed=["EXT_meshopt_compression"])))
    assert str(info.value).endswith("Error loading the model: invalid GLTF")


def test_parts_that_are_not_painted_are_not_loaded(monkeypatch):
    b = Builder()
    material = b.material("m")
    b.quad(material)
    b.quad(material)
    b.gltf["nodes"].pop()  # the second mesh is now in no node
    b.gltf["scenes"][0]["nodes"].pop()
    for mesh in b.gltf["meshes"]:
        mesh["primitives"] *= 1 if mesh is b.gltf["meshes"][0] else 200
        mesh["primitives"][0]["attributes"].update({f"_A{i}": 0 for i in range(16)})
    given = []
    real = trimesh.load
    monkeypatch.setattr(trimesh, "load", lambda f, **k: (given.append(f.getvalue()), real(f, **k))[1])
    assert len(rt.load_mesh(b.glb()).faces) == 2
    used, unused = read_glb(given[0])[0]["meshes"]
    assert set(used["primitives"][0]["attributes"]) == {"POSITION", "TEXCOORD_0"} and unused["primitives"] == []


def many_copies(gltf):
    # 1.4 million vertices for one triangle's worth of indices, 100 times.
    gltf["accessors"][0]["count"] = 1_400_000
    gltf["nodes"] = [{"mesh": 0}] * 100
    gltf["scenes"][0]["nodes"] = list(range(100))


@pytest.mark.parametrize("edit,reason", [
    (lambda g: g["accessors"].append({"componentType": 5126, "count": 10**12, "type": "VEC3"}), "too much data"),
    (lambda g: g["bufferViews"].append({"buffer": 1, "byteLength": 10**12}), "too much data"),
    (lambda g: g["accessors"][2].update(count=3 * tp.MAX_MESH_FACES + 3), "face limit"),
    (many_copies, "vertices"),
    (lambda g: g.update(nodes=[{}] * (rt.MAX_NODES + 1)), "nodes"),
    (lambda g: g["nodes"].extend([{"children": [2]}, {"children": [1]}, {"children": [1]}]), "not a tree"),
    (lambda g: g["nodes"][0].update(children=[0]), "not a tree"),
    (lambda g: g["accessors"][0].update(count=-1), "whole number"),
    (lambda g: g["nodes"][0].update(mesh=7), "not valid glTF"),
    (lambda g: g.update(images=[{"uri": "../../etc/passwd"}]), "external"),
    (lambda g: g.update(extensionsRequired=["KHR_draco_mesh_compression"]), "KHR_draco"),
    (lambda g: g["nodes"][0].update(scale=[1e200] * 3), "usable triangles"),
    (lambda g: g.update(nodes=[]), "usable triangles|read as a triangle mesh"),
])
def test_hostile_and_unreadable_models_are_refused(edit, reason):
    with pytest.raises(InputError, match=reason):
        rt.load_mesh(edited(edit))


def test_an_index_past_the_vertices_is_refused():
    b = Builder()
    b.quad(b.material("m"))
    at = b.gltf["bufferViews"][b.gltf["accessors"][2]["bufferView"]]["byteOffset"]
    b.bin[at:at + 2] = (999).to_bytes(2, "little")
    with pytest.raises(InputError):
        rt.load_mesh(b.glb())


@pytest.mark.parametrize("data", [b"", b"<html>", b"glTF", textured_quad()[:40]])
def test_not_a_glb(data):
    with pytest.raises(InputError):
        rt.load_mesh(data)


def test_old_textures_are_never_decoded():
    b = Builder()
    b.quad(b.material("m", texture=b.texture(b.image(png_bytes(8, (1, 1, 1))[:40] + b"broken"))))
    assert len(rt.load_mesh(b.glb()).faces) == 2

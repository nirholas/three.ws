"""Repainting one material's colour texture must change nothing else."""

import io
import json
import shutil
import subprocess

import numpy as np
import pytest
from PIL import Image

import glb_region as gr
from fixtures import Builder, png_bytes, textured_quad
from gltf_meshopt import GLTFPACK_BIN
from inputs import InputError

RED = (255, 0, 0)


def red(base, work):
    """Stands in for the image model."""
    assert base.mode == "RGB" and base.size == (work, work)
    return Image.new("RGB", (work, work), RED)


def repaint(builder, size=512, paint=red):
    """(gltf, binary chunk, info) of the repainted model."""
    glb = builder if isinstance(builder, bytes) else builder.glb()
    out, info = gr.repaint_base_color(glb, size, paint)
    gltf, binchunk = gr.read_glb(out)
    assert 0 <= len(binchunk) - gltf["buffers"][0]["byteLength"] < 4  # the chunk is padded
    return gltf, binchunk, info


def view_bytes(gltf, binchunk, view):
    bv = gltf["bufferViews"][view]
    off = bv.get("byteOffset", 0)
    return binchunk[off: off + bv["byteLength"]]


def base_image(gltf, binchunk, material):
    tex = gltf["materials"][material]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    image = gltf["images"][gltf["textures"][tex]["source"]]
    return gr.open_image(view_bytes(gltf, binchunk, image["bufferView"]))


def color_at(gltf, binchunk, material, xy=(1, 1)):
    return base_image(gltf, binchunk, material).convert("RGB").getpixel(xy)


def structure(gltf):
    return {k: v for k, v in gltf.items()
            if k not in ("images", "textures", "samplers", "bufferViews", "buffers", "materials")}


@pytest.mark.parametrize("requested,source,expected", [
    (1024, 700, 1024), (1024, 2048, 2048), (512, 1500, 2048), (1024, 8192, 2048), (512, 0, 512)])
def test_atlas_size(requested, source, expected):
    assert gr.region_atlas_size(requested, source) == expected


# ── which primitive ──────────────────────────────────────────────────────────


def test_a_textured_primitive_wins_over_a_larger_plain_one():
    b = Builder()
    b.quad(b.material("plain", factor=[0.2, 0.3, 0.4, 1.0]), verts=8)
    skin = b.material("skin", texture=b.texture(b.image(png_bytes(512, (90, 90, 90)))))
    b.quad(skin, verts=4)
    b.quad(b.material("no uv", texture=b.texture(b.image(png_bytes(64, (1, 1, 1))))), uv=False, verts=12)
    assert gr.pick_target(gr.read_glb(b.glb())[0])["material"] == skin


def test_among_plain_ones_the_most_vertices_win():
    b = Builder()
    b.quad(b.material("a", factor=[1, 1, 1, 1]), verts=4)
    big = b.material("b", factor=[1, 0, 0, 1])
    b.quad(big, verts=6)
    assert gr.pick_target(gr.read_glb(b.glb())[0])["material"] == big


def test_a_model_without_uvs_is_refused():
    b = Builder()
    b.quad(b.material("no uv", factor=[1, 1, 1, 1]), uv=False)
    with pytest.raises(InputError, match="UV"):
        repaint(b)


# ── what stays the same ──────────────────────────────────────────────────────


def test_a_rigged_model_keeps_everything_but_the_pixels():
    b = Builder()
    body = b.material("body", texture=b.texture(b.image(png_bytes(1024, (120, 120, 120)))))
    b.quad(body, rigged=True)
    eye = b.material("eye", texture=b.texture(b.image(png_bytes(256, (0, 0, 255)))))
    b.quad(eye)
    before, before_bin = gr.read_glb(b.glb())
    after, after_bin, info = repaint(b, 1024)

    assert info == {"material": body, "atlas": 1024, "source_size": 1024}
    assert structure(after) == structure(before) and "skins" in after and "animations" in after
    for accessor in before["accessors"]:
        view = accessor["bufferView"]
        assert view_bytes(before, before_bin, view) == view_bytes(after, after_bin, view)
    painted = base_image(after, after_bin, body)
    assert painted.size == (1024, 1024) and painted.getpixel((10, 10)) == RED
    assert "gamma" not in painted.info and "icc_profile" not in painted.info
    assert color_at(after, after_bin, eye) == (0, 0, 255)
    # Replaced in place: the old image is gone.
    assert len(after["images"]) == len(before["images"]) and len(after_bin) < len(before_bin) + 64 * 1024


def test_a_source_that_is_no_power_of_two_is_rounded_up():
    gltf, binchunk, info = repaint(textured_quad((5, 5, 5), (1500, 1500)), 1024)
    assert base_image(gltf, binchunk, 0).size == (2048, 2048) and info["atlas"] == 2048


def test_transparency_is_kept():
    gltf, binchunk, _ = repaint(textured_quad((50, 40, 30, 255), 512))
    img = base_image(gltf, binchunk, 0)
    assert img.mode == "RGBA" and img.getpixel((10, 10))[3] == 0 and img.getpixel((500, 10))[3] == 255


def test_a_single_transparent_colour_is_kept():
    buf = io.BytesIO()
    picture = Image.new("RGB", (512, 512), (1, 2, 3))
    picture.paste((255, 0, 255), (0, 0, 256, 512))
    picture.save(buf, "PNG", transparency=(255, 0, 255))
    b = Builder()
    b.quad(b.material("cutout", texture=b.texture(b.image(buf.getvalue()))))
    img = base_image(*repaint(b)[:2], 0)
    assert img.mode == "RGBA" and img.getpixel((10, 10))[3] == 0 and img.getpixel((500, 10))[3] == 255


def test_another_material_on_the_same_texture_keeps_the_original():
    b = Builder()
    shared = b.texture(b.image(png_bytes(512, (7, 7, 7))))
    big, small = b.material("big", texture=shared), b.material("small", texture=shared)
    b.quad(big, verts=8)
    b.quad(small, verts=4)
    gltf, binchunk, info = repaint(b)
    assert info["material"] == big
    assert color_at(gltf, binchunk, big) == RED and color_at(gltf, binchunk, small) == (7, 7, 7)


def test_two_images_on_the_same_bytes_are_kept_apart():
    b = Builder()
    first = b.image(png_bytes(512, (7, 7, 7)))
    b.gltf["images"].append(dict(b.gltf["images"][first]))
    big, small = b.material("big", texture=b.texture(first)), b.material("small", texture=b.texture(first + 1))
    b.quad(big, verts=8)
    b.quad(small, verts=4)
    gltf, binchunk, _ = repaint(b)
    assert color_at(gltf, binchunk, big) == RED and color_at(gltf, binchunk, small) == (7, 7, 7)


# ── plain colours ────────────────────────────────────────────────────────────


def first_pixel(builder):
    seen = {}

    def paint(base, work):
        seen["px"] = base.getpixel((0, 0))
        return red(base, work)

    return repaint(builder, paint=paint), seen["px"]


def test_a_plain_colour_becomes_an_srgb_texture():
    b = Builder()
    b.quad(b.material("flat", factor=[1.0, 0.5, 0.0, 0.8]))
    (gltf, binchunk, _), pixel = first_pixel(b)
    assert pixel == (255, 188, 0)  # linear 0.5 is 188 in sRGB
    assert base_image(gltf, binchunk, 0).size == (512, 512)
    # White, so that the texture is not tinted a second time. The alpha stays.
    assert gltf["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"] == [1.0, 1.0, 1.0, 0.8]


def test_a_material_without_a_colour_is_white():
    b = Builder()
    b.quad(b.material("default"))
    assert first_pixel(b)[1] == (255, 255, 255)


def test_other_parts_with_the_same_plain_material_are_not_painted():
    b = Builder()
    shared = b.material("shared", factor=[0, 0, 1, 1])
    target, other = b.quad(shared, verts=8), b.quad(shared, verts=4)
    gltf, binchunk, info = repaint(b)
    assert color_at(gltf, binchunk, gltf["meshes"][target]["primitives"][0]["material"]) == RED
    untouched = gltf["meshes"][other]["primitives"][0]["material"]
    assert info["material"] != untouched == shared
    assert "baseColorTexture" not in gltf["materials"][untouched]["pbrMetallicRoughness"]


# ── forms of the source image ────────────────────────────────────────────────


def test_an_image_in_a_data_uri_moves_into_the_file():
    b = Builder()
    b.quad(b.material("d", texture=b.texture(b.image(png_bytes(256, (9, 9, 9)), as_data_uri=True))))
    gltf, binchunk, _ = repaint(b, 256)
    assert "uri" not in gltf["images"][0] and color_at(gltf, binchunk, 0) == RED


def test_a_compressed_twin_of_the_image_is_dropped():
    # A viewer that supports KTX2 would go on showing the old picture.
    b = Builder()
    texture = b.texture(b.image(png_bytes(256, (9, 9, 9))))
    b.gltf["textures"][texture]["extensions"] = {"KHR_texture_basisu": {"source": 1}}
    b.gltf["images"].append({"bufferView": b.view(b"ktx2 data"), "mimeType": "image/ktx2"})
    b.quad(b.material("k", texture=texture))
    gltf, binchunk, _ = repaint(b)
    assert "extensions" not in gltf["textures"][texture] and color_at(gltf, binchunk, 0) == RED


def test_an_image_that_is_only_ktx2_is_refused():
    b = Builder()
    b.quad(b.material("k", texture=0))
    b.gltf["images"] = [{"uri": "data:image/ktx2;base64,AAAA"}]
    b.gltf["textures"] = [{"extensions": {"KHR_texture_basisu": {"source": 0}}}]
    with pytest.raises(InputError, match="KTX2"):
        repaint(b)


@pytest.mark.parametrize("uri", ["../../etc/passwd", "file:///etc/passwd", "https://example.com/a.png"])
def test_an_image_outside_the_file_is_refused(uri):
    b = Builder()
    b.quad(b.material("k", texture=0))
    b.gltf["images"], b.gltf["textures"] = [{"uri": uri}], [{"source": 0}]
    with pytest.raises(InputError, match="external"):
        repaint(b)


# ── compressed geometry ──────────────────────────────────────────────────────


@pytest.mark.skipif(not shutil.which(GLTFPACK_BIN), reason="needs gltfpack")
@pytest.mark.parametrize("options", [["-cc"], ["-cc", "-ce", "khr"], []])
def test_a_compressed_model_stays_compressed(tmp_path, options):
    (tmp_path / "in.glb").write_bytes(textured_quad())
    subprocess.run([GLTFPACK_BIN, "-kn", "-i", tmp_path / "in.glb", "-o", tmp_path / "out.glb", *options], check=True)
    packed = (tmp_path / "out.glb").read_bytes()
    before, before_bin = gr.read_glb(packed)
    after, after_bin, _ = repaint(packed)
    assert structure(after) == structure(before) and after["extensionsRequired"]
    image_view = before["images"][0]["bufferView"]
    for i, view in enumerate(before["bufferViews"]):
        if view.get("buffer") == 0 and i != image_view:
            assert view_bytes(before, before_bin, i) == view_bytes(after, after_bin, i)
        packed_view = view.get("extensions", {})
        assert after["bufferViews"][i].get("extensions", {}) == packed_view
        for ext in packed_view.values():  # these offsets do not move, so the bytes must not either
            span = slice(ext.get("byteOffset", 0), ext.get("byteOffset", 0) + ext["byteLength"])
            assert before_bin[span] == after_bin[span]
    assert color_at(after, after_bin, 0) == RED


# ── hostile files ────────────────────────────────────────────────────────────


def test_not_a_glb():
    with pytest.raises(InputError, match="GLB"):
        gr.read_glb(b"<html>502 Bad Gateway</html>")


def broken(edit):
    b = Builder()
    b.quad(b.material("m", texture=b.texture(b.image(png_bytes(64, (1, 1, 1))))))
    edit(b.gltf)
    return b


@pytest.mark.parametrize("edit", [
    lambda g: g["scenes"][0].update(nodes="abc"),
    lambda g: g.update(scene=5),
    lambda g: g["textures"][0].update(source=9),
    lambda g: g["images"][0].update(bufferView=99),
    lambda g: g["meshes"][0].update(primitives=[3]),
    lambda g: g["materials"][0].update(pbrMetallicRoughness=[]),
    lambda g: g["bufferViews"][0].update(byteLength=-8),
    lambda g: g["materials"][0].update(alphaCutoff=float("nan")),
    lambda g: g.update(extras=json.loads("[" * 900 + "]" * 900)),
])
def test_a_damaged_file_is_the_callers_fault_or_harmless(edit):
    try:
        repaint(broken(edit))
    except InputError:
        pass


def test_node_loops_and_long_chains_end():
    b = broken(lambda g: None)
    chain = 5000
    b.gltf["nodes"] += [{"children": [i + 2]} for i in range(chain)] + [{"children": [1]}]
    b.gltf["scenes"][0]["nodes"].append(1)
    assert color_at(*repaint(b)[:2], 0) == RED


def test_overlapping_views_do_not_multiply():
    b = broken(lambda g: None)
    b.view(np.random.default_rng(0).bytes(1_000_000))
    b.gltf["bufferViews"] += [{"buffer": 0, "byteOffset": 0, "byteLength": len(b.bin)}] * 300
    out, _ = gr.repaint_base_color(b.glb(), 512, red)
    assert len(out) < 2_000_000


def test_an_error_while_painting_is_not_blamed_on_the_file():
    def fail(base, work):
        raise KeyError("a bug")

    with pytest.raises(KeyError):
        repaint(textured_quad(), paint=fail)

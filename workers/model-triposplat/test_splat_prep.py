"""Build-time guard for the pre-inference path. Run: python test_splat_prep.py"""

import base64
import io
import struct
import unittest

from PIL import Image

import splat_prep as sp


def _png_uri(mode="RGBA", size=(8, 8)):
    buf = io.BytesIO()
    Image.new(mode, size, (200, 10, 10, 255)[: len(mode)]).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


class SplatPrepTests(unittest.TestCase):
    def test_data_uri_decodes_to_rgba(self):
        img = sp.decode_image(_png_uri("RGB"), fetch=lambda u: b"")
        self.assertEqual(img.mode, "RGBA")
        self.assertEqual(img.size, (8, 8))

    def test_https_goes_through_fetch(self):
        raw = base64.b64decode(_png_uri().split(",", 1)[1])
        seen = []
        img = sp.decode_image("https://example.com/a.png", fetch=lambda u: seen.append(u) or raw)
        self.assertEqual(seen, ["https://example.com/a.png"])
        self.assertEqual(img.size, (8, 8))

    def test_other_schemes_never_reach_fetch(self):
        for src in ("http://example.com/a.png", "file:///etc/passwd", "gs://b/o", "ftp://x/y"):
            with self.assertRaises(ValueError):
                sp.decode_image(src, fetch=lambda u: self.fail("fetch called"))

    def test_malformed_payloads_rejected(self):
        for src in ("data:image/png;base64,!!!", "data:image/png,abc", "data:image/png;base64,AAAA"):
            with self.assertRaises(ValueError):
                sp.decode_image(src, fetch=lambda u: b"")

    def test_gaussian_bounds(self):
        self.assertEqual(sp.clamp_gaussians(None), sp.DEFAULT_GAUSSIANS)
        self.assertEqual(sp.clamp_gaussians(262144), 262144)
        self.assertEqual(sp.clamp_gaussians(32768), 32768)
        # Upstream TripoSplatPipeline asserts num_gaussians >= 32768; a lower
        # count must be refused as input, not crash the job on the GPU.
        for bad in (0, 8192, 32767, 262145, True, "40000", 40000.5):
            with self.assertRaises(ValueError):
                sp.clamp_gaussians(bad)

    def test_only_png_jpeg_webp_reach_a_decoder(self):
        # Every other Pillow plugin carries open advisories on the Pillow 12
        # line Python 3.10 is held to, so a caller's bytes never reach one.
        def encoded(fmt):
            buf = io.BytesIO()
            Image.new("RGB", (8, 8), (200, 10, 10)).save(buf, format=fmt)
            return buf.getvalue()

        for fmt in ("PNG", "JPEG", "WEBP"):
            self.assertEqual(sp.open_rgba(encoded(fmt)).size, (8, 8))
        for fmt in ("TIFF", "GIF", "BMP"):
            with self.assertRaises(ValueError):
                sp.open_rgba(encoded(fmt))

    def test_weight_staging_manifest(self):
        paths = sp.pipeline_weight_paths("/tmp/w/")
        self.assertEqual(
            set(paths),
            {"ckpt_path", "decoder_path", "dinov3_path", "flux2_vae_encoder_path", "rmbg_path"},
        )
        self.assertEqual(paths["dinov3_path"], "/tmp/w/clip_vision/dino_v3_vit_h.safetensors")
        names = sp.weight_blob_names("/triposplat/")
        self.assertEqual(len(names), 5)
        self.assertIn("triposplat/vae/flux2-vae.safetensors", names)
        self.assertTrue(all(n.endswith(".safetensors") for n in names))

    def test_blob_names(self):
        self.assertEqual(sp.splat_blob_name("t1", "ply"), "raw-splats/triposplat/t1.ply")
        with self.assertRaises(ValueError):
            sp.splat_blob_name("t1", "exe")
        self.assertEqual(sp.splat_public_url("b", "x/y.ply"), "https://storage.googleapis.com/b/x/y.ply")

    def test_uploads_carry_a_type_and_a_download_name_per_format(self):
        self.assertEqual(sp.splat_upload_headers("t1", "ply"), {
            "content_type": "application/x-ply",
            "content_disposition": 'attachment; filename="triposplat-t1.ply"',
        })
        self.assertEqual(sp.splat_upload_headers("t1", "splat")["content_disposition"],
                         'attachment; filename="triposplat-t1.splat"')
        with self.assertRaises(ValueError):
            sp.splat_upload_headers("t1", "exe")


PLY_PROPS = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
             "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]


def _splat(n, alpha=255, pos=(0.0, 1.0, 2.0)):
    out = bytearray()
    for _ in range(n):
        out += struct.pack("<6f", *pos, 0.01, 0.01, 0.01) + bytes([200, 100, 50, alpha, 255, 128, 128, 128])
    return bytes(out)


def _ply(n, props=PLY_PROPS, body_floats=None, fmt="binary_little_endian"):
    header = f"ply\nformat {fmt} 1.0\nelement vertex {n}\n"
    header += "".join(f"property float {p}\n" for p in props) + "end_header\n"
    floats = body_floats if body_floats is not None else [0.5] * (n * len(props))
    return header.encode() + struct.pack(f"<{len(floats)}f", *floats)


class SplatOutputValidationTests(unittest.TestCase):
    """A job is only marked done once its files parse as the format claimed."""

    def test_well_formed_outputs_pass_and_report_the_count(self):
        self.assertEqual(sp.validate_splat_outputs(_ply(4), _splat(4)), 4)

    def test_empty_or_ragged_splat_is_rejected(self):
        for bad in (b"", _splat(3)[:-5]):
            with self.assertRaises(sp.InvalidSplatOutput):
                sp.validate_splat_outputs(_ply(3), bad)

    def test_non_finite_positions_are_rejected(self):
        with self.assertRaises(sp.InvalidSplatOutput):
            sp.validate_splat_outputs(_ply(2), _splat(1) + _splat(1, pos=(float("nan"), 0.0, 0.0)))

    def test_fully_transparent_splat_is_rejected(self):
        with self.assertRaises(sp.InvalidSplatOutput):
            sp.validate_splat_outputs(_ply(3), _splat(3, alpha=0))

    def test_ply_must_be_binary_3dgs_with_a_matching_body(self):
        cases = {
            "not a ply": b"glTF" + b"\0" * 64,
            "ascii": _ply(2, fmt="ascii"),
            "missing gaussian props": _ply(2, props=["x", "y", "z"]),
            "truncated body": _ply(2)[:-4],
        }
        for label, ply in cases.items():
            with self.subTest(label), self.assertRaises(sp.InvalidSplatOutput):
                sp.validate_splat_outputs(ply, _splat(2))

    def test_ply_and_splat_must_describe_the_same_gaussians(self):
        with self.assertRaises(sp.InvalidSplatOutput):
            sp.validate_splat_outputs(_ply(5), _splat(4))

    def test_an_invalid_output_is_never_classified_as_bad_input(self):
        # main.py turns ValueError into an "input" failure that is not refunded.
        self.assertFalse(issubclass(sp.InvalidSplatOutput, ValueError))


if __name__ == "__main__":
    unittest.main()

"""Build-time gate for the USD check service. No network.

A well-formed layered stage with variant sets must report zero usdchecker errors,
and a stage with a real defect must report that defect, so the gate proves the
validators actually run rather than returning an empty report.

    python test_check.py
"""

from __future__ import annotations

import os
import tempfile
import unittest
from unittest import mock

os.environ.setdefault("API_KEY", "build-gate")

from fastapi.testclient import TestClient  # noqa: E402

import isolate  # noqa: E402
import main  # noqa: E402

GOOD = b"""#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 0.01
    upAxis = "Z"
)

class Xform "Library"
{
    def Cube "Block"
    {
        double size = 10
    }
}

def Xform "World" (
    variants = {
        string size = "big"
    }
    prepend variantSets = "size"
)
{
    def Cube "Part" (
        prepend references = </Library/Block>
    )
    {
    }
    variantSet "size" = {
        "big" {
            over "Part"
            {
                double size = 20
            }
        }
        "small" {
            over "Part"
            {
                double size = 5
            }
        }
    }
}
"""

BAD = b"""#usda 1.0
(
    metersPerUnit = 0.01
    upAxis = "Z"
)

def Xform "A"
{
    def Mesh "Broken"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 9]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    }
}
"""


def usdz(usda: bytes) -> bytes:
    # UsdUtils writes the 64-byte aligned, uncompressed package the format requires.
    from pxr import UsdUtils

    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "stage.usda")
        out = os.path.join(d, "stage.usdz")
        with open(src, "wb") as f:
            f.write(usda)
        assert UsdUtils.CreateNewUsdzPackage(src, out)
        with open(out, "rb") as f:
            return f.read()


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.auth = {"Authorization": "Bearer build-gate"}

    def post(self, body: bytes, ctype="application/octet-stream", auth=True):
        return self.client.post("/validate", content=body, headers={**(self.auth if auth else {}), "content-type": ctype})

    def test_rejects_without_key(self):
        self.assertEqual(self.post(GOOD, auth=False).status_code, 401)

    def test_rejects_empty_body(self):
        self.assertEqual(self.post(b"").status_code, 400)

    def test_good_layered_stage_passes_usdchecker(self):
        r = self.post(GOOD)
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["usdchecker"]["errors"], [], body["usdchecker"]["errors"])
        self.assertTrue(body["passed"])
        self.assertTrue(body["openusd"])
        self.assertGreater(body["usdchecker"]["validators"], 0)
        self.assertGreater(body["asset_validator"]["rules"], 0)

    def test_usdz_package_is_read(self):
        r = self.post(usdz(GOOD), "model/vnd.usdz+zip")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["usdchecker"]["errors"], [])
        self.assertNotIn("/tmp/", r.text, "server paths must not reach the caller")

    def test_a_defective_stage_is_reported(self):
        r = self.post(BAD)
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertFalse(body["passed"])
        self.assertTrue(body["usdchecker"]["errors"], "the out-of-range face index must be an error")

    def test_inspect_reports_units_axis_variants_arcs_and_size(self):
        r = self.client.post("/inspect", content=GOOD, headers={**self.auth, "content-type": "model/vnd.usda"})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["stage"]["up_axis"], "Z")
        self.assertAlmostEqual(body["stage"]["meters_per_unit"], 0.01)
        self.assertEqual(body["stage"]["default_prim"], "/World")
        self.assertEqual([(v["prim"], v["set"], v["selection"]) for v in body["variant_sets"]], [("/World", "size", "big")])
        self.assertEqual(sorted(v["variants"] for v in body["variant_sets"])[0], ["big", "small"])
        self.assertEqual([(a["prim"], a["kind"], a["target"]) for a in body["arcs"]], [("/World/Part", "reference", "/Library/Block")])
        # The big variant: a 20 unit cube at 0.01 m per unit is 0.2 m.
        self.assertEqual(body["bounds"]["size_m"], [0.2, 0.2, 0.2])
        self.assertNotIn("/tmp/", r.text)

    def test_inspect_tells_payloads_from_references(self):
        stage = GOOD.replace(b"prepend references", b"prepend payload")
        r = self.client.post("/inspect", content=stage, headers=self.auth)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([(a["prim"], a["kind"], a["target"]) for a in r.json()["arcs"]], [("/World/Part", "payload", "/Library/Block")])

    def test_a_body_past_the_limit_is_refused_without_a_declared_length(self):
        chunks = iter([b"x" * 600, b"x" * 600])
        with mock.patch.object(main, "MAX_BYTES", 1000):
            r = self.client.post("/validate", content=chunks, headers=self.auth)
        self.assertEqual(r.status_code, 413, r.text)

    def test_a_failure_of_ours_is_a_500(self):
        with mock.patch.object(isolate, "run", side_effect=isolate.CheckError("failed", "secret detail")):
            r = self.post(GOOD)
        self.assertEqual(r.status_code, 500)
        self.assertNotIn("secret", r.text)

    def test_a_file_outside_the_upload_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            other = os.path.join(d, "other.usda")
            with open(other, "wb") as f:
                f.write(GOOD)
            stage = b'#usda 1.0\ndef Xform "A" (\n    prepend references = @%s@\n)\n{\n}\n' % other.encode()
            for endpoint in ("/validate", "/inspect"):
                r = self.client.post(endpoint, content=stage, headers=self.auth)
                self.assertEqual(r.status_code, 400, r.text)
                self.assertNotIn("Library", r.text)

    def test_a_stage_that_crashes_the_parser_does_not_stop_the_service(self):
        deep = b"#usda 1.0\n" + b'def "a"\n{\n' * 100_000 + b"}\n" * 100_000
        self.assertIn(self.post(deep).status_code, (400, 422))
        self.assertEqual(self.post(GOOD).status_code, 200)

    def test_a_small_file_that_expands_without_end_is_stopped(self):
        levels = ['class Xform "L0"\n{\n}\n']
        for i in range(1, 9):
            levels.append('class Xform "L%d"\n{\n' % i + "".join(
                'def Xform "c%d" (\n prepend references = </L%d>\n)\n{\n}\n' % (j, i - 1) for j in range(10)) + "}\n")
        bomb = "#usda 1.0\n" + "".join(levels)
        self.assertLess(len(bomb), 6000)
        with mock.patch.object(isolate, "TIMEOUT_SECONDS", 5):
            self.assertEqual(self.post(bomb.encode()).status_code, 422)

    def test_inspect_requires_the_key(self):
        r = self.client.post("/inspect", content=GOOD, headers={"content-type": "model/vnd.usda"})
        self.assertEqual(r.status_code, 401)

    def test_garbage_is_a_400_with_a_reason(self):
        r = self.post(b"this is not usd at all")
        self.assertEqual(r.status_code, 400)
        self.assertIn("OpenUSD could not open", r.json()["detail"])


if __name__ == "__main__":
    unittest.main()

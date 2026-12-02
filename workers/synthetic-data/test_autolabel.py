"""Auto-label export tests: CVAT mask coding round-trips, XML is well formed, COCO loads.

Pure numpy and pycocotools, no torch. Run: python test_autolabel.py
"""

import unittest
import xml.etree.ElementTree as ET

import numpy as np
from pycocotools.coco import COCO

import autolabel


def blob(h=40, w=60):
    m = np.zeros((h, w), dtype=bool)
    m[5:20, 10:30] = True
    m[12:30, 25:45] = True
    return m


class CvatMaskCoding(unittest.TestCase):
    def test_round_trips(self):
        m = blob()
        f = autolabel.cvat_rle(m)
        back = autolabel.mask_from_cvat(f["rle"], f["left"], f["top"], f["width"], f["height"], *m.shape)
        self.assertTrue(np.array_equal(back, m))

    def test_starts_with_zero_run_even_when_first_pixel_is_set(self):
        m = np.ones((4, 4), dtype=bool)
        self.assertEqual(autolabel.cvat_rle(m)["rle"], "0, 16")

    def test_empty_mask_has_no_element(self):
        self.assertIsNone(autolabel.cvat_rle(np.zeros((5, 5), dtype=bool)))


def sample_images():
    return [
        {"name": "a & b.jpg", "width": 60, "height": 40, "masks": [
            {"label": "pallet", "mask": blob(), "score": 0.95, "review": False},
            {"label": "pallet", "mask": np.roll(blob(), 3, axis=1), "score": 0.7, "review": True},
            {"label": "pallet", "mask": np.zeros((40, 60), dtype=bool), "score": 0.9, "review": False},
        ]}
    ]


class Exports(unittest.TestCase):
    def test_cvat_xml_is_well_formed_and_flags_review(self):
        root = ET.fromstring(autolabel.cvat_xml(sample_images(), ["pallet"], 'task "x"'))
        image = root.find("image")
        self.assertEqual(image.get("name"), "a & b.jpg")
        masks = image.findall("mask")
        self.assertEqual(len(masks), 2)
        self.assertEqual([m.find("attribute").text for m in masks], ["false", "true"])
        self.assertEqual(root.find("version").text, "1.1")

    def test_coco_loads_and_masks_match(self):
        import json, tempfile, os
        doc = autolabel.coco_from_masks(sample_images(), ["pallet"], {"description": "t"})
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(doc, f)
        coco = COCO(f.name)
        os.unlink(f.name)
        anns = coco.loadAnns(coco.getAnnIds())
        self.assertEqual(len(anns), 2)
        self.assertTrue(np.array_equal(coco.annToMask(anns[0]).astype(bool), blob()))
        self.assertEqual(anns[1]["attributes"]["review"], True)


if __name__ == "__main__":
    unittest.main()

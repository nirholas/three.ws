"""Build-gate tests: recipe mirror, label writers, alignment filter, task key.

Pure numpy and pycocotools, no Blender, so they run during `docker build`.
Run: API_KEY=x GCS_BUCKET=x python test_synthetic.py
"""

import copy
import hashlib
import json
import re
import unittest

import numpy as np
from pycocotools import mask as mask_utils
from pycocotools.coco import COCO

import labels
import photoreal
from recipe_mirror import LIMITS, RecipeError, asset_names, check_recipe, material_jitter_on

RECIPE = json.loads(
    '{"version":1,"name":"t","seed":7,"classes":[{"id":1,"name":"mug","source":{"type":"glb","url":"https://example.com/a.glb"},"weight":1},'
    '{"id":2,"name":"chair","source":{"type":"glb","url":"https://example.com/b.glb"},"weight":1}],"scene":{"type":"tabletop"},'
    '"objects_per_image":[2,6],"randomize":{"yaw_deg":[0,360],"tilt_deg":[0,10],"scale":[0.9,1.1],"light_intensity":[0.6,1.6],'
    '"color_temp_k":[3500,7500],"hdri":true,"distractors":[0,4],"max_occlusion":0.6,"fov_deg":[40,60],"distance":[1.5,4],"elevation_deg":[15,60]},'
    '"sensor":{"channels":["rgb","depth","normals","instance","semantic"],"noise_sigma":0},"images":20,"resolution":[640,480],'
    '"formats":["coco","yolo","kitti"],"photoreal":false}'
)


class RecipeMirror(unittest.TestCase):
    def test_valid_recipe_passes(self):
        self.assertEqual(check_recipe(copy.deepcopy(RECIPE))["images"], 20)

    def test_indoor_is_refused_plainly(self):
        r = copy.deepcopy(RECIPE)
        r["scene"]["type"] = "indoor"
        with self.assertRaisesRegex(RecipeError, "indoor"):
            check_recipe(r)

    def test_out_of_range_fields_are_named(self):
        r = copy.deepcopy(RECIPE)
        r["randomize"]["fov_deg"] = [5, 60]
        with self.assertRaisesRegex(RecipeError, "fov_deg"):
            check_recipe(r)
        r = copy.deepcopy(RECIPE)
        r["images"] = LIMITS["max_images"] + 1
        with self.assertRaises(RecipeError):
            check_recipe(r)

    def test_photoreal_image_cap(self):
        r = copy.deepcopy(RECIPE)
        r["photoreal"] = True
        r["images"] = LIMITS["photoreal_max_images"] + 1
        with self.assertRaises(RecipeError):
            check_recipe(r)


class MaterialsAndDistractorAssets(unittest.TestCase):
    def test_older_recipes_get_identity_material_ranges(self):
        r = check_recipe(copy.deepcopy(RECIPE))
        self.assertEqual(r["randomize"]["hue_shift_deg"], [0, 0])
        self.assertEqual(r["randomize"]["saturation"], [1, 1])
        self.assertEqual(r["randomize"]["tint"], [0, 0])
        self.assertEqual(r["distractor_assets"], [])
        self.assertFalse(material_jitter_on(r["randomize"]))

    def test_material_ranges_are_checked(self):
        r = copy.deepcopy(RECIPE)
        r["randomize"]["hue_shift_deg"] = [-90, 90]
        r["randomize"]["texture_noise"] = [0, 0.5]
        self.assertTrue(material_jitter_on(check_recipe(r)["randomize"]))
        only_tint = copy.deepcopy(RECIPE)
        only_tint["randomize"]["tint"] = [0, 0.6]
        self.assertTrue(material_jitter_on(check_recipe(only_tint)["randomize"]))
        for key, bad in (("hue_shift_deg", [-200, 0]), ("saturation", [0, 3]), ("brightness", [0.1, 1]), ("texture_noise", [0, 1.5]), ("tint", [0, 1.2])):
            r = copy.deepcopy(RECIPE)
            r["randomize"][key] = bad
            with self.assertRaisesRegex(RecipeError, key):
                check_recipe(r)

    def test_distractor_assets_extend_the_asset_map(self):
        r = copy.deepcopy(RECIPE)
        r["distractor_assets"] = [{"name": "barrel", "source": {"type": "catalog", "id": "Barrel_01"}}]
        self.assertEqual(asset_names(check_recipe(r)), {"mug", "chair", "barrel"})

    def test_distractor_assets_may_not_collide_or_overflow(self):
        r = copy.deepcopy(RECIPE)
        r["distractor_assets"] = [{"name": "mug", "source": {"type": "catalog", "id": "x"}}]
        with self.assertRaisesRegex(RecipeError, "already a class"):
            check_recipe(r)
        r = copy.deepcopy(RECIPE)
        r["distractor_assets"] = [{"name": f"d{i}", "source": {}} for i in range(LIMITS["max_distractor_assets"] + 1)]
        with self.assertRaisesRegex(RecipeError, "at most"):
            check_recipe(r)
        r = copy.deepcopy(RECIPE)
        r["distractor_assets"] = [{"name": "Bad Name"}]
        with self.assertRaisesRegex(RecipeError, "lowercase"):
            check_recipe(r)


class TaskKey(unittest.TestCase):
    assets = {"mug": "https://example.com/a.glb", "chair": "https://example.com/b.glb"}

    def test_stable_40_hex_and_key_order_independent(self):
        a = labels.task_key(RECIPE, self.assets)
        self.assertRegex(a, r"^[0-9a-f]{40}$")
        shuffled = dict(reversed(list(RECIPE.items())))
        self.assertEqual(a, labels.task_key(shuffled, dict(reversed(list(self.assets.items())))))

    def test_changes_with_inputs(self):
        base = labels.task_key(RECIPE, self.assets)
        r2 = copy.deepcopy(RECIPE)
        r2["seed"] = 8
        self.assertNotEqual(base, labels.task_key(r2, self.assets))
        self.assertNotEqual(base, labels.task_key(RECIPE, {**self.assets, "mug": "https://example.com/c.glb"}))
        self.assertNotEqual(base, labels.task_key(RECIPE, self.assets, photoreal=True))
        self.assertNotEqual(base, labels.task_key(RECIPE, self.assets, version="other"))

    def test_recipe_hash_matches_the_js_canonical_hash(self):
        self.assertEqual(labels.recipe_hash(RECIPE), hashlib.sha256(labels.canonical_json(RECIPE).encode()).hexdigest())


def scene():
    inst = np.zeros((48, 64), dtype=np.uint16)
    inst[5:15, 10:30] = 1
    inst[20:40, 40:60] = 2
    inst[30:33, 5:8] = 3  # 9 pixels, below the minimum
    return inst


class Coco(unittest.TestCase):
    def setUp(self):
        self.inst = scene()
        self.records = labels.instance_records(
            self.inst,
            [{"instance": 1, "category_id": 1}, {"instance": 2, "category_id": 2, "occlusion": 0.3, "truncation": 0.1}, {"instance": 3, "category_id": 1}],
        )

    def test_small_instances_dropped_and_boxes_exact(self):
        self.assertEqual([r["instance"] for r in self.records], [1, 2])
        self.assertEqual(self.records[0]["bbox"], [10.0, 5.0, 20.0, 10.0])
        self.assertEqual(self.records[0]["area"], 200)
        self.assertEqual(self.records[1]["bbox"], [40.0, 20.0, 20.0, 20.0])

    def test_rle_decodes_to_the_source_mask(self):
        for r in self.records:
            rle = {"size": r["segmentation"]["size"], "counts": r["segmentation"]["counts"].encode("ascii")}
            decoded = mask_utils.decode(rle).astype(bool)
            self.assertTrue(np.array_equal(decoded, self.inst == r["instance"]))
            self.assertEqual(int(mask_utils.area(rle)), r["area"])
            self.assertEqual(list(mask_utils.toBbox(rle)), r["bbox"])

    def test_document_loads_in_pycocotools(self):
        images = [{"id": 0, "file_name": "images/000000.png", "width": 64, "height": 48}]
        anns = [{**r, "image_id": 0} for r in self.records]
        cats = [{"id": 1, "name": "mug", "supercategory": "object"}, {"id": 2, "name": "chair", "supercategory": "object"}]
        doc = labels.coco_document(images, anns, cats, {"description": "t"})
        self.assertEqual([a["id"] for a in doc["annotations"]], [1, 2])
        self.assertTrue(all(a["iscrowd"] == 0 for a in doc["annotations"]))
        import os, tempfile

        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "coco.json")
            with open(path, "w") as fh:
                json.dump(doc, fh)
            coco = COCO(path)
        self.assertEqual(len(coco.getAnnIds()), 2)
        self.assertTrue(np.array_equal(coco.annToMask(coco.anns[2]).astype(bool), self.inst == 2))

    def test_yolo_normalized_and_zero_based(self):
        lines = labels.yolo_lines(self.records, 64, 48, {1: 0, 2: 1})
        cls, cx, cy, w, h = lines[0].split()
        self.assertEqual(cls, "0")
        self.assertAlmostEqual(float(cx), (10 + 10) / 64, places=5)
        self.assertAlmostEqual(float(cy), (5 + 5) / 48, places=5)
        self.assertAlmostEqual(float(w), 20 / 64, places=5)
        self.assertAlmostEqual(float(h), 10 / 48, places=5)
        self.assertTrue(lines[1].startswith("1 "))

    def test_kitti_fields(self):
        recs = copy.deepcopy(self.records)
        recs[1]["box3d"] = {"dims_hwl": [1.0, 0.5, 0.7], "location": [0.1, 0.2, 3.0], "rotation_y": 0.5, "alpha": 0.25}
        lines = labels.kitti_lines(recs, {1: "mug", 2: "chair"})
        f = lines[1].split()
        self.assertEqual(f[0], "chair")
        self.assertEqual(f[1], "0.10")  # truncation
        self.assertEqual(f[2], "1")  # occlusion 0.3 -> partly
        self.assertEqual(f[4:8], ["40.00", "20.00", "60.00", "40.00"])
        self.assertEqual(f[8:11], ["1.00", "0.50", "0.70"])
        self.assertEqual(len(f), 15)

    def test_histogram_and_stats(self):
        hist = labels.class_histogram([self.records], {1: "mug", 2: "chair"})
        self.assertEqual(hist, {"mug": 1, "chair": 1})
        stats = labels.image_label_stats(self.records)
        self.assertEqual((stats["instances"], stats["min_area"], stats["max_area"]), (2, 200, 400))
        self.assertEqual(labels.image_label_stats([])["instances"], 0)


class AppearanceDiversity(unittest.TestCase):
    """The report measures how much the rendered objects actually vary."""

    @staticmethod
    def frame(colour):
        rgb = np.zeros((20, 20, 3), dtype=np.uint8)
        rgb[5:15, 5:15] = colour
        mask = np.zeros((20, 20), dtype=bool)
        mask[5:15, 5:15] = True
        return rgb, mask

    def test_visible_colour_is_the_mean_of_the_masked_pixels(self):
        h, s, v = labels.visible_hsv(*self.frame((255, 0, 0)))
        self.assertAlmostEqual(h, 0.0)
        self.assertAlmostEqual(s, 1.0)
        self.assertAlmostEqual(v, 1.0)
        self.assertIsNone(labels.visible_hsv(np.zeros((4, 4, 3)), np.zeros((4, 4), dtype=bool)))

    @staticmethod
    def dataset(colours, occlusions=None):
        per_image, annotations = [], []
        for i, hsv in enumerate(colours):
            per_image.append({"image_id": i, "colors": {"1": hsv}})
            annotations.append({"image_id": i, "instance": 1, "category_id": 1, "occlusion": (occlusions or [0.0] * len(colours))[i]})
        return per_image, annotations

    def test_one_colour_has_no_spread_and_opposite_colours_do(self):
        same = labels.appearance_diversity(*self.dataset([[0.1, 0.8, 0.6]] * 4), {1: "box"})["box"]
        self.assertEqual(same["instances"], 4)
        self.assertAlmostEqual(same["hue_spread_deg"], 0.0, places=3)
        self.assertAlmostEqual(same["saturation_sd"], 0.0)
        wheel = labels.appearance_diversity(*self.dataset([[k / 6, 0.9, 0.6] for k in range(6)]), {1: "box"})["box"]
        self.assertEqual(wheel["hue_spread_deg"], 180.0)

    def test_grey_instances_do_not_count_towards_hue(self):
        # Hue is meaningless at zero saturation: one red box among grey ones has no hue spread.
        out = labels.appearance_diversity(*self.dataset([[0.0, 0.9, 0.5], [0.4, 0.0, 0.5], [0.8, 0.0, 0.5]]), {1: "box"})["box"]
        self.assertAlmostEqual(out["hue_spread_deg"], 0.0, places=3)
        self.assertAlmostEqual(out["mean_saturation"], 0.3, places=4)

    def test_occluded_share_counts_instances_hidden_past_five_percent(self):
        out = labels.appearance_diversity(*self.dataset([[0.1, 0.5, 0.5]] * 4, [0.0, 0.03, 0.2, 0.6]), {1: "box"})["box"]
        self.assertEqual(out["occluded_share"], 0.5)
        self.assertAlmostEqual(out["mean_occlusion"], 0.2075, places=4)

    def test_classes_without_annotations_report_zero_instances(self):
        out = labels.appearance_diversity([], [], {1: "box", 2: "can"})
        self.assertEqual(out["can"]["instances"], 0)


class AlignmentFilter(unittest.TestCase):
    def test_iou_on_real_masks(self):
        a = np.zeros((20, 20), bool)
        a[0:10, 0:10] = True
        b = np.zeros((20, 20), bool)
        b[0:10, 5:15] = True
        self.assertAlmostEqual(labels.mask_iou(a, a), 1.0)
        self.assertAlmostEqual(labels.mask_iou(a, b), 50 / 150)
        self.assertEqual(labels.mask_iou(np.zeros((4, 4), bool), np.zeros((4, 4), bool)), 0.0)


class PhotorealGeometry(unittest.TestCase):
    def test_letterbox_roundtrip_keeps_silhouette(self):
        sil = np.zeros((480, 640), np.uint8)
        sil[100:300, 200:400] = 255
        canvas = photoreal.to_canvas(sil, 480, 832)
        self.assertEqual(canvas.shape, (480, 832))
        back = photoreal.from_canvas(canvas, 480, 640, resample=0)
        self.assertGreater(labels.mask_iou(sil > 0, back > 0), 0.99)

    def test_depth_hint_is_near_bright_and_background_black(self):
        d = np.zeros((10, 10), np.uint16)
        d[2:5, 2:5] = 1000
        d[6:9, 6:9] = 3000
        hint = photoreal.depth_control_image(d)
        self.assertEqual(hint[0, 0], 0)
        self.assertGreater(hint[3, 3], hint[7, 7])
        self.assertGreater(hint[7, 7], 0)

    def test_control_video_round_trips_through_the_codec(self):
        frame = np.zeros((64, 96, 3), np.uint8)
        frame[16:48, 24:72] = 220
        mp4 = photoreal.encode_control_video(frame, frames=8)
        out = photoreal.middle_frame(mp4)
        self.assertEqual(out.shape, frame.shape)
        self.assertGreater(labels.mask_iou(frame[..., 0] > 100, out[..., 0] > 100), 0.9)


class PhotorealRegistration(unittest.TestCase):
    """Cosmos draws its output about 6 px (at 480 rows) above the depth it was given, in every
    scene and every frame of the clip (measured 2026-12-02 on the first production job). Scored
    as is, correct crates fell to IoU 0.80 and were dropped. The frame is registered back onto
    the render by a small translation before the gate scores it."""

    class Threshold:
        """Stands in for SAM 2: the object is wherever the frame is bright."""

        def union_mask(self, frame, boxes):
            return frame[..., 0] > 128

    def scene(self):
        inst = np.zeros((480, 640), np.uint8)
        inst[200:300, 250:330] = 1
        inst[320:380, 400:470] = 2
        return inst

    def drawn(self, inst, dy, dx):
        frame = np.full(inst.shape + (3,), 40, np.uint8)
        ys, xs = np.nonzero(inst)
        frame[ys + dy, xs + dx] = 220
        return frame

    def test_a_constant_model_offset_is_registered_away(self):
        inst = self.scene()
        frame, score, shift = photoreal.align_frame(self.drawn(inst, -6, -1), inst, self.Threshold())
        self.assertEqual(shift, (6, 1))
        self.assertGreater(score, 0.99)
        self.assertTrue(((frame[..., 0] > 128) == (inst > 0)).all())

    def test_registration_cannot_rescue_a_frame_that_moved_too_far(self):
        inst = self.scene()
        _, score, shift = photoreal.align_frame(self.drawn(inst, -40, 0), inst, self.Threshold())
        self.assertLessEqual(abs(shift[0]), photoreal.MAX_SHIFT_PX)
        self.assertLess(score, photoreal.DEFAULT_IOU)

    def test_an_aligned_frame_is_left_alone(self):
        inst = self.scene()
        frame = self.drawn(inst, 0, 0)
        out, score, shift = photoreal.align_frame(frame, inst, self.Threshold())
        self.assertEqual(shift, (0, 0))
        self.assertEqual(score, 1.0)
        self.assertTrue((out == frame).all())


class PhotorealPrompt(unittest.TestCase):
    """Depth alone fixes the shapes, not what they are: with a generic prompt Cosmos turned a red
    oil barrel into a wooden drum and a ceramic cup while the labels still said barrel. The prompt
    names each labelled object with the colour it was rendered in, so the photo keeps matching
    its labels."""

    def scene(self):
        rgb = np.full((40, 60, 3), 200, np.uint8)
        inst = np.zeros((40, 60), np.uint8)
        inst[5:30, 5:20] = 1
        rgb[5:30, 5:20] = (190, 40, 35)  # red
        inst[10:30, 30:45] = 2
        rgb[10:30, 30:45] = (110, 70, 35)  # brown
        inst[30:38, 50:58] = 3  # an unlabelled distractor
        rgb[30:38, 50:58] = (240, 240, 240)
        return rgb, inst

    def test_colour_names(self):
        self.assertEqual(photoreal.colour_name([0.0, 0.8, 0.75]), "red")
        self.assertEqual(photoreal.colour_name([0.08, 0.7, 0.43]), "brown")
        self.assertEqual(photoreal.colour_name([0.6, 0.6, 0.7]), "blue")
        self.assertEqual(photoreal.colour_name([0.0, 0.02, 0.95]), "white")
        self.assertEqual(photoreal.colour_name([0.0, 0.05, 0.5]), "grey")
        self.assertEqual(photoreal.colour_name([0.3, 0.9, 0.05]), "black")

    def test_prompt_names_each_labelled_object_in_its_rendered_colour(self):
        rgb, inst = self.scene()
        prompt = photoreal.scene_prompt(rgb, inst, {1: "barrel", 2: "plastic_crate"})
        self.assertIn("a red barrel", prompt)
        self.assertIn("a brown plastic crate", prompt)
        self.assertIn("photorealistic", prompt)
        self.assertNotIn("natural materials", prompt)

    def test_repeated_objects_are_counted(self):
        rgb, inst = self.scene()
        rgb[10:30, 30:45] = (190, 40, 35)
        prompt = photoreal.scene_prompt(rgb, inst, {1: "barrel", 2: "barrel"})
        self.assertIn("two red barrels", prompt)

    def test_shading_does_not_turn_a_red_object_brown(self):
        # Seen live on 2026-12-02: two identical red lattice crates were named "a brown crate and
        # a red crate", because the shaded inside of one pulled its mean value under the brown
        # cutoff. The colour comes from the lit side of the object.
        rgb, inst = self.scene()
        rgb[5:30, 5:12] = (158, 99, 104)  # lit red plastic, value 0.62
        rgb[5:30, 12:20] = (90, 55, 58)  # the same plastic in shadow, value 0.35
        self.assertIn("a red barrel", photoreal.scene_prompt(rgb, inst, {1: "barrel"}))

    def test_no_labels_falls_back_to_the_generic_prompt(self):
        rgb, inst = self.scene()
        self.assertEqual(photoreal.scene_prompt(rgb, inst, {}), photoreal.PROMPT)

    def test_objects_by_image_reads_coco(self):
        coco = {
            "categories": [{"id": 1, "name": "barrel"}, {"id": 2, "name": "crate"}],
            "annotations": [
                {"image_id": 0, "instance": 3, "category_id": 1},
                {"image_id": 0, "instance": 5, "category_id": 2},
                {"image_id": 1, "attributes": {"instance": 2}, "category_id": 2},
            ],
        }
        self.assertEqual(photoreal.objects_by_image(coco), {0: {3: "barrel", 5: "crate"}, 1: {2: "crate"}})


class ModuleNames(unittest.TestCase):
    """The worker runs from /app with its own directory first on sys.path, so a worker module
    named like a third-party package replaces that package for every dependency. A local
    packaging.py broke SAM 2 (hydra imports packaging.version) inside the image."""

    def test_no_worker_module_shadows_a_third_party_package(self):
        from importlib.metadata import packages_distributions
        from pathlib import Path

        here = Path(__file__).resolve().parent
        local = {p.stem for p in here.glob("*.py")} | {p.stem for p in (here / "tools").glob("*.py")}
        taken = set(packages_distributions()) | {"packaging", "hydra", "sam2", "torch", "av", "httpx"}
        self.assertEqual(sorted(local & taken), [])


if __name__ == "__main__":
    unittest.main(verbosity=1)

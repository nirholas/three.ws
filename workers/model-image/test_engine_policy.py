"""Unit tests for engine_policy.py. No torch, no GPU, no network:

    cd workers/model-image && python3 -m unittest test_engine_policy -v
"""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

import engine_policy as p


class ModelSpecTest(unittest.TestCase):
    def test_default_is_the_nvidia_model(self):
        spec = p.model_spec(None)
        self.assertEqual(spec.key, "sana-sprint-1.6b")
        self.assertEqual(spec.publisher, "NVIDIA")
        self.assertEqual(spec.pipeline_class, "SanaSprintPipeline")

    def test_both_candidates_are_few_step_and_commercially_licensed(self):
        for key in ("sana-sprint-1.6b", "flux2-klein-4b"):
            spec = p.model_spec(key)
            self.assertLessEqual(spec.steps, 4)
            self.assertIn("Apache-2.0", spec.license)

    def test_every_model_is_pinned_and_lives_in_the_weights_bucket(self):
        for spec in p.MODELS.values():
            self.assertRegex(spec.hf_revision, r"^[0-9a-f]{40}$")
            self.assertEqual(p.weights_uri("three-ws-model-weights", spec), f"gs://three-ws-model-weights/image/{spec.key}")

    def test_flux2_klein_keeps_its_distilled_flag(self):
        self.assertEqual(dict(p.model_spec("flux2-klein-4b").pipeline_config), {"is_distilled": True})
        self.assertEqual(p.model_spec("sana-sprint-1.6b").pipeline_config, ())

    def test_key_is_normalized(self):
        self.assertEqual(p.model_spec("  FLUX2-Klein-4B ").key, "flux2-klein-4b")

    def test_unknown_model_fails_loudly(self):
        with self.assertRaises(ValueError) as ctx:
            p.model_spec("sdxl")
        self.assertIn("flux2-klein-4b", str(ctx.exception))


class DimsTest(unittest.TestCase):
    def test_square_is_one_megapixel(self):
        self.assertEqual(p.dims_for("1:1"), (1024, 1024))
        self.assertEqual(p.dims_for(None), (1024, 1024))

    def test_every_ratio_is_64_aligned_and_about_one_megapixel(self):
        for ar, (w, h) in p.ASPECT_DIMS.items():
            self.assertEqual(w % 64, 0, ar)
            self.assertEqual(h % 64, 0, ar)
            self.assertTrue(0.95e6 <= w * h <= 1.1e6, f"{ar}: {w}x{h}")
            a, b = (int(x) for x in ar.split(":"))
            self.assertAlmostEqual(w / h, a / b, delta=0.08, msg=ar)

    def test_unknown_ratio_names_the_accepted_ones(self):
        with self.assertRaises(ValueError) as ctx:
            p.dims_for("5:4")
        self.assertIn("16:9", str(ctx.exception))


class SeedTest(unittest.TestCase):
    def test_caller_seed_is_kept(self):
        self.assertEqual(p.resolve_seed(0), 0)
        self.assertEqual(p.resolve_seed(p.SEED_MAX), p.SEED_MAX)

    def test_missing_seed_is_drawn_and_in_range(self):
        self.assertEqual(p.resolve_seed(None, rand=lambda n: n - 1), p.SEED_MAX)
        for _ in range(50):
            self.assertTrue(0 <= p.resolve_seed(None) <= p.SEED_MAX)

    def test_bad_seeds_are_refused(self):
        for bad in (-1, p.SEED_MAX + 1, 1.5, "7", True):
            with self.assertRaises(ValueError, msg=repr(bad)):
                p.resolve_seed(bad)


class PromptTest(unittest.TestCase):
    def test_prompt_is_trimmed_and_control_characters_removed(self):
        self.assertEqual(p.clean_prompt("  a red fox\x00 sitting \n"), "a red fox  sitting")

    def test_empty_long_and_non_string_prompts_are_refused(self):
        for bad in ("", "   ", "x" * (p.PROMPT_MAX + 1), None, 42):
            with self.assertRaises(ValueError, msg=repr(bad)[:20]):
                p.clean_prompt(bad)


class StorageKeyTest(unittest.TestCase):
    UID = "0123456789abcdef0123456789abcdef"

    def test_served_and_shadow_images_have_separate_prefixes(self):
        now = datetime(2026, 12, 8, 23, 30, tzinfo=timezone.utc)
        self.assertEqual(p.object_key(now, self.UID), f"reference-images/selfhost/served/2026/12/08/{self.UID}.png")
        self.assertEqual(p.object_key(now, self.UID, shadow=True), f"reference-images/selfhost/shadow/2026/12/08/{self.UID}.png")

    def test_day_is_utc(self):
        local = datetime(2026, 12, 9, 1, 0, tzinfo=timezone(timedelta(hours=5)))
        self.assertIn("/2026/12/08/", p.object_key(local, self.UID))

    def test_uid_must_be_hex(self):
        for bad in ("", "../../etc/passwd", "G" * 32, self.UID[:-1]):
            with self.assertRaises(ValueError):
                p.object_key(datetime.now(timezone.utc), bad)

    def test_public_url(self):
        self.assertEqual(p.public_url("b", "k/x.png"), "https://storage.googleapis.com/b/k/x.png")


if __name__ == "__main__":
    unittest.main()

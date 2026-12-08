"""Tests for main.py: request validation, seeds, the duration limit, task wiring
and the upload path.

No torch, no GPU, no weights: `_load_model` is replaced with one that installs a
sampler with KimodoSampler's `sample()` contract. That sampler returns real SOMA
77-joint positions (the walking T-pose fixture from test_soma_to_clip.py,
perturbed by the seed), so the request runs the worker's real conversion,
serialization and upload code end to end. Kimodo's own diffusion is not
exercised here; on-GPU generation is proven by the deployed service's smoke run
(README "Verify").

Run (from this directory):
    python3 -m unittest discover -p 'test_*.py'
"""

from __future__ import annotations

import asyncio
import json
import os
import unittest

import numpy as np

os.environ.setdefault("API_KEY", "test-key")
os.environ.setdefault("GCS_BUCKET", "test-bucket")

import main  # noqa: E402  (env vars must be set first)
from fastapi.testclient import TestClient  # noqa: E402
from kimodo_sampler import ALLOWED_MODELS, KimodoSampler, first_sample_positions  # noqa: E402
from test_soma_to_clip import walking_soma  # noqa: E402

AUTH = {"authorization": "Bearer test-key"}


class SeededSampler:
    """KimodoSampler's `sample()` contract over real SOMA positions. The seed
    drives deterministic jitter on every joint, so equal seeds give equal
    motion and different seeds give different motion, the property the worker
    promises."""

    fps = 30

    def __init__(self):
        self.calls: list[dict] = []

    def sample(self, prompt: str, n_frames: int, seed=None):
        self.calls.append({"prompt": prompt, "n_frames": n_frames, "seed": seed})
        base = walking_soma(n_frames)
        rng = np.random.default_rng(seed)
        return base + rng.normal(0.0, 0.01, size=base.shape)


class RecordingBlob:
    def __init__(self, store: dict, name: str):
        self._store = store
        self._name = name

    def upload_from_string(self, data, content_type=None):
        self._store[self._name] = (data, content_type)


class RecordingBucket:
    def __init__(self):
        self.objects: dict[str, tuple] = {}

    def blob(self, name: str) -> RecordingBlob:
        return RecordingBlob(self.objects, name)


class WorkerTestCase(unittest.TestCase):
    def setUp(self):
        self.sampler = SeededSampler()
        self.bucket = RecordingBucket()
        self._orig_load = main._load_model
        self._orig_storage = main.storage.Client

        def fake_load():
            main._sampler = self.sampler

        bucket = self.bucket

        class FakeClient:
            def bucket(self, name):
                return bucket

        main._load_model = fake_load
        main.storage.Client = FakeClient
        main._sampler = None
        main._load_error = None
        main._tasks.clear()
        self.client = TestClient(main.app)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        main._load_model = self._orig_load
        main.storage.Client = self._orig_storage
        main._sampler = None
        main._load_error = None

    def submit(self, **body):
        body.setdefault("prompt", "a person walks forward")
        return self.client.post("/infer", json=body, headers=AUTH)

    def clip_for(self, task_id: str) -> dict:
        task = self.client.get(f"/tasks/{task_id}", headers=AUTH).json()
        self.assertEqual(task["status"], "done", task)
        data, _ = self.bucket.objects[f"motion-clips/kimodo/{task_id}.json"]
        return json.loads(data)


class AuthTest(WorkerTestCase):
    def test_infer_without_the_key_is_401(self):
        res = self.client.post("/infer", json={"prompt": "a person waves"}, headers={"authorization": "Bearer wrong"})
        self.assertEqual(res.status_code, 401)

    def test_task_poll_without_the_key_is_401(self):
        res = self.client.get("/tasks/anything", headers={"authorization": "Bearer wrong"})
        self.assertEqual(res.status_code, 401)

    def test_unknown_task_is_404(self):
        self.assertEqual(self.client.get("/tasks/nope", headers=AUTH).status_code, 404)


class DurationLimitTest(WorkerTestCase):
    def test_over_ten_seconds_is_refused_with_the_limit_named(self):
        res = self.submit(duration_seconds=12)
        self.assertEqual(res.status_code, 400)
        self.assertIn("10-second limit", res.json()["detail"])
        self.assertEqual(self.sampler.calls, [])
        self.assertEqual(main._tasks, {})

    def test_exactly_ten_seconds_is_served_in_full(self):
        res = self.submit(duration_seconds=10, fps=30, job_id="ten")
        self.assertEqual(res.status_code, 202)
        clip = self.clip_for("ten")
        self.assertEqual(self.sampler.calls[0]["n_frames"], 300)
        self.assertAlmostEqual(clip["duration"], 10.0 - 1.0 / 30, places=6)


class GenerationTest(WorkerTestCase):
    def test_done_task_has_the_current_worker_shape_and_uploads_a_clip(self):
        res = self.submit(prompt="A person walks forward!", duration_seconds=2, fps=20, job_id="job-1")
        self.assertEqual(res.status_code, 202)
        self.assertEqual(res.json(), {"task_id": "job-1", "status": "queued"})
        task = self.client.get("/tasks/job-1", headers=AUTH).json()
        self.assertEqual(task["model"], "kimodo")
        self.assertEqual(task["frames"], 40)
        self.assertEqual(task["fps"], 20)
        self.assertEqual(
            task["result_url"], "https://storage.googleapis.com/test-bucket/motion-clips/kimodo/job-1.json"
        )
        self.assertIsInstance(task["elapsed_ms"], int)
        data, content_type = self.bucket.objects["motion-clips/kimodo/job-1.json"]
        self.assertEqual(content_type, "application/json")
        clip = json.loads(data)
        self.assertEqual(clip["name"], "a-person-walks-forward")
        self.assertEqual(clip["blendMode"], 2500)
        names = {t["name"] for t in clip["tracks"]}
        self.assertIn("Hips.position", names)
        self.assertIn("LeftForeArm.quaternion", names)
        self.assertEqual(len(clip["tracks"][0]["times"]), 40)

    def test_a_task_says_which_request_of_its_instance_it_was_and_where_its_time_went(self):
        # The cold-start measurement (scripts/nvidia-kimodo-eval.mjs latency)
        # rejects a "cold" sample that was not its instance's first request.
        main._instance_requests = 0
        self.submit(job_id="first", duration_seconds=1)
        self.submit(job_id="second", duration_seconds=1)
        first = self.client.get("/tasks/first", headers=AUTH).json()
        second = self.client.get("/tasks/second", headers=AUTH).json()
        self.assertEqual(first["instance"]["request"], 1)
        self.assertEqual(second["instance"]["request"], 2)
        self.assertIsInstance(first["instance"]["uptime_ms"], int)
        self.assertGreaterEqual(second["instance"]["uptime_ms"], first["instance"]["uptime_ms"])
        self.assertIsInstance(first["instance"]["model_load_ms"], int)
        for task in (first, second):
            self.assertIsInstance(task["load_wait_ms"], int)
            self.assertIsInstance(task["inference_ms"], int)
            self.assertLessEqual(task["load_wait_ms"] + task["inference_ms"], task["elapsed_ms"] + 1)

    def test_kimodo_is_sampled_at_its_native_thirty_fps_whatever_the_output_fps(self):
        self.submit(duration_seconds=2, fps=20, job_id="native")
        self.assertEqual(self.sampler.calls[0]["n_frames"], 60)

    def test_a_current_worker_body_with_a_model_field_is_served(self):
        res = self.submit(model="mdm", job_id="compat")
        self.assertEqual(res.status_code, 202)
        self.assertEqual(self.client.get("/tasks/compat", headers=AUTH).json()["model"], "kimodo")


class IdempotencyTest(WorkerTestCase):
    def test_resubmitting_a_live_job_id_does_not_generate_twice(self):
        first = self.submit(seed=3, job_id="dup")
        self.assertEqual(first.status_code, 202)
        again = self.submit(seed=3, job_id="dup")
        self.assertEqual(again.status_code, 202)
        self.assertEqual(again.json(), {"task_id": "dup", "status": "done"})
        self.assertEqual(len(self.sampler.calls), 1)

    def test_a_failed_job_id_can_be_submitted_again(self):
        main._tasks["retry"] = {"task_id": "retry", "status": "failed", "model": "kimodo", "error": "x"}
        res = self.submit(job_id="retry")
        self.assertEqual(res.status_code, 202)
        self.assertEqual(res.json()["status"], "queued")
        self.assertEqual(len(self.sampler.calls), 1)
        self.assertEqual(self.client.get("/tasks/retry", headers=AUTH).json()["status"], "done")


class SeedTest(WorkerTestCase):
    def test_seed_reaches_the_sampler_and_the_task(self):
        self.submit(seed=1234, job_id="s")
        self.assertEqual(self.sampler.calls[0]["seed"], 1234)
        self.assertEqual(self.client.get("/tasks/s", headers=AUTH).json()["seed"], 1234)

    def test_same_prompt_and_seed_give_the_same_clip(self):
        self.submit(seed=7, job_id="a")
        self.submit(seed=7, job_id="b")
        self.submit(seed=8, job_id="c")
        a, b, c = self.clip_for("a"), self.clip_for("b"), self.clip_for("c")
        a.pop("uuid", None), b.pop("uuid", None), c.pop("uuid", None)
        self.assertEqual(json.dumps(a["tracks"]), json.dumps(b["tracks"]))
        self.assertNotEqual(json.dumps(a["tracks"]), json.dumps(c["tracks"]))

    def test_negative_seed_is_rejected(self):
        self.assertEqual(self.submit(seed=-1).status_code, 422)


class FailureTest(WorkerTestCase):
    def test_load_failure_fails_the_task_with_an_opaque_error(self):
        def broken_load():
            raise FileNotFoundError("/weights/kimodo/REVISION is missing: Kimodo weights are not staged")

        main._load_model = broken_load
        main._load_error = None
        main._sampler = None
        self.submit(job_id="broken")
        task = self.client.get("/tasks/broken", headers=AUTH).json()
        self.assertEqual(task["status"], "failed")
        self.assertTrue(task["error"])
        self.assertEqual(self.bucket.objects, {})
        self.assertEqual(self.client.get("/health").json()["status"], "failed")


class IdentityTest(WorkerTestCase):
    def test_health_reports_ready_after_load(self):
        asyncio.run(main._ensure_loaded())
        body = self.client.get("/health").json()
        self.assertTrue(body["ok"])
        self.assertTrue(body["model_loaded"])
        self.assertEqual(body["status"], "ready")
        self.assertEqual(body["max_duration_seconds"], 10.0)

    def test_root_names_the_service_and_checkpoint(self):
        body = self.client.get("/").json()
        self.assertEqual(body["service"], "model-kimodo")
        self.assertEqual(body["checkpoint"], "Kimodo-SOMA-SEED-v1.1")


class SamplerGuardTest(unittest.TestCase):
    def test_only_the_cleared_checkpoint_is_allowed(self):
        self.assertEqual(ALLOWED_MODELS, frozenset({"Kimodo-SOMA-SEED-v1.1"}))
        for name in ("Kimodo-SMPLX-RP-v1", "Kimodo-G1-RP-v1", "kimodo-soma-rp"):
            with self.assertRaises(ValueError):
                KimodoSampler("/nonexistent", model_name=name)

    def test_unstaged_weights_fail_loudly_before_any_import(self):
        with self.assertRaises(FileNotFoundError):
            KimodoSampler("/nonexistent")

    def test_first_sample_positions_drops_the_batch_axis(self):
        batch = np.zeros((1, 5, 77, 3))
        self.assertEqual(first_sample_positions(batch).shape, (5, 77, 3))
        self.assertEqual(first_sample_positions(np.zeros((5, 30, 3))).shape, (5, 30, 3))
        with self.assertRaises(ValueError):
            first_sample_positions(np.zeros((5, 77)))


if __name__ == "__main__":
    unittest.main()

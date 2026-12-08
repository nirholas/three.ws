"""Smoke test for the served contract, run INSIDE the built image (it needs
torch, diffusers and FastAPI at the pinned versions):

    docker run --rm model-image python3 test_app_contract.py

No GPU, no weights, no GCP credentials: the ASGI lifespan (GCS client, model
load) is not run, and the two pieces that need hardware, the pipeline call and
the bucket upload, are replaced by in-process stand-ins that record what they
were given. Everything else is the real request path.

What it proves:
  1. The import chain resolves, including the configured model's diffusers
     pipeline class, so a dependency drift fails the build, not the cold start.
  2. The unauthenticated probe surfaces answer; /generate refuses a wrong key.
  3. Bad prompts, ratios and seeds are 422 before any GPU work.
  4. A loading model answers 503 with Retry-After; a failed load answers 503
     without it, naming the failure.
  5. A generation returns the URL, the seed and dimensions it used, flags the
     first image after boot as cold with the load time, and stores shadow runs
     under their own prefix.
"""

from __future__ import annotations

import asyncio
import os
import sys

os.environ.setdefault("API_KEY", "smoke-test-key")
os.environ.setdefault("GCS_BUCKET", "smoke-test-bucket")
os.environ["READY_WAIT_S"] = "0.2"

KEY = os.environ["API_KEY"]
PASSED = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASSED
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASSED += 1
    print(f"ok    {name}")


class FakeBlob:
    def __init__(self, store: dict, name: str):
        self.store, self.name, self.cache_control = store, name, None

    def upload_from_string(self, data: bytes, content_type: str) -> None:
        self.store[self.name] = (data, content_type, self.cache_control)


class FakeBucket:
    def __init__(self):
        self.store: dict = {}

    def blob(self, name: str) -> FakeBlob:
        return FakeBlob(self.store, name)


def main() -> int:
    import diffusers

    import main as service
    from fastapi.testclient import TestClient

    check("configured pipeline class exists in diffusers", hasattr(diffusers, service.SPEC.pipeline_class), service.SPEC.pipeline_class)
    check("both candidate pipelines exist", all(hasattr(diffusers, c) for c in ("SanaSprintPipeline", "Flux2KleinPipeline")))

    client = TestClient(service.app)
    auth = {"authorization": f"Bearer {KEY}"}

    root = client.get("/")
    check("GET / is 200 and names the service", root.status_code == 200 and root.json()["service"] == "model-image", root.text)
    health = client.get("/health")
    body = health.json()
    check("GET /health is 200", health.status_code == 200, health.text)
    check("health names the model and its pinned revision", body["model"] == service.SPEC.key and len(body["hf_revision"]) == 40, health.text)
    check("health is not ready before the load", body["ready"] is False and body["ok"] is True, health.text)

    bad = client.post("/generate", json={"prompt": "a lamp"}, headers={"authorization": "Bearer wrong"})
    check("wrong bearer is 401", bad.status_code == 401, bad.text)
    missing = client.post("/generate", json={"prompt": "a lamp"})
    check("missing bearer is refused", missing.status_code in (401, 422), missing.text)

    for payload, why in (
        ({"prompt": ""}, "empty prompt"),
        ({"prompt": "x" * 2001}, "over-long prompt"),
        ({"prompt": "a lamp", "aspect_ratio": "5:4"}, "unknown ratio"),
        ({"prompt": "a lamp", "seed": -1}, "negative seed"),
        ({"prompt": "a lamp", "seed": 4_294_967_296}, "seed above uint32"),
        ({"prompt": "a lamp", "seed": "7"}, "string seed"),
        ({"prompt": "a lamp", "seed": True}, "boolean seed"),
    ):
        r = client.post("/generate", json=payload, headers=auth)
        check(f"{why} is 422", r.status_code == 422, r.text)

    service._ready = asyncio.Event()
    loading = client.post("/generate", json={"prompt": "a lamp"}, headers=auth)
    check("loading model is 503", loading.status_code == 503, loading.text)
    check("loading 503 carries Retry-After", loading.headers.get("retry-after") == str(service.LOADING_RETRY_AFTER_S), str(loading.headers))

    service._load_error = "model load: CUDA out of memory"
    failed = client.post("/generate", json={"prompt": "a lamp"}, headers=auth)
    check("failed load is 503 without Retry-After", failed.status_code == 503 and "retry-after" not in failed.headers, str(failed.headers))
    check("failed load names the reason", "CUDA out of memory" in failed.json()["detail"], failed.text)
    check("health reports the failed load", client.get("/health").json()["ok"] is False)

    service._load_error = None
    service._ready.set()
    service._ready_s = 41.5
    bucket = FakeBucket()
    service._bucket = bucket
    service._sem = asyncio.Semaphore(1)
    calls = []

    def fake_generate(prompt, width, height, seed):
        calls.append((prompt, width, height, seed))
        return b"\x89PNG\r\n\x1a\nstand-in", 812, 9876

    service._generate = fake_generate

    first = client.post("/generate", json={"prompt": "  a brass lamp ", "aspect_ratio": "16:9", "seed": 42}, headers=auth)
    check("generation is 200", first.status_code == 200, first.text)
    out = first.json()
    check("pipeline got the cleaned prompt, the ratio's size and the seed", calls[-1] == ("a brass lamp", 1344, 768, 42), str(calls))
    check("response carries seed and size", (out["seed"], out["width"], out["height"]) == (42, 1344, 768), first.text)
    check("first image after boot is cold with the load time", out["cold"] is True and out["load_ms"] == 41500, first.text)
    check("response carries gen time and peak VRAM", out["gen_ms"] == 812 and out["vram_peak_mb"] == 9876, first.text)
    url = out["image_url"]
    check("URL is the public bucket URL of a served image", url.startswith("https://storage.googleapis.com/smoke-test-bucket/reference-images/selfhost/served/"), url)
    stored = bucket.store[url.split("smoke-test-bucket/", 1)[1]]
    check("PNG stored with its content type and an immutable cache header", stored[1] == "image/png" and "immutable" in stored[2], str(stored[1:]))

    second = client.post("/generate", json={"prompt": "a brass lamp", "shadow": True}, headers=auth).json()
    check("second image is warm", second["cold"] is False and second["load_ms"] is None, str(second))
    check("an unseeded request gets a seed back", isinstance(second["seed"], int) and 0 <= second["seed"] <= 2**32 - 1, str(second))
    check("shadow runs are stored under their own prefix", "/reference-images/selfhost/shadow/" in second["image_url"], second["image_url"])
    check("health counts served images", client.get("/health").json()["served"] == 2)

    print(f"\n{PASSED} passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

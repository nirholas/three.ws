"""Modal wiring for the TRELLIS lane. See README.md for setup.

    modal run    workers/modal-trellis/modal_app.py::fetch_weights   # once
    modal deploy workers/modal-trellis/modal_app.py
"""

from __future__ import annotations

import os
import sys
import time
import traceback
from pathlib import Path

import modal

import settings

HERE = Path(__file__).resolve().parent
WORKER = HERE.parent / "model-trellis"

WEIGHTS_REPO = "microsoft/TRELLIS-image-large"
WEIGHTS_REVISION = "25e0d31ffbebe4b5a97464dd851910efc3002d96"
WEIGHTS_MOUNT = "/weights"
RESULTS_MOUNT = "/results"

app = modal.App(settings.APP_NAME)

weights = modal.Volume.from_name(settings.WEIGHTS_VOLUME, create_if_missing=True)
results = modal.Volume.from_name(settings.RESULTS_VOLUME, create_if_missing=True)
state = modal.Dict.from_name(settings.STATE_DICT, create_if_missing=True)

SHARED_MODULES = ("settings", "front", "runner")

# The worker's own Dockerfile, unedited (docs/ops/forge-protected-lanes.md).
gpu_image = (
    modal.Image.from_dockerfile(WORKER / "Dockerfile", context_dir=WORKER)
    .env(
        {
            # main.py needs a value at import. Its HTTP routes are not served here,
            # so the real key stays out of the GPU container.
            "API_KEY": "routes-not-served-in-this-container",
            "GCS_BUCKET": "",
            "OUTPUT_DIR": "/tmp/trellis-output",
            "WEIGHTS_DIR": f"{WEIGHTS_MOUNT}/trellis-large",
            # TRELLIS cuts out the subject with rembg, which otherwise downloads
            # u2net from GitHub on the first job of every new container.
            "U2NET_HOME": f"{WEIGHTS_MOUNT}/u2net",
            "MODEL_LOAD_ATTEMPTS": "2",
        }
    )
    .add_local_python_source(*SHARED_MODULES)
)

front_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("fastapi==0.162.0", "starlette==1.10.0", "pydantic>=2.0.0", "httpx>=0.27.0")
    .add_local_file(WORKER / "worker_security.py", "/root/worker_security.py")
    .add_local_python_source(*SHARED_MODULES)
)


@app.function(image=gpu_image, volumes={WEIGHTS_MOUNT: weights}, timeout=3600, memory=4096)
def fetch_weights() -> None:
    """Fill the weights volume. CPU only; safe to run again."""
    import rembg
    from huggingface_hub import snapshot_download

    target = snapshot_download(
        WEIGHTS_REPO, revision=WEIGHTS_REVISION, local_dir=f"{WEIGHTS_MOUNT}/trellis-large"
    )
    rembg.new_session("u2net")
    for needed in (f"{target}/pipeline.json", f"{WEIGHTS_MOUNT}/u2net/u2net.onnx"):
        if not Path(needed).is_file():
            raise RuntimeError(f"missing after download: {needed}")
    weights.commit()
    size = sum(p.stat().st_size for p in Path(WEIGHTS_MOUNT).rglob("*") if p.is_file())
    print(f"weights ready: {size / 1024**3:.2f} GiB")


@app.cls(
    image=gpu_image,
    gpu=settings.GPU,
    cpu=settings.CPU_CORES,
    memory=settings.MEMORY_MIB,
    volumes={
        WEIGHTS_MOUNT: weights.with_mount_options(read_only=True),
        RESULTS_MOUNT: results,
    },
    min_containers=0,
    max_containers=settings.MAX_GPU_CONTAINERS,
    scaledown_window=settings.IDLE_BEFORE_SHUTDOWN_S,
    timeout=settings.JOB_TIMEOUT_S,
    startup_timeout=settings.STARTUP_TIMEOUT_S,
    retries=0,
)
class Trellis:
    @modal.enter()
    async def load(self) -> None:
        sys.path.insert(0, "/app")
        self.runner = None
        self.load_error = None
        try:
            import main
            from runner import Runner

            runner = Runner(main, RESULTS_MOUNT)
            await runner.start()
            self.runner = runner
        except Exception as exc:  # noqa: BLE001
            # Not re-raised: Modal would start another container for the same job
            # and pay for the same failure again. generate() fails the job instead.
            traceback.print_exc()
            self.load_error = f"{type(exc).__name__} during model load"
            await state.put.aio("load_failure", {"at": time.time(), "error": self.load_error})
            return
        await state.pop.aio("load_failure", None)

    @modal.method()
    async def generate(self, task_id: str, job: dict) -> str:
        async def put_record(key: str, record: dict) -> None:
            await state.put.aio(f"task:{key}", record)

        from modal.experimental import stop_fetching_inputs

        if self.runner is None:
            await put_record(
                task_id,
                {
                    "task_id": task_id,
                    "model": "trellis-large",
                    "status": "failed",
                    "error": f"pipeline unavailable: {self.load_error}",
                    "updated_at": time.time(),
                },
            )
            await stop_fetching_inputs.aio()
            return "failed"
        record = await self.runner.run(task_id, job, put_record, results.commit.aio)
        if self.runner.should_restart():
            print("restarting this container between jobs to free memory")
            await stop_fetching_inputs.aio()
        return record["status"]


class ModalBackend:
    """front.Backend on Modal's Dict, function calls and Volume."""

    def __init__(self) -> None:
        self.generate = Trellis().generate

    async def get(self, key):
        return await state.get.aio(key)

    async def put(self, key, value):
        await state.put.aio(key, value)

    async def put_new(self, key, value):
        return await state.put.aio(key, value, skip_if_exists=True)

    async def spawn(self, task_id, job):
        call = await self.generate.spawn.aio(task_id, job)
        return call.object_id

    async def call_state(self, call_id):
        return await call_state(modal.FunctionCall.from_id(call_id))

    async def load(self):
        stats = await self.generate.get_current_stats.aio()
        return stats.backlog, stats.num_total_runners

    async def open_result(self, task_id):
        chunks = results.read_file.aio(f"{task_id}.glb")
        try:
            first = await anext(chunks)
        except (FileNotFoundError, modal.exception.NotFoundError, StopAsyncIteration):
            return None

        async def stream():
            yield first
            async for chunk in chunks:
                yield chunk

        return stream()


async def call_state(call) -> str:
    """running | finished | lost | unknown for one spawned job."""
    errors = modal.exception
    try:
        await call.get.aio(timeout=0)
        return "finished"
    # Order matters: both of these are subclasses of modal's TimeoutError, which
    # on its own means "no result yet".
    except (errors.FunctionTimeoutError, errors.OutputExpiredError):
        return "lost"
    except (TimeoutError, errors.TimeoutError):
        return "running"
    except (ConnectionError, errors.ConnectionError, errors.ServiceError, errors.InternalError):
        return "unknown"
    except Exception:  # noqa: BLE001 - the job itself raised or was cancelled
        return "lost"


@app.function(
    image=front_image,
    secrets=[modal.Secret.from_name(settings.SECRET_NAME, required_keys=["API_KEY"])],
    cpu=0.25,
    memory=512,
    min_containers=0,
    max_containers=2,
    scaledown_window=300,
    timeout=120,
)
@modal.concurrent(max_inputs=50)
@modal.asgi_app()
def web():
    from front import create_front

    return create_front(ModalBackend(), os.environ["API_KEY"])


@app.function(image=front_image, schedule=modal.Cron("17 4 * * *"), timeout=600)
def clean_results() -> None:
    """Delete finished models past their keep time."""
    cutoff = time.time() - settings.RESULT_KEEP_S
    removed = 0
    for entry in results.listdir("/"):
        if entry.path.endswith((".glb", ".tmp")) and entry.mtime < cutoff:
            results.remove_file(entry.path)
            removed += 1
    print(f"removed {removed} old results")

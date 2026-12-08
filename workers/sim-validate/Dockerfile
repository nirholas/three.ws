# workers/sim-validate: physics and sensor check for exported OpenUSD assets.
# Runs on Cloud Run with one NVIDIA L4 (cloudbuild.yaml). The NVIDIA driver is
# provided by the Cloud Run GPU host; Warp, ovphysx and ovrtx ship their own
# CUDA runtime pieces in their wheels, so the base stays python:3.12-slim
# (Debian bookworm, glibc 2.36: ovrtx wheels need manylinux_2_35 or newer).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WARP_CACHE_PATH=/app/warp-cache \
    NVIDIA_OMNIVERSE_PRODUCT_TELEMETRY_DISABLED=1 \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility,graphics

# libgomp1: OpenMP for PhysX CPU mode and usd-core. libvulkan1, libegl1 and
# libgl1: the loaders the RTX renderer opens; the Vulkan and EGL driver halves
# come from the GPU host.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgomp1 libvulkan1 libegl1 libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

WORKDIR /app
COPY worker_security.py checks.py stage_io.py fixtures.py engine_newton.py engine_ovphysx.py \
     sensor_ovrtx.py simulate.py main.py /app/

# Gate: the checker against hand-derived traces, the stage reader and scene
# authoring on the exporter's exact layout, and the HTTP contract. The NVIDIA
# engines need the GPU, so they are proven by the deploy smoke check in
# README.md, not here.
COPY test_checks.py test_main.py /app/
RUN API_KEY=build-gate GCS_BUCKET=build-gate python -m pytest -q -p no:cacheprovider test_checks.py test_main.py

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

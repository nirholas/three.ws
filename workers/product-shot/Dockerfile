# product-shot worker: SDXL + depth and Canny ControlNets, then hero lock.
# Same CUDA/python base and pins as workers/texture. Every checkpoint is baked
# into the image (fp16 files only, about 12 GiB) so a cold start is one image
# pull with no model download inside the first request.
FROM nvidia/cuda:12.6.3-runtime-ubuntu22.04

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    HF_HOME=/opt/hf-cache \
    WEIGHTS_DIR=/opt/hf-cache

# Ubuntu 22.04 ships python3.11 as a release candidate that cannot import
# torch 2.13; the deadsnakes PPA carries the current patch release.
RUN apt-get update && apt-get install -y --no-install-recommends software-properties-common \
    && add-apt-repository -y ppa:deadsnakes/ppa \
    && rm -rf /var/lib/apt/lists/*

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3.11-venv python3-pip libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/bin/python3 \
    && ln -sf /usr/bin/python3.11 /usr/bin/python \
    && pip install --upgrade pip

RUN pip install torch==2.13.0 torchvision==0.28.0 --index-url https://download.pytorch.org/whl/cu126

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

# Checkpoints: fp16 safetensors only. Each id is a build arg so a pin change is
# one line in cloudbuild.yaml.
ARG SDXL_MODEL=stabilityai/stable-diffusion-xl-base-1.0
ARG DEPTH_CONTROLNET=diffusers/controlnet-depth-sdxl-1.0
ARG CANNY_CONTROLNET=diffusers/controlnet-canny-sdxl-1.0
ARG VAE_MODEL=madebyollin/sdxl-vae-fp16-fix
RUN python3 -c "from huggingface_hub import snapshot_download; \
snapshot_download('${SDXL_MODEL}', cache_dir='/opt/hf-cache', allow_patterns=['*.json','*.txt','*fp16.safetensors'], ignore_patterns=['sd_xl_*']); \
snapshot_download('${DEPTH_CONTROLNET}', cache_dir='/opt/hf-cache', allow_patterns=['*.json','*fp16.safetensors']); \
snapshot_download('${CANNY_CONTROLNET}', cache_dir='/opt/hf-cache', allow_patterns=['*.json','*fp16.safetensors']); \
snapshot_download('${VAE_MODEL}', cache_dir='/opt/hf-cache', allow_patterns=['*.json','*.safetensors']); \
print('checkpoints cached')"

WORKDIR /app
COPY worker_security.py tracing.py test_tracing.py compose.py test_compose.py main.py /app/

# CPU-only gate: the hero lock and the SSIM measurement decide whether a shot
# may ship, so a regression there fails the image instead of reaching a buyer.
RUN pip install pytest==8.3.4 && python3 -m pytest -q /app/test_compose.py /app/test_tracing.py

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

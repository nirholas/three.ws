# Two images from one file:
#   docker build --target space -t texture-space .   small, no GPU
#   docker build -t texture .                        with Stable Diffusion XL

# gltfpack (zeux/meshoptimizer, MIT) decodes compressed models. Pinned by
# release tag and checksum.
FROM python:3.12-slim AS gltfpack
ARG GLTFPACK_VERSION=v1.2
ARG GLTFPACK_SHA256=ebc236f5f6c08c7e5c5750476a187d24805d44d8c680449c4b7369c333f817b1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip \
    && curl -fsSL -o /tmp/gltfpack.zip \
        https://github.com/zeux/meshoptimizer/releases/download/${GLTFPACK_VERSION}/gltfpack-ubuntu.zip \
    && echo "${GLTFPACK_SHA256}  /tmp/gltfpack.zip" | sha256sum -c - \
    && unzip -j /tmp/gltfpack.zip gltfpack -d /usr/local/bin \
    && chmod +x /usr/local/bin/gltfpack \
    && /usr/local/bin/gltfpack -v

FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    FILES_DIR=/data \
    HF_HOME=/models
WORKDIR /app
COPY requirements*.txt /app/
RUN pip install -r requirements.txt pytest==9.2.0
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r requirements-gcs.txt; fi
# The service opens files from strangers, so it does not run as root. A named
# volume mounted at /data or /models inherits the owner.
RUN useradd --uid 10001 --create-home app \
    && mkdir /data /models && chown app:app /data /models
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

FROM base AS space
COPY *.py /app/
USER app
# A regression fails the build. Tests of the GPU image's parts are skipped.
RUN python -m pytest -q -p no:cacheprovider
ENV BACKEND=space

FROM base AS gpu
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack
# Mesa's software OpenGL draws the depth images, so the container needs only the
# compute part of the NVIDIA driver.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libegl1 libegl-mesa0 libgl1 libgl1-mesa-dri libgles2 libopengl0 \
    && rm -rf /var/lib/apt/lists/*
# These wheels bring their own CUDA libraries.
RUN pip install torch==2.13.0 torchvision==0.28.0 --index-url https://download.pytorch.org/whl/cu126
RUN pip install -r requirements-gpu.txt
COPY *.py /app/
USER app
RUN python -m pytest -q -p no:cacheprovider \
    && python -c "from diffusers import StableDiffusionXLControlNetPipeline, StableDiffusionXLInpaintPipeline, StableDiffusionXLPipeline"
ENV BACKEND=gpu

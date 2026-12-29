# The service and its three stages, for a machine with an NVIDIA GPU.
#
#   py-build  makes the Python environments in an image that has nvcc, so that
#             gsplat's CUDA code is compiled here and not at first use
#   runtime   CUDA libraries, ffmpeg and those environments
ARG CUDA_VERSION=12.9.1
ARG UBUNTU_VERSION=24.04

FROM nvidia/cuda:${CUDA_VERSION}-devel-ubuntu${UBUNTU_VERSION} AS py-build
# 8.0 A100, 8.6 A10 and RTX 30, 8.9 L4 and RTX 40, 9.0 H100.
ENV DEBIAN_FRONTEND=noninteractive \
    PIP_NO_CACHE_DIR=1 \
    TORCH_CUDA_ARCH_LIST="8.0;8.6;8.9;9.0+PTX" \
    MAX_JOBS=8
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-dev python3-venv python3-pip git build-essential ninja-build cmake \
        libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
RUN pip install --upgrade pip setuptools wheel \
    && pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu129
COPY requirements.txt requirements-gcs.txt /build/
RUN pip install -r /build/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /build/requirements-gcs.txt; fi

# The stages need different versions of NumPy and OpenCV, so each has its own
# environment. The .pth file lends them the one large copy of PyTorch.
COPY requirements.d/ /build/requirements.d/
RUN set -e; \
    BASE="$(python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"; \
    for stage in pano_stitch pano_sfm splat_train; do \
        python3 -m venv "/opt/stages/$stage"; \
        PY="/opt/stages/$stage/bin/python"; \
        echo "$BASE" > "$($PY -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')/zz_base_torch.pth"; \
        $PY -m pip install --upgrade pip setuptools wheel scikit-build-core nanobind ninja cmake; \
        PYTHONPATH="$BASE" $PY -m pip install --no-build-isolation -r "/build/requirements.d/$stage.txt"; \
    done; \
    PYTHONPATH="$BASE" /opt/stages/splat_train/bin/python -m pip install \
        --no-build-isolation --no-binary gsplat gsplat==1.5.3

FROM nvidia/cuda:${CUDA_VERSION}-runtime-ubuntu${UBUNTU_VERSION} AS runtime
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility,video \
    PATH=/opt/venv/bin:$PATH \
    HOME=/home/app
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 ffmpeg ca-certificates libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
# The service decodes files from strangers, so it does not run as root. A named
# volume mounted at /data inherits the owner.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data
COPY --from=py-build /opt/venv /opt/venv
COPY --from=py-build /opt/stages /opt/stages

WORKDIR /app
COPY main.py pipeline.py stages.py source_fetch.py results.py health.py worker_security.py NOTICE /app/
COPY pano_stitch/ /app/pano_stitch/
COPY pano_sfm/ /app/pano_sfm/
COPY splat_train/ /app/splat_train/
USER app

# A missing library or an uncompiled gsplat fails the build. The last line also
# stores the model that finds people, so it is not downloaded at run time.
RUN API_KEY=build python -c "import main" \
    && /opt/stages/pano_stitch/bin/python -c "import pano_stitch.video, cv2, PIL, torch" \
    && /opt/stages/splat_train/bin/python -c "import splat_train.dataset, splat_train.trainer, spz; from gsplat import csrc" \
    && /opt/stages/pano_sfm/bin/python -c "import pano_sfm.pipeline; from pano_sfm.masks import PersonSegmenter; PersonSegmenter('cpu')"

ENV FILES_DIR=/data
EXPOSE 8080
# One process: it holds the queue, and one task runs at a time.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

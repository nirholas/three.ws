# gltfpack (zeux/meshoptimizer, MIT) decodes EXT_meshopt_compression. Pinned by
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

# The runtime image is enough: torch, torch-cluster and pytorch3d are prebuilt.
FROM nvidia/cuda:12.1.1-runtime-ubuntu22.04
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    MPLBACKEND=Agg \
    GRADIO_ANALYTICS_ENABLED=False \
    HF_HUB_DISABLE_TELEMETRY=1 \
    DO_NOT_TRACK=1

# Python 3.11, because bpy 4.3.0 has wheels for no other version. The lib*
# packages are what Blender links against.
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3.11-venv git ca-certificates \
        libgl1 libglib2.0-0 libsm6 libxext6 libxrender1 \
        libxi6 libxxf86vm1 libxfixes3 libxkbcommon0 \
    && rm -rf /var/lib/apt/lists/* \
    && python3.11 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH

# torch first: some packages import it while they install.
RUN pip install torch==2.1.2 torchvision==0.16.2 --index-url https://download.pytorch.org/whl/cu121
COPY requirements.txt requirements-engine.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements-engine.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# Make-It-Animatable (MIT). engine_mia.py imports its app module directly and
# depends on this commit.
ARG MIA_COMMIT=d60cc7e01ff8da46448e458dbf450e8967b34e77
RUN git clone https://github.com/jasongzy/Make-It-Animatable.git /app/mia \
    && git -C /app/mia checkout ${MIA_COMMIT} \
    && rm -rf /app/mia/.git

# The service parses files from strangers, so it does not run as root. Named
# volumes mounted at /data and /models inherit the owner. The model files are
# not in the image; download_assets.py puts them in /models through these links.
RUN useradd --uid 10001 --create-home app \
    && mkdir -p /data /models/weights /models/Mixamo /app/mia/output/best /app/mia/data \
    && rm -rf /app/mia/output/best/new /app/mia/data/Mixamo \
    && ln -s /models/weights /app/mia/output/best/new \
    && ln -s /models/Mixamo /app/mia/data/Mixamo \
    && chown -R app:app /data /models

WORKDIR /app
COPY *.py /app/
RUN python download_assets.py --placeholders
USER app

# A regression fails the build. None of these need a GPU or the model files.
RUN python test_rig_glb.py \
 && python test_blendshapes.py \
 && python test_pipeline.py \
 && python test_glb_checks.py \
 && python test_gltf_meshopt.py \
 && python test_mesh_classify.py \
 && python test_rig_route.py \
 && python test_download_assets.py \
 && python test_service.py

ENV FILES_DIR=/data \
    ARKIT_TEMPLATE=/models/arkit_template.npz
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

# gltfpack (zeux/meshoptimizer, MIT) compresses the finished GLB. Pinned by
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

# TRELLIS.2 recommends CUDA 12.4. The -devel image has nvcc, which compiles the
# extensions below.
FROM nvidia/cuda:12.4.1-cudnn-devel-ubuntu22.04
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack

# The GPU generations to compile for: 8.0 A100, 8.6 RTX 30 and A10, 8.9 RTX 40
# and L4, 9.0 H100. Separate several with semicolons.
ARG TORCH_CUDA_ARCH_LIST="8.9"

# PYTHONPATH must not include TRELLIS.2/o-voxel: that source folder would hide
# the compiled o_voxel package.
# MALLOC_ARENA_MAX: each thread's malloc arena keeps the memory its jobs freed.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TORCH_CUDA_ARCH_LIST="${TORCH_CUDA_ARCH_LIST}" \
    CUDA_HOME=/usr/local/cuda \
    PYTHONPATH=/app/TRELLIS.2 \
    ATTN_BACKEND=xformers \
    PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    MALLOC_ARENA_MAX=2

# Python 3.11, because Pillow 13, filelock 4.3 and transformers 5.25, which fix
# known vulnerabilities, do not support 3.10.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3-pip git ca-certificates \
        build-essential ninja-build libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/bin/python3 \
    && ln -sf /usr/bin/python3.11 /usr/bin/python \
    && python3 -m pip install --upgrade pip setuptools wheel

# The versions TRELLIS.2's setup.sh installs. xformers replaces flash-attn, which
# compiles for half an hour; TRELLIS.2 supports both.
RUN pip install torch==2.6.0 torchvision==0.21.0 xformers==0.0.29.post2 \
        --index-url https://download.pytorch.org/whl/cu124

WORKDIR /app
COPY requirements.txt requirements-model.txt requirements-gcs.txt requirements-dev.txt /app/
RUN pip install -r requirements.txt -r requirements-model.txt -r requirements-dev.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r requirements-gcs.txt; fi

# The compiled extensions, all pinned to a commit. MAX_JOBS limits the parallel
# nvcc processes, which need gigabytes each. --no-build-isolation: the builds
# import the torch installed above. --no-deps: o-voxel would otherwise fetch
# unpinned copies of CuMesh and FlexGEMM.
ENV MAX_JOBS=8
COPY patch_dinov3.py /app/
RUN git clone https://github.com/microsoft/TRELLIS.2.git \
    && git -C TRELLIS.2 checkout 75fbf0183001ed9876c8dbb35de6b68552ee08bd \
    && git -C TRELLIS.2 submodule update --init --recursive \
    && python3 patch_dinov3.py TRELLIS.2/trellis2
RUN git clone https://github.com/JeffreyXiang/CuMesh.git /tmp/CuMesh \
    && git -C /tmp/CuMesh checkout 12289e1062f0603f2f0d0771b02e1395d247f26f \
    && git -C /tmp/CuMesh submodule update --init --recursive \
    && pip install --no-build-isolation --no-deps /tmp/CuMesh && rm -rf /tmp/CuMesh
RUN git clone https://github.com/JeffreyXiang/FlexGEMM.git /tmp/FlexGEMM \
    && git -C /tmp/FlexGEMM checkout 6dd94a859c26ee8246888502eada3dd8ad85532e \
    && pip install --no-build-isolation --no-deps /tmp/FlexGEMM && rm -rf /tmp/FlexGEMM
RUN pip install --no-build-isolation --no-deps ./TRELLIS.2/o-voxel
# --build-arg WITH_NVDIFFRAST=1 adds NVIDIA's rasteriser. Its licence allows only
# research and evaluation use. See README.md.
ARG WITH_NVDIFFRAST=0
RUN if [ "$WITH_NVDIFFRAST" = 1 ]; then \
        git clone https://github.com/NVlabs/nvdiffrast.git /tmp/nvdiffrast \
        && git -C /tmp/nvdiffrast checkout 253ac4fcea7de5f396371124af597e6cc957bfae \
        && pip install --no-build-isolation --no-deps /tmp/nvdiffrast && rm -rf /tmp/nvdiffrast; \
    fi

COPY *.py download_weights.sh /app/

# The service decodes images from strangers, so it does not run as root. A named
# volume mounted at /data or /weights inherits the owner.
RUN useradd --uid 10001 --create-home app \
    && mkdir /data /weights && chown app:app /data /weights
USER app

# A regression fails the build. Neither step needs a GPU.
RUN python3 -m pytest -q -p no:cacheprovider && python3 check_imports.py

ENV OUTPUT_DIR=/data WEIGHTS_DIR=/weights
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

# SAM 3D Body (facebookresearch/sam-3d-body, SAM License): one photo in, MHR body
# parameters and a body-local GLB out, per person. Upstream hard-requires CUDA.
#
# Upstream INSTALL.md pins Python 3.11, detectron2 at a1ce2f9 and MoGe from git.
# The official PyTorch devel image (Python 3.11, CUDA 12.1, nvcc) matches the
# sibling model-sam3d-objects worker, so both workers share one CUDA stack.
#
# The SAM License is NOT accepted by building this image: no weights are in it.
# They are staged separately by the account owner with
# `npm run stage:sam3d-body -- --accept-sam-license`.
FROM pytorch/pytorch:2.5.1-cuda12.1-cudnn9-devel

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    HF_HUB_DISABLE_TELEMETRY=1 \
    DO_NOT_TRACK=1 \
    CUDA_HOME=/usr/local/cuda \
    TORCH_CUDA_ARCH_LIST="8.0;8.6;8.9;9.0;12.0" \
    TORCH_HOME=/app/torch-cache \
    MOMENTUM_ENABLED=0 \
    SAM3D_BODY_SRC=/app/sam-3d-body \
    WEIGHTS_DIR=/app/checkpoints \
    OUTPUT_DIR=/app/results

RUN apt-get update && apt-get install -y --no-install-recommends \
        git curl build-essential ninja-build \
        libgl1 libglib2.0-0 libgomp1 libegl1 \
    && rm -rf /var/lib/apt/lists/*

# 1. Upstream SAM 3D Body, pinned to the commit read on 2026-12-05
# (https://github.com/facebookresearch/sam-3d-body/commit/b5c765a0d89d789985e186d396315e7590887b94).
ARG SAM3D_BODY_COMMIT=b5c765a0d89d789985e186d396315e7590887b94
RUN git clone https://github.com/facebookresearch/sam-3d-body.git ${SAM3D_BODY_SRC} \
    && git -C ${SAM3D_BODY_SRC} checkout ${SAM3D_BODY_COMMIT} \
    && rm -rf ${SAM3D_BODY_SRC}/.git

# 2. Upstream INSTALL.md dependency list, in its order.
RUN pip install pytorch-lightning pyrender opencv-python yacs scikit-image einops timm dill pandas rich \
        hydra-core hydra-submitit-launcher hydra-colorlog pyrootutils webdataset chump networkx==3.2.1 \
        roma joblib seaborn appdirs cython jsonlines xtcocotools loguru optree fvcore pycocotools \
        huggingface_hub decord psutil

# 3. detectron2 (Apache-2.0) for the ViTDet person detector, at upstream's commit.
RUN pip install 'git+https://github.com/facebookresearch/detectron2.git@a1ce2f956a1d2212ad672e3c47d53405c2fe4312' \
        --no-build-isolation --no-deps

# 4. MoGe-2 (MIT) for the camera field of view, pinned.
RUN pip install 'git+https://github.com/microsoft/MoGe.git@74fbce054ebed49800de42d0ad0e83495065719a'

# 5. The DINOv3 backbone code (DINOv3 License; code only, no weights are used)
# upstream fetches with torch.hub. Baked into the hub cache at a pinned commit so
# the container never reaches GitHub at runtime.
ARG DINOV3_COMMIT=6876159a11b4df116f30f667f8c9888617df0751
RUN mkdir -p ${TORCH_HOME}/hub \
    && git clone https://github.com/facebookresearch/dinov3.git ${TORCH_HOME}/hub/facebookresearch_dinov3_main \
    && git -C ${TORCH_HOME}/hub/facebookresearch_dinov3_main checkout ${DINOV3_COMMIT} \
    && rm -rf ${TORCH_HOME}/hub/facebookresearch_dinov3_main/.git

WORKDIR /app
COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

COPY worker_security.py storage_backend.py request_policy.py image_quality.py mhr_output.py pipeline.py main.py entrypoint.sh /app/
COPY test_request_policy.py test_image_quality.py test_mhr_output.py test_storage_backend.py test_app_contract.py /app/
RUN chmod +x /app/entrypoint.sh \
    && useradd --create-home --uid 10001 worker \
    && mkdir -p /app/checkpoints /app/results \
    && chown -R worker:worker /app/checkpoints /app/results

# Build-time guard: the CPU-only tests need no GPU and no weights, so the image
# does not ship if request validation, the output schema or the import chain broke.
RUN cd /app && python -m pytest -q -p no:cacheprovider

USER worker
EXPOSE 8080

CMD ["/app/entrypoint.sh"]

# Synthetic dataset worker: Kubric (Apache-2.0) drives Blender Cycles (GPL-3.0,
# separate process, never redistributed) for the render passes and PyBullet for
# the physics. Kubric is built from a pinned commit so the image never picks up
# an unreviewed change.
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

# bpy 4.2 is built for python 3.11, so the worker runs on 3.11.
FROM python:3.11-slim
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    GLTFPACK_BIN=/usr/local/bin/gltfpack

RUN apt-get update && apt-get install -y --no-install-recommends \
        git ca-certificates libgl1 libxi6 libxrender1 libxkbcommon0 libsm6 \
        libxfixes3 libxxf86vm1 libegl1 libgomp1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

# Photoreal gate: SAM 2 (Apache-2.0) re-segments every Cosmos output on CPU and the image is
# kept only if its masks still match the render. CPU torch wheels keep the image free of CUDA;
# sam2 builds against that torch (no isolation) and skips its optional CUDA extension. The
# tiny checkpoint is pinned by sha256, the same file the live proof ran on 2026-12-02.
ARG TORCH_VERSION=2.15.0+cpu
ARG TORCHVISION_VERSION=0.29.2+cpu
ARG SAM2_CKPT_URL=https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt
ARG SAM2_CKPT_SHA256=7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69
RUN pip install --index-url https://download.pytorch.org/whl/cpu \
        torch==${TORCH_VERSION} torchvision==${TORCHVISION_VERSION} \
    && pip install hydra-core==1.3.8 iopath==0.1.10 tqdm setuptools wheel \
    && SAM2_BUILD_CUDA=0 pip install --no-build-isolation --no-deps sam2==1.1.0 \
    && mkdir -p /opt/sam2 \
    && python -c "import urllib.request,sys; urllib.request.urlretrieve(sys.argv[1], '/opt/sam2/sam2.1_hiera_tiny.pt')" "${SAM2_CKPT_URL}" \
    && echo "${SAM2_CKPT_SHA256}  /opt/sam2/sam2.1_hiera_tiny.pt" | sha256sum -c -
ENV SAM2_CHECKPOINT=/opt/sam2/sam2.1_hiera_tiny.pt
# Build gate: the predictor loads the checkpoint and segments an image, so a broken SAM 2
# install fails the build instead of the first paid photoreal job.
RUN python -c "import numpy as np, torch; from sam2.build_sam import build_sam2; from sam2.sam2_image_predictor import SAM2ImagePredictor; p = SAM2ImagePredictor(build_sam2('configs/sam2.1/sam2.1_hiera_t.yaml', '/opt/sam2/sam2.1_hiera_tiny.pt', device='cpu')); img = np.zeros((64, 64, 3), np.uint8); img[16:48, 16:48] = 200; p.set_image(img); m, s, _ = p.predict(box=np.array([16, 16, 48, 48]), multimask_output=False); assert m.shape[-2:] == (64, 64), m.shape; print('sam2 ok', float(s[0]))"

ARG KUBRIC_COMMIT=61f2422c84bab75006df33c6989e0b483db3ccfe
RUN git clone https://github.com/google-research/kubric.git /opt/kubric \
    && git -C /opt/kubric checkout ${KUBRIC_COMMIT} \
    && test "$(git -C /opt/kubric rev-parse HEAD)" = "${KUBRIC_COMMIT}"
COPY patch_kubric.py /tmp/patch_kubric.py
RUN python /tmp/patch_kubric.py /opt/kubric \
    && pip install --no-deps -e /opt/kubric \
    && python -c "import kubric; from kubric.renderer.blender import Blender; from kubric.simulator.pybullet import PyBullet"
ENV KUBRIC_COMMIT=${KUBRIC_COMMIT}

WORKDIR /app
COPY worker_security.py gltf_meshopt.py recipe_mirror.py labels.py prep_assets.py \
     render_job.py dataset_packaging.py photoreal.py main.py /app/

# Gate: recipe mirror, COCO/YOLO/KITTI writers, the alignment filter and the
# task key all run at build time, so a regression fails the image.
COPY test_synthetic.py test_render_geometry.py /app/
RUN API_KEY=build-gate GCS_BUCKET=build-gate python test_synthetic.py
# Occlusion rays, material node graphs and clutter placement against real Blender and PyBullet objects.
RUN python test_render_geometry.py

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

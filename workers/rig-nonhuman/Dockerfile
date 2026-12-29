# UniRig and SkinTokens in one image, with the service in its own virtual
# environment. Neither project is a Python package, so both are checked out at a
# fixed commit and run as commands. Model files are not in the image, see
# download_models.py.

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

FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu22.04
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive

# Blender (bpy) links the X11 libraries even without a screen. open3d, which
# UniRig's merge step imports, needs libusb and libEGL. Pip checks neither.
# tini collects the processes the engines leave behind.
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3.11-venv python3-pip \
        git build-essential tini \
        libgl1 libglib2.0-0 \
        libx11-6 libxext6 libxrender1 libxfixes3 libxi6 libxxf86vm1 \
        libxkbcommon0 libsm6 libice6 libgomp1 libusb-1.0-0 libegl1 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/bin/python3 \
    && ln -sf /usr/bin/python3.11 /usr/bin/python

COPY constraints.txt /app/
RUN pip install --upgrade -c /app/constraints.txt pip setuptools wheel \
    && pip install torch==2.7.0 torchvision==0.22.0 torchaudio==2.7.0 \
        --index-url https://download.pytorch.org/whl/cu128

ARG UNIRIG_COMMIT=6793c6640ff01c8fb389f3993434124bb43d2933
ARG SKINTOKENS_COMMIT=273b691d35989d71cd17ff2895fdc735097b92d1
RUN git clone https://github.com/VAST-AI-Research/UniRig.git /app/unirig \
    && git -C /app/unirig checkout ${UNIRIG_COMMIT} \
    && git clone https://github.com/VAST-AI-Research/SkinTokens.git /app/skintokens \
    && git -C /app/skintokens checkout ${SKINTOKENS_COMMIT} \
    && rm -rf /app/unirig/.git /app/skintokens/.git
COPY upstream_patches.py /app/
RUN python3 /app/upstream_patches.py /app/unirig /app/skintokens

# flash-attn comes as a ready-made wheel, because this image has no CUDA compiler.
# UniRig's transformers pin is dropped: SkinTokens needs a newer one. psutil is
# for UniRig's extract.sh, which would install it on every run.
ARG FLASH_ATTN_WHEEL=https://github.com/Dao-AILab/flash-attention/releases/download/v2.8.3/flash_attn-2.8.3+cu12torch2.7cxx11abiTRUE-cp311-cp311-linux_x86_64.whl
RUN grep -viE '^(flash[-_]attn|transformers)' /app/unirig/requirements.txt > /tmp/unirig.txt \
    && grep -viE '^flash[-_]attn' /app/skintokens/requirements.txt > /tmp/skintokens.txt \
    && pip install -c /app/constraints.txt -r /tmp/unirig.txt -r /tmp/skintokens.txt psutil spconv-cu120==2.3.6 \
    && pip install -c /app/constraints.txt torch_scatter==2.1.2+pt27cu128 torch_cluster==1.6.3+pt27cu128 \
        -f https://data.pyg.org/whl/torch-2.7.0+cu128.html \
    && pip install -c /app/constraints.txt "${FLASH_ATTN_WHEEL}"

# The service parses files from strangers and does not share packages with the
# engines.
COPY requirements.txt requirements-gcs.txt /app/
RUN python3 -m venv /app/venv && /app/venv/bin/pip install -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then /app/venv/bin/pip install -r /app/requirements-gcs.txt; fi

WORKDIR /app
COPY *.py LICENSE-*.txt /app/

# Not root. The engines write logs into their own top folder. Their model folders
# are links into /models, which belongs to the same user, as does /data; a named
# volume mounted there inherits that.
RUN useradd --uid 10001 --create-home app \
    && mkdir -p /data /models \
    && ln -s /models/unirig/experiments /app/unirig/experiments \
    && ln -s /models/unirig/facebook /app/unirig/facebook \
    && ln -s /models/skintokens/experiments /app/skintokens/experiments \
    && ln -s /models/skintokens/models /app/skintokens/models \
    && chown app:app /data /models /app/unirig /app/skintokens
USER app

# A regression fails the build.
RUN for t in test_*.py; do echo "== $t" && /app/venv/bin/python "$t" || exit 1; done

# So does a library that is missing. demo.py asks for the GPU's name when it is
# imported, and a build has no GPU, so that one call is answered here. bpy's
# "not supported" line is a false alarm of pip's, as the import shows.
RUN { pip check > /tmp/pip-check.txt 2>&1 || true; } && cat /tmp/pip-check.txt \
    && ! grep -vxE 'No broken requirements found\.|bpy 4\.2\.0 is not supported on this platform' /tmp/pip-check.txt \
    && python3 -c "import bpy; print('bpy', bpy.app.version_string)" \
    && cd /app/unirig && python3 -c "import run, src.inference.merge" \
    && cd /app/skintokens \
    && python3 -c "import torch; torch.cuda.get_device_name = lambda *a, **k: 'none'; import demo"

ENV FILES_DIR=/data
EXPOSE 8080
ENTRYPOINT ["tini", "--"]
CMD ["/app/venv/bin/uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

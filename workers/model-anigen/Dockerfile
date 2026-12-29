# AniGen without the parts whose licences forbid commercial use: nvdiffrast is
# not installed, DSINE and Inria's Gaussian code are patched out (see
# patch_anigen.py), and extensions/ is deleted.
FROM nvidia/cuda:12.4.1-cudnn-devel-ubuntu22.04

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    PYTHONPATH=/app/anigen-src:/app \
    U2NET_HOME=/opt/rembg \
    HF_HUB_OFFLINE=1 \
    HF_HUB_DISABLE_TELEMETRY=1

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3-pip \
        git curl build-essential ninja-build \
        libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/bin/python3 \
    && ln -sf /usr/bin/python3.11 /usr/bin/python \
    && pip install --upgrade pip setuptools wheel

# diffusers and transformers in requirements-model.txt need torch 2.6.
RUN pip install torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124
# AniGen's sparse attention has no fallback without xformers. This is the build
# for the torch above, and --no-deps keeps pip from replacing that torch.
RUN pip install --no-deps xformers==0.0.29.post3 --index-url https://download.pytorch.org/whl/cu124
ENV ATTN_BACKEND=xformers \
    SPARSE_ATTN_BACKEND=xformers

ARG ANIGEN_COMMIT=c49db3d6b466537a02ccf2286688903d77af7e4f
RUN git clone https://github.com/VAST-AI-Research/AniGen.git /app/anigen-src \
    && git -C /app/anigen-src checkout ${ANIGEN_COMMIT} \
    && rm -rf /app/anigen-src/.git /app/anigen-src/extensions
COPY patch_anigen.py /app/
RUN python3 /app/patch_anigen.py /app/anigen-src

# pytorch3d 0.7.8, by commit. A build machine has no GPU, so FORCE_CUDA makes it
# compile the GPU code anyway, for the architectures listed: 8.0 is A100, 8.6 is
# RTX 30 and A10, 8.9 is RTX 40 and L4. Each compile job can take 3 GB of
# memory, so lower MAX_JOBS on a small machine.
ARG PYTORCH3D_COMMIT=75ebeeaea0908c5527e7b1e305fbc7681382db47
ARG TORCH_CUDA_ARCH_LIST="8.0;8.6;8.9"
ARG MAX_JOBS=8
# igraph and pymeshfix are left out: patch_anigen.py removed their only use.
RUN grep -vE '^(igraph|pymeshfix)' /app/anigen-src/requirements.txt > /tmp/anigen.txt \
    && pip install -r /tmp/anigen.txt spconv-cu120==2.3.6 "fvcore>=0.1.5" iopath \
    && FORCE_CUDA=1 TORCH_CUDA_ARCH_LIST="${TORCH_CUDA_ARCH_LIST}" MAX_JOBS="${MAX_JOBS}" \
       pip install --no-build-isolation \
        "git+https://github.com/facebookresearch/pytorch3d.git@${PYTORCH3D_COMMIT}" \
    && rm /tmp/anigen.txt

COPY requirements.txt requirements-model.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements-model.txt -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# The background removal model, so that no job has to download it.
RUN python3 -c "import rembg; rembg.new_session('birefnet-general')" && chmod -R a+rX /opt/rembg

WORKDIR /app
COPY *.py entrypoint.sh NOTICE /app/

# The service decodes images from strangers, so it does not run as root. A named
# volume mounted at /data inherits the owner.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data
USER app

# A regression fails the build. None of the tests needs a GPU or checkpoints.
RUN pip install --target /tmp/dev pytest==9.0.3 \
    && PYTHONPATH="/tmp/dev:$PYTHONPATH" python3 -m pytest -q -p no:cacheprovider \
        --ignore=/app/anigen-src /app \
    && rm -rf /tmp/dev /tmp/pytest-of-app

ENV FILES_DIR=/data WEIGHTS_DIR=/weights
EXPOSE 8080
CMD ["/app/entrypoint.sh"]

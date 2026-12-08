# NVIDIA Kimodo motion worker. The base is the image kimodo's own Dockerfile
# uses (NGC PyTorch 24.10: Python 3.10, CUDA 12.6, a PyTorch build NVIDIA tests
# on Ampere/Ada), so the stack under the model is the one its authors run.
FROM nvcr.io/nvidia/pytorch:24.10-py3

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TEXT_ENCODER_MODE=local \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    KIMODO_WEIGHTS_DIR=/weights/kimodo

# git for the clone, cmake + a C++ toolchain for MotionCorrection (kimodo's
# foot-skate post-process, a CMake extension).
RUN apt-get update && apt-get install -y --no-install-recommends \
        git ca-certificates cmake build-essential \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /usr/local/bin/cmake

# nv-tlabs/kimodo (Apache-2.0), pinned to a commit so a rebuild is the same
# code that was evaluated. Installed from kimodo's own uv lock
# (docker_requirements.txt, compiled for Python 3.10 without torch), minus the
# two lines only its interactive demo needs (kimodo-viser, SOMA-X): nothing on
# the generation path imports either. kimodo itself goes in --no-deps after
# the lock so pip never re-resolves what the lock pinned.
ARG KIMODO_COMMIT=e1c219c99b4b94ba48be1fb6a1cbc64ecee4c954
RUN git clone https://github.com/nv-tlabs/kimodo.git /opt/kimodo \
    && git -C /opt/kimodo checkout --detach ${KIMODO_COMMIT} \
    && grep -vE '^(-e \.|-e \./kimodo-viser|py-soma-x @ )' /opt/kimodo/docker_requirements.txt \
       | sed 's#^\./MotionCorrection#/opt/kimodo/MotionCorrection#' > /tmp/kimodo-requirements.txt \
    && python -m pip install -r /tmp/kimodo-requirements.txt \
    && SKIP_MOTION_CORRECTION_IN_SETUP=1 python -m pip install --no-deps /opt/kimodo \
    && python -c "import kimodo, motion_correction; from kimodo import load_model; print('kimodo import ok')"

COPY requirements.txt /app/requirements.txt
RUN python -m pip install -r /app/requirements.txt

WORKDIR /app
COPY worker_security.py motion_decode.py smpl_to_clip.py soma_to_clip.py kimodo_weights.py kimodo_sampler.py main.py /app/

EXPOSE 8080

CMD ["uvicorn", "main:app", \
     "--host", "0.0.0.0", \
     "--port", "8080", \
     "--workers", "1", \
     "--timeout-keep-alive", "300"]

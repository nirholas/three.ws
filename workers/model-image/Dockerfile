FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04

# runtime (not devel) base: nothing here compiles a CUDA extension. Python 3.11
# rather than jammy's 3.10 because Pillow 13 ships no 3.10 build (the same
# layout model-triposg and model-trellis run).
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    HF_HUB_OFFLINE=1

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.11 python3.11-dev python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/bin/python3 \
    && ln -sf /usr/bin/python3.11 /usr/bin/python \
    && pip install --upgrade pip setuptools wheel

# torch first (cached layer), matching the CUDA 12.4 base. 2.6 is
# the oldest torch transformers 5.27 and diffusers 0.43 accept, and has no cu121
# build.
RUN pip install torch==2.6.0 --index-url https://download.pytorch.org/whl/cu124

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

WORKDIR /app
COPY worker_security.py tracing.py runai_weights.py engine_policy.py main.py /app/
# The tests ship in the image so the served contract is checked against the
# exact dependency set production runs:
#   docker run --rm model-image python3 test_app_contract.py
COPY test_engine_policy.py test_app_contract.py test_runai_weights.py test_tracing.py /app/

EXPOSE 8080

CMD ["uvicorn", "main:app", \
     "--host", "0.0.0.0", \
     "--port", "8080", \
     "--workers", "1", \
     "--timeout-keep-alive", "300"]

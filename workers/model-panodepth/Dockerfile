FROM nvidia/cuda:12.8.0-cudnn-runtime-ubuntu24.04

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PATH=/opt/venv/bin:$PATH

# Ubuntu's own Python refuses pip installs, so everything goes into a venv.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3.12 python3.12-venv ca-certificates libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/* \
 && python3.12 -m venv /opt/venv

RUN pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu128

COPY requirements.txt requirements-moge.txt requirements-gcs.txt requirements-dev.txt /app/
RUN pip install -r /app/requirements.txt && pip install --no-deps -r /app/requirements-moge.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# The MoGe-2 weights, 1.3 GB, for non-commercial use only (CC BY-NC-SA 4.0).
# Their terms apply to anyone you pass the image on to. Needs BuildKit.
ADD --checksum=sha256:280741fd09bc3f403ccff9967784c2a391b52d2c0742ae3efdb21d9f90cc1a01 --chmod=644 \
    https://huggingface.co/microsoft/moge-2-vitl-normal/resolve/645fabb53d03bef4aba84af20855c47b5dc0fe50/model.pt \
    /weights/moge-2-vitl-normal/model.pt
RUN chmod -R a+rX /weights

WORKDIR /app
COPY *.py /app/

# The service decodes images from strangers, so it does not run as root. A named
# volume mounted at /data inherits the owner.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data
USER app

# A regression fails the build. The tests replace the model, so load it once too.
RUN pip install --target /tmp/dev $(grep '^pytest' requirements-dev.txt) \
 && PYTHONPATH=/tmp/dev python -m pytest -q -p no:cacheprovider \
 && python -c "import pano_depth; pano_depth.load_model('/weights/moge-2-vitl-normal/model.pt', 'cpu')" \
 && rm -rf /tmp/dev /tmp/pytest-of-app /tmp/panodepth-*

ENV FILES_DIR=/data \
    WEIGHTS_PATH=/weights/moge-2-vitl-normal/model.pt
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

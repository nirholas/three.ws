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

FROM python:3.12-slim
COPY --from=gltfpack /usr/local/bin/gltfpack /usr/local/bin/gltfpack

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    GLTFPACK_BIN=/usr/local/bin/gltfpack

# libgomp1: CoACD's OpenMP runtime. Everything else ships as wheels.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# The service parses files from strangers, so it does not run as root. /data
# belongs to the same user, and a named volume mounted there inherits that.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data

WORKDIR /app
COPY worker_security.py gltf_meshopt.py gltf_reader.py gltf_to_usd.py physics.py \
     semantics.py validate.py export.py main.py /app/

USER app

# A regression fails the build.
COPY test_export.py test_hull_limit.py test_local_storage.py test_input_safety.py /app/
RUN python test_export.py \
 && python test_hull_limit.py \
 && python test_local_storage.py \
 && python test_input_safety.py

ENV FILES_DIR=/data
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

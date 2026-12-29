# The base image has PDAL with its E57 and COPC drivers. x86-64 only.
FROM pdal/pdal:2.8.4

# PDAL and its Python live in a conda environment.
ENV PATH=/opt/conda/envs/pdal/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Open3D loads GL libraries on import even though nothing is rendered.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libegl1 libgl1 libgomp1 libx11-6 \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

WORKDIR /app
COPY *.py /app/

# The service parses files from strangers, so it does not run as root. /data
# belongs to the same user, and a named volume mounted there inherits that.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data
USER app

# A regression fails the build.
RUN python test_ingest.py && python test_structure.py && python test_api.py && rm -rf /tmp/scans-*

ENV FILES_DIR=/data
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WARP_CACHE_PATH=/app/warp-cache

COPY requirements.txt requirements-gcs.txt requirements-dev.txt /app/
RUN pip install -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

WORKDIR /app
COPY *.py /app/

# The service parses files from strangers, so it does not run as root. /data
# belongs to the same user, and a named volume mounted there inherits that.
RUN useradd --uid 10001 --create-home app \
 && mkdir /data /app/warp-cache \
 && chown app:app /data /app/warp-cache
USER app

# A regression fails the build. The real drop also fills Warp's kernel cache,
# which takes minutes, so the first check does not have to.
RUN pip install --target /tmp/dev $(grep pytest requirements-dev.txt) \
 && PYTHONPATH=/tmp/dev python -m pytest -q -p no:cacheprovider \
 && rm -rf /tmp/dev /tmp/pytest-of-app /tmp/sim-files-*

ENV FILES_DIR=/data
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

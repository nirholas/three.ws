FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    NUMBA_DISABLE_JIT=1 \
    U2NET_HOME=/models

# Everything ships as wheels: no system packages.
COPY requirements.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# The service decodes images from strangers, so it does not run as root. A named
# volume mounted at /data inherits the owner.
RUN useradd --uid 10001 --create-home app \
    && mkdir /data /models && chown app:app /data /models
USER app

# Models in the image, so these three never download at run time. The other two
# download to /models when first asked for.
RUN python -c "import rembg; [rembg.new_session(m) for m in ('isnet-general-use', 'u2net', 'birefnet-general-lite')]"

WORKDIR /app
COPY worker_security.py rembg_policy.py task_store.py result_store.py main.py /app/
COPY test_rembg_policy.py test_task_store.py test_result_store.py test_input_checks.py \
     test_result_checks.py test_task_routes.py test_rembg_smoke.py /app/

# A regression fails the build. The last two run real models.
RUN python test_rembg_policy.py && python test_task_store.py && python test_result_store.py \
 && python test_input_checks.py && python test_result_checks.py \
 && python test_task_routes.py && python test_rembg_smoke.py

ENV FILES_DIR=/data
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# usd-core and omniverse-asset-validator ship as manylinux wheels: no system packages.
COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

WORKDIR /app
COPY worker_security.py validate.py inspect_stage.py isolate.py main.py /app/

# Build-time gate: a good layered stage passes, a defective one is reported, a
# USDZ package is read, garbage is refused. A regression fails the image.
COPY test_check.py /app/test_check.py
RUN API_KEY=build-gate python test_check.py

# Uploaded files are untrusted, so the service does not run as root.
RUN useradd --system --uid 10001 --no-create-home worker
USER worker

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]

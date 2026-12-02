# PDAL (BSD-3-Clause) reads LAS/LAZ/E57/PLY and writes COPC; Open3D (MIT) fits
# the planes. The base image already carries PDAL with the E57 and COPC drivers.
FROM pdal/pdal:2.8.4

# The base image keeps PDAL in the "pdal" conda env; put it first so `python`
# and `uvicorn` at run time are the env's, the same ones the build gate used.
ENV PATH=/opt/conda/envs/pdal/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Open3D loads GL and EGL libraries at import time even when it never renders.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libegl1 libgl1 libgomp1 libx11-6 \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt

WORKDIR /app
COPY worker_security.py fetch.py ingest.py structure.py main.py /app/
COPY test_ingest.py test_structure.py fixtures.py /app/

# Build gate: the pipeline builder, the format policy and the plane fitting
# must hold on a generated room before the image ships.
RUN python test_ingest.py && python test_structure.py

RUN useradd --system --uid 10001 --create-home worker
USER worker

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]

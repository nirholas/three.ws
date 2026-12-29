# Pillow 13 needs Python 3.11 or later. The CUDA libraries come with torch.
FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/opt/triposg:/opt/triposg/scripts

# A fixed commit, so a rebuild gives the same code.
ARG TRIPOSG_COMMIT=a2fce33522cebc080247ad35ab811aeeedc19581

# git fetches TripoSG; the libraries are for MeshLab.
RUN apt-get update && apt-get install -y --no-install-recommends \
        git ca-certificates libgl1 libopengl0 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

RUN pip install torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124

COPY requirements.txt requirements-model.txt requirements-gcs.txt /app/
RUN pip install -r /app/requirements.txt -r /app/requirements-model.txt
# --build-arg WITH_GCS=1 adds the client needed when GCS_BUCKET is set.
ARG WITH_GCS=0
RUN if [ "$WITH_GCS" = 1 ]; then pip install -r /app/requirements-gcs.txt; fi

# TripoSG is not a pip package; it runs from PYTHONPATH. Its optional flash
# decoder is deleted: its licence gives no rights in some countries, and it needs
# diso, which is for non-commercial use only. So is briarmbg.py, the background
# remover this service does not use.
COPY patch_layernorm.py /app/
RUN git init -q /opt/triposg \
    && git -C /opt/triposg remote add origin https://github.com/VAST-AI-Research/TripoSG.git \
    && git -C /opt/triposg fetch -q --depth 1 origin ${TRIPOSG_COMMIT} \
    && git -C /opt/triposg checkout -q FETCH_HEAD \
    && python3 /app/patch_layernorm.py /opt/triposg/triposg \
    && rm -r /opt/triposg/triposg/flashvdm /opt/triposg/scripts/briarmbg.py /opt/triposg/.git

# The service decodes images from strangers, so it does not run as root. A named
# volume mounted at /data inherits the owner.
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app:app /data
USER app

WORKDIR /app
COPY worker_security.py request_policy.py source_image.py matte.py decimate.py \
     triposg_model.py result_store.py task_store.py main.py serve.py /app/

# Fails the build if TripoSG cannot be imported with these versions.
RUN python3 -c "import image_process; \
from triposg.pipelines.pipeline_triposg import TripoSGPipeline; \
from triposg.pipelines.pipeline_triposg_scribble import TripoSGScribblePipeline"
RUN API_KEY=build FILES_DIR=/tmp/files python3 -c "import main"
# MeshLab leaves out filters whose system libraries are missing, without an error.
RUN python3 -c "import trimesh; from decimate import decimate; \
s = trimesh.creation.icosphere(); assert len(decimate(s.vertices, s.faces, 100)[1]) <= 100"

ENV FILES_DIR=/data
EXPOSE 8080
CMD ["python3", "serve.py"]

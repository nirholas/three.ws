#!/bin/sh
# Entrypoint of the popsign-prepare Cloud Run job. The job runs the stock
# docker.io/library/python:3.11-slim image (no custom image build), so each
# task installs the pinned extraction stack, pulls this directory's code and
# the browser's holistic_landmarker.task from CODE_URI, verifies the bundle
# hash, and runs prepare_popsign.py for its CLOUD_RUN_TASK_INDEX.
#   CODE_URI  gs:// prefix holding columns.py, prepare_popsign.py,
#             requirements-prepare.txt, inference_args.json, holistic_landmarker.task
#   OUT_URI   gs:// prefix the shards, manifests and raw mirror are written to
set -eu
: "${CODE_URI:?}" "${OUT_URI:?}"
apt-get update -qq && apt-get install -y -qq --no-install-recommends libegl1 libgles2 libgl1 libglib2.0-0 >/dev/null
mkdir -p /app/training /models
pip install -q google-cloud-storage==3.17.3
python - <<PY
import os
from google.cloud import storage
bucket, _, prefix = os.environ["CODE_URI"][5:].partition("/")
b = storage.Client().bucket(bucket)
for name, dest in [("columns.py", "/app/training/columns.py"),
                   ("prepare_popsign.py", "/app/training/prepare_popsign.py"),
                   ("requirements-prepare.txt", "/app/training/requirements-prepare.txt"),
                   ("inference_args.json", "/app/inference_args.json"),
                   ("holistic_landmarker.task", "/models/holistic_landmarker.task")]:
    b.blob(f"{prefix.strip('/')}/{name}").download_to_filename(dest)
PY
echo "e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8  /models/holistic_landmarker.task" | sha256sum -c -
pip install -q -r /app/training/requirements-prepare.txt
cd /app/training
# Fail in seconds, not after a multi-GB download, if the native stack is broken.
python -c "import cv2, mediapipe; from mediapipe.tasks.python import vision; print('mediapipe', mediapipe.__version__, 'cv2', cv2.__version__)"
exec python prepare_popsign.py --out "$OUT_URI" --holistic-model /models/holistic_landmarker.task

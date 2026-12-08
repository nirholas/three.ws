#!/bin/sh
# Entrypoint of the popsign-train job (Vertex AI: train-job.yaml; Cloud Run:
# train-job-cloudrun.yaml). Runs on a stock TensorFlow 2.17 GPU image with no
# custom image build: pulls this
# directory's code from CODE_URI, installs requirements-train.txt, trains on
# the train split with signer-disjoint val selection (train_islr.py), then
# scores the exported signs.tflite on the held-out test signers
# (eval_islr.py) and uploads the report next to the weights.
#   CODE_URI    gs:// prefix holding the training code and inference_args.json
#   DATA_URI    dataset root (landmarks/, manifest/) prepare_popsign.py wrote
#   RUN_URI     gs:// prefix this run writes signs.tflite, labels, metrics, eval/
#   TRAIN_ARGS  extra train_islr.py flags (e.g. "--epochs 150")
#   TRAIN_SPLIT / VAL_SPLIT  default train / val (a smoke run uses test / val)
#   EVAL_SPLIT  default test; empty skips evaluation
set -eu
: "${CODE_URI:?}" "${DATA_URI:?}" "${RUN_URI:?}"
mkdir -p /app/training
pip install -q google-cloud-storage==3.17.3
python - <<PY
import os
from google.cloud import storage
bucket, _, prefix = os.environ["CODE_URI"][5:].partition("/")
b = storage.Client().bucket(bucket)
for name in ["columns.py", "model.py", "shards.py", "train_islr.py", "eval_islr.py", "requirements-train.txt"]:
    b.blob(f"{prefix.strip('/')}/{name}").download_to_filename(f"/app/training/{name}")
b.blob(f"{prefix.strip('/')}/inference_args.json").download_to_filename("/app/inference_args.json")
PY
pip install -q -r /app/training/requirements-train.txt
cd /app/training
python -c "import tensorflow as tf, keras; print('tf', tf.__version__, 'keras', keras.__version__, 'gpus', tf.config.list_physical_devices('GPU'))"
export SHARD_CACHE=/tmp/popsign-shards
OUT=/tmp/popsign-out
# shellcheck disable=SC2086
python train_islr.py --data "$DATA_URI" --out "$OUT" \
  --train-split "${TRAIN_SPLIT:-train}" --val-split "${VAL_SPLIT:-val}" ${TRAIN_ARGS:-}
python -c "import shards, pathlib; shards.upload_dir(pathlib.Path('$OUT'), '$RUN_URI')"
EVAL_SPLIT="${EVAL_SPLIT-test}"
[ -n "$EVAL_SPLIT" ] || exit 0
status=0
python eval_islr.py --model "$OUT/signs.tflite" --labels "$OUT/signs_labels.json" \
  --data "$DATA_URI" --split "$EVAL_SPLIT" --train-signers "$OUT/splits.json" \
  --report /tmp/popsign-eval/report || status=$?
# The report is uploaded whether or not the bar was met: a miss is a result.
python -c "import shards, pathlib; shards.upload_dir(pathlib.Path('/tmp/popsign-eval'), '$RUN_URI/eval')"
exit $status

#!/bin/sh
# Wire the staged SAM 3D Body weights into the layout pipeline.py loads from
# (WEIGHTS_DIR), then serve.
#
# Weights are COPIED from the FUSE-mounted bucket to local disk, not symlinked:
# torch.load over gcsfuse does slow random reads and a sequential cp is fast.
set -eu

WEIGHTS_ROOT="${WEIGHTS_ROOT:-/weights/sam3d-body}"
WEIGHTS_DIR="${WEIGHTS_DIR:-/app/checkpoints}"
SAM3D_BODY_VARIANT="${SAM3D_BODY_VARIANT:-dinov3}"

for need in "$SAM3D_BODY_VARIANT/model.ckpt" "$SAM3D_BODY_VARIANT/model_config.yaml" "$SAM3D_BODY_VARIANT/assets/mhr_model.pt" vitdet/model_final_f05665.pkl moge2/model.pt; do
  if [ ! -e "$WEIGHTS_ROOT/$need" ]; then
    echo "fatal: $WEIGHTS_ROOT/$need is missing (run: HF_TOKEN=... npm run stage:sam3d-body -- --accept-sam-license)" >&2
    echo "the worker would start but /readyz would stay 503, so refusing to start" >&2
    exit 1
  fi
done

mkdir -p "$WEIGHTS_DIR"
for part in "$SAM3D_BODY_VARIANT" vitdet moge2; do
  rm -rf "${WEIGHTS_DIR:?}/$part"
  echo "staging $WEIGHTS_ROOT/$part -> $WEIGHTS_DIR/$part"
  cp -r "$WEIGHTS_ROOT/$part" "$WEIGHTS_DIR/$part"
done
[ -f "$WEIGHTS_ROOT/LICENSE" ] && cp "$WEIGHTS_ROOT/LICENSE" "$WEIGHTS_DIR/SAM_LICENSE" || true

exec uvicorn main:app --host 0.0.0.0 --port 8080 --workers 1 --timeout-keep-alive 300

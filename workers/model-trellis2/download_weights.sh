#!/usr/bin/env bash
# Download the model weights (about 17 GB) into the folder WEIGHTS_DIR points at.
#
#   HF_TOKEN=hf_... ./download_weights.sh weights
#
# DINOv3 is gated: first accept Meta's licence on its page with the account the
# token belongs to. https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m
#
# Needs the `hf` command (pip install huggingface_hub). Running it again resumes.
set -euo pipefail

dest="${1:-${WEIGHTS_DIR:-weights}}"
export HF_HUB_OFFLINE=0 # the Docker image sets it to 1 for the service

# Pinned: BiRefNet ships Python code that runs when the model loads.
# The encoders are left out, because image to 3D does not use them.
hf download microsoft/TRELLIS.2-4B --revision af44b45f2e35a493886929c6d786e563ec68364d \
  --local-dir "$dest" --exclude "ckpts/*_enc_*"
hf download microsoft/TRELLIS-image-large --revision 25e0d31ffbebe4b5a97464dd851910efc3002d96 \
  --local-dir "$dest/ss_dec" --include "ckpts/ss_dec_conv3d_16l8_fp16.*"
hf download ZhengPeng7/BiRefNet --revision ee8863f3d5a45cee9a24359528309b5b8b8ced06 \
  --local-dir "$dest/birefnet"
hf download facebook/dinov3-vitl16-pretrain-lvd1689m --revision ea8dc2863c51be0a264bab82070e3e8836b02d51 \
  --local-dir "$dest/dinov3"

echo "weights are in $dest"

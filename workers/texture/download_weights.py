"""Download the model weights into the Hugging Face cache (HF_HOME), about 17 GB.

    python download_weights.py

Optional: the service downloads what it needs when it needs it. This does it in
advance, so that no job waits for it.
"""

from __future__ import annotations

from huggingface_hub import snapshot_download

from sdxl_engine import CONTROLNET_MODEL, SDXL_INPAINT_MODEL, SDXL_MODEL, VAE_MODEL

# The half-precision weights and the settings next to them. Never .bin files:
# loading one can run code.
PATTERNS = ["*.json", "*.txt", "*.fp16.safetensors"]
MODELS = [
    (SDXL_MODEL, PATTERNS),
    (CONTROLNET_MODEL, PATTERNS),
    (SDXL_INPAINT_MODEL, PATTERNS),
    (VAE_MODEL, ["config.json", "diffusion_pytorch_model.safetensors"]),
]

if __name__ == "__main__":
    for model, patterns in MODELS:
        print(snapshot_download(model, allow_patterns=patterns), flush=True)

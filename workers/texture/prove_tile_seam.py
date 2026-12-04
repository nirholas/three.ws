"""
Prove the /tile route's seam claim with a real model: generate the same prompt
and seed twice, once with stock zero padding and once with every conv wrapped
(the exact `tileable.seamless_convs` call /tile makes), measure both with
`tileable.seam_report`, and save each tile plus its 2x2 repeat for a person to
look at.

    # the production model on the worker's GPU (what /tile serves)
    python3 prove_tile_seam.py --out /tmp/tile-proof

    # any machine: a small SD-family model on CPU, same diffusers conv blocks
    python3 prove_tile_seam.py --model nota-ai/bk-sdm-tiny --device cpu --size 512 --steps 20

    # no weights at all: build SDXL's UNet and VAE on the meta device and check
    # that every padded conv in them is one seamless_convs can wrap
    python3 prove_tile_seam.py --structure-only

Prints one JSON object per run, so the numbers in the README can be re-measured
by anyone with the same command.
"""

from __future__ import annotations

import argparse
import json
import os
import time

import tileable as tl

SDXL = "stabilityai/stable-diffusion-xl-base-1.0"
PROMPTS = (
    "mossy cobblestone path",
    "herringbone oak parquet floor",
    "rusted corrugated steel sheet",
)


def structure_only(model: str) -> dict:
    """Count and vet SDXL's convs without loading a single weight."""
    from accelerate import init_empty_weights
    from diffusers import AutoencoderKL, UNet2DConditionModel

    with init_empty_weights():
        unet = UNet2DConditionModel.from_config(UNet2DConditionModel.load_config(model, subfolder="unet"))
        vae = AutoencoderKL.from_config(AutoencoderKL.load_config(model, subfolder="vae"))
    total = sum(1 for root in (unet, vae) for m in root.modules() if type(m).__name__ == "Conv2d")
    # _padded_convs raises on any conv it could not wrap faithfully, so getting
    # a count back is the check.
    with tl.seamless_convs([unet, vae]) as wrapped:
        sample = next(m for m in unet.modules() if "_seamless_pad" in m.__dict__)
        assert "_conv_forward" in sample.__dict__
    restored = not any("_conv_forward" in m.__dict__ for root in (unet, vae) for m in root.modules())
    return {"model": model, "conv2d_total": total, "padded_and_wrapped": wrapped, "restored": restored}


def load(model: str, device: str):
    import torch
    from diffusers import AutoPipelineForText2Image

    dtype = torch.float16 if device == "cuda" else torch.float32
    kwargs = {"torch_dtype": dtype}
    try:
        pipe = AutoPipelineForText2Image.from_pretrained(model, variant="fp16", use_safetensors=True, **kwargs)
    except (OSError, ValueError):
        pipe = AutoPipelineForText2Image.from_pretrained(model, **kwargs)
    if getattr(pipe, "safety_checker", None) is not None:
        # A texture prompt never trips it, and on CPU it is a second model's
        # worth of time per image.
        pipe.safety_checker = None
    pipe.set_progress_bar_config(disable=True)
    return pipe.to(device)


def generate(pipe, prompt: str, seed: int, size: int, steps: int, wrap: bool, axes: str):
    import torch

    generator = torch.Generator(device="cpu").manual_seed(seed)
    args = dict(
        prompt=", ".join((prompt, tl.TILE_PROMPT_SUFFIX)),
        negative_prompt=tl.TILE_NEGATIVE_DEFAULT,
        width=size,
        height=size,
        num_inference_steps=steps,
        guidance_scale=7.0,
        generator=generator,
    )
    t0 = time.time()
    if wrap:
        with tl.seamless_convs([pipe.unet, pipe.vae], axes=axes) as wrapped:
            image = pipe(**args).images[0]
    else:
        wrapped = 0
        image = pipe(**args).images[0]
    return image, wrapped, round(time.time() - t0, 1)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", default=SDXL)
    ap.add_argument("--device", default="cuda", choices=("cuda", "cpu"))
    ap.add_argument("--size", type=int, default=tl.TILE_INFER_SIZE)
    ap.add_argument("--steps", type=int, default=30)
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--axes", default="both", choices=tl.AXES)
    ap.add_argument("--prompt", action="append", help="repeatable; defaults to three stock materials")
    ap.add_argument("--out", default="tile-proof")
    ap.add_argument("--structure-only", action="store_true")
    a = ap.parse_args()

    if a.structure_only:
        print(json.dumps(structure_only(a.model)))
        return

    os.makedirs(a.out, exist_ok=True)
    pipe = load(a.model, a.device)
    for i, prompt in enumerate(a.prompt or PROMPTS):
        row = {"model": a.model, "prompt": prompt, "seed": a.seed, "size": a.size, "steps": a.steps, "axes": a.axes}
        for wrap in (False, True):
            image, wrapped, secs = generate(pipe, prompt, a.seed, a.size, a.steps, wrap, a.axes)
            tag = "wrapped" if wrap else "stock"
            image.save(os.path.join(a.out, f"{i}-{tag}.png"))
            tl.tiled_preview(image, repeats=2).save(os.path.join(a.out, f"{i}-{tag}-2x2.png"))
            row[tag] = {**tl.seam_report(image, a.axes), "convs_wrapped": wrapped, "seconds": secs}
        print(json.dumps(row), flush=True)


if __name__ == "__main__":
    main()

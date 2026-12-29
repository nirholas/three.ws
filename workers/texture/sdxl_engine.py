"""Stable Diffusion XL on an NVIDIA GPU: the only module that needs torch.

Three uses of the same weights: painting a view of a model (with a depth
ControlNet), repainting a masked region, and painting a seamless tile.
"""

from __future__ import annotations

import logging
import os
import threading

from PIL import Image

import tileable

log = logging.getLogger("texture.sdxl")

SDXL_MODEL = os.environ.get("SDXL_MODEL") or "stabilityai/stable-diffusion-xl-base-1.0"
CONTROLNET_MODEL = os.environ.get("CONTROLNET_MODEL") or "diffusers/controlnet-depth-sdxl-1.0"
SDXL_INPAINT_MODEL = os.environ.get("SDXL_INPAINT_MODEL") or "diffusers/stable-diffusion-xl-1.0-inpainting-0.1"
# SDXL's own VAE gives black images in half precision; this one does not.
VAE_MODEL = "madebyollin/sdxl-vae-fp16-fix"


class SdxlEngine:
    def __init__(self):
        self._views = None
        self._inpaint = None
        self._tile = None
        # One run at a time. A pipeline keeps the state of the current run in its
        # scheduler, and a tile rewires the convolutions the views also use.
        self._lock = threading.RLock()

    def load(self) -> None:
        """Load the models for views and tiles. Raises RuntimeError without a GPU."""
        import torch

        if not torch.cuda.is_available():
            raise RuntimeError("no NVIDIA GPU found; set BACKEND=space to repaint regions without one")
        from diffusers import ControlNetModel, StableDiffusionXLControlNetPipeline

        with self._lock:
            half = {"dtype": torch.float16, "use_safetensors": True}
            log.info("loading %s and %s", SDXL_MODEL, CONTROLNET_MODEL)
            controlnet = ControlNetModel.from_pretrained(CONTROLNET_MODEL, variant="fp16", **half)
            self._views = StableDiffusionXLControlNetPipeline.from_pretrained(
                SDXL_MODEL, controlnet=controlnet, vae=self._load_vae(), variant="fp16", **half)
            # Moves each part to the GPU only while it runs.
            self._views.enable_model_cpu_offload()

    @staticmethod
    def _load_vae():
        import torch
        from diffusers import AutoencoderKL

        # This repository has no separate fp16 files: they all are.
        return AutoencoderKL.from_pretrained(VAE_MODEL, dtype=torch.float16, use_safetensors=True)

    def _load_inpaint(self) -> None:
        import torch
        from diffusers import StableDiffusionXLInpaintPipeline

        log.info("loading %s", SDXL_INPAINT_MODEL)
        pipe = StableDiffusionXLInpaintPipeline.from_pretrained(
            SDXL_INPAINT_MODEL, vae=self._load_vae(), variant="fp16", dtype=torch.float16, use_safetensors=True)
        pipe.enable_model_cpu_offload()
        self._inpaint = pipe

    def _load_tile(self) -> None:
        """A text-to-image pipeline around the modules of the view pipeline.

        They keep the offload hooks they have, so this must not call
        enable_model_cpu_offload: it would first remove those. The dtype must be
        given: from_pipe otherwise converts the shared modules to float32.
        """
        import torch
        from diffusers import StableDiffusionXLPipeline

        self._tile = StableDiffusionXLPipeline.from_pipe(self._views, dtype=torch.float16)

    def paint_view(self, depth: Image.Image, prompt: str, negative_prompt: str, size: int, seed: int) -> Image.Image:
        import torch

        with self._lock:
            return self._views(
                prompt=prompt,
                negative_prompt=negative_prompt,
                image=depth.resize((size, size)),
                controlnet_conditioning_scale=0.6,
                num_inference_steps=35,
                guidance_scale=7.5,
                width=size,
                height=size,
                generator=torch.Generator(device="cuda").manual_seed(seed),
            ).images[0]

    def inpaint(self, image: Image.Image, mask: Image.Image, prompt: str, negative_prompt: str,
                strength: float, seed: int) -> Image.Image:
        import torch

        with self._lock:
            if self._inpaint is None:
                self._load_inpaint()
            return self._inpaint(
                prompt=prompt,
                negative_prompt=negative_prompt,
                image=image,
                mask_image=mask,
                strength=strength,
                num_inference_steps=40,
                guidance_scale=7.5,
                width=image.width,
                height=image.height,
                generator=torch.Generator(device="cuda").manual_seed(seed),
            ).images[0]

    def paint_tile(self, prompt: str, negative_prompt: str, axes: str, seed: int, steps: int,
                   guidance: float) -> Image.Image:
        import torch

        with self._lock:
            if self._tile is None:
                self._load_tile()
            try:
                with tileable.seamless_convs([self._tile.unet, self._tile.vae], axes=axes):
                    return self._tile(
                        prompt=prompt,
                        negative_prompt=negative_prompt,
                        width=tileable.TILE_INFER_SIZE,
                        height=tileable.TILE_INFER_SIZE,
                        num_inference_steps=steps,
                        guidance_scale=guidance,
                        generator=torch.Generator(device="cpu").manual_seed(seed),
                    ).images[0]
            finally:
                # The tile pipeline has no hooks of its own to do this.
                self._views.maybe_free_model_hooks()

"""Python mirror of src/synthetic/recipe.js limits.

The API validates and normalizes every recipe before it reaches this worker;
this module re-checks the same bounds so a caller that skips the API (or an API
and worker that drift) fails with a clear 422 instead of a crashed render.
Keep it in step with LIMITS in src/synthetic/recipe.js (tests/synthetic-recipe
and test_synthetic.py pin the same numbers).
"""

from __future__ import annotations

import re

SCENES = ("tabletop", "warehouse", "indoor", "aerial", "studio")
CHANNELS = ("rgb", "depth", "normals", "instance", "semantic")
FORMATS = ("coco", "yolo", "kitti")

LIMITS = {
    "max_classes": 32,
    "max_images": 20000,
    "resolution": (64, 2048),
    "objects_per_image": (1, 40),
    "distractors": (0, 40),
    "scale": (0.1, 10),
    "fov": (10, 120),
    "elevation": (-10, 90),
    "distance": (0.2, 200),
    "light_intensity": (0.05, 20),
    "color_temp": (1500, 12000),
    "tilt": (0, 90),
    "noise_sigma": (0, 0.2),
    "occlusion": (0, 0.9),
    "hue_shift": (-180, 180),
    "saturation": (0, 2),
    "brightness": (0.2, 2),
    "texture_noise": (0, 1),
    "tint": (0, 1),
    "max_distractor_assets": 16,
    "photoreal_max_images": 2000,
}

# Material jitter fields arrived after the first recipes were written; a recipe
# that omits them renders exactly as before (no material is touched).
MATERIAL_DEFAULTS = {
    "hue_shift_deg": [0, 0],
    "saturation": [1, 1],
    "brightness": [1, 1],
    "texture_noise": [0, 0],
    "tint": [0, 0],
}
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")

# Scenes this worker renders. Infinigen indoor rooms need a pre-generated pool
# (see README); until one is published the worker refuses the scene.
RENDERABLE_SCENES = ("tabletop", "warehouse", "studio", "aerial")


class RecipeError(ValueError):
    """The recipe breaks a limit; the message names the field."""


def _check_range(recipe_rand: dict, key: str, bounds: tuple[float, float]) -> None:
    pair = recipe_rand.get(key)
    if (
        not isinstance(pair, (list, tuple))
        or len(pair) != 2
        or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in pair)
    ):
        raise RecipeError(f"randomize.{key} must be a [min, max] pair")
    lo, hi = pair
    if lo > hi or lo < bounds[0] or hi > bounds[1]:
        raise RecipeError(f"randomize.{key} must stay within {bounds[0]} to {bounds[1]}")


def asset_names(recipe: dict) -> set[str]:
    """Every name the job's asset map must cover: the classes, then the distractor models."""
    return {c["name"] for c in recipe["classes"]} | {d["name"] for d in recipe.get("distractor_assets", [])}


def material_jitter_on(rand: dict) -> bool:
    """True when any material range differs from the identity (no shift, no grime)."""
    return any(list(rand.get(k, v)) != v for k, v in MATERIAL_DEFAULTS.items())


def check_recipe(recipe: dict) -> dict:
    """Return the recipe when it is within limits, raise RecipeError otherwise.

    Fills the optional material and distractor fields with their defaults in place."""
    if not isinstance(recipe, dict) or recipe.get("version") != 1:
        raise RecipeError("recipe must be a version 1 object")
    classes = recipe.get("classes")
    if not isinstance(classes, list) or not 1 <= len(classes) <= LIMITS["max_classes"]:
        raise RecipeError(f"classes must hold 1 to {LIMITS['max_classes']} entries")
    names = set()
    for i, c in enumerate(classes):
        if not isinstance(c, dict) or c.get("id") != i + 1 or not isinstance(c.get("name"), str):
            raise RecipeError(f"classes[{i}] needs a name and id {i + 1}")
        if c["name"] in names:
            raise RecipeError(f"classes[{i}].name is used twice")
        names.add(c["name"])
    scene = (recipe.get("scene") or {}).get("type")
    if scene not in SCENES:
        raise RecipeError(f"scene.type must be one of {', '.join(SCENES)}")
    if scene not in RENDERABLE_SCENES:
        raise RecipeError(
            f"scene '{scene}' needs the indoor scene pool, which this worker does not have; "
            f"use one of {', '.join(RENDERABLE_SCENES)}"
        )
    images = recipe.get("images")
    if not isinstance(images, int) or isinstance(images, bool) or not 1 <= images <= LIMITS["max_images"]:
        raise RecipeError(f"images must be 1 to {LIMITS['max_images']}")
    res = recipe.get("resolution")
    lo, hi = LIMITS["resolution"]
    if not (isinstance(res, list) and len(res) == 2 and all(isinstance(v, int) and lo <= v <= hi for v in res)):
        raise RecipeError(f"resolution must be [width, height] from {lo} to {hi}")
    opi = recipe.get("objects_per_image")
    if not (isinstance(opi, list) and len(opi) == 2 and LIMITS["objects_per_image"][0] <= opi[0] <= opi[1] <= LIMITS["objects_per_image"][1]):
        raise RecipeError("objects_per_image is out of range")
    rand = recipe.get("randomize") or {}
    for key, default in MATERIAL_DEFAULTS.items():
        if key not in rand:
            rand[key] = list(default)
    recipe["randomize"] = rand
    for key, bounds in (
        ("yaw_deg", (0, 360)),
        ("tilt_deg", LIMITS["tilt"]),
        ("scale", LIMITS["scale"]),
        ("light_intensity", LIMITS["light_intensity"]),
        ("color_temp_k", LIMITS["color_temp"]),
        ("distractors", LIMITS["distractors"]),
        ("fov_deg", LIMITS["fov"]),
        ("distance", LIMITS["distance"]),
        ("elevation_deg", LIMITS["elevation"]),
        ("hue_shift_deg", LIMITS["hue_shift"]),
        ("saturation", LIMITS["saturation"]),
        ("brightness", LIMITS["brightness"]),
        ("texture_noise", LIMITS["texture_noise"]),
        ("tint", LIMITS["tint"]),
    ):
        _check_range(rand, key, bounds)
    occ = rand.get("max_occlusion")
    if not isinstance(occ, (int, float)) or not LIMITS["occlusion"][0] <= occ <= LIMITS["occlusion"][1]:
        raise RecipeError("randomize.max_occlusion is out of range")
    distractor_assets = recipe.setdefault("distractor_assets", [])
    if not isinstance(distractor_assets, list) or len(distractor_assets) > LIMITS["max_distractor_assets"]:
        raise RecipeError(f"distractor_assets must be a list of at most {LIMITS['max_distractor_assets']} entries")
    for i, d in enumerate(distractor_assets):
        if not isinstance(d, dict) or not isinstance(d.get("name"), str) or not NAME_RE.match(d["name"]):
            raise RecipeError(f"distractor_assets[{i}] needs a lowercase name")
        if d["name"] in names:
            raise RecipeError(f"distractor_assets[{i}].name is already a class or distractor name")
        names.add(d["name"])
    sensor = recipe.get("sensor") or {}
    channels = sensor.get("channels")
    if not (isinstance(channels, list) and channels and all(c in CHANNELS for c in channels) and "rgb" in channels):
        raise RecipeError("sensor.channels must include rgb and only known channels")
    sigma = sensor.get("noise_sigma", 0)
    if not isinstance(sigma, (int, float)) or not LIMITS["noise_sigma"][0] <= sigma <= LIMITS["noise_sigma"][1]:
        raise RecipeError("sensor.noise_sigma is out of range")
    formats = recipe.get("formats")
    if not (isinstance(formats, list) and formats and all(f in FORMATS for f in formats)):
        raise RecipeError("formats must be a non-empty list of coco, yolo, kitti")
    if recipe.get("photoreal") and images > LIMITS["photoreal_max_images"]:
        raise RecipeError(f"photoreal jobs hold at most {LIMITS['photoreal_max_images']} images")
    return recipe

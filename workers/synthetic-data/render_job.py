"""Render one shard of a synthetic dataset with Kubric (Blender Cycles + PyBullet).

Runs as its own process (`python render_job.py spec.json`) so Blender never
shares an address space with the API server. Every label is read from a render
pass or from the scene graph:

  instance / semantic  Cycles object-index pass (exact, no anti-aliasing)
  depth                Cycles depth pass, euclidean metres
  normals              Cycles normal pass
  bbox / area / RLE    computed from the instance mask
  occlusion            visible rays over unoccluded rays, cast against the meshes
  KITTI 3D box         object bounds through the scene graph and the camera

No label comes from an image model. One physics layout (objects dropped and
settled with PyBullet) is photographed from several cameras, which amortizes
GLB import and the simulation; each camera also re-draws the lighting.

spec.json: { recipe, assets: {class: prepared asset}, shard: {index, start, count},
             outdir, samples, views_per_layout, recipe_hash }
"""

from __future__ import annotations

import colorsys
import json
import math
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

import bpy  # noqa: F401  (Blender as a module; must import before kubric.renderer)
import kubric as kb
from kubric.renderer.blender import Blender as KubricRenderer
from kubric.simulator.pybullet import PyBullet as KubricSimulator
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from pyquaternion import Quaternion

import labels
from recipe_mirror import material_jitter_on

SENSOR_WIDTH_MM = 36.0
SETTLE_FRAMES = 36
MIN_VISIBLE_PIXELS = 64
RAY_GRID = (120, 90)
# Share of distractors dropped right beside a labeled object rather than anywhere
# in the layout, so clutter actually stands between some cameras and the objects.
NEAR_SHARE = 0.5
# Centre distance of a near distractor: from NEAR_RING[0] times the two footprint
# radii (bounding boxes overstate round shapes; the overlap check still rejects
# real contact) out to both radii plus NEAR_RING[1] metres.
NEAR_RING = (0.7, 0.3)
CAMERA_TRIES = 40
SCENE_SPREAD = {"tabletop": 0.55, "warehouse": 2.0, "studio": 0.8, "aerial": 3.0}
SCENE_FLOOR = {
    "tabletop": {"base": (0.45, 0.30, 0.18), "scale": 18.0, "rough": 0.55},
    "warehouse": {"base": (0.42, 0.42, 0.44), "scale": 6.0, "rough": 0.8},
    "studio": {"base": (0.82, 0.82, 0.84), "scale": 1.5, "rough": 0.9},
    "aerial": {"base": (0.25, 0.33, 0.20), "scale": 12.0, "rough": 0.95},
}


def kelvin_to_rgb(kelvin: float) -> tuple[float, float, float]:
    """Blackbody colour for a colour temperature (Tanner Helland's fit), 0..1."""
    t = kelvin / 100.0
    r = 255.0 if t <= 66 else 329.698727446 * ((t - 60) ** -0.1332047592)
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * ((t - 60) ** -0.0755148492)
    if t >= 66:
        b = 255.0
    elif t <= 19:
        b = 0.0
    else:
        b = 138.5177312231 * math.log(t - 10) - 305.0447927307
    return tuple(float(np.clip(v, 0, 255)) / 255.0 for v in (r, g, b))


def uniform(rng: np.random.RandomState, pair) -> float:
    return float(rng.uniform(pair[0], pair[1]))


def rand_int(rng: np.random.RandomState, pair) -> int:
    return int(rng.randint(pair[0], pair[1] + 1))


def texturize_floor(blender_obj, base, rng: np.random.RandomState, scale: float) -> None:
    """Noise-textured floor material so the ground is not a flat colour."""
    mat = blender_obj.active_material
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    coord = tree.nodes.new("ShaderNodeTexCoord")
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale * float(rng.uniform(0.6, 1.6))
    noise.inputs["Detail"].default_value = 8.0
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    dark = [c * float(rng.uniform(0.45, 0.8)) for c in base]
    ramp.color_ramp.elements[0].color = (*dark, 1.0)
    ramp.color_ramp.elements[1].color = (*base, 1.0)
    tree.links.new(coord.outputs["Object"], noise.inputs["Vector"])
    tree.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    tree.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])


def _socket(sockets, name: str, kind: str):
    """A node socket by name and type (mix nodes repeat names across data types)."""
    return next(s for s in sockets if s.name == name and s.type == kind)


# Below this mean saturation a surface counts as grey: its hue is noise, so a tint gets a random one.
TINT_OWN_HUE_SAT = 0.08


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def surface_mean_rgb(base_in) -> tuple[float, float, float] | None:
    """Mean linear RGB feeding a Base Color input: its constant, or the first image texture upstream."""
    if not base_in.is_linked:
        return tuple(float(c) for c in base_in.default_value[:3])
    stack, seen = [base_in.links[0].from_node], set()
    while stack:
        node = stack.pop()
        if node.name in seen:
            continue
        seen.add(node.name)
        if node.type == "TEX_IMAGE" and node.image is not None and len(node.image.pixels) > 0:
            img = node.image
            px = np.empty(len(img.pixels), dtype=np.float32)
            img.pixels.foreach_get(px)
            px = px.reshape(-1, img.channels)
            mean = px[:: max(1, len(px) // 65536), :3].mean(axis=0).astype(np.float64)
            if img.colorspace_settings.name == "sRGB":
                mean = _srgb_to_linear(mean)
            return tuple(float(c) for c in mean)
        for inp in node.inputs:
            stack.extend(link.from_node for link in inp.links)
    return None


def tint_colour(mean_rgb, random_hue: float, random_sat: float) -> tuple[float, float, float]:
    """The tint for one surface: its own mean hue when it has one, the random hue when it is grey."""
    if mean_rgb is not None:
        h, s, _ = colorsys.rgb_to_hsv(*mean_rgb)
        if s >= TINT_OWN_HUE_SAT:
            return colorsys.hsv_to_rgb(h, max(random_sat, s), 1.0)
    return colorsys.hsv_to_rgb(random_hue, random_sat, 1.0)


def jitter_materials(bobj, rand: dict, rng: np.random.RandomState) -> dict:
    """Recolour one imported model: its own material copies, shifted and grimed.

    Every Principled BSDF's base colour runs through a Hue/Saturation/Value node
    (Blender's hue input is 0.5 for no shift and wraps over 0..1, so the recipe's
    -180..180 degrees covers the full circle). With texture_noise above zero, a
    noise texture in object space multiplies dark blotches into the colour and
    nudges the roughness, so plain-coloured surfaces stop being flat. Works with
    or without UVs and whether the base colour is a texture or a constant.

    Hue rotation cannot colour a grey or white surface, so `tint` first blends
    the surface toward a saturated colour with a Color-mode mix (hue and
    saturation from the tint, lightness from the surface, so texture detail
    survives), and the hue rotation then turns the result. The mix is a straight
    RGB blend, so a tint hue opposite the surface's own would cancel it toward
    grey: a coloured surface is tinted in its own mean hue and only gains
    saturation, and a grey one (no hue to keep) takes a random hue.
    """
    hue = uniform(rng, rand["hue_shift_deg"])
    sat = uniform(rng, rand["saturation"])
    val = uniform(rng, rand["brightness"])
    grime = uniform(rng, rand["texture_noise"])
    tint = uniform(rng, rand["tint"])
    tint_hue = float(rng.uniform(0.0, 1.0))
    tint_sat = float(rng.uniform(0.6, 1.0))
    noise_scale = float(rng.uniform(4.0, 40.0))
    rough_shift = float(rng.uniform(-0.3, 0.3)) * grime
    copies = {}
    for slot in bobj.material_slots:
        if slot.material is None:
            continue
        if slot.material.name not in copies:
            copies[slot.material.name] = slot.material.copy()
        mat = copies[slot.material.name]
        slot.link = "OBJECT"
        slot.material = mat
        mat.use_nodes = True
        tree = mat.node_tree
        for bsdf in [n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"]:
            base_in = bsdf.inputs["Base Color"]
            hsv = tree.nodes.new("ShaderNodeHueSaturation")
            hsv.inputs["Hue"].default_value = 0.5 + hue / 360.0
            hsv.inputs["Saturation"].default_value = sat
            hsv.inputs["Value"].default_value = val
            surface = hsv.inputs["Color"]
            if tint > 0:
                tmix = tree.nodes.new("ShaderNodeMix")
                tmix.data_type = "RGBA"
                tmix.blend_type = "COLOR"
                _socket(tmix.inputs, "Factor", "VALUE").default_value = tint
                _socket(tmix.inputs, "B", "RGBA").default_value = (*tint_colour(surface_mean_rgb(base_in), tint_hue, tint_sat), 1.0)
                tree.links.new(_socket(tmix.outputs, "Result", "RGBA"), hsv.inputs["Color"])
                surface = _socket(tmix.inputs, "A", "RGBA")
            if base_in.is_linked:
                link = base_in.links[0]
                source = link.from_socket
                tree.links.remove(link)
                tree.links.new(source, surface)
            else:
                surface.default_value = tuple(base_in.default_value)
            colour = hsv.outputs["Color"]
            if grime > 0:
                coord = tree.nodes.new("ShaderNodeTexCoord")
                noise = tree.nodes.new("ShaderNodeTexNoise")
                noise.inputs["Scale"].default_value = noise_scale
                noise.inputs["Detail"].default_value = 6.0
                ramp = tree.nodes.new("ShaderNodeValToRGB")
                ramp.color_ramp.elements[0].position = 0.35
                ramp.color_ramp.elements[0].color = (0.2, 0.18, 0.16, 1.0)
                ramp.color_ramp.elements[1].position = 0.65
                ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
                mix = tree.nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                _socket(mix.inputs, "Factor", "VALUE").default_value = grime
                tree.links.new(coord.outputs["Object"], noise.inputs["Vector"])
                tree.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
                tree.links.new(colour, _socket(mix.inputs, "A", "RGBA"))
                tree.links.new(ramp.outputs["Color"], _socket(mix.inputs, "B", "RGBA"))
                colour = _socket(mix.outputs, "Result", "RGBA")
                rough_in = bsdf.inputs["Roughness"]
                if not rough_in.is_linked:
                    rough_in.default_value = float(np.clip(rough_in.default_value + rough_shift, 0.05, 1.0))
            tree.links.new(colour, base_in)
    return {"hue_shift_deg": round(hue, 2), "saturation": round(sat, 3), "brightness": round(val, 3), "texture_noise": round(grime, 3), "tint": round(tint, 3)}


def add_model(scene, renderer, a: dict, asset_id: str, name: str, s: float, segmentation_id: int):
    """Import a prepared GLB as a physics body whose render and collision origins agree."""
    lo, hi = np.array(a["bounds"][0]), np.array(a["bounds"][1])
    obj = kb.FileBasedObject(
        asset_id=asset_id,
        name=name,
        render_filename=a["glb"],
        simulation_filename=a["urdf"],
        bounds=(tuple(lo / a["rescale"]), tuple(hi / a["rescale"])),
        scale=(s, s, s),
        segmentation_id=segmentation_id,
        friction=0.8,
        restitution=0.1,
        glb_do_transform_apply_after_import=True,
        do_not_rotate_glb_90_degrees_after_import=True,
    )
    scene += obj
    bobj = obj.linked_objects[renderer]
    bobj.data.transform(Matrix.Translation(Vector(a["centroid"]) * -1.0))
    # Height of the dropped body in world metres, for the placement region.
    height = float(hi[2] - lo[2]) * s / a["rescale"]
    return obj, bobj, height


def set_sky(renderer, rng: np.random.RandomState, strength: float) -> None:
    """Procedural physical sky for both ambient light and what the camera sees."""
    tree = renderer.blender_scene.world.node_tree
    sky = tree.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "NISHITA"
    sky.sun_elevation = math.radians(float(rng.uniform(15, 65)))
    sky.sun_rotation = math.radians(float(rng.uniform(0, 360)))
    sky.air_density = float(rng.uniform(0.6, 1.6))
    sky.dust_density = float(rng.uniform(0.2, 1.8))
    sky.sun_disc = False
    tree.links.new(sky.outputs["Color"], renderer.ambient_node.inputs["Color"])
    tree.links.new(sky.outputs["Color"], renderer.bg_node.inputs["Color"])
    renderer.ambient_node.inputs["Strength"].default_value = strength
    renderer.bg_node.inputs["Strength"].default_value = strength


def clear_sky(renderer) -> None:
    tree = renderer.blender_scene.world.node_tree
    for node in [n for n in tree.nodes if n.type == "TEX_SKY"]:
        tree.nodes.remove(node)


def hash_seed(*parts: int) -> int:
    value = 0x9E3779B1
    for p in parts:
        value = (value * 1000003 ^ (int(p) & 0xFFFFFFFF)) & 0xFFFFFFFF
    return value


def class_pick(rng: np.random.RandomState, classes: list[dict]) -> dict:
    w = np.array([c["weight"] for c in classes], dtype=np.float64)
    return classes[int(rng.choice(len(classes), p=w / w.sum()))]


def place(obj, simulator, rng, spread: float, drop: float, trials: int) -> None:
    """Drop obj at a random free spot; widen the area until one exists."""
    for widen in range(8):
        half = spread * (1.0 + 0.35 * widen)
        region = ((-half, -half, 0.02), (half, half, 0.02 + drop))
        try:
            kb.randomness.resample_while(obj, [kb.randomness.position_sampler(region)], simulator.check_overlap, max_trials=trials, rng=rng)
            return
        except RuntimeError:
            continue
    raise RuntimeError(f"no free spot for {obj.name} after widening the layout area eight times")


def footprint_radius(obj) -> float:
    """Half the larger horizontal side of an object's world bounding box."""
    lo, hi = np.array(obj.aabbox[0]), np.array(obj.aabbox[1])
    return 0.5 * float(max(hi[0] - lo[0], hi[1] - lo[1]))


def place_near(obj, anchor, simulator, rng, drop: float, trials: int = 60) -> bool:
    """Drop obj on a ring around anchor; False when every spot on it is taken."""
    reach = footprint_radius(anchor)
    centre = 0.5 * (np.array(anchor.aabbox[0]) + np.array(anchor.aabbox[1]))

    def ring(o, r):
        o.position = (0, 0, 0)
        lo, hi = np.array(o.aabbox[0]), np.array(o.aabbox[1])
        own = 0.5 * float(max(hi[0] - lo[0], hi[1] - lo[1]))
        dist = r.uniform(NEAR_RING[0] * (reach + own), reach + own + NEAR_RING[1])
        angle = r.uniform(0.0, 2.0 * math.pi)
        mid = 0.5 * (lo + hi)
        z_lo = 0.02 - lo[2]
        z = r.uniform(z_lo, max(z_lo, 0.02 + drop - hi[2]))
        o.position = (centre[0] + dist * math.cos(angle) - mid[0], centre[1] + dist * math.sin(angle) - mid[1], z)

    try:
        kb.randomness.resample_while(obj, [ring], simulator.check_overlap, max_trials=trials, rng=rng)
        return True
    except RuntimeError:
        return False


def place_clutter(obj, labeled: list, simulator, rng, spread: float, drop: float) -> None:
    """NEAR_SHARE of clutter goes beside a random labeled object, the rest anywhere in the layout."""
    if labeled and rng.rand() < NEAR_SHARE:
        anchor = labeled[int(rng.randint(len(labeled)))]["obj"]
        if place_near(obj, anchor, simulator, rng, drop):
            return
    place(obj, simulator, rng, spread, drop, 100)


def build_layout(recipe: dict, assets: dict, rng: np.random.RandomState, scratch: Path):
    """One physics layout: floor, lit scene, dropped objects settled by PyBullet."""
    scene_type = recipe["scene"]["type"]
    rand = recipe["randomize"]
    w, h = recipe["resolution"]
    scene = kb.Scene(resolution=(w, h), frame_start=0, frame_end=SETTLE_FRAMES, frame_rate=24)
    renderer = KubricRenderer(
        scene,
        scratch_dir=str(scratch / "blender"),
        adaptive_sampling=True,
        use_denoising=True,
        samples_per_pixel=SPP[0],
    )
    simulator = KubricSimulator(scene, scratch_dir=str(scratch / "bullet"))

    spec = SCENE_FLOOR[scene_type]
    base = tuple(float(np.clip(c * rng.uniform(0.75, 1.25), 0.02, 0.98)) for c in spec["base"])
    floor = kb.Cube(
        name="floor",
        scale=(30, 30, 0.5),
        position=(0, 0, -0.5),
        static=True,
        friction=0.8,
        restitution=0.1,
        segmentation_id=0,
        material=kb.PrincipledBSDFMaterial(color=kb.Color(*base), roughness=spec["rough"], specular=0.3),
    )
    scene += floor
    texturize_floor(floor.linked_objects[renderer], base, rng, spec["scale"])
    if scene_type == "warehouse":
        for pos, sc in (((0, 7, 3), (14, 0.2, 3)), ((-7, 0, 3), (0.2, 14, 3))):
            wall_color = kb.Color(*[float(np.clip(c, 0, 1)) for c in rng.uniform(0.35, 0.7, 3)])
            scene += kb.Cube(name="wall", scale=sc, position=pos, static=True, segmentation_id=0,
                             material=kb.PrincipledBSDFMaterial(color=wall_color, roughness=0.9))

    labeled = []
    jitter = material_jitter_on(rand)
    n_objects = rand_int(rng, recipe["objects_per_image"])
    largest = max(max(assets[c["name"]]["size_m"]) for c in recipe["classes"]) * rand["scale"][1]
    # Room for every object: the layout area grows with the count and the largest class.
    spread = max(SCENE_SPREAD[scene_type], 0.75 * largest * math.sqrt(n_objects))
    for k in range(n_objects):
        cls = class_pick(rng, recipe["classes"])
        a = assets[cls["name"]]
        s = uniform(rng, rand["scale"]) * a["rescale"]
        obj, bobj, height = add_model(scene, renderer, a, cls["name"], f"{cls['name']}_{k}", s, k + 1)
        material = jitter_materials(bobj, rand, rng) if jitter else None
        yaw = math.radians(uniform(rng, rand["yaw_deg"]))
        tilt = math.radians(uniform(rng, rand["tilt_deg"]))
        axis = rng.normal(size=2)
        axis = axis / (np.linalg.norm(axis) + 1e-9)
        q = Quaternion(axis=[0, 0, 1], angle=yaw) * Quaternion(axis=[axis[0], axis[1], 0], angle=tilt)
        obj.quaternion = tuple(q.elements)
        # Kubric's position sampler keeps the object's whole bounding box inside the
        # region, so the region spans the object's height plus a short drop. The
        # yaw and tilt set above stay: only the position is resampled.
        place(obj, simulator, rng, spread, height + 0.25, 200)
        labeled.append({"obj": obj, "instance": k + 1, "category_id": cls["id"], "asset": a, "scale": s, "material": material})

    models = recipe.get("distractor_assets") or []
    n_distractors = rand_int(rng, rand["distractors"])
    if models:
        # Real clutter (signs, barrels, ...) from the recipe's distractor models,
        # unlabeled (segmentation 0) and named clutter_* so occlusion counts it.
        biggest = max(max(assets[m["name"]]["size_m"]) for m in models)
        d_spread = max(spread, 0.75 * biggest * math.sqrt(n_objects + n_distractors))
        for k in range(n_distractors):
            m = models[int(rng.randint(len(models)))]
            a = assets[m["name"]]
            s = float(rng.uniform(0.85, 1.15)) * a["rescale"]
            d, dobj, height = add_model(scene, renderer, a, m["name"], f"clutter_asset_{k}", s, 0)
            if jitter:
                jitter_materials(dobj, rand, rng)
            d.quaternion = tuple(Quaternion(axis=[0, 0, 1], angle=float(rng.uniform(0, 2 * math.pi))).elements)
            place_clutter(d, labeled, simulator, rng, d_spread, height + 0.25)
    else:
        for k in range(n_distractors):
            size = float(rng.uniform(0.04, 0.18)) * max(1.0, spread / 1.5)
            color = kb.Color(*[float(c) for c in rng.uniform(0.05, 0.95, 3)])
            mat = kb.PrincipledBSDFMaterial(color=color, roughness=float(rng.uniform(0.2, 0.9)))
            if rng.rand() < 0.5:
                d = kb.Cube(name=f"clutter_{k}", scale=(size, size, size), segmentation_id=0, material=mat, friction=0.8)
            else:
                d = kb.Sphere(name=f"clutter_{k}", scale=(size, size, size), segmentation_id=0, material=mat, friction=0.8)
            scene += d
            place_clutter(d, labeled, simulator, rng, spread, 2 * size + 0.25)

    simulator.run(frame_start=0, frame_end=SETTLE_FRAMES)
    for item in labeled:
        item["obj"].velocity = (0, 0, 0)

    scene.camera = kb.PerspectiveCamera(focal_length=35.0, sensor_width=SENSOR_WIDTH_MM)
    sun = kb.DirectionalLight(name="sun", position=(0, 0, 5), look_at=(0, 0, 0), intensity=2.0)
    scene += sun
    fill = kb.RectAreaLight(name="fill", position=(0, 0, 3), look_at=(0, 0, 0), intensity=30.0, width=3, height=3)
    scene += fill
    bpy.context.scene.frame_set(SETTLE_FRAMES)
    return scene, renderer, simulator, labeled, sun, fill


SPP = [24]


def apply_lighting(scene, renderer, sun, fill, recipe: dict, rng: np.random.RandomState) -> dict:
    rand = recipe["randomize"]
    intensity = uniform(rng, rand["light_intensity"])
    temp = uniform(rng, rand["color_temp_k"])
    color = kb.Color(*kelvin_to_rgb(temp))
    az = rng.uniform(0, 2 * math.pi)
    el = math.radians(rng.uniform(25, 75))
    sun.position = (6 * math.cos(az) * math.cos(el), 6 * math.sin(az) * math.cos(el), 6 * math.sin(el))
    sun.look_at((0, 0, 0))
    sun.color = color
    sun.intensity = intensity * 3.0
    fill.color = kb.Color(*kelvin_to_rgb(float(np.clip(temp + rng.uniform(-800, 800), 1500, 12000))))
    fill.intensity = intensity * 40.0
    clear_sky(renderer)
    if rand["hdri"]:
        set_sky(renderer, rng, strength=0.5 * intensity)
    else:
        amb = float(rng.uniform(0.05, 0.4)) * intensity
        renderer._set_ambient_light_color((amb * color.r, amb * color.g, amb * color.b, 1.0))
        renderer._set_background_color(kb.Color(*[float(c) for c in rng.uniform(0.1, 0.8, 3)]))
    return {"intensity": round(intensity, 3), "color_temp_k": round(temp), "hdri": bool(rand["hdri"])}


def camera_matrix(scene, w: int):
    cam = scene.camera
    fx = cam.focal_length / SENSOR_WIDTH_MM * w
    return fx, np.array(Quaternion(cam.quaternion).rotation_matrix), np.array(cam.position, dtype=np.float64)


def project(points_world: np.ndarray, scene, w: int, h: int):
    """Camera-space (OpenCV axes) points and their pixel projections."""
    fx, rot, pos = camera_matrix(scene, w)
    pc = (points_world - pos) @ rot  # blender camera axes: x right, y up, -z forward
    cv = np.stack([pc[:, 0], -pc[:, 1], -pc[:, 2]], axis=1)
    z = cv[:, 2]
    u = fx * cv[:, 0] / np.where(np.abs(z) < 1e-9, 1e-9, z) + w / 2.0
    v = fx * cv[:, 1] / np.where(np.abs(z) < 1e-9, 1e-9, z) + h / 2.0
    return cv, np.stack([u, v], axis=1)


def box3d_record(item: dict, scene, w: int, h: int) -> tuple[dict, float]:
    """KITTI 3D box (bottom-centre in camera axes) and truncation fraction."""
    obj = item["obj"]
    a = item["asset"]
    lo = np.array(a["bounds"][0]) / a["rescale"] * item["scale"]
    hi = np.array(a["bounds"][1]) / a["rescale"] * item["scale"]
    corners = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
    rot = np.array(Quaternion(obj.quaternion).rotation_matrix)
    world = corners @ rot.T + np.array(obj.position)
    cv, uv = project(world, scene, w, h)
    truncation = 0.0
    if (cv[:, 2] > 0.01).all():
        x0, y0 = uv.min(axis=0)
        x1, y1 = uv.max(axis=0)
        full = max((x1 - x0) * (y1 - y0), 1e-9)
        cx0, cy0, cx1, cy1 = max(x0, 0), max(y0, 0), min(x1, w), min(y1, h)
        inside = max(cx1 - cx0, 0) * max(cy1 - cy0, 0)
        truncation = float(np.clip(1.0 - inside / full, 0, 1))
    else:
        truncation = 1.0
    size = hi - lo
    bottom_world = np.array(obj.position) + rot @ np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
    loc, _ = project(bottom_world[None, :], scene, w, h)
    fx, cam_rot, cam_pos = camera_matrix(scene, w)
    xaxis = rot @ np.array([1.0, 0, 0])
    xc = (xaxis) @ cam_rot
    xcv = np.array([xc[0], -xc[1], -xc[2]])
    ry = math.atan2(-xcv[2], xcv[0])
    alpha = ry - math.atan2(loc[0][0], loc[0][2])
    alpha = (alpha + math.pi) % (2 * math.pi) - math.pi
    return {
        "dims_hwl": [float(size[2]), float(size[1]), float(size[0])],
        "location": [float(v) for v in loc[0]],
        "rotation_y": float(ry),
        "alpha": float(alpha),
    }, truncation


class WorldBVH:
    """A mesh's BVH tree queried with world-space rays.

    BVHTree.FromObject builds the tree in the object's own frame (no location,
    rotation or scale), so each world ray is moved into that frame and each hit
    is moved back out, returning the distance in world metres.
    """

    def __init__(self, bobj, depsgraph):
        self.tree = BVHTree.FromObject(bobj, depsgraph)
        self.to_world = bobj.evaluated_get(depsgraph).matrix_world.copy()
        self.to_local = self.to_world.inverted()
        self.to_local_dir = self.to_local.to_3x3()

    def distance(self, origin: Vector, direction: Vector):
        hit = self.tree.ray_cast(self.to_local @ origin, (self.to_local_dir @ direction).normalized())
        if hit[0] is None:
            return None
        return (self.to_world @ hit[0] - origin).length


def layout_trees(renderer, labeled, occluders):
    """World-space ray targets for one settled layout: objects do not move between views."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    trees = {item["instance"]: WorldBVH(item["obj"].linked_objects[renderer], depsgraph) for item in labeled}
    clutter = [WorldBVH(o.linked_objects[renderer], depsgraph) for o in occluders]
    return trees, clutter


def occlusion_by_rays(scene, renderer, labeled, occluders, w: int, h: int, trees=None) -> dict[int, tuple[int, int]]:
    """Per instance: (rays that reach it first, rays that would reach it unoccluded).

    `trees` is layout_trees() for the layout, built once and reused across views."""
    trees, clutter = trees or layout_trees(renderer, labeled, occluders)
    fx, rot, pos = camera_matrix(scene, w)
    gw, gh = RAY_GRID
    origin = Vector(pos.tolist())
    counts = {item["instance"]: [0, 0] for item in labeled}
    for gy in range(gh):
        for gx in range(gw):
            u = (gx + 0.5) / gw * w
            v = (gy + 0.5) / gh * h
            d_cam = np.array([(u - w / 2) / fx, -(v - h / 2) / fx, -1.0])
            d = Vector((rot @ d_cam).tolist()).normalized()
            hits = {}
            for inst, tree in trees.items():
                dist = tree.distance(origin, d)
                if dist is not None:
                    hits[inst] = dist
            if not hits:
                continue
            for inst in hits:
                counts[inst][1] += 1
            near_inst = min(hits, key=hits.get)
            near = hits[near_inst]
            blocked = False
            for tree in clutter:
                dist = tree.distance(origin, d)
                if dist is not None and dist < near:
                    blocked = True
                    break
            if not blocked:
                counts[near_inst][0] += 1
    return {k: (v[0], v[1]) for k, v in counts.items()}


def render_view(renderer, scratch: Path, return_layers=("rgba", "depth", "normal", "segmentation")):
    for sub in ("exr", "images"):
        shutil.rmtree(scratch / "blender" / sub, ignore_errors=True)
    out = renderer.render(frames=[SETTLE_FRAMES], return_layers=return_layers)
    return {k: v[0] for k, v in out.items()}


def write_image_set(outdir: Path, index: int, frame: dict, instance_map: np.ndarray, semantic_map: np.ndarray, sigma: float, rng, channels) -> None:
    stem = f"{index:06d}"
    rgb = np.asarray(frame["rgba"][..., :3], dtype=np.float32)
    if sigma > 0:
        rgb = np.clip(rgb + rng.normal(0, sigma * 255.0, rgb.shape), 0, 255)
    Image.fromarray(rgb.astype(np.uint8)).save(outdir / "images" / f"{stem}.png")
    if "depth" in channels:
        depth_mm = np.clip(np.nan_to_num(frame["depth"][..., 0], nan=0.0, posinf=0.0) * 1000.0, 0, 65535).astype(np.uint16)
        Image.fromarray(depth_mm).save(outdir / "depth" / f"{stem}.png")
    if "normals" in channels:
        Image.fromarray((frame["normal"] >> 8).astype(np.uint8)).save(outdir / "normals" / f"{stem}.png")
    if "instance" in channels:
        Image.fromarray(instance_map.astype(np.uint16)).save(outdir / "instance" / f"{stem}.png")
    if "semantic" in channels:
        Image.fromarray(semantic_map.astype(np.uint8)).save(outdir / "semantic" / f"{stem}.png")


def run(spec: dict) -> None:
    recipe = spec["recipe"]
    assets = spec["assets"]
    shard = spec["shard"]
    outdir = Path(spec["outdir"])
    views_per_layout = int(spec.get("views_per_layout", 4))
    SPP[0] = int(spec.get("samples", 24))
    w, h = recipe["resolution"]
    channels = set(recipe["sensor"]["channels"])
    for sub in ("images", "depth", "normals", "instance", "semantic"):
        (outdir / sub).mkdir(parents=True, exist_ok=True)
    sigma = float(recipe["sensor"].get("noise_sigma", 0))
    max_occ = float(recipe["randomize"]["max_occlusion"])
    cat_of_instance = {}

    images, annotations, per_image, rejected = [], [], [], 0
    produced = 0
    layout_no = 0
    scratch_root = Path(tempfile.mkdtemp(prefix="kubric-"))
    try:
        while produced < shard["count"]:
            layout_rng = np.random.RandomState(hash_seed(recipe["seed"], shard["index"], layout_no, 1))
            layout_no += 1
            scratch = scratch_root / f"layout{layout_no}"
            scratch.mkdir(parents=True)
            scene, renderer, simulator, labeled, sun, fill = build_layout(recipe, assets, layout_rng, scratch)
            occluders = [o for o in scene.foreground_assets if o.segmentation_id == 0 and o.name.startswith("clutter")]
            trees = layout_trees(renderer, labeled, occluders)
            centroid = np.mean([np.array(i["obj"].position) for i in labeled], axis=0)
            rand = recipe["randomize"]
            views = 0
            for attempt in range(CAMERA_TRIES):
                if views >= views_per_layout or produced >= shard["count"]:
                    break
                cam_rng = np.random.RandomState(hash_seed(recipe["seed"], shard["index"], layout_no, 100 + attempt))
                fov = uniform(cam_rng, rand["fov_deg"])
                scene.camera.focal_length = SENSOR_WIDTH_MM / (2.0 * math.tan(math.radians(fov) / 2.0))
                dist = uniform(cam_rng, rand["distance"])
                elev = math.radians(uniform(cam_rng, rand["elevation_deg"]))
                az = cam_rng.uniform(0, 2 * math.pi)
                target = centroid + np.array([cam_rng.normal(0, 0.03), cam_rng.normal(0, 0.03), 0.0])
                position = target + dist * np.array([math.cos(az) * math.cos(elev), math.sin(az) * math.cos(elev), math.sin(elev)])
                position[2] = max(position[2], 0.12)
                scene.camera.position = tuple(position)
                scene.camera.look_at(tuple(target))
                bpy.context.view_layer.update()

                counts = occlusion_by_rays(scene, renderer, labeled, occluders, w, h, trees)
                over = [
                    i for i, (vis, full) in counts.items()
                    if full >= 12 and 1.0 - vis / full > max_occ
                ]
                if over:
                    rejected += 1
                    continue
                lighting = apply_lighting(scene, renderer, sun, fill, recipe, cam_rng)
                frame = render_view(renderer, scratch)
                seg = frame["segmentation"][..., 0].astype(np.int32)
                instance_map = np.where(seg > 0, seg, 0)
                cat_lookup = np.zeros(len(labeled) + 2, dtype=np.int32)
                for it in labeled:
                    cat_lookup[it["instance"]] = it["category_id"]
                semantic_map = cat_lookup[np.clip(instance_map, 0, len(cat_lookup) - 1)]
                insts = []
                for it in labeled:
                    vis, full = counts[it["instance"]]
                    box3d, trunc = box3d_record(it, scene, w, h)
                    insts.append({
                        "instance": it["instance"], "category_id": it["category_id"],
                        "occlusion": (1.0 - vis / full) if full else 0.0,
                        "truncation": trunc, "box3d": box3d,
                    })
                records = labels.instance_records(instance_map, insts, MIN_VISIBLE_PIXELS)
                if not records:
                    rejected += 1
                    continue
                image_id = shard["start"] + produced
                write_image_set(outdir, image_id, frame, instance_map, semantic_map, sigma, cam_rng, channels)
                images.append({"id": image_id, "file_name": f"images/{image_id:06d}.png", "width": w, "height": h})
                for r in records:
                    annotations.append({**r, "image_id": image_id})
                per_image.append({
                    "image_id": image_id, "layout": layout_no, "camera": {"fov_deg": round(fov, 2), "distance": round(dist, 3), "elevation_deg": round(math.degrees(elev), 2)},
                    "lighting": lighting, **labels.image_label_stats(records),
                    "colors": {str(r["instance"]): labels.visible_hsv(frame["rgba"][..., :3], instance_map == r["instance"]) for r in records},
                    **({"materials": {it["instance"]: it["material"] for it in labeled}} if labeled[0]["material"] else {}),
                })
                produced += 1
                views += 1
                print(f"PROGRESS {produced}", flush=True)
    finally:
        shutil.rmtree(scratch_root, ignore_errors=True)
    (outdir / "shard.json").write_text(json.dumps({
        "shard": shard, "images": images, "annotations": annotations,
        "per_image": per_image, "rejected_views": rejected,
    }))


if __name__ == "__main__":
    run(json.loads(Path(sys.argv[1]).read_text()))

"""In-Blender job runner for @three-ws/blender-mcp.

Blender is launched once per tool call as:

    blender -b --factory-startup -noaudio --python runner.py -- <job.json> <result.json>

The job file carries a single ``{"op": ..., ...}`` object; the result file
receives a single JSON object. Results go to a FILE rather than stdout because
Blender writes progress, addon chatter, and render statistics to stdout, and
parsing a payload out of that stream is guesswork. If the result file is absent
after the process exits, Blender crashed and the Node side says so.

Only the Blender Python API is used, so this runs unmodified in Blender 3.x and
4.x: every operator is resolved by name with fallbacks, and every keyword is
filtered against the operator's own RNA before the call, which is what keeps the
importer/exporter renames across releases from breaking a tool.
"""

from __future__ import annotations

import contextlib
import io
import json
import math
import os
import sys
import traceback

import bpy
from mathutils import Vector

# Extension -> ordered candidate importer operators. The first one that exists
# in the running Blender wins, which covers the 3.x -> 4.x operator renames
# (obj/stl/ply moved from import_scene/import_mesh to wm.*).
IMPORTERS = {
    ".glb": ("import_scene.gltf",),
    ".gltf": ("import_scene.gltf",),
    ".fbx": ("import_scene.fbx",),
    ".obj": ("wm.obj_import", "import_scene.obj"),
    ".stl": ("wm.stl_import", "import_mesh.stl"),
    ".ply": ("wm.ply_import", "import_mesh.ply"),
    ".dae": ("wm.collada_import",),
    ".abc": ("wm.alembic_import",),
    ".x3d": ("import_scene.x3d",),
    ".usd": ("wm.usd_import",),
    ".usda": ("wm.usd_import",),
    ".usdc": ("wm.usd_import",),
    ".usdz": ("wm.usd_import",),
}

EXPORTERS = {
    ".glb": ("export_scene.gltf",),
    ".gltf": ("export_scene.gltf",),
    ".fbx": ("export_scene.fbx",),
    ".obj": ("wm.obj_export", "export_scene.obj"),
    ".stl": ("wm.stl_export", "export_mesh.stl"),
    ".ply": ("wm.ply_export", "export_mesh.ply"),
    ".dae": ("wm.collada_export",),
    ".abc": ("wm.alembic_export",),
    ".x3d": ("export_scene.x3d",),
    ".usd": ("wm.usd_export",),
    ".usda": ("wm.usd_export",),
    ".usdc": ("wm.usd_export",),
    ".usdz": ("wm.usd_export",),
}


class JobError(Exception):
    """A job failed for a reason the caller can act on."""

    def __init__(self, message, code="blender_error"):
        super().__init__(message)
        self.code = code


def resolve_op(name):
    """Return the ``bpy.ops`` callable for ``group.operator``, or None.

    ``bpy.ops`` resolves attributes lazily and hands back a callable stub for
    operators that do not exist in this build, so ``hasattr`` and ``getattr``
    both lie. Asking for the RNA type is what actually proves registration: a
    Blender shipped without USD, Collada, or Alembic raises KeyError here, and
    the format is then reported as unsupported up front instead of failing
    halfway through an export.
    """
    group_name, _, op_name = name.partition(".")
    group = getattr(bpy.ops, group_name, None)
    if group is None:
        return None
    op = getattr(group, op_name, None)
    if op is None:
        return None
    try:
        op.get_rna_type()
    except (KeyError, RuntimeError, AttributeError):
        return None
    return op


def first_op(candidates, kind, ext):
    for name in candidates:
        op = resolve_op(name)
        if op is not None:
            return op
    raise JobError(
        f"This Blender build has no {kind} for '{ext}'. Enable the matching add-on or use another format.",
        code="format_unsupported",
    )


def call_op(op, **kwargs):
    """Call an operator with only the keywords its RNA actually declares.

    Blender renames exporter properties between releases (``export_apply`` on
    the glTF exporter, ``use_mesh_modifiers`` on FBX, ``apply_modifiers`` on
    OBJ). Filtering here lets one caller pass the superset and stay correct on
    every version instead of guessing per release.
    """
    accepted = {prop.identifier for prop in op.get_rna_type().properties}
    return op(**{key: value for key, value in kwargs.items() if key in accepted})


def reset_scene():
    """Start from a genuinely empty scene (no default cube, camera, or light)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_input(path):
    """Open a .blend, or import any other supported file into an empty scene."""
    path = os.path.abspath(path)
    if not os.path.isfile(path):
        raise JobError(f"Input file not found: {path}", code="input_not_found")
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
        return path
    reset_scene()
    candidates = IMPORTERS.get(ext)
    if not candidates:
        raise JobError(
            f"Unsupported input format '{ext}'. Supported: {', '.join(sorted(IMPORTERS))}, .blend",
            code="format_unsupported",
        )
    op = first_op(candidates, "importer", ext)
    call_op(op, filepath=path)
    return path


def mesh_objects():
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def triangle_count(obj, depsgraph):
    """Evaluated triangle count, so modifiers and subdivision are included."""
    evaluated = obj.evaluated_get(depsgraph)
    try:
        mesh = evaluated.to_mesh()
    except RuntimeError:
        return 0, 0
    if mesh is None:
        return 0, 0
    try:
        mesh.calc_loop_triangles()
        return len(mesh.loop_triangles), len(mesh.vertices)
    finally:
        evaluated.to_mesh_clear()


def image_inventory():
    """Every image datablock with the numbers that decide a delivery budget.

    A delivered GLB is usually mostly texture, not mesh, so "1 image" is not a
    useful answer: resolution and byte size are what tell a caller whether to
    resize before shipping. Bytes come from the packed file when the asset
    carries its textures inline (every GLB does) and from disk otherwise.
    """
    images = []
    total = 0
    for image in bpy.data.images:
        if image.source == "VIEWER" or not tuple(image.size):
            continue
        size_bytes = 0
        if image.packed_file is not None:
            size_bytes = image.packed_file.size
        elif image.filepath:
            try:
                size_bytes = os.path.getsize(bpy.path.abspath(image.filepath))
            except OSError:
                size_bytes = 0
        total += size_bytes
        images.append(
            {
                "name": image.name,
                "resolution": list(image.size),
                "channels": image.channels,
                "file_format": image.file_format,
                "colorspace": image.colorspace_settings.name,
                "bytes": size_bytes,
                "packed": image.packed_file is not None,
            }
        )
    images.sort(key=lambda entry: entry["bytes"], reverse=True)
    return images, total


def world_bounds(objects):
    """Axis-aligned world-space bounds of ``objects`` as (min, max, center, radius)."""
    corners = []
    for obj in objects:
        for corner in obj.bound_box:
            corners.append(obj.matrix_world @ Vector(corner))
    if not corners:
        return None
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    center = (lo + hi) / 2.0
    radius = max((corner - center).length for corner in corners)
    return lo, hi, center, radius


def scene_summary(include_objects=True):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objects = []
    total_tris = 0
    total_verts = 0
    for obj in bpy.context.scene.objects:
        entry = {
            "name": obj.name,
            "type": obj.type,
            "parent": obj.parent.name if obj.parent else None,
            "location": [round(v, 6) for v in obj.location],
            "dimensions": [round(v, 6) for v in obj.dimensions],
            "modifiers": [m.type for m in obj.modifiers],
            "materials": [slot.material.name for slot in obj.material_slots if slot.material],
        }
        if obj.type == "MESH":
            tris, verts = triangle_count(obj, depsgraph)
            entry["triangles"] = tris
            entry["vertices"] = verts
            entry["uv_layers"] = [uv.name for uv in obj.data.uv_layers]
            entry["shape_keys"] = len(obj.data.shape_keys.key_blocks) if obj.data.shape_keys else 0
            total_tris += tris
            total_verts += verts
        if obj.type == "ARMATURE":
            entry["bones"] = [bone.name for bone in obj.data.bones]
        objects.append(entry)

    images, texture_bytes = image_inventory()
    bounds = world_bounds([obj for obj in bpy.context.scene.objects if obj.type in {"MESH", "CURVE", "SURFACE"}])
    animations = []
    for action in bpy.data.actions:
        start, end = action.frame_range
        animations.append(
            {
                "name": action.name,
                "frame_start": round(start, 3),
                "frame_end": round(end, 3),
                "channels": len(action.fcurves),
            }
        )

    summary = {
        "scene": bpy.context.scene.name,
        "unit_system": bpy.context.scene.unit_settings.system,
        "frame_start": bpy.context.scene.frame_start,
        "frame_end": bpy.context.scene.frame_end,
        "counts": {
            "objects": len(bpy.context.scene.objects),
            "meshes": len(mesh_objects()),
            "armatures": len([o for o in bpy.context.scene.objects if o.type == "ARMATURE"]),
            "cameras": len([o for o in bpy.context.scene.objects if o.type == "CAMERA"]),
            "lights": len([o for o in bpy.context.scene.objects if o.type == "LIGHT"]),
            "materials": len(bpy.data.materials),
            "images": len(bpy.data.images),
            "actions": len(bpy.data.actions),
            "triangles": total_tris,
            "vertices": total_verts,
            "texture_bytes": texture_bytes,
        },
        "materials": [mat.name for mat in bpy.data.materials],
        "textures": images,
        "animations": animations,
    }
    if bounds:
        lo, hi, center, radius = bounds
        summary["bounds"] = {
            "min": [round(v, 6) for v in lo],
            "max": [round(v, 6) for v in hi],
            "center": [round(v, 6) for v in center],
            "size": [round(hi[i] - lo[i], 6) for i in range(3)],
            "radius": round(radius, 6),
        }
    if include_objects:
        summary["objects"] = objects
    return summary


def op_scene_info(job):
    path = load_input(job["input"])
    summary = scene_summary(include_objects=job.get("include_objects", True))
    summary["input"] = path
    summary["input_bytes"] = os.path.getsize(path)
    return summary


def apply_scale(factor):
    if not factor or abs(factor - 1.0) < 1e-9:
        return
    for obj in bpy.context.scene.objects:
        if obj.parent is None:
            obj.scale = obj.scale * factor


def export_to(path, *, apply_modifiers=True):
    path = os.path.abspath(path)
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=path, copy=True)
        return path
    candidates = EXPORTERS.get(ext)
    if not candidates:
        raise JobError(
            f"Unsupported output format '{ext}'. Supported: {', '.join(sorted(EXPORTERS))}, .blend",
            code="format_unsupported",
        )
    op = first_op(candidates, "exporter", ext)
    call_op(
        op,
        filepath=path,
        export_format="GLB" if ext == ".glb" else "GLTF_SEPARATE",
        # Modifier application under the three names Blender's exporters use.
        export_apply=apply_modifiers,
        use_mesh_modifiers=apply_modifiers,
        apply_modifiers=apply_modifiers,
        check_existing=False,
    )
    if not os.path.isfile(path):
        raise JobError(f"The exporter reported success but wrote no file at {path}", code="export_failed")
    return path


def op_convert(job):
    load_input(job["input"])
    apply_scale(job.get("scale"))
    bpy.context.view_layer.update()
    output = export_to(job["output"], apply_modifiers=job.get("apply_modifiers", True))
    summary = scene_summary(include_objects=False)
    return {
        "input": os.path.abspath(job["input"]),
        "output": output,
        "output_bytes": os.path.getsize(output),
        "counts": summary["counts"],
        "bounds": summary.get("bounds"),
    }


def decimate_to_budget(max_triangles):
    """Collapse-decimate every mesh proportionally to land under a triangle budget.

    One ratio across the whole scene rather than per object: decimating each
    mesh to the same ratio keeps their relative density, which is what stops a
    budget pass from flattening a face while leaving a wall at full resolution.
    """
    depsgraph = bpy.context.evaluated_depsgraph_get()
    meshes = mesh_objects()
    before = sum(triangle_count(obj, depsgraph)[0] for obj in meshes)
    if not meshes or before <= max_triangles:
        return {"step": "decimate", "skipped": "already within budget", "triangles": before}

    ratio = max(max_triangles / float(before), 0.005)
    for obj in meshes:
        modifier = obj.modifiers.new("three_ws_budget", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = ratio
        modifier.use_collapse_triangulate = True

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    after = sum(triangle_count(obj, depsgraph)[0] for obj in meshes)
    return {"step": "decimate", "ratio": round(ratio, 5), "triangles_before": before, "triangles_after": after}


def resize_textures(max_px):
    """Scale every image whose longest edge exceeds the budget, in place.

    Texture data is usually the larger half of a delivered asset, so this is
    where the bytes actually are. Scaled images are repacked so the exporter
    writes the smaller pixels rather than re-reading the original file.
    """
    resized = []
    for image in bpy.data.images:
        width, height = image.size
        if not width or not height or max(width, height) <= max_px:
            continue
        ratio = max_px / float(max(width, height))
        target = (max(int(width * ratio), 1), max(int(height * ratio), 1))
        image.scale(*target)
        if image.packed_file is not None:
            image.pack()
        resized.append({"name": image.name, "from": [width, height], "to": list(target)})
    return {"step": "resize_textures", "resized": resized}


def purge_orphans():
    """Drop datablocks nothing references, which importers leave behind."""
    removed = bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    return {"step": "purge", "datablocks_removed": removed}


def op_optimize(job):
    load_input(job["input"])
    before = scene_summary(include_objects=False)
    steps = []

    max_triangles = job.get("max_triangles")
    if max_triangles:
        steps.append(decimate_to_budget(int(max_triangles)))

    max_texture_px = job.get("max_texture_px")
    if max_texture_px:
        steps.append(resize_textures(int(max_texture_px)))

    steps.append(purge_orphans())

    output = export_to(job["output"], apply_modifiers=True)
    after = scene_summary(include_objects=False)
    return {
        "input": os.path.abspath(job["input"]),
        "output": output,
        "output_bytes": os.path.getsize(output),
        "input_bytes": os.path.getsize(os.path.abspath(job["input"])),
        "before": before["counts"],
        "after": after["counts"],
        "steps": steps,
        "textures": after.get("textures", []),
    }


# Engines worth probing for, best first. The static RNA enum is not a reliable
# list: on some distro builds Cycles is assignable while absent from the enum,
# so capability is decided by whether the assignment actually takes.
CANDIDATE_ENGINES = ("CYCLES", "BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "BLENDER_WORKBENCH")


def available_engines():
    scene = bpy.context.scene
    if scene is None:
        return []
    declared = [item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    original = scene.render.engine
    found = []
    for name in list(CANDIDATE_ENGINES) + [e for e in declared if e not in CANDIDATE_ENGINES]:
        if name in found:
            continue
        try:
            scene.render.engine = name
        except (TypeError, ValueError):
            continue
        found.append(name)
    scene.render.engine = original
    return found


def enable_cycles():
    """Cycles ships as a bundled add-on, and --factory-startup leaves it off.

    Without this a headless container reports EEVEE as the only engine, and
    EEVEE needs a real GPU context that most containers do not have.
    """
    if "CYCLES" in available_engines():
        return True
    try:
        bpy.ops.preferences.addon_enable(module="cycles")
    except Exception:
        return False
    return "CYCLES" in available_engines()


def resolve_engine(requested):
    enable_cycles()
    engines = available_engines()
    if requested and requested != "auto":
        if requested in engines:
            return requested
        # EEVEE was renamed BLENDER_EEVEE_NEXT in Blender 4.2.
        alias = "BLENDER_EEVEE_NEXT" if requested == "BLENDER_EEVEE" else "BLENDER_EEVEE"
        if alias in engines:
            return alias
        raise JobError(
            f"Render engine '{requested}' is not available. This build offers: {', '.join(engines)}",
            code="engine_unavailable",
        )
    # CYCLES is the default because it renders on CPU. EEVEE needs a real GPU
    # context, which a headless container usually does not have.
    return "CYCLES" if "CYCLES" in engines else engines[0]


def ensure_camera(scene, target_objects):
    if scene.camera is not None:
        return scene.camera, False
    bounds = world_bounds(target_objects)
    camera_data = bpy.data.cameras.new("three_ws_camera")
    camera = bpy.data.objects.new("three_ws_camera", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    if bounds is None:
        camera.location = Vector((4.0, -4.0, 3.0))
        center = Vector((0.0, 0.0, 0.0))
    else:
        _lo, _hi, center, radius = bounds
        radius = max(radius, 1e-4)
        direction = Vector((1.0, -1.35, 0.75)).normalized()
        distance = (radius / math.sin(camera_data.angle / 2.0)) * 1.05
        camera.location = center + direction * distance
        camera_data.clip_start = max(distance / 1000.0, 1e-4)
        camera_data.clip_end = distance * 10.0
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
    return camera, True


def ensure_lighting(scene):
    """Add a key light and a lit world only when the scene has neither."""
    added = []
    if not any(obj.type == "LIGHT" for obj in scene.objects):
        sun_data = bpy.data.lights.new("three_ws_key", type="SUN")
        sun_data.energy = 4.0
        sun = bpy.data.objects.new("three_ws_key", sun_data)
        scene.collection.objects.link(sun)
        sun.location = Vector((4.0, -6.0, 8.0))
        sun.rotation_euler = (Vector((0.0, 0.0, 0.0)) - sun.location).to_track_quat("-Z", "Y").to_euler()
        added.append("sun")
    if scene.world is None:
        scene.world = bpy.data.worlds.new("three_ws_world")
        added.append("world")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    if background is not None and not added:
        return added
    if background is not None:
        background.inputs[0].default_value = (0.05, 0.05, 0.06, 1.0)
        background.inputs[1].default_value = 1.0
    return added


def render_still(scene):
    """Render one frame, falling back to a denoiser-free pass if needed.

    Blender builds without OpenImageDenoise (several Linux distro packages) fail
    the whole render rather than the denoise step, so a preview that would
    otherwise be fine dies on a post-process nobody asked for. Retry once
    without it and report which pass produced the image.
    """
    try:
        bpy.ops.render.render(write_still=True)
        return bool(getattr(scene, "cycles", None) and scene.cycles.use_denoising)
    except RuntimeError as exc:
        if "denois" not in str(exc).lower() or not hasattr(scene, "cycles"):
            raise
        scene.cycles.use_denoising = False
        bpy.ops.render.render(write_still=True)
        return False


def write_inline_preview(rendered_path, max_px):
    """Save a downscaled copy of a render for returning inline to the caller.

    A tool result travels through the model's context, so a full-resolution
    render is the wrong thing to inline. Scaling happens in this same Blender
    process rather than in a second launch, and the original file is untouched.
    Returns the preview path, or None when the render is already small enough.
    """
    if not max_px or max_px <= 0:
        return None
    image = bpy.data.images.load(rendered_path)
    try:
        width, height = image.size
        if max(width, height) <= max_px:
            return None
        ratio = max_px / float(max(width, height))
        image.scale(max(int(width * ratio), 1), max(int(height * ratio), 1))
        stem, ext = os.path.splitext(rendered_path)
        preview_path = f"{stem}.preview{ext}"
        image.filepath_raw = preview_path
        image.file_format = "PNG"
        image.save()
        return preview_path
    finally:
        bpy.data.images.remove(image)


def orbit_camera(scene, target_objects, index, total):
    """Place a camera on an orbit around the model and aim it at the centre.

    Several angles answer a question one angle cannot: whether the back of a
    model is modelled at all, whether a texture is only right from the front.
    Rendering them in this one process costs one Blender start and one import
    for the whole set instead of one of each per view.
    """
    bounds = world_bounds(target_objects)
    camera = scene.camera
    if camera is None or camera.name != "three_ws_camera":
        camera_data = bpy.data.cameras.new("three_ws_camera")
        camera = bpy.data.objects.new("three_ws_camera", camera_data)
        scene.collection.objects.link(camera)
        scene.camera = camera

    # Start at the same three-quarter view a single render uses, so view 1 of a
    # set is the same image a views=1 call would have produced.
    base = math.atan2(-1.35, 1.0)
    angle = base + (2.0 * math.pi * index) / total
    if bounds is None:
        center = Vector((0.0, 0.0, 0.0))
        distance = 6.0
    else:
        _lo, _hi, center, radius = bounds
        radius = max(radius, 1e-4)
        distance = (radius / math.sin(camera.data.angle / 2.0)) * 1.05
        camera.data.clip_start = max(distance / 1000.0, 1e-4)
        camera.data.clip_end = distance * 10.0
    direction = Vector((math.cos(angle), math.sin(angle), 0.62)).normalized()
    camera.location = center + direction * distance
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
    return camera


def op_render(job):
    load_input(job["input"])
    scene = bpy.context.scene
    engine = resolve_engine(job.get("engine", "auto"))
    scene.render.engine = engine

    samples = int(job.get("samples", 32))
    if engine == "CYCLES":
        scene.cycles.samples = samples
        scene.cycles.use_denoising = True
        scene.cycles.device = "CPU"
    elif hasattr(scene, "eevee"):
        scene.eevee.taa_render_samples = samples

    width, height = job.get("resolution", [960, 960])
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA" if job.get("transparent", False) else "RGB"
    scene.render.film_transparent = bool(job.get("transparent", False))

    views = max(int(job.get("views", 1)), 1)
    lights_added = ensure_lighting(scene)

    output = os.path.abspath(job["output"])
    parent = os.path.dirname(output)
    if parent:
        os.makedirs(parent, exist_ok=True)

    if views == 1:
        camera, camera_added = ensure_camera(scene, mesh_objects())
        targets = [(output, camera)]
    else:
        # A multi-view set always orbits its own camera: an authored camera
        # frames one composition, which is not what a set of angles is for.
        camera_added = True
        stem, ext = os.path.splitext(output)
        targets = []
        for index in range(views):
            camera = orbit_camera(scene, mesh_objects(), index, views)
            targets.append((f"{stem}-{index + 1:02d}{ext}", camera))

    inline_max_px = int(job.get("inline_max_px", 0))
    outputs = []
    previews = []
    denoised = False
    for index, (path_for_view, _camera) in enumerate(targets):
        if views > 1:
            orbit_camera(scene, mesh_objects(), index, views)
        scene.render.filepath = path_for_view
        denoised = render_still(scene)
        if not os.path.isfile(path_for_view):
            raise JobError(f"Blender rendered but wrote no image at {path_for_view}", code="render_failed")
        outputs.append(path_for_view)
        preview_for_view = write_inline_preview(path_for_view, inline_max_px)
        if preview_for_view:
            previews.append(preview_for_view)

    preview = previews[0] if previews else None
    return {
        "input": os.path.abspath(job["input"]),
        "output": outputs[0],
        "outputs": outputs,
        "output_bytes": os.path.getsize(outputs[0]),
        "views": views,
        "preview": preview,
        "previews": previews,
        "preview_bytes": os.path.getsize(preview) if preview else None,
        "engine": engine,
        "samples": samples,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "camera": scene.camera.name if scene.camera else None,
        "denoised": denoised,
        "camera_created": camera_added,
        "lights_created": lights_added,
    }


def op_exec(job):
    if job.get("input"):
        load_input(job["input"])
    else:
        reset_scene()
    captured = io.StringIO()
    namespace = {"bpy": bpy, "Vector": Vector, "math": math, "__name__": "three_ws_blender_mcp"}
    with contextlib.redirect_stdout(captured):
        exec(compile(job["code"], "<three-ws-blender-mcp>", "exec"), namespace)
    result = namespace.get("result")
    try:
        json.dumps(result)
    except TypeError:
        result = repr(result)
    payload = {"stdout": captured.getvalue(), "result": result, "counts": scene_summary(include_objects=False)["counts"]}
    if job.get("output"):
        payload["output"] = export_to(job["output"], apply_modifiers=job.get("apply_modifiers", True))
        payload["output_bytes"] = os.path.getsize(payload["output"])
    return payload


def op_probe(job):
    """Report what this Blender build can actually do. No scene is touched."""
    enable_cycles()
    return {
        "blender_version": bpy.app.version_string,
        "blender_version_tuple": list(bpy.app.version),
        "python_version": sys.version.split()[0],
        "binary": bpy.app.binary_path,
        "background": bpy.app.background,
        "render_engines": available_engines(),
        "import_formats": sorted(ext for ext, ops in IMPORTERS.items() if any(resolve_op(o) for o in ops)),
        "export_formats": sorted(ext for ext, ops in EXPORTERS.items() if any(resolve_op(o) for o in ops)),
    }


# ---------------------------------------------------------------------------
# Live session: one scene that persists across tool calls.
#
# The one-process-per-call design stays: every session op opens the session
# .blend, does its work, and (for ops that change the scene) saves it back
# atomically. A call that raises never saves, so a failed script leaves the
# last good scene exactly as it was instead of a half-built one. Read-only ops
# (info, look) never save at all, which is what lets `look` add a camera and
# lights for its pictures without them leaking into the scene.
# ---------------------------------------------------------------------------

NAMED_VIEWS = {
    # Blender's own numpad conventions: Front looks from -Y, Right from +X.
    "front": (0.0, -1.0, 0.0),
    "back": (0.0, 1.0, 0.0),
    "right": (1.0, 0.0, 0.0),
    "left": (-1.0, 0.0, 0.0),
    # A hair off vertical, so the camera's up vector stays defined and the top
    # view comes out with +Y pointing up the image, as in Blender.
    "top": (0.0, -1e-4, 1.0),
    "bottom": (0.0, 1e-4, -1.0),
    "three_quarter": (1.0, -1.35, 0.75),
}

AXIS_VIEWS = {"front", "back", "right", "left", "top", "bottom"}


def open_session(path):
    """Open the session scene, or start an empty one when none exists yet."""
    if path and os.path.isfile(path):
        bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)
        return True
    reset_scene()
    return False


def save_session(path, scratch_dir):
    """Write the scene back atomically, keeping every image it needs.

    Images that exist only in memory (generated, or painted and unsaved) and
    images whose file sits in this job's scratch directory would vanish with
    the process, so they are packed into the .blend first. Saving to a sibling
    file and renaming means a crash mid-save cannot leave a truncated session.
    """
    scratch = os.path.abspath(scratch_dir) + os.sep if scratch_dir else None
    packed = []
    for image in bpy.data.images:
        if image.packed_file is not None or image.source == "VIEWER" or not tuple(image.size):
            continue
        source_path = bpy.path.abspath(image.filepath) if image.filepath else ""
        in_scratch = bool(scratch and source_path and os.path.abspath(source_path).startswith(scratch))
        if image.source == "GENERATED" or image.is_dirty or in_scratch:
            try:
                image.pack()
                packed.append(image.name)
            except RuntimeError:
                continue
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    temporary = f"{path}.saving.blend"
    bpy.ops.wm.save_as_mainfile(filepath=temporary, check_existing=False, copy=True)
    os.replace(temporary, path)
    return {"session": path, "session_bytes": os.path.getsize(path), "packed_images": packed}


def descendants(obj):
    found = []
    stack = list(obj.children)
    while stack:
        child = stack.pop()
        found.append(child)
        stack.extend(child.children)
    return found


def select_objects(names=None, query=None, root=None):
    """Resolve the objects a call is about, failing loudly on a wrong name."""
    scene_objects = list(bpy.context.scene.objects)
    by_name = {obj.name: obj for obj in scene_objects}

    def missing(name):
        available = ", ".join(sorted(by_name)[:40]) or "(the scene is empty)"
        return JobError(f"No object named '{name}' in the scene. Objects: {available}", code="object_not_found")

    if root:
        if root not in by_name:
            raise missing(root)
        return [by_name[root]] + descendants(by_name[root])
    if names:
        chosen = []
        for name in names:
            if name not in by_name:
                raise missing(name)
            chosen.append(by_name[name])
            chosen.extend(descendants(by_name[name]))
        return list(dict.fromkeys(chosen))
    if query:
        needle = query.lower()
        return [obj for obj in scene_objects if needle in obj.name.lower()]
    return scene_objects


def rounded(values, digits=4):
    return [round(float(v), digits) for v in values]


def object_box(objects):
    bounds = world_bounds([obj for obj in objects if obj.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"}])
    if not bounds:
        return None
    lo, hi, center, radius = bounds
    return {
        "min": rounded(lo),
        "max": rounded(hi),
        "center": rounded(center),
        "size": rounded(hi - lo),
        "radius": round(radius, 4),
    }


def ground_relation(box, tolerance=1e-3):
    if not box:
        return None
    z = box["min"][2]
    scale = max(max(box["size"]), 1.0)
    if abs(z) <= tolerance * scale:
        state = "on"
    elif z > 0:
        state = "above"
    else:
        state = "below"
    return {"state": state, "min_z": z}


def topology_of(obj, depsgraph):
    """Mesh health on the evaluated mesh, which is what an export ships."""
    import bmesh

    bm = bmesh.new()
    try:
        bm.from_object(obj, depsgraph)
        faces = bm.faces
        quads = sum(1 for f in faces if len(f.verts) == 4)
        tris = sum(1 for f in faces if len(f.verts) == 3)
        ngons = sum(1 for f in faces if len(f.verts) > 4)
        boundary = sum(1 for e in bm.edges if e.is_boundary)
        wire = sum(1 for e in bm.edges if e.is_wire)
        non_manifold = sum(1 for e in bm.edges if not e.is_manifold and not e.is_boundary and not e.is_wire)
        loose = sum(1 for v in bm.verts if not v.link_edges)
        return {
            "vertices": len(bm.verts),
            "edges": len(bm.edges),
            "faces": len(faces),
            "quads": quads,
            "tris": tris,
            "ngons": ngons,
            "non_manifold_edges": non_manifold,
            "boundary_edges": boundary,
            "wire_edges": wire,
            "loose_verts": loose,
            "manifold": non_manifold == 0 and boundary == 0 and wire == 0,
        }
    finally:
        bm.free()


def material_report(material):
    entry = {"name": material.name, "use_nodes": bool(material.use_nodes), "images": []}
    if not material.use_nodes or material.node_tree is None:
        entry["base_color"] = rounded(material.diffuse_color)
        return entry
    for node in material.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            def value(socket_name):
                socket = node.inputs.get(socket_name)
                if socket is None:
                    return None
                if socket.is_linked:
                    return "linked"
                raw = socket.default_value
                return rounded(raw) if hasattr(raw, "__len__") else round(float(raw), 4)

            entry["principled"] = {
                "base_color": value("Base Color"),
                "metallic": value("Metallic"),
                "roughness": value("Roughness"),
                "alpha": value("Alpha"),
            }
        if node.type == "TEX_IMAGE" and node.image is not None:
            targets = sorted({link.to_socket.name for output in node.outputs for link in output.links})
            entry["images"].append(
                {"image": node.image.name, "resolution": list(node.image.size), "feeds": targets}
            )
    return entry


def weights_of(obj):
    armature = None
    for modifier in obj.modifiers:
        if modifier.type == "ARMATURE" and modifier.object is not None:
            armature = modifier.object
            break
    if armature is None and obj.parent is not None and obj.parent.type == "ARMATURE":
        armature = obj.parent
    groups = {group.index: group.name for group in obj.vertex_groups}
    bones = {bone.name for bone in armature.data.bones} if armature else set()
    deform_indices = {index for index, name in groups.items() if name in bones} if bones else set(groups)
    unweighted = 0
    over_four = 0
    most = 0
    for vertex in obj.data.vertices:
        influences = [g for g in vertex.groups if g.group in deform_indices and g.weight > 1e-6]
        count = len(influences)
        if count == 0:
            unweighted += 1
        if count > 4:
            over_four += 1
        most = max(most, count)
    return {
        "armature": armature.name if armature else None,
        "vertex_groups": len(groups),
        "groups_matching_bones": len([n for n in groups.values() if n in bones]),
        "unweighted_vertices": unweighted,
        "vertices_over_4_influences": over_four,
        "max_influences": most,
    }


def op_session_info(job):
    existed = open_session(job.get("session"))
    fields = set(job.get("fields") or [])
    objects = select_objects(query=job.get("query"), root=job.get("root"))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    entries = []
    for obj in objects:
        entry = {
            "name": obj.name,
            "type": obj.type,
            "parent": obj.parent.name if obj.parent else None,
            "location": rounded(obj.location),
            "rotation_deg": rounded([math.degrees(a) for a in obj.rotation_euler], 3),
            "scale": rounded(obj.scale),
            "hidden": bool(obj.hide_get() or obj.hide_render),
        }
        if obj.type == "MESH":
            tris, verts = triangle_count(obj, depsgraph)
            entry["triangles"] = tris
            entry["vertices"] = verts
            entry["modifiers"] = [m.type for m in obj.modifiers]
            entry["uv_layers"] = [uv.name for uv in obj.data.uv_layers]
        if obj.type == "ARMATURE":
            entry["bones"] = len(obj.data.bones)
        if "size" in fields or "ground" in fields:
            box = object_box([obj])
            if box:
                entry["size"] = box["size"]
                entry["box"] = {"min": box["min"], "max": box["max"]}
                if "ground" in fields:
                    entry["ground"] = ground_relation(box)
        if "topology" in fields and obj.type == "MESH":
            entry["topology"] = topology_of(obj, depsgraph)
        if "materials" in fields and obj.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"}:
            entry["materials"] = [slot.material.name if slot.material else None for slot in obj.material_slots]
        if "weights" in fields and obj.type == "MESH":
            entry["weights"] = weights_of(obj)
        entries.append(entry)

    summary = scene_summary(include_objects=False)
    payload = {
        "session": job.get("session"),
        "session_exists": existed,
        "scene": summary["scene"],
        "frame_range": [summary["frame_start"], summary["frame_end"]],
        "counts": summary["counts"],
        "objects": entries,
        "animations": summary["animations"],
    }
    box = object_box(objects)
    if box:
        payload["box"] = box
        payload["ground"] = ground_relation(box)
    if "materials" in fields:
        used = {slot.material for obj in objects for slot in getattr(obj, "material_slots", []) if slot.material}
        payload["material_details"] = [material_report(m) for m in sorted(used, key=lambda m: m.name)]
    return payload


def op_session_exec(job):
    session = job["session"]
    open_session(session)
    captured = io.StringIO()
    namespace = {"bpy": bpy, "Vector": Vector, "math": math, "__name__": "three_ws_blender_mcp"}
    with contextlib.redirect_stdout(captured):
        try:
            exec(compile(job["code"], "<execute_blender_code>", "exec"), namespace)
        except Exception as exc:  # noqa: BLE001 - reported with the output the script printed first
            raise ScriptError(exc, captured.getvalue()) from exc
    result = namespace.get("result")
    try:
        json.dumps(result)
    except TypeError:
        result = repr(result)
    saved = save_session(session, job.get("_scratch"))
    return {
        "stdout": captured.getvalue(),
        "result": result,
        "counts": scene_summary(include_objects=False)["counts"],
        **saved,
    }


class ScriptError(Exception):
    """A caller script raised; carries what it printed before it did."""

    def __init__(self, exc, stdout):
        super().__init__(f"{type(exc).__name__}: {exc}")
        self.stdout = stdout


def fit_roots(new_objects, target_size=None, location=None):
    """Scale and place freshly imported objects as one group.

    Only the roots of the import move, so a hierarchy keeps its internal
    layout. The group is sized so its largest dimension equals target_size and
    set down with its bottom centre on ``location`` (the origin by default),
    which is where a scene the caller is assembling expects a new part.
    """
    roots = [obj for obj in new_objects if obj.parent is None or obj.parent not in new_objects]
    bpy.context.view_layer.update()
    box = object_box(new_objects)
    if not roots or not box:
        return box, 1.0
    factor = 1.0
    if target_size:
        largest = max(box["size"])
        if largest > 1e-9:
            factor = float(target_size) / largest
    pivot = Vector((box["center"][0], box["center"][1], box["min"][2]))
    destination = Vector(location) if location else Vector((0.0, 0.0, 0.0))
    for root in roots:
        root.scale = root.scale * factor
        root.location = destination + (root.location - pivot) * factor
    bpy.context.view_layer.update()
    return object_box(new_objects), factor


def append_blend(path):
    with bpy.data.libraries.load(path, link=False) as (source, target):
        target.objects = list(source.objects)
    for obj in target.objects:
        if obj is not None and obj.name not in bpy.context.scene.collection.all_objects:
            bpy.context.scene.collection.objects.link(obj)


def op_session_import(job):
    session = job["session"]
    open_session(session)
    path = os.path.abspath(job["input"])
    if not os.path.isfile(path):
        raise JobError(f"Input file not found: {path}", code="input_not_found")
    before = set(bpy.data.objects)
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        append_blend(path)
    else:
        candidates = IMPORTERS.get(ext)
        if not candidates:
            raise JobError(f"Unsupported input format '{ext}'.", code="format_unsupported")
        call_op(first_op(candidates, "importer", ext), filepath=path)
    new_objects = [obj for obj in bpy.data.objects if obj not in before and obj.name in bpy.context.scene.objects]
    if not new_objects:
        raise JobError(f"Importing {os.path.basename(path)} added no objects to the scene.", code="import_empty")
    if job.get("name"):
        roots = [obj for obj in new_objects if obj.parent is None or obj.parent not in new_objects]
        if len(roots) == 1:
            roots[0].name = job["name"]
    box, factor = fit_roots(new_objects, job.get("target_size"), job.get("location"))
    saved = save_session(session, job.get("_scratch"))
    return {
        "imported": path,
        "objects": sorted(obj.name for obj in new_objects),
        "box": box,
        "ground": ground_relation(box),
        "scale_factor": round(factor, 6),
        "counts": scene_summary(include_objects=False)["counts"],
        **saved,
    }


def image_node(nodes, path, non_color, location):
    node = nodes.new("ShaderNodeTexImage")
    node.image = bpy.data.images.load(path, check_existing=True)
    if non_color:
        node.image.colorspace_settings.name = "Non-Color"
    node.location = location
    return node


def op_session_material(job):
    """Build a PBR material from map files and assign it to objects."""
    session = job["session"]
    open_session(session)
    maps = job.get("maps") or {}
    if not maps:
        raise JobError("No texture maps were given.", code="invalid_input")
    targets = select_objects(names=job.get("apply_to")) if job.get("apply_to") else []
    targets = [obj for obj in targets if obj.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"}]

    material = bpy.data.materials.new(job.get("name") or "texture")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    bsdf = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-1200, 0)
    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-1000, 0)
    scale = float(job.get("scale") or 1.0)
    mapping.inputs["Scale"].default_value = (scale, scale, scale)
    needs_box = any(obj.type == "MESH" and not obj.data.uv_layers for obj in targets)
    links.new(coords.outputs["Object" if needs_box else "UV"], mapping.inputs["Vector"])

    def wire(node):
        links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        if needs_box:
            node.projection = "BOX"
            node.projection_blend = 0.2

    y = 400
    if maps.get("base_color"):
        node = image_node(nodes, maps["base_color"], False, (-700, y))
        wire(node)
        links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
        y -= 300
    if maps.get("arm"):
        node = image_node(nodes, maps["arm"], True, (-700, y))
        wire(node)
        split = nodes.new("ShaderNodeSeparateColor") if hasattr(bpy.types, "ShaderNodeSeparateColor") else nodes.new("ShaderNodeSeparateRGB")
        split.location = (-400, y)
        links.new(node.outputs["Color"], split.inputs[0])
        links.new(split.outputs[1], bsdf.inputs["Roughness"])
        links.new(split.outputs[2], bsdf.inputs["Metallic"])
        y -= 300
    else:
        if maps.get("roughness"):
            node = image_node(nodes, maps["roughness"], True, (-700, y))
            wire(node)
            links.new(node.outputs["Color"], bsdf.inputs["Roughness"])
            y -= 300
        if maps.get("metallic"):
            node = image_node(nodes, maps["metallic"], True, (-700, y))
            wire(node)
            links.new(node.outputs["Color"], bsdf.inputs["Metallic"])
            y -= 300
    if maps.get("normal"):
        node = image_node(nodes, maps["normal"], True, (-700, y))
        wire(node)
        normal_map = nodes.new("ShaderNodeNormalMap")
        normal_map.location = (-400, y)
        links.new(node.outputs["Color"], normal_map.inputs["Color"])
        links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
        y -= 300
    if maps.get("displacement"):
        node = image_node(nodes, maps["displacement"], True, (-700, y))
        wire(node)
        displacement = nodes.new("ShaderNodeDisplacement")
        displacement.location = (-400, y)
        displacement.inputs["Scale"].default_value = float(job.get("displacement_scale") or 0.02)
        links.new(node.outputs["Color"], displacement.inputs["Height"])
        output = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
        links.new(displacement.outputs["Displacement"], output.inputs["Displacement"])

    for obj in targets:
        if len(obj.material_slots) == 0:
            obj.data.materials.append(material)
        else:
            for slot in obj.material_slots:
                slot.material = material
    saved = save_session(session, job.get("_scratch"))
    return {
        "material": material.name,
        "maps": sorted(maps),
        "applied_to": [obj.name for obj in targets],
        "projection": "box" if needs_box else "uv",
        **saved,
    }


def op_session_world(job):
    """Light the scene with an HDRI as its world."""
    session = job["session"]
    open_session(session)
    path = os.path.abspath(job["input"])
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
    world = scene.world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    for node in list(nodes):
        nodes.remove(node)
    environment = nodes.new("ShaderNodeTexEnvironment")
    environment.image = bpy.data.images.load(path, check_existing=True)
    environment.location = (-300, 0)
    background = nodes.new("ShaderNodeBackground")
    background.inputs["Strength"].default_value = float(job.get("strength") or 1.0)
    output = nodes.new("ShaderNodeOutputWorld")
    output.location = (300, 0)
    links.new(environment.outputs["Color"], background.inputs["Color"])
    links.new(background.outputs["Background"], output.inputs["Surface"])
    saved = save_session(session, job.get("_scratch"))
    return {"world": world.name, "hdri": path, "strength": background.inputs["Strength"].default_value, **saved}


def look_camera(scene):
    data = bpy.data.cameras.new("three_ws_look")
    camera = bpy.data.objects.new("three_ws_look", data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera


def aim_camera(camera, view, box, aspect=1.0):
    """Frame the target box from one direction.

    The axis views are orthographic, like Blender's numpad views, so a front
    view can be read for proportions. Three-quarter and custom directions use a
    perspective lens, which is what reads as a believable object.
    """
    name = view if isinstance(view, str) else None
    direction = Vector(NAMED_VIEWS[name] if name else view)
    if direction.length < 1e-9:
        raise JobError(f"View direction {view} has zero length.", code="invalid_input")
    direction.normalize()
    center = Vector(box["center"]) if box else Vector((0.0, 0.0, 0.0))
    radius = max(box["radius"], 1e-3) if box else 1.0
    size = Vector(box["size"]) if box else Vector((2.0, 2.0, 2.0))
    data = camera.data
    if name in AXIS_VIEWS:
        data.type = "ORTHO"
        axis = [abs(c) for c in direction]
        visible = [size[i] for i in range(3) if axis[i] < 0.5]
        data.ortho_scale = max(max(visible) if visible else radius * 2.0, 1e-3) * 1.15
        distance = radius * 4.0
    else:
        data.type = "PERSP"
        data.lens = 50.0
        distance = (radius / math.sin(data.angle / 2.0)) * 1.08
    data.clip_start = max(distance / 1000.0, 1e-4)
    data.clip_end = distance * 20.0
    camera.location = center + direction * distance
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()


def clay_override():
    material = bpy.data.materials.new("three_ws_clay")
    material.use_nodes = True
    bsdf = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.62, 0.62, 0.64, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.6
    return material


def configure_look_render(scene, shading, gpu_context, tile_px, transparent):
    """Pick the engine for a look.

    Solid shading uses Workbench where a GPU context exists (instant, and
    exactly the viewport's solid look). Without one, Workbench and EEVEE abort
    the whole process in background mode, so Cycles on the CPU renders solid
    through a clay override and material shading as is.
    """
    scene.render.resolution_x = tile_px
    scene.render.resolution_y = tile_px
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = transparent
    if shading == "solid" and gpu_context:
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "MATERIAL"
        scene.display.shading.show_cavity = True
        return "BLENDER_WORKBENCH"
    enable_cycles()
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12 if shading == "solid" else 24
    scene.cycles.use_denoising = True
    if shading == "solid":
        bpy.context.view_layer.material_override = clay_override()
    return "CYCLES"


def grid_columns(count):
    """One row for up to three shots, 2x2 for four, then a near-square grid."""
    if count <= 3:
        return max(count, 1)
    if count == 4:
        return 2
    return int(math.ceil(math.sqrt(count)))


def compose_grid(paths, tile_px, columns, output):
    """Tile rendered views into one image, left to right, top to bottom."""
    import numpy as np

    rows = int(math.ceil(len(paths) / float(columns)))
    width = columns * tile_px
    height = rows * tile_px
    canvas = np.zeros((height, width, 4), dtype=np.float32)
    canvas[..., :3] = 0.11
    canvas[..., 3] = 1.0
    for index, tile_path in enumerate(paths):
        image = bpy.data.images.load(tile_path)
        try:
            w, h = image.size
            pixels = np.empty(w * h * 4, dtype=np.float32)
            image.pixels.foreach_get(pixels)
            pixels = pixels.reshape((h, w, 4))
            alpha = pixels[..., 3:4]
            background = canvas[0:h, 0:w, :3].copy()
            row = index // columns
            col = index % columns
            # Blender stores rows bottom-up, so row 0 of the grid is the top band.
            y0 = height - (row + 1) * tile_px
            x0 = col * tile_px
            region = canvas[y0 : y0 + h, x0 : x0 + w]
            region[..., :3] = pixels[..., :3] * alpha + background * (1.0 - alpha)
            region[..., 3] = 1.0
        finally:
            bpy.data.images.remove(image)
    composite = bpy.data.images.new("three_ws_look_grid", width=width, height=height, alpha=False)
    composite.pixels.foreach_set(canvas.ravel())
    composite.filepath_raw = output
    composite.file_format = "PNG"
    composite.save()
    return width, height


def op_session_look(job):
    existed = open_session(job.get("session"))
    scene = bpy.context.scene
    mode = job.get("mode", "angles")
    shading = job.get("shading", "material")
    targets = select_objects(names=job.get("target")) if job.get("target") else [
        obj for obj in scene.objects if obj.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"} and not obj.hide_render
    ]
    if job.get("isolate") and job.get("target"):
        keep = set(targets)
        for obj in scene.objects:
            if obj.type not in {"LIGHT", "CAMERA"} and obj not in keep:
                obj.hide_render = True
    box = object_box(targets)

    frames = [scene.frame_current]
    if mode == "frames":
        views = [job.get("views", ["three_quarter"])[0]]
        requested = job.get("frames")
        if requested:
            frames = [int(f) for f in requested]
        else:
            count = max(int(job.get("frame_count", 4)), 1)
            start, end = scene.frame_start, scene.frame_end
            frames = sorted({int(round(start + (end - start) * i / max(count - 1, 1))) for i in range(count)})
        shots = [(views[0], frame) for frame in frames]
    elif mode == "viewport":
        shots = [("camera" if scene.camera is not None else "three_quarter", scene.frame_current)]
    else:
        views = job.get("views") or ["three_quarter"]
        shots = [(view, scene.frame_current) for view in views]
    if len(shots) > 12:
        raise JobError("A look takes at most 12 pictures per call.", code="invalid_input")

    columns = grid_columns(len(shots))
    max_size = int(job.get("max_size", 768))
    tile_px = max(int(max_size / columns), 160)
    lights_added = ensure_lighting(scene)
    engine = configure_look_render(scene, shading, bool(job.get("gpu_context")), tile_px, False)

    authored_camera = scene.camera
    camera = None
    tiles = []
    labels = []
    scratch = job["_scratch"]
    for index, (view, frame) in enumerate(shots):
        scene.frame_set(frame)
        if view == "camera":
            scene.camera = authored_camera
            if authored_camera.type == "CAMERA":
                scene.render.resolution_y = int(tile_px * scene.render.resolution_y / max(scene.render.resolution_x, 1))
        else:
            if camera is None:
                camera = look_camera(scene)
            scene.camera = camera
            aim_camera(camera, view, object_box(targets) if mode == "frames" else box)
        tile_path = os.path.join(scratch, f"tile-{index:02d}.png")
        scene.render.filepath = tile_path
        render_still(scene)
        if not os.path.isfile(tile_path):
            raise JobError("Blender rendered but wrote no image.", code="render_failed")
        tiles.append(tile_path)
        labels.append({"view": view, "frame": frame, "row": index // columns, "column": index % columns})

    output = os.path.abspath(job["output"])
    os.makedirs(os.path.dirname(output), exist_ok=True)
    width, height = compose_grid(tiles, tile_px, columns, output)
    return {
        "session_exists": existed,
        "output": output,
        "output_bytes": os.path.getsize(output),
        "resolution": [width, height],
        "mode": mode,
        "shading": shading,
        "engine": engine,
        "target": [obj.name for obj in targets][:40],
        "views": labels,
        "box": box,
        "lights_added_for_picture": lights_added,
    }


def op_probe_gl(job):
    """Render a tiny Workbench frame. A build or host without a GPU context
    aborts the process here, which the Node side reads as "no GPU context"."""
    reset_scene()
    scene = bpy.context.scene
    bpy.ops.mesh.primitive_cube_add()
    camera = look_camera(scene)
    aim_camera(camera, "three_quarter", object_box(list(scene.objects)))
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = scene.render.resolution_y = 16
    scene.render.filepath = os.path.join(job["_scratch"], "probe.png")
    bpy.ops.render.render(write_still=True)
    return {"workbench": os.path.isfile(scene.render.filepath)}


OPS = {
    "probe": op_probe,
    "optimize": op_optimize,
    "scene_info": op_scene_info,
    "convert": op_convert,
    "render": op_render,
    "exec": op_exec,
    "session_info": op_session_info,
    "session_exec": op_session_exec,
    "session_import": op_session_import,
    "session_material": op_session_material,
    "session_world": op_session_world,
    "session_look": op_session_look,
    "probe_gl": op_probe_gl,
}


def dispatch(job):
    op_name = job.get("op")
    handler = OPS.get(op_name)
    if handler is None:
        raise JobError(f"Unknown op '{op_name}'. Known ops: {', '.join(sorted(OPS))}", code="unknown_op")
    payload = handler(job)
    payload["ok"] = True
    payload.setdefault("blender_version", bpy.app.version_string)
    return payload


def main():
    argv = sys.argv
    if "--" not in argv:
        sys.stderr.write("runner.py expects: blender -b --python runner.py -- <job.json> <result.json>\n")
        raise SystemExit(2)
    args = argv[argv.index("--") + 1 :]
    if len(args) < 2:
        sys.stderr.write("runner.py expects a job path and a result path\n")
        raise SystemExit(2)
    job_path, result_path = args[0], args[1]
    with open(job_path, "r", encoding="utf-8") as handle:
        job = json.load(handle)
    # The job's own scratch directory: session ops render tiles into it and
    # pack any image that lives there before it is deleted with the job.
    job["_scratch"] = os.path.dirname(os.path.abspath(job_path))
    try:
        payload = dispatch(job)
    except JobError as exc:
        payload = {"ok": False, "error": exc.code, "message": str(exc)}
    except ScriptError as exc:
        payload = {
            "ok": False,
            "error": "script_error",
            "message": f"{exc} (the scene was not saved, so it is unchanged)",
            "stdout": exc.stdout,
            "traceback": traceback.format_exc(limit=8),
        }
    except Exception as exc:  # noqa: BLE001 - every failure must reach the caller as JSON
        payload = {
            "ok": False,
            "error": "blender_error",
            "message": f"{type(exc).__name__}: {exc}",
            "traceback": traceback.format_exc(limit=8),
        }
    with open(result_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle)


main()

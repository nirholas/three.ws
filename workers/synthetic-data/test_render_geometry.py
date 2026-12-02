"""Build-gate tests for render_job.py that need Blender (bpy).

Occlusion rays and material jitter run against real Blender objects, the
tint's colour is checked on tiny real Cycles renders, and clutter placement
runs against a real PyBullet scene, so a geometry, node-graph or
layout regression fails the image instead of silently writing wrong labels or
crashing a render. Run inside the worker image:
python test_render_geometry.py
"""

import colorsys
import os
import tempfile
import types
import unittest

import bpy
import numpy as np

import render_job


def cube(location, size=1.0, scale=(1.0, 1.0, 1.0)):
    bpy.ops.mesh.primitive_cube_add(size=size, location=location)
    obj = bpy.context.active_object
    obj.scale = scale
    return obj


def handle(bobj, renderer):
    """Stand-in for a Kubric asset: the renderer maps it to its Blender object."""
    return types.SimpleNamespace(linked_objects={renderer: bobj}, name=bobj.name)


def overhead_camera(x, y, z):
    # Identity rotation: a Blender camera at rest looks straight down -Z.
    return types.SimpleNamespace(camera=types.SimpleNamespace(focal_length=35.0, quaternion=(1.0, 0.0, 0.0, 0.0), position=(x, y, z)))


class OcclusionRays(unittest.TestCase):
    def setUp(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.renderer = object()

    def test_an_object_away_from_the_origin_is_seen(self):
        target = cube((10.0, 0.0, 0.0))
        bpy.context.view_layer.update()
        labeled = [{"obj": handle(target, self.renderer), "instance": 1}]
        counts = render_job.occlusion_by_rays(overhead_camera(10.0, 0.0, 5.0), self.renderer, labeled, [], 64, 48)
        visible, full = counts[1]
        self.assertGreater(full, 100)
        self.assertEqual(visible, full)

    def test_clutter_between_camera_and_object_occludes_it(self):
        target = cube((10.0, 0.0, 0.0))
        blocker = cube((10.0, 0.0, 2.5), size=3.0)
        bpy.context.view_layer.update()
        labeled = [{"obj": handle(target, self.renderer), "instance": 1}]
        counts = render_job.occlusion_by_rays(overhead_camera(10.0, 0.0, 5.0), self.renderer, labeled, [handle(blocker, self.renderer)], 64, 48)
        visible, full = counts[1]
        self.assertGreater(full, 100)
        self.assertEqual(visible, 0)

    def test_clutter_behind_the_object_does_not_occlude(self):
        target = cube((10.0, 0.0, 1.0))
        floor_clutter = cube((10.0, 0.0, -2.0), size=4.0)
        bpy.context.view_layer.update()
        labeled = [{"obj": handle(target, self.renderer), "instance": 1}]
        counts = render_job.occlusion_by_rays(overhead_camera(10.0, 0.0, 6.0), self.renderer, labeled, [handle(floor_clutter, self.renderer)], 64, 48)
        visible, full = counts[1]
        self.assertGreater(full, 100)
        self.assertEqual(visible, full)

    def test_scaled_objects_report_world_distances(self):
        # A flattened slab scaled 4x in x sits nearer the camera than a unit cube
        # at the same spot only if hit distances come back in world units.
        target = cube((0.0, 30.0, 0.0))
        slab = cube((0.0, 30.0, 2.0), scale=(4.0, 4.0, 0.1))
        bpy.context.view_layer.update()
        labeled = [{"obj": handle(target, self.renderer), "instance": 1}]
        counts = render_job.occlusion_by_rays(overhead_camera(0.0, 30.0, 8.0), self.renderer, labeled, [handle(slab, self.renderer)], 64, 48)
        self.assertEqual(counts[1][0], 0)
        self.assertGreater(counts[1][1], 0)


def principled(obj, colour=(0.8, 0.1, 0.1, 1.0)):
    mat = bpy.data.materials.new("paint")
    mat.use_nodes = True
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = colour
    obj.data.materials.append(mat)
    return mat


def base_colour_source(mat):
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    links = bsdf.inputs["Base Color"].links
    return links[0].from_node if links else None


RAND = {"hue_shift_deg": [90, 90], "saturation": [0.5, 0.5], "brightness": [1.2, 1.2], "texture_noise": [0, 0], "tint": [0, 0]}


class MaterialJitter(unittest.TestCase):
    def setUp(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)

    def test_each_instance_gets_its_own_shifted_copy(self):
        a = cube((0, 0, 0))
        b = cube((3, 0, 0))
        shared = principled(a)
        b.data.materials.append(shared)
        out = render_job.jitter_materials(a, RAND, np.random.RandomState(1))
        self.assertEqual(out, {"hue_shift_deg": 90.0, "saturation": 0.5, "brightness": 1.2, "texture_noise": 0.0, "tint": 0.0})
        mat = a.material_slots[0].material
        self.assertIsNot(mat, shared)
        self.assertIs(b.material_slots[0].material, shared)
        self.assertIsNone(base_colour_source(shared))
        hsv = base_colour_source(mat)
        self.assertEqual(hsv.type, "HUE_SAT")
        self.assertAlmostEqual(hsv.inputs["Hue"].default_value, 0.75)
        self.assertAlmostEqual(hsv.inputs["Saturation"].default_value, 0.5)
        self.assertAlmostEqual(hsv.inputs["Value"].default_value, 1.2, places=5)
        self.assertAlmostEqual(hsv.inputs["Color"].default_value[0], 0.8, places=5)

    def test_a_textured_base_colour_is_routed_through_the_shift(self):
        obj = cube((0, 0, 0))
        mat = principled(obj)
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        render_job.jitter_materials(obj, RAND, np.random.RandomState(2))
        hsv = base_colour_source(obj.material_slots[0].material)
        self.assertEqual(hsv.type, "HUE_SAT")
        self.assertEqual(hsv.inputs["Color"].links[0].from_node.type, "TEX_IMAGE")

    def test_texture_noise_multiplies_object_space_grime_and_moves_roughness(self):
        obj = cube((0, 0, 0))
        principled(obj)
        rand = {**RAND, "texture_noise": [0.6, 0.6]}
        render_job.jitter_materials(obj, rand, np.random.RandomState(3))
        mat = obj.material_slots[0].material
        mix = base_colour_source(mat)
        self.assertEqual((mix.type, mix.data_type, mix.blend_type), ("MIX", "RGBA", "MULTIPLY"))
        self.assertAlmostEqual(render_job._socket(mix.inputs, "Factor", "VALUE").default_value, 0.6, places=5)
        a_in = render_job._socket(mix.inputs, "A", "RGBA")
        self.assertEqual(a_in.links[0].from_node.type, "HUE_SAT")
        noise = next(n for n in mat.node_tree.nodes if n.type == "TEX_NOISE")
        self.assertEqual(noise.inputs["Vector"].links[0].from_socket.name, "Object")
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        self.assertNotAlmostEqual(bsdf.inputs["Roughness"].default_value, 0.5)

    def test_an_object_without_materials_is_left_alone(self):
        obj = cube((0, 0, 0))
        render_job.jitter_materials(obj, RAND, np.random.RandomState(4))
        self.assertEqual(len(obj.material_slots), 0)

    def test_tint_runs_before_the_hue_shift(self):
        obj = cube((0, 0, 0))
        principled(obj, colour=(0.5, 0.5, 0.5, 1.0))
        rand = {**RAND, "tint": [0.7, 0.7]}
        out = render_job.jitter_materials(obj, rand, np.random.RandomState(5))
        self.assertEqual(out["tint"], 0.7)
        hsv = base_colour_source(obj.material_slots[0].material)
        self.assertEqual(hsv.type, "HUE_SAT")
        mix = hsv.inputs["Color"].links[0].from_node
        self.assertEqual((mix.type, mix.data_type, mix.blend_type), ("MIX", "RGBA", "COLOR"))
        self.assertAlmostEqual(render_job._socket(mix.inputs, "Factor", "VALUE").default_value, 0.7, places=5)
        a_in = render_job._socket(mix.inputs, "A", "RGBA")
        self.assertFalse(a_in.is_linked)
        self.assertAlmostEqual(a_in.default_value[0], 0.5, places=5)
        r, g, b, _ = render_job._socket(mix.inputs, "B", "RGBA").default_value
        self.assertGreater(max(r, g, b) - min(r, g, b), 0.4)

    def test_tint_takes_a_coloured_surface_own_hue(self):
        rand = {**RAND, "tint": [0.7, 0.7]}
        for seed in range(6):
            bpy.ops.wm.read_factory_settings(use_empty=True)
            obj = cube((0, 0, 0))
            principled(obj, colour=(0.8, 0.3, 0.05, 1.0))
            render_job.jitter_materials(obj, rand, np.random.RandomState(seed))
            hsv = base_colour_source(obj.material_slots[0].material)
            mix = hsv.inputs["Color"].links[0].from_node
            r, g, b, _ = render_job._socket(mix.inputs, "B", "RGBA").default_value
            h, s, _ = colorsys.rgb_to_hsv(r, g, b)
            self.assertAlmostEqual(h * 360.0, colorsys.rgb_to_hsv(0.8, 0.3, 0.05)[0] * 360.0, delta=1.0)
            self.assertGreaterEqual(s, colorsys.rgb_to_hsv(0.8, 0.3, 0.05)[1] - 1e-3)

    def test_tint_takes_a_texture_mean_hue(self):
        obj = cube((0, 0, 0))
        mat = principled(obj)
        img = bpy.data.images.new("blue", 4, 4)
        img.pixels[:] = [0.1, 0.2, 0.8, 1.0] * 16
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = img
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        render_job.jitter_materials(obj, {**RAND, "tint": [0.5, 0.5]}, np.random.RandomState(9))
        hsv = base_colour_source(obj.material_slots[0].material)
        mix = hsv.inputs["Color"].links[0].from_node
        self.assertEqual(render_job._socket(mix.inputs, "A", "RGBA").links[0].from_node.type, "TEX_IMAGE")
        # The shader sees the texture decoded from sRGB, so the tint matches the decoded hue.
        linear = [render_job._srgb_to_linear(np.float64(c)) for c in (0.1, 0.2, 0.8)]
        r, g, b, _ = render_job._socket(mix.inputs, "B", "RGBA").default_value
        self.assertAlmostEqual(colorsys.rgb_to_hsv(r, g, b)[0] * 360.0, colorsys.rgb_to_hsv(*linear)[0] * 360.0, delta=2.0)

    def test_tint_off_adds_no_mix(self):
        obj = cube((0, 0, 0))
        principled(obj)
        render_job.jitter_materials(obj, RAND, np.random.RandomState(6))
        mat = obj.material_slots[0].material
        self.assertFalse([n for n in mat.node_tree.nodes if n.type == "MIX"])


def rendered_hsv(obj):
    """Mean HSV of a tiny Cycles render of obj's top face under a white sky."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = 8
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    scene.world = world
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 0.5
    cam.location = (obj.location[0], obj.location[1], 3.0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    path = os.path.join(tempfile.mkdtemp(), "frame.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.array(img.pixels[:], dtype=np.float64).reshape(-1, 4)[:, :3].mean(axis=0)
    return colorsys.rgb_to_hsv(*px)


class TintRendered(unittest.TestCase):
    """Tint never greys out a surface: checked on rendered pixels, not on the node graph."""

    def test_tint_never_desaturates_a_coloured_surface(self):
        for seed in range(8):
            plain, tinted = [], []
            for tint, out in ((0.0, plain), (0.8, tinted)):
                bpy.ops.wm.read_factory_settings(use_empty=True)
                obj = cube((0, 0, 0))
                principled(obj, colour=(0.8, 0.3, 0.05, 1.0))
                rand = {**RAND, "hue_shift_deg": [180, 180], "saturation": [1, 1], "brightness": [1, 1], "tint": [tint, tint]}
                render_job.jitter_materials(obj, rand, np.random.RandomState(seed))
                out.append(rendered_hsv(obj))
            self.assertGreater(plain[0][1], 0.3)
            self.assertGreaterEqual(tinted[0][1], plain[0][1] - 0.05, f"seed {seed}: tint greyed the surface")

    def test_tint_colours_a_grey_surface(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        obj = cube((0, 0, 0))
        principled(obj, colour=(0.5, 0.5, 0.5, 1.0))
        neutral = {**RAND, "saturation": [1, 1], "brightness": [1, 1]}
        render_job.jitter_materials(obj, {**neutral, "tint": [0.8, 0.8]}, np.random.RandomState(3))
        self.assertGreater(rendered_hsv(obj)[1], 0.15)


class ClutterNearObjects(unittest.TestCase):
    """Clutter dropped beside a labeled object lands in a ring around it, not on it."""

    def test_place_near_lands_in_a_ring_around_the_anchor(self):
        import tempfile

        import kubric as kb
        from kubric.simulator.pybullet import PyBullet

        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = kb.Scene(resolution=(64, 48))
        sim = PyBullet(scene, scratch_dir=tempfile.mkdtemp())
        anchor = kb.Cube(name="target", scale=(0.3, 0.3, 0.3), position=(4.0, -3.0, 0.31))
        scene += anchor
        rng = np.random.RandomState(7)
        for k in range(6):
            clutter = kb.Cube(name=f"clutter_{k}", scale=(0.2, 0.2, 0.2), segmentation_id=0)
            scene += clutter
            self.assertTrue(render_job.place_near(clutter, anchor, sim, rng, drop=0.65))
            gap = np.hypot(clutter.position[0] - 4.0, clutter.position[1] + 3.0)
            reach_a, reach_c = render_job.footprint_radius(anchor), render_job.footprint_radius(clutter)
            self.assertGreaterEqual(gap, render_job.NEAR_RING[0] * (reach_a + reach_c) - 1e-6)
            self.assertLessEqual(gap, reach_a + reach_c + render_job.NEAR_RING[1] + 1e-6)
            self.assertFalse(sim.check_overlap(clutter))
            self.assertGreaterEqual(clutter.aabbox[0][2], 0.0)


if __name__ == "__main__":
    unittest.main()

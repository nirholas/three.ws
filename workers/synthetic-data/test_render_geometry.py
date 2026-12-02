"""Build-gate tests for render_job.py that need Blender (bpy) but no render.

Occlusion rays and material jitter run against real Blender objects, so a
geometry or node-graph regression fails the image instead of silently writing
wrong labels or crashing a render. Run inside the worker image:
python test_render_geometry.py
"""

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


RAND = {"hue_shift_deg": [90, 90], "saturation": [0.5, 0.5], "brightness": [1.2, 1.2], "texture_noise": [0, 0]}


class MaterialJitter(unittest.TestCase):
    def setUp(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)

    def test_each_instance_gets_its_own_shifted_copy(self):
        a = cube((0, 0, 0))
        b = cube((3, 0, 0))
        shared = principled(a)
        b.data.materials.append(shared)
        out = render_job.jitter_materials(a, RAND, np.random.RandomState(1))
        self.assertEqual(out, {"hue_shift_deg": 90.0, "saturation": 0.5, "brightness": 1.2, "texture_noise": 0.0})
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


if __name__ == "__main__":
    unittest.main()

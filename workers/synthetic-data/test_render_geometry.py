"""Build-gate tests for render_job.py that need Blender (bpy) but no render.

Occlusion rays run against real Blender objects, so a geometry regression
fails the image instead of silently writing wrong labels. Run inside the worker image: python test_render_geometry.py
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


if __name__ == "__main__":
    unittest.main()

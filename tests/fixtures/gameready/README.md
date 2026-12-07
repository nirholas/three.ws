# Game-ready FBX fixtures

Real binary FBX files written by the remesh worker's own exporter
(`workers/remesh/blender_fbx.py`, Blender 4.2 `bpy`), from one box mesh that is
0.5 m wide (X), 2 m tall (Y) and 1 m deep (Z) in glTF terms. The box is taller
than it is wide or deep, so a test can tell from the file which axis is up.

- `tallbox-unity.fbx`: `--static --engine=unity`. Y up, UnitScaleFactor 100, no node transform.
- `tallbox-unreal.fbx`: `--static --engine=unreal`. Z up, UnitScaleFactor 100, no node transform.
- `tallbox-unity-rotated-root.fbx`: `--engine=unity` without `--static`, written
  before the exporter learned to detect a static scene. Its root node carries
  Blender's -90 degree X rotation, which is what a Unity user saw on 2026-12-07.

Regenerate with any Python that has `bpy`:

    python workers/remesh/blender_fbx.py tallbox.glb tallbox-unity.fbx --static --engine=unity

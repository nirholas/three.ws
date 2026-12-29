"""Scene import logic that needs no real Blender: ``bpy`` and the numpy-based PLY reader are stand-ins here."""

import importlib
import sys
import types

import pytest


class Strips(list):
    """Like a bpy collection: iterable, and falsy while it is empty."""

    def new_movie(self, name, filepath, channel, frame_start):
        strip = types.SimpleNamespace(name=name, filepath=filepath, channel=channel, frame_start=frame_start)
        self.append(strip)
        return strip


@pytest.fixture
def importer(monkeypatch):
    monkeypatch.setitem(sys.modules, "bpy", types.ModuleType("bpy"))
    monkeypatch.setitem(sys.modules, "three_ws.ply_reader", types.ModuleType("three_ws.ply_reader"))
    monkeypatch.delitem(sys.modules, "three_ws.capture360_import", raising=False)
    yield importlib.import_module("three_ws.capture360_import")
    sys.modules.pop("three_ws.capture360_import", None)


# Blender 4.2 and 4.3 have only `sequences`, 4.4 added `strips`, 5.0 has only `strips`.
@pytest.mark.parametrize("attribute", ["strips", "sequences"])
def test_preview_strip_is_added_to_an_empty_sequencer(importer, attribute):
    strips = Strips()
    scene = types.SimpleNamespace(sequence_editor=None, frame_current=7)

    def create():
        scene.sequence_editor = types.SimpleNamespace(**{attribute: strips})

    scene.sequence_editor_create = create
    context = types.SimpleNamespace(scene=scene)
    first = importer.add_preview_strip(context, "preview.mp4")
    second = importer.add_preview_strip(context, "preview.mp4")
    assert (first.channel, first.frame_start) == (1, 7)
    assert second.channel == 2
    assert strips == [first, second]

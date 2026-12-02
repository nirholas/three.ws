"""Build-gate tests for structure extraction against a room of known size."""

import numpy as np

import structure
from fixtures import box_room


def _decode(raster):
    import base64

    return np.frombuffer(base64.b64decode(raster["gray_b64"]), dtype=np.uint8).reshape(raster["height"], raster["width"])


def _wall_extent_px(gray):
    ink = gray == 0
    cols = np.where(ink.any(axis=0))[0]
    rows = np.where(ink.any(axis=1))[0]
    return cols.max() - cols.min(), rows.max() - rows.min()


def test_up_axis_and_heights():
    for up in ("z", "y"):
        pts = box_room(up=up)
        r = structure.extract(pts)
        assert r["up_axis"] == up
        assert abs(r["ceiling_height_m"] - 2.5) < 0.02, r["ceiling_height_m"]
        assert abs(r["floor"]["height"] - 0.0) < 0.02
        assert len(r["wall_planes"]) >= 4
        assert all(w["length_m"] > 2.5 for w in r["wall_planes"][:4])


def test_room_raster_measures_the_room():
    pts = box_room(width=4.0, depth=3.0)
    r = structure.extract(pts, pixel_m=0.02)
    ra = r["raster"]
    w_px, h_px = _wall_extent_px(_decode(ra))
    # Outer extent of the drawn walls = room size + one drawn wall thickness.
    assert abs(w_px * ra["pixel_m"] - (4.0 + structure.WALL_DRAW_M)) < 0.05, w_px * ra["pixel_m"]
    assert abs(h_px * ra["pixel_m"] - (3.0 + structure.WALL_DRAW_M)) < 0.05, h_px * ra["pixel_m"]


def test_furniture_is_not_a_wall():
    pts = box_room()
    rng = np.random.default_rng(3)
    # A 1 m x 1 m table-height block (0.75 m tall) in the middle of the room.
    table = np.column_stack([rng.uniform(1.5, 2.5, 4000), rng.uniform(1.0, 2.0, 4000), rng.uniform(0, 0.75, 4000)])
    r = structure.extract(np.vstack([pts, table]), pixel_m=0.02)
    gray = _decode(r["raster"])
    # The raster has a 0.5 m margin; drop it and the walls (0.3 m more) to look at the floor area only.
    m = int(0.8 / 0.02)
    inner = gray[m:-m, m:-m]
    assert (inner == 0).sum() < 0.01 * inner.size, "furniture leaked into the wall raster"


def test_door_gap_is_empty():
    pts = box_room(door=(4.0, 1.0, 1.9, 2.05))
    r = structure.extract(pts, pixel_m=0.02)
    gray = _decode(r["raster"])
    ra = r["raster"]
    ink_cols = np.where((gray == 0).any(axis=0))[0]
    right = ink_cols.max()
    strip = gray[:, right - 1 : right + 1]
    rows = np.where((strip == 0).any(axis=1))[0]
    gaps = np.diff(rows)
    assert gaps.max() * ra["pixel_m"] > 0.7, "door opening was not left empty"


def test_not_a_room():
    rng = np.random.default_rng(5)
    flat = np.column_stack([rng.uniform(0, 10, 5000), rng.uniform(0, 10, 5000), rng.normal(0, 0.003, 5000)])
    try:
        structure.extract(flat)
    except structure.StructureError as exc:
        assert exc.code in ("no_room_found", "no_walls")
    else:
        raise AssertionError("a flat sheet was accepted as a room")


if __name__ == "__main__":
    test_up_axis_and_heights()
    test_room_raster_measures_the_room()
    test_furniture_is_not_a_wall()
    test_door_gap_is_empty()
    test_not_a_room()
    print("structure ok")


def test_floor_footprint_is_the_room():
    r = structure.extract(box_room(width=4.0, depth=3.0))
    f = r["floor_footprint"]
    assert (f["h1_axis"], f["h2_axis"]) == ("x", "y")
    assert abs((f["max_h1"] - f["min_h1"]) - 4.0) < 0.1
    assert abs((f["max_h2"] - f["min_h2"]) - 3.0) < 0.1

"""Slice a real part for every printer and material the service offers.

Runs while the image builds, so an OrcaSlicer update that breaks a profile, or
moves a print off its bed, stops there. One part, small on purpose, with an
overhang so supports are really made.
"""

import json
import struct
import sys
import time

from gcode_check import UnsafeGcode
from slicing import MATERIALS, PROFILES, SliceError, printers, slice_plate


def box(x0, y0, z0, x1, y1, z1):
    v = [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    quads = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return [t for a, b, c, d in quads for t in ((v[a], v[b], v[c]), (v[a], v[c], v[d]))]


def stl(triangles):
    body = b"".join(struct.pack("<12fH", 0, 0, 0, *(n for p in t for n in p), 0) for t in triangles)
    return b"\0" * 80 + struct.pack("<I", len(triangles)) + body


# A T: a post with a cap wider than itself.
PART = stl(box(-6, -6, 0, 6, 6, 9.5) + box(-16, -6, 9, 16, 6, 12))


def main(only):
    failed = 0
    for printer in only or printers():
        for material in MATERIALS:
            began = time.monotonic()
            try:
                gcode, report = slice_plate(PART, printer, material)
                print(f"ok   {printer} {material} {time.monotonic() - began:.1f}s {len(gcode) // 1024} KB {report}", flush=True)
            except (SliceError, UnsafeGcode) as exc:
                failed += 1
                print(f"FAIL {printer} {material}: {exc} {getattr(exc, 'detail', '')}", flush=True)
        # As wide as a plate from three.ws gets: 5 mm short of every edge, and of the
        # corner some printers keep for themselves (api/_lib/print/printers.js).
        machine = json.loads((PROFILES / printer / "machine.json").read_text(encoding="utf-8"))
        corners = machine.get("bed_exclude_area")
        blocked = [float(c.split("x")[0]) for c in corners] if isinstance(corners, list) else [0]
        w = min(float(n) for n in machine["printable_area"][2].split("x")) - 10 - (max(blocked) - min(blocked))
        try:
            full = stl(box(0, 0, 0, w, 12, 3) + box(0, w - 12, 0, w, w, 3))
            print(f"ok   {printer} full plate {slice_plate(full, printer)[1]['size_mm']}", flush=True)
        except (SliceError, UnsafeGcode) as exc:
            failed += 1
            print(f"FAIL {printer} full plate: {exc} {getattr(exc, 'detail', '')}", flush=True)
    # Supports are the only difference, so the file with them uses more plastic.
    first = next(iter(only or printers()))
    grams = [slice_plate(PART, first, "pla", supports)[1]["filament_g"] for supports in (True, False)]
    print(f"{first}: {grams[0]} g with supports, {grams[1]} g without")
    sheet = stl(box(0, 0, 0, 20, 20, 3) + box(5, 5, 2.9, 15, 5.1, 12.1) + box(0, 0, 12, 20, 20, 15))
    for bad, kind in ((stl(box(0, 0, 0, 900, 20, 10)), "fit"), (b"solid nope", "request"), (sheet, "thin")):
        try:
            # Without supports, or they fill the layers the sheet leaves empty.
            slice_plate(bad, "ender-3" if kind == "thin" else first, supports=False)
            failed += 1
            print(f"FAIL a {kind} problem was accepted")
        except SliceError as exc:
            failed += exc.kind != kind
    return failed or grams[0] <= grams[1]


if __name__ == "__main__":
    sys.exit(1 if main(sys.argv[1:]) else 0)

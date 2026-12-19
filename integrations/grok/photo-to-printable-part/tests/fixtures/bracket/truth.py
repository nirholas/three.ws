# The L-bracket the integration test's synthetic photo is rendered from. Not used by the test
# itself: tests/make_bracket_photo.py renders photo-1.jpg from it once.
from build123d import *

base_l = 40.0
base_w = 20.0
plate_t = 4.0
upright_h = 30.0
hole_d = 5.0
hole_spacing = 24.0
gusset_t = 4.0

with BuildPart() as bracket:
    with Locations((0, 0, plate_t / 2)):
        Box(base_l, base_w, plate_t)
    with Locations((0, base_w / 2 - plate_t / 2, upright_h / 2)):
        Box(base_l, plate_t, upright_h)
    with BuildSketch(Plane.YZ):
        with BuildLine():
            Polyline(
                (base_w / 2 - plate_t, plate_t),
                (-base_w / 2 + 2, plate_t),
                (base_w / 2 - plate_t, upright_h - 4),
                close=True,
            )
        make_face()
    extrude(amount=gusset_t / 2, both=True)
    with Locations((0, -2, plate_t)), GridLocations(hole_spacing, 1, 2, 1):
        Hole(hole_d / 2)
result = bracket.part

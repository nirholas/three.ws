# Ground truth: a NEMA 17 motor plate. 42.3 mm square like the motor face (NEMA ICS 16),
# four M3 holes (3.4 mm) on a 31 mm square, a 22.5 mm hole for the 22 mm pilot boss, 4 mm thick.
from build123d import *

plate_w = 42.3
plate_t = 4.0
corner_r = 4.0
hole_spacing = 31.0
screw_hole_d = 3.4
pilot_hole_d = 22.5

with BuildPart() as plate:
    with BuildSketch():
        RectangleRounded(plate_w, plate_w, corner_r)
    extrude(amount=plate_t)
    with Locations((0, 0, plate_t)):
        with GridLocations(hole_spacing, hole_spacing, 2, 2):
            Hole(screw_hole_d / 2)
        Hole(pilot_hole_d / 2)
result = plate.part

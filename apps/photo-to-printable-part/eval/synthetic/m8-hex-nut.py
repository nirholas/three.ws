# Ground truth: ISO 4032 M8 hex nut. s = 13 across flats, m = 6.8 high, 8 mm nominal thread
# (modelled as a plain 8 mm hole), 30 degree chamfer on both faces.
import math

from build123d import *

across_flats = 13.0
height = 6.8
hole_d = 8.0

with BuildPart() as nut:
    with BuildSketch():
        RegularPolygon(across_flats / 2 / math.cos(math.radians(30)), 6, major_radius=True)
    extrude(amount=height)
    # Double chamfer: intersect with a cone-capped cylinder, as real nuts have.
    with BuildPart(mode=Mode.INTERSECT):
        # Each cone is 0.95 s wide at a face and widens at 30 degrees toward the middle.
        widening = height / 2 * math.tan(math.radians(60))
        Cone(
            across_flats / 2 * 0.95,
            across_flats / 2 * 0.95 + widening,
            height / 2,
            align=(Align.CENTER, Align.CENTER, Align.MIN),
        )
        with Locations((0, 0, height / 2)):
            Cone(
                across_flats / 2 * 0.95 + widening,
                across_flats / 2 * 0.95,
                height / 2,
                align=(Align.CENTER, Align.CENTER, Align.MIN),
            )
    Hole(hole_d / 2)
result = nut.part

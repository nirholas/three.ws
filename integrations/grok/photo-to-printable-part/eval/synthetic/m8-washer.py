# Ground truth: ISO 7089 (DIN 125-A) M8 plain washer: 8.4 inner, 16 outer, 1.6 thick.
from build123d import *

inner_d = 8.4
outer_d = 16.0
thickness = 1.6

with BuildPart() as washer:
    Cylinder(outer_d / 2, thickness, align=(Align.CENTER, Align.CENTER, Align.MIN))
    Hole(inner_d / 2)
result = washer.part

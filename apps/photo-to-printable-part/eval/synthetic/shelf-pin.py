# Ground truth: a shelf support pin for the 5 mm holes of the 32 mm cabinet system:
# a 5 mm pin, 8 mm deep in the hole, a 7 mm collar 1 mm thick, and an 8 mm long half-round rest.
from build123d import *

pin_d = 5.0
pin_l = 8.0
collar_d = 7.0
collar_t = 1.0
rest_d = 5.0
rest_l = 8.0

with BuildPart() as pin:
    # Built lying along Y with its flat on the bed, as the shelf sits on the flat.
    with Locations((0, -pin_l / 2, 0)):
        Cylinder(pin_d / 2, pin_l, rotation=(90, 0, 0))
    with Locations((0, collar_t / 2, 0)):
        Cylinder(collar_d / 2, collar_t, rotation=(90, 0, 0))
    with Locations((0, collar_t + rest_l / 2, 0)):
        Cylinder(rest_d / 2, rest_l, rotation=(90, 0, 0))
    # The rest is cut flat on top, so the shelf sits on a face.
    with Locations((0, collar_t + rest_l / 2, rest_d / 2)):
        Box(collar_d, rest_l, rest_d / 2, mode=Mode.SUBTRACT)
# Lift it so the collar's lowest point is on the bed.
result = Pos(0, 0, collar_d / 2) * pin.part

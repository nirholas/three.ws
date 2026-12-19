# Ground truth: a 40 mm offcut of 20 x 20 B-type aluminium extrusion (slot 6), simplified:
# 6.2 mm slot openings, 1.8 mm lips, an 8 x 3 mm undercut behind each, 4.2 mm centre bore.
from build123d import *

profile_w = 20.0
length = 40.0
slot_w = 6.2
lip_t = 1.8
undercut_w = 8.0
undercut_d = 3.0
center_bore_d = 4.2

with BuildPart() as bar:
    with BuildSketch():
        Rectangle(profile_w, profile_w)
        for angle in (0, 90, 180, 270):
            with Locations(Rotation(0, 0, angle)):
                with Locations((profile_w / 2 - lip_t / 2, 0)):
                    Rectangle(lip_t, slot_w, mode=Mode.SUBTRACT)
                with Locations((profile_w / 2 - lip_t - undercut_d / 2, 0)):
                    Rectangle(undercut_d, undercut_w, mode=Mode.SUBTRACT)
        Circle(center_bore_d / 2, mode=Mode.SUBTRACT)
    extrude(amount=length)
result = bar.part

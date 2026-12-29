"""The check has to catch the files it exists for, so each fault is made by hand."""

import struct
import unittest

from gcode_check import UnsafeGcode, check, seconds, stl_size

GOOD = """
M140 S60
M104 S215
M190 S60
M109 S215
G90
M83
;TYPE:Custom
G1 X0 Y-3 Z0.2 F3000
G1 X60 Y-3 E9
;LAYER_CHANGE
;TYPE:Outer wall
G1 X90 Y90 Z0.2
G1 X110 Y90 E1
G1 X110 Y110 E1
;LAYER_CHANGE
G1 Z10
;TYPE:Outer wall
G1 X90 Y110 E1
G1 X90 Y90 E1
;TYPE:Custom
G1 X0 Y230 E-2
M104 S0
M140 S0
; filament used [g] = 3.25
; estimated printing time (normal mode) = 1h 2m 3s
"""
LIMITS = dict(bed=(0, 0, 220, 220), height=250, model=(20, 20, 10), bed_c=60)


def run(text=GOOD, **change):
    return check(text.splitlines(), **{**LIMITS, **change})


class CheckTest(unittest.TestCase):
    def refuses(self, reason, text=GOOD, **change):
        with self.assertRaisesRegex(UnsafeGcode, reason):
            run(text, **change)

    def test_good_file(self):
        self.assertEqual(run(), {"time_s": 3723, "filament_g": 3.2, "layers": 2, "nozzle_c": 215.0, "bed_c": 60})

    def test_macro_printers(self):
        text = GOOD.replace("M104 S0\nM140 S0", "PRINT_END").replace("M140 S60\nM104 S215\nM190 S60\nM109 S215", "PRINT_START EXTRUDER=215 BED=60")
        self.assertEqual(run(text)["nozzle_c"], 215)
        self.refuses("nozzle temperature 400", text.replace("EXTRUDER=215", "EXTRUDER=400"))

    def test_leaves_the_bed(self):
        self.refuses("outside the bed on X", GOOD.replace("X110", "X230"))
        self.refuses("outside the bed on Y", GOOD.replace("Y90", "Y-5"))
        self.refuses("above 9 mm", height=9)

    def test_relative_moves(self):
        moves = GOOD.replace("G1 X110 Y90 E1\n", "G91\nG1 X20 E1\nG1 X200 E1\nG90\n")
        self.refuses("outside the bed on X: 90.0 to 310.0", moves)

    def test_arcs(self):
        # Both ends are on the bed; only the bulge of the half circle is not.
        def text(op, words):
            return GOOD.replace("G1 X110 Y110 E1\n", f"G1 X215 Y90 E1\n{op} X215 Y110 {words} E1\nG1 X110 Y110 E1\n")

        self.refuses("outside the bed on X: 90.0 to 225.0", text("G3", "I0 J10"))
        self.assertEqual(run(text("G2", "I0 J10"))["layers"], 2)
        self.refuses("arc without a centre", text("G3", "R10"))
        # No end point means a full circle.
        self.refuses("outside the bed on Y: 80.0 to 230.0", GOOD.replace("G1 X110 Y110 E1\n", "G1 X110 Y110 E1\nG2 I0 J60 E9\n").replace("Y90 E1", "Y80 E1"))

    def test_absolute_extrusion(self):
        # Every E value is higher than the last, except the pull back at the end.
        text = GOOD.replace("M83", "M82").replace(" E9", " E1")
        for i, e in enumerate(("Y90 E1", "Y110 E1", "Y110 E1", "Y90 E1")):
            text = text.replace(e, e[:-1] + str(i + 2), 1)
        self.assertEqual(run(text)["layers"], 2)

    def test_heat(self):
        self.refuses("nozzle temperature 350", GOOD.replace("S215", "S350"))
        self.refuses("bed temperature 35 C, expected 60", GOOD.replace("S60", "S35"))
        self.refuses("bed temperature 130", GOOD.replace("M190 S60", "M190 S130"))
        self.refuses("heater on", GOOD.replace("M140 S0\n", ""))
        self.refuses("heater on", GOOD.replace("M104 S0\n", "M104 S0\nM104 S200\n"))

    def test_not_the_model(self):
        self.refuses("missing on X", model=(40, 20, 10))
        self.refuses("mm tall", model=(20, 20, 30))
        self.refuses("never prints", "M104 S200\nM140 S60\n")
        self.refuses("print time", GOOD.replace("1h 2m 3s", ""))

    def test_time(self):
        self.assertEqual(seconds(" 1d 2h 3m 4s"), 93784)
        self.assertEqual(seconds("45s"), 45)
        self.assertIsNone(seconds("soon"))

    def test_stl(self):
        tri = struct.pack("<12fH", 0, 0, 0, 0, 0, 0, 10, 20, 0, 0, 0, 30, 0)
        data = b"\0" * 80 + struct.pack("<I", 1) + tri
        self.assertEqual(stl_size(data), [10, 20, 30])
        nan = b"\0" * 80 + struct.pack("<I", 1) + struct.pack("<12fH", *[float("nan")] * 12, 0)
        for bad in (b"", b"solid x", data[:-1], data + b"x", nan):
            with self.assertRaises(ValueError):
                stl_size(bad)


if __name__ == "__main__":
    unittest.main()

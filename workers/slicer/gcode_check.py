"""Read a finished G-code file back and refuse it unless it is plainly sane.

The slicer is trusted to slice; this is the second pair of eyes before a file
goes to a machine with heaters and motors. It looks only at what the file tells
the printer to do: where it extrudes, how hot it gets, and whether it switches
the heat off at the end.
"""

import math
import re
import struct

MAX_NOZZLE_C = 300
MAX_BED_C = 110
SLACK_MM = 0.6  # half a line width past the model's own outline

_WORD = re.compile(r"([A-Z])(-?\d*\.?\d+)")
_MACRO_TEMP = re.compile(r"\b(EXTRUDER|EXTRUDER_TEMP|HOTEND|HOTEND_TEMP|BED|BED_TEMP)=(\d+(?:\.\d+)?)", re.I)
_END_MACRO = re.compile(r"^(END_PRINT|PRINT_END)\b", re.I)
_TIME = re.compile(r"(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$")


class UnsafeGcode(ValueError):
    pass


def stl_size(data):
    """(x, y, z) size of a binary STL, in millimetres."""
    if len(data) < 84:
        raise ValueError("not a binary STL")
    count = struct.unpack_from("<I", data, 80)[0]
    if count == 0 or len(data) != 84 + 50 * count:
        raise ValueError("not a binary STL")
    lo, hi = [float("inf")] * 3, [float("-inf")] * 3
    for tri in struct.iter_unpack("<12fH", memoryview(data)[84:]):
        for i in range(3, 12):
            a = i % 3
            lo[a] = min(lo[a], tri[i])
            hi[a] = max(hi[a], tri[i])
    size = [h - l for l, h in zip(lo, hi)]
    if not all(0 < s < 5000 for s in size):
        raise ValueError("the STL has no usable size")
    return size


def seconds(text):
    match = _TIME.match(text.strip())
    if not match or not any(match.groups()):
        return None
    d, h, m, s = (int(g or 0) for g in match.groups())
    return ((d * 24 + h) * 60 + m) * 60 + s


def arc_box(start, end, words, clockwise):
    """(min_x, min_y, max_x, max_y) of a G2/G3 move, which can bulge past both its ends."""
    if "I" not in words and "J" not in words:
        raise UnsafeGcode("it has an arc without a centre")
    cx, cy = start[0] + words.get("I", 0.0), start[1] + words.get("J", 0.0)
    radius = math.hypot(start[0] - cx, start[1] - cy)
    a, b = (math.atan2(y - cy, x - cx) for x, y in (start, end))
    if clockwise:
        a, b = b, a
    sweep = (b - a) % math.tau or math.tau
    xs, ys = [start[0], end[0]], [start[1], end[1]]
    for quarter in range(4):
        angle = quarter * math.pi / 2
        if (angle - a) % math.tau <= sweep:
            xs.append(cx + radius * math.cos(angle))
            ys.append(cy + radius * math.sin(angle))
    return min(xs), min(ys), max(xs), max(ys)


def check(lines, *, bed, height, model, bed_c):
    """
    Walk the file once.

    bed:    (min_x, min_y, max_x, max_y) the printer can reach
    height: tallest print the printer allows
    model:  (x, y, z) size of the STL that was sliced
    bed_c:  first-layer bed temperature the profile asks for

    Returns {time_s, filament_g, layers, nozzle_c, bed_c}. Raises UnsafeGcode.
    """
    pos = {"X": None, "Y": None, "Z": None}
    absolute, e_absolute, e_at = True, True, 0.0
    printing = False
    lo, hi = [float("inf")] * 2, [float("-inf")] * 2
    top = 0.0
    nozzle, beds = [], []
    nozzle_off = bed_off = False
    stats = {"time_s": None, "filament_g": None, "layers": 0}

    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if line[0] == ";":
            # The maker's own start, layer and end code is marked Custom. Purge lines
            # and parking in it may leave the bed on purpose.
            if line.startswith(";TYPE:"):
                printing = line != ";TYPE:Custom"
            elif line == ";LAYER_CHANGE":
                stats["layers"] += 1
            elif "estimated printing time (normal mode)" in line:
                stats["time_s"] = seconds(line.split("=", 1)[1])
            elif line.startswith("; total filament used [g]") or line.startswith("; filament used [g]"):
                stats["filament_g"] = sum(float(v) for v in line.split("=", 1)[1].split(","))
            continue
        code = line.split(";", 1)[0].strip()
        op = code.split(" ", 1)[0].upper()

        if op in ("G0", "G1", "G2", "G3"):
            words = {k: float(v) for k, v in _WORD.findall(code[len(op):].upper())}
            start = (pos["X"], pos["Y"])
            for axis in "XYZ":
                if axis in words:
                    pos[axis] = words[axis] if absolute or pos[axis] is None else pos[axis] + words[axis]
            pushed = 0.0
            if "E" in words:
                pushed = words["E"] - e_at if e_absolute else words["E"]
                e_at = words["E"] if e_absolute else e_at + words["E"]
            arc = op in ("G2", "G3")
            if printing and pushed > 0 and (arc or "X" in words or "Y" in words):
                if None in pos.values() or (arc and None in start):
                    raise UnsafeGcode("it extrudes before it knows where it is")
                end = (pos["X"], pos["Y"])
                box = arc_box(start, end, words, op == "G2") if arc else end * 2
                for i in range(2):
                    lo[i] = min(lo[i], box[i])
                    hi[i] = max(hi[i], box[i + 2])
                top = max(top, pos["Z"])
                nozzle_off = bed_off = False
        elif op == "G90":
            absolute = True
        elif op == "G91":
            absolute = False
        elif op == "M82":
            e_absolute = True
        elif op == "M83":
            e_absolute = False
        elif op == "G92":
            words = dict(_WORD.findall(code[3:].upper()))
            if "E" in words:
                e_at = float(words["E"])
        elif op in ("M104", "M109", "M140", "M190"):
            words = dict(_WORD.findall(code[4:].upper()))
            if "S" in words or "R" in words:
                heat = float(words.get("S", words.get("R")))
                is_nozzle = op in ("M104", "M109")
                (nozzle if is_nozzle else beds).append(heat)
                if is_nozzle:
                    nozzle_off = heat == 0
                else:
                    bed_off = heat == 0
        elif _END_MACRO.match(code):
            nozzle_off = bed_off = True
        else:
            for name, value in _MACRO_TEMP.findall(code):
                (nozzle if name.upper()[0] in "EH" else beds).append(float(value))

    if top == 0:
        raise UnsafeGcode("it never prints anything")
    for i, axis in enumerate("XY"):
        if lo[i] < bed[i] or hi[i] > bed[i + 2]:
            raise UnsafeGcode(f"it prints outside the bed on {axis}: {lo[i]:.1f} to {hi[i]:.1f}")
        if hi[i] - lo[i] < model[i] - 2 * SLACK_MM:
            raise UnsafeGcode(f"part of the model is missing on {axis}: {hi[i] - lo[i]:.1f} of {model[i]:.1f} mm")
    if top > height:
        raise UnsafeGcode(f"it prints above {height} mm: {top:.1f}")
    if abs(top - model[2]) > 1:
        raise UnsafeGcode(f"the print is {top:.1f} mm tall and the model {model[2]:.1f}")
    if not nozzle or not 170 <= max(nozzle) <= MAX_NOZZLE_C:
        raise UnsafeGcode(f"nozzle temperature {max(nozzle, default=0):.0f} C")
    if not beds or max(beds) > MAX_BED_C or bed_c not in beds:
        raise UnsafeGcode(f"bed temperature {max(beds, default=0):.0f} C, expected {bed_c:.0f}")
    if not (nozzle_off and bed_off):
        raise UnsafeGcode("it leaves a heater on")
    if not stats["time_s"] or not stats["filament_g"]:
        raise UnsafeGcode("it has no print time or filament weight")
    return {**stats, "filament_g": round(stats["filament_g"], 1), "nozzle_c": max(nozzle), "bed_c": bed_c}

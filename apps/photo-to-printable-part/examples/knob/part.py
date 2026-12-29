"""Potentiometer control knob: written with Grok (grok-4.7) by photo-to-printable-part.

Edit any number below and rebuild without the model:
    photo-to-part rebuild part.py --set hole_d=8.4
"""

from build123d import *
import math

# Fit clearances for PLA (FDM), from materials.py. Tune for your printer.
HOLE_CLEARANCE = 0.25  # added to holes that something passes through
SHAFT_CLEARANCE = 0.2  # taken off pins that fit into something
SLIDE_CLEARANCE = 0.2  # gap per side between sliding faces

skirt_od_d = 23.0  # measured: given outer diameter of the dial skirt
skirt_h = 3.0  # derived: front lip about 0.13 of the skirt diameter, foreshortened
grip_od_d = 14.0  # derived: knurled grip about 0.61 of the skirt width in the photo
grip_h = 10.0  # derived: knurled section about 0.7 of the grip diameter, corrected for elevation
bore_d = 6.0  # assumed: typical 6 mm round metric potentiometer shaft; confirm, may be 6.35 mm
bore_depth_h = 10.0  # assumed: deep enough for the set screw, leaving about 3 mm solid under the top
set_screw_d = 3.0  # assumed: ISO 4026 M3; modelled as a plain hole at nominal diameter, thread not cut
set_screw_axis_h = 8.0  # derived: halfway up the knurled grip, skirt_h + grip_h/2
set_screw_l = 4.0  # derived: (grip_od_d - bore_d)/2, the wall the grub screw crosses
knurl_pitch_w = 1.37  # ~32 ribs; photo is ~40 at 1.1 mm, which cannot keep an 0.8 mm rib
knurl_depth_h = 0.5  # rib height on a thick wall; not the structural thickness
engraving_depth_h = 0.3  # assumed: shallow dial engraving, not measurable from the photo
skirt_edge_chamfer_w = 0.5  # derived: light bevel, about 0.02 of the 23 mm diameter
grip_root_fillet_r = 0.5  # assumed: small fillet so the printed joint is not a sharp internal corner
top_dish_h = 0.4  # assumed: shallow recess under 0.5 mm; rim stays a full-height wall

overall_h = skirt_h + grip_h
knurl_count = int(round(math.pi * grip_od_d / knurl_pitch_w))
knurl_groove_w = 0.45  # gap at the rib root; rib width is forced to at least 0.9 mm
dial_span_deg = 300.0  # 0 at the front; numbers increase toward +X (CCW from above)
digit_w = 1.6
digit_h = 1.9
digit_stroke = 0.85  # strokes meet, so engraved digits leave no thin islands
num_r = grip_od_d / 2 + grip_root_fillet_r + digit_h / 2 + 0.2
tick_outer_r = skirt_od_d / 2 - skirt_edge_chamfer_w - 0.35
major_tick_l = 1.15
minor_tick_l = 0.65
major_tick_w = 0.55
minor_tick_w = 0.4
minor_per_gap = 3  # several ticks between numerals; exact count not measurable
eng_h = engraving_depth_h + 0.08
eng_z = skirt_h - engraving_depth_h / 2 + 0.04
dish_rim_w = 1.0  # flat land so the dish does not knife-edge the top rim

SEGMENTS = {
    "0": "abcdef",
    "1": "s",
    "2": "abdeg",
    "3": "abcdg",
    "4": "bcfg",
    "5": "acdfg",
    "6": "acdefg",
    "7": "abc",
    "8": "abcdefg",
    "9": "abcdfg",
}

def digit_cutters(text, cx, cy):
    t = digit_stroke
    w = digit_w
    h = digit_h
    layout = {
        "a": (0.0, h / 2 - t / 2, w, t),
        "b": (w / 2 - t / 2, h / 4, t, h / 2 + t / 2),
        "c": (w / 2 - t / 2, -h / 4, t, h / 2 + t / 2),
        "d": (0.0, -h / 2 + t / 2, w, t),
        "e": (-w / 2 + t / 2, -h / 4, t, h / 2 + t / 2),
        "f": (-w / 2 + t / 2, h / 4, t, h / 2 + t / 2),
        "g": (0.0, 0.0, w, t),
        "s": (0.0, 0.0, t, h),
    }
    gap = 0.25
    span = len(text) * w + (len(text) - 1) * gap
    x0 = cx - span / 2 + w / 2
    boxes = []
    for i, ch in enumerate(text):
        ox = x0 + i * (w + gap)
        for key in SEGMENTS[ch]:
            dx, dy, bw, bh = layout[key]
            boxes.append(Pos(ox + dx, cy + dy, eng_z) * Box(bw, bh, eng_h))
    return boxes

def radial_mark(angle_deg, length, width):
    mark = Pos(0, -(tick_outer_r - length / 2), eng_z) * Box(width, length, eng_h)
    return Rot(0, 0, angle_deg) * mark

r_s = skirt_od_d / 2
r_g = grip_od_d / 2
r_core = r_g - knurl_depth_h
ch = skirt_edge_chamfer_w
fr = grip_root_fillet_r
fillet_mid = (
    r_g + fr * (1 - math.sqrt(2) / 2),
    skirt_h + fr * (1 - math.sqrt(2) / 2),
)
knurl_z0 = skirt_h + fr + 0.35
knurl_z1 = overall_h - 1.0
pitch_root = math.pi * (grip_od_d - 2 * knurl_depth_h) / knurl_count
rib_w = max(0.9, pitch_root - knurl_groove_w)  # parallel faces stay >= 0.9 mm

# Print upright, bore along Z. Sketch +Y is world +Z. Grip is recessed where ribs sit.
with BuildPart() as knob:
    with BuildSketch(Plane.XZ):
        with BuildLine():
            Polyline(
                (0, 0),
                (r_s - ch, 0),
                (r_s, ch),
                (r_s, skirt_h - ch),
                (r_s - ch, skirt_h),
                (r_g + fr, skirt_h),
            )
            ThreePointArc((r_g + fr, skirt_h), fillet_mid, (r_g, skirt_h + fr))
            Polyline(
                (r_g, skirt_h + fr),
                (r_g, knurl_z0),
                (r_core, knurl_z0),
                (r_core, knurl_z1),
                (r_g, knurl_z1),
                (r_g, overall_h),
                (0, overall_h),
                (0, 0),
            )
        make_face()
    revolve(axis=Axis.Z)

# Proud ribs, flat outside, embedded in the core. No groove knife-edge.
rib_embed = 0.35
rib = Pos(0, -(r_core - rib_embed + r_g) / 2, (knurl_z0 + knurl_z1) / 2) * Box(
    rib_w, r_g - (r_core - rib_embed), knurl_z1 - knurl_z0 - 0.1
)
# Set-screw opening would shave a rib into a sliver; leave that sector smooth.
skip = math.degrees(math.asin((set_screw_d / 2 + rib_w) / r_core)) + 3.0
body = knob.part
for i in range(knurl_count):
    ang = (i + 0.5) * 360.0 / knurl_count
    delta = (ang - 270.0 + 180.0) % 360.0 - 180.0
    if abs(delta) < skip:
        continue
    body += Rot(0, 0, ang) * rib

bore = Pos(0, 0, -0.08) * Cylinder(
    (bore_d + HOLE_CLEARANCE) / 2,
    bore_depth_h + 0.08,
    align=(Align.CENTER, Align.CENTER, Align.MIN),
)
# M3 thread is a plain hole at nominal diameter (not a clearance hole, thread not cut).
screw_len = set_screw_l + 2.4
screw_hole = Pos(0, -(r_g + 1.2) + screw_len / 2, set_screw_axis_h) * Rot(90, 0, 0) * Cylinder(
    set_screw_d / 2, screw_len
)
# Flat recess: a cone meeting the top face is a knife edge and a degenerate apex.
dish_r = r_g - dish_rim_w
dish = Pos(0, 0, overall_h - top_dish_h) * Cylinder(
    dish_r,
    top_dish_h + 0.4,
    align=(Align.CENTER, Align.CENTER, Align.MIN),
)

marks = []
for i in range(11):
    angle = i * dial_span_deg / 10.0
    marks.append(radial_mark(angle, major_tick_l, major_tick_w))
    for piece in digit_cutters(str(i), 0, -num_r):
        marks.append(Rot(0, 0, angle) * piece)
for i in range(10):
    for s in range(1, minor_per_gap + 1):
        marks.append(
            radial_mark(
                (i + s / (minor_per_gap + 1)) * dial_span_deg / 10.0,
                minor_tick_l,
                minor_tick_w,
            )
        )

tools = bore + screw_hole + dish
for mark in marks:
    tools += mark
result = body - tools

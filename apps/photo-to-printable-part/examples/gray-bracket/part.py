"""Shelf bracket: written with Grok (grok-4.7) by photo-to-printable-part.

Edit any number below and rebuild without the model:
    photo-to-part rebuild part.py --set hole_d=8.4
"""

from build123d import *
import math

# Fit clearances for PETG (FDM), from materials.py. Tune for your printer.
HOLE_CLEARANCE = 0.3  # added to holes that something passes through
SHAFT_CLEARANCE = 0.25  # taken off pins that fit into something
SLIDE_CLEARANCE = 0.25  # gap per side between sliding faces

shelf_arm_l = 250.0  # derived: ≈12.5 × the 20 mm strip width; arm length in photo 2
shelf_arm_w = 20.0  # measured: given strip width; vertical extent of the shelf arm
shelf_arm_t = 4.0  # derived: ≈0.2 × the 20 mm strip width; edge seen in photo 1
wall_arm_l = 150.0  # derived: ≈7.5 × the 20 mm strip width; arm length in photo 2
wall_arm_w = 20.0  # measured: given strip width; depth of the wall arm in Y
wall_arm_t = 4.0  # derived: same strip thickness as the shelf arm
brace_w = 20.0  # derived: same steel strip as the arms
brace_t = 4.0  # derived: same strip thickness as the arms
brace_shelf_y = -20.0  # derived: centerline meets the shelf underside, from photo 2
brace_shelf_z = 130.0  # derived: underside of the shelf arm, one strip width below the top
brace_wall_y = 105.0  # derived: inner face of the wall arm
brace_wall_z = 50.0  # derived: centerline meets the wall arm, from photo 2
brace_l = 148.0  # derived: rounded centerline span; model uses the exact span below
outer_corner_r = 12.0  # derived: ≈0.6 × the 20 mm strip width, outside bend in photo 2
inner_corner_r = 5.0  # derived: ≈0.25 × the 20 mm strip width, inside bend in photo 2
arm_end_r = 10.0  # derived: 0.5 × the 20 mm strip width; both tips are semicircles
shelf_hole_d = 5.5  # derived: ≈M5 clearance (ISO 273); plain hole, not threaded
shelf_hole_z = 140.0  # derived: center of the 20 mm strip, 10 mm below the top
shelf_tip_hole_y = -113.0  # derived: 12 mm back from the front tip, in the round end
shelf_mid_hole_y = 15.0  # derived: just past the brace, from photo 2
shelf_rear_hole_y = 75.0  # derived: ≈50 mm forward of the back face, from photo 2
wall_hole_d = 5.5  # derived: ≈M5 clearance (ISO 273); plain hole, not threaded
wall_hole_y = 115.0  # derived: center of the 20 mm strip, 10 mm forward of the back face
wall_bottom_hole_z = 14.0  # derived: in the semicircular bottom tip
wall_mid_hole_z = 85.0  # derived: above the brace, from photo 2
wall_top_hole_z = 122.0  # derived: just under the shelf arm, from photo 2

# L outline, centred on Y = 0, tip on Z = 0. Round ends are semicircles, so
# arm_end_r is half the strip width and the arcs meet the long edges tangent.
front_y = -shelf_arm_l / 2
back_y = shelf_arm_l / 2
top_z = wall_arm_l
shelf_bot_z = top_z - shelf_arm_w
inner_y = back_y - wall_arm_w
front_cy = front_y + arm_end_r
front_cz = shelf_bot_z + arm_end_r
bot_cy = back_y - arm_end_r
bot_cz = arm_end_r
oc_cy = back_y - outer_corner_r
oc_cz = top_z - outer_corner_r
ic_cy = inner_y - inner_corner_r
ic_cz = shelf_bot_z - inner_corner_r

# Brace centerline, and how far the strip must run past each face so the
# whole 20 mm width meets the arm (a miter) without breaking out the far side.
bdy = brace_wall_y - brace_shelf_y
bdz = brace_wall_z - brace_shelf_z
brace_span = math.hypot(bdy, bdz)  # exact span; brace_l is this, rounded
buy = bdy / brace_span
buz = bdz / brace_span
bpy = -buz
bpz = buy
half_w = brace_w / 2.0
miter_extra = 2.0
ext_shelf = half_w * abs(bdy) / abs(bdz) + miter_extra
ext_wall = half_w * abs(bdz) / abs(bdy) + miter_extra
s0 = -ext_shelf
s1 = brace_span + ext_wall
c0y = brace_shelf_y + s0 * buy
c0z = brace_shelf_z + s0 * buz
c1y = brace_shelf_y + s1 * buy
c1z = brace_shelf_z + s1 * buz
brace_pts = [
    (c0y + half_w * bpy, c0z + half_w * bpz),
    (c1y + half_w * bpy, c1z + half_w * bpz),
    (c1y - half_w * bpy, c1z - half_w * bpz),
    (c0y - half_w * bpy, c0z - half_w * bpz),
]

# Local sketch (u, v) is (global Y, global Z); normal is +X. Origin sits on
# the -X face, so extruding by the thickness centres the strip on X = 0.
arm_plane = Plane(origin=(-shelf_arm_t / 2, 0, 0), x_dir=(0, 1, 0), z_dir=(1, 0, 0))
brace_plane = Plane(origin=(-brace_t / 2, 0, 0), x_dir=(0, 1, 0), z_dir=(1, 0, 0))
hole_cut_len = max(shelf_arm_t, wall_arm_t, brace_t) + 10.0

with BuildPart() as bracket:
    with BuildSketch(arm_plane):
        with BuildLine():
            Line((front_cy, top_z), (oc_cy, top_z))
            CenterArc((oc_cy, oc_cz), outer_corner_r, 90, -90)
            Line((back_y, oc_cz), (back_y, bot_cz))
            CenterArc((bot_cy, bot_cz), arm_end_r, 0, -180)
            Line((inner_y, bot_cz), (inner_y, ic_cz))
            CenterArc((ic_cy, ic_cz), inner_corner_r, 0, 90)
            Line((ic_cy, shelf_bot_z), (front_cy, shelf_bot_z))
            CenterArc((front_cy, front_cz), arm_end_r, -90, -180)
        make_face()
    extrude(amount=shelf_arm_t)
    with BuildSketch(brace_plane):
        with BuildLine():
            Polyline(*brace_pts, close=True)
        make_face()
    extrude(amount=brace_t)

body = bracket.part
shelf_r = (shelf_hole_d + HOLE_CLEARANCE) / 2
wall_r = (wall_hole_d + HOLE_CLEARANCE) / 2
for hy in (shelf_tip_hole_y, shelf_mid_hole_y, shelf_rear_hole_y):
    body = body - Pos(0, hy, shelf_hole_z) * Rot(Y=90) * Cylinder(shelf_r, hole_cut_len)
for hz in (wall_bottom_hole_z, wall_mid_hole_z, wall_top_hole_z):
    body = body - Pos(0, wall_hole_y, hz) * Rot(Y=90) * Cylinder(wall_r, hole_cut_len)
result = body

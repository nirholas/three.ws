"""L-shaped shelf bracket: written with Grok (grok-4.7) by photo-to-printable-part.

Edit any number below and rebuild without the model:
    photo-to-part rebuild part.py --set hole_d=8.4
"""

from build123d import *
import math

# Fit clearances for PETG (FDM), from materials.py. Tune for your printer.
HOLE_CLEARANCE = 0.3  # added to holes that something passes through
SHAFT_CLEARANCE = 0.25  # taken off pins that fit into something
SLIDE_CLEARANCE = 0.25  # gap per side between sliding faces

arm_l = 130.0  # measured: given; centerline from the corner to the extreme tip
arm_w = 20.0  # measured: arm width against the 130 mm centerline and the tip holes
plate_t = 8.0  # derived: 0.062 x the 130 mm arm; edge-on end face, heavily foreshortened
hole_d = 5.5  # assumed: ISO 273 medium clearance for an M5 screw
countersink_d = 10.4  # assumed: ISO 10642 M5 countersunk head diameter, 90 degree
countersink_h = 2.45  # derived: (countersink_d - hole_d)/2 for a 90 degree countersink
hole_1_pos_l = 16.0  # derived: 0.12 x arm; outermost hole centre from the extreme tip
hole_4_pos_l = 39.0  # derived: midway between the tip hole and the mid hole
hole_2_pos_l = 62.0  # derived: 0.48 x the 130 mm arm from the tip
hole_3_pos_l = 100.0  # derived: 0.77 x arm from the tip, clear of the inner fillet
inner_fillet_r = 16.0  # derived: 0.12 x arm; radius of the inside corner
tip_r = 10.0  # derived: half of arm_w; the tips read as full semicircles
apex_r = 3.0  # derived: 0.023 x arm; outer corner looks slightly rounded rather than sharp

# Two equal arms at 90 degrees, mirrored across X=0. Each centerline is 45 degrees
# to the Y axis: from the corner the tips run forward (-Y) and out to +X / -X.
s = math.sqrt(2) / 2.0
sqrt2 = math.sqrt(2)
half_w = arm_w / 2.0
d_r = (s, -s)
d_l = (-s, -s)
hole_pos_l = (hole_1_pos_l, hole_4_pos_l, hole_2_pos_l, hole_3_pos_l)


def offset(origin, direction, distance):
    return (origin[0] + distance * direction[0], origin[1] + distance * direction[1])


# Profile with the arm-centerline intersection at the origin. Semicircular tips
# are tangent to the arm edges when tip_r == arm_w / 2, as specified.
apex = (0.0, half_w * sqrt2)
inner_corner = (0.0, -half_w * sqrt2)
apex_r_tan = offset(apex, d_r, apex_r)
apex_l_tan = offset(apex, d_l, apex_r)
apex_mid = (0.0, apex[1] - apex_r * sqrt2 + apex_r)
inner_r_tan = offset(inner_corner, d_r, inner_fillet_r)
inner_l_tan = offset(inner_corner, d_l, inner_fillet_r)
inner_mid = (0.0, inner_corner[1] - inner_fillet_r * sqrt2 + inner_fillet_r)

tip_center_dist = arm_l - tip_r
r_center = offset((0.0, 0.0), d_r, tip_center_dist)
n_out_r = (s, s)
n_in_r = (-s, -s)
r_outer = offset(r_center, n_out_r, half_w)
r_inner = offset(r_center, n_in_r, half_w)
r_tip = offset(r_center, d_r, tip_r)
l_outer = (-r_outer[0], r_outer[1])
l_inner = (-r_inner[0], r_inner[1])
l_tip = (-r_tip[0], r_tip[1])

with BuildSketch() as profile:
    with BuildLine():
        Line(apex_r_tan, r_outer)
        ThreePointArc(r_outer, r_tip, r_inner)
        Line(r_inner, inner_r_tan)
        ThreePointArc(inner_r_tan, inner_mid, inner_l_tan)
        Line(inner_l_tan, l_inner)
        ThreePointArc(l_inner, l_tip, l_outer)
        Line(l_outer, apex_l_tan)
        ThreePointArc(apex_l_tan, apex_mid, apex_r_tan)
    make_face()

# Plain unthreaded clearance holes, not threads. The conical seat opens on the
# top face for an M5 countersunk head; the through hole includes HOLE_CLEARANCE.
through_r = (hole_d + HOLE_CLEARANCE) / 2.0
protrude = 0.05  # lets the countersink cutter break the top face cleanly
cone_bottom_r = hole_d / 2.0
cone_surface_r = countersink_d / 2.0
cone_height = countersink_h + protrude
cone_top_r = cone_surface_r + (cone_surface_r - cone_bottom_r) * (protrude / countersink_h)
cutters = []
for pos_l in hole_pos_l:
    dist = arm_l - pos_l
    for direction in (d_r, d_l):
        hx = dist * direction[0]
        hy = dist * direction[1]
        cutters.append(Pos(hx, hy, plate_t / 2.0) * Cylinder(through_r, plate_t + 2.0))
        with BuildPart() as seat:
            with BuildSketch(Plane(origin=(hx, hy, plate_t - countersink_h))):
                Circle(cone_bottom_r)
            with BuildSketch(Plane(origin=(hx, hy, plate_t + protrude))):
                Circle(cone_top_r)
            loft()
        cutters.append(seat.part)

with BuildPart() as bracket:
    add(profile.sketch)
    extrude(amount=plate_t)
    for cutter in cutters:
        add(cutter, mode=Mode.SUBTRACT)

bbox = bracket.part.bounding_box()
result = Pos(
    -(bbox.min.X + bbox.max.X) / 2.0,
    -(bbox.min.Y + bbox.max.Y) / 2.0,
    -bbox.min.Z,
) * bracket.part

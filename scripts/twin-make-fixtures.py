#!/usr/bin/env python3
"""Builds the self-made source files for the factory twin worked example.

A small machine shop drawn by hand: one 24 m x 14 m hall with an office, a
3 m receiving dock on the right wall and a machine list whose positions were
chosen the way a shop grows over the years (nothing near the process order).
The three files are the ones a small manufacturer already has:

  machine-shop-plan.pptx   a slide with the floor plan drawn on it (python-pptx)
  machine-shop.xlsx        the machine and rack list (openpyxl)
  machine-shop-brief.pdf   a one-page brief with the same plan (reportlab)

Run with a Python that has python-pptx, openpyxl and reportlab:
  python3 scripts/twin-make-fixtures.py tests/fixtures/twin
"""
import io
import sys
from pathlib import Path

from PIL import Image, ImageDraw
from openpyxl import Workbook
from pptx import Presentation
from pptx.util import Inches
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

PX_PER_M = 40
HALL_W, HALL_D = 24, 14
T = 8  # wall thickness in px (0.2 m)
MARGIN = 60


def draw_plan() -> Image.Image:
    w = HALL_W * PX_PER_M + 2 * MARGIN
    h = HALL_D * PX_PER_M + 2 * MARGIN
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    x0, y0 = MARGIN, MARGIN
    x1, y1 = MARGIN + HALL_W * PX_PER_M, MARGIN + HALL_D * PX_PER_M

    def wall(ax, ay, bx, by):
        d.rectangle([min(ax, bx) - T // 2, min(ay, by) - T // 2, max(ax, bx) + T // 2, max(ay, by) + T // 2], fill="black")

    def m(v):
        return int(v * PX_PER_M)

    # Outer shell with gaps: a 1.7 m dock on the right wall and 0.85 m doors on the top
    # and bottom walls, so the drawing closes into rooms the way a real plan does.
    dock_top, dock_bot = y0 + m(9.5), y0 + m(9.5) + m(1.7) + T
    top_door = (x0 + m(14.0), x0 + m(14.0) + m(0.85) + T)
    off_door = (x0 + m(3.0), x0 + m(3.0) + m(0.85) + T)
    bot_door = (x0 + m(17.0), x0 + m(17.0) + m(0.85) + T)
    wall(x0, y0, top_door[0], y0)
    wall(top_door[1], y0, x1, y0)
    wall(x0, y1, off_door[0], y1)
    wall(off_door[1], y1, bot_door[0], y1)
    wall(bot_door[1], y1, x1, y1)
    wall(x0, y0, x0, y1)
    wall(x1, y0, x1, dock_top)
    wall(x1, dock_bot, x1, y1)
    # Office on the left: a 6 m wide strip split off by a wall with a 0.85 m door.
    wx = x0 + m(6)
    door_top, door_bot = y0 + m(6), y0 + m(6) + m(0.85) + T
    wall(wx, y0, wx, door_top)
    wall(wx, door_bot, wx, y1)
    return img


def machines():
    # name, type, x, y (m from the plan's top-left outer corner), rotation, w, d, qty, step, freq,
    # cycle_s, operators, buffer, rack, boxes, box
    return [
        ("Raw stock rack", "rack", 21.5, 12.0, 0, 2.4, 0.9, 1, None, 40, None, None, None, "yes", 48, "0.5x0.4x0.35"),
        ("Band saw", "saw", 8.0, 13.0, 0, 2.2, 1.2, 1, 1, 30, 45, 1, 5, "", None, ""),
        ("CNC mill", "cnc", 18.0, 1.5, 0, 2.6, 2.0, 2, 2, 20, 120, 2, 4, "", None, ""),
        ("Deburr bench", "bench", 8.5, 1.5, 0, 1.8, 0.9, 1, 3, 15, 50, 1, 4, "", None, ""),
        ("Paint booth", "paint booth", 21.5, 4.5, 90, 3.0, 2.2, 1, 4, 10, 90, 1, 3, "", None, ""),
        ("Assembly cell", "assembly", 12.0, 12.5, 0, 3.0, 1.6, 1, 5, 12, 70, 2, 4, "", None, ""),
        ("QC table", "inspection", 9.0, 7.5, 0, 1.6, 0.8, 1, 6, 8, 40, 1, 4, "", None, ""),
        ("Packing station", "packing", 13.5, 1.5, 0, 2.0, 1.2, 1, 7, 8, 35, 1, 6, "", None, ""),
        ("WIP rack", "rack", 15.5, 8.0, 0, 3.0, 0.9, 1, None, 25, None, None, None, "yes", 36, "0.4x0.3x0.3"),
        ("Finished goods rack", "rack", 8.0, 4.5, 0, 3.0, 0.9, 1, None, 30, None, None, None, "yes", 40, "0.6x0.4x0.4"),
    ]


def write_xlsx(path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Machines"
    ws.append(["ID", "Machine", "Type", "X (m)", "Y (m)", "Rotation", "Width (m)", "Depth (m)", "Qty",
               "Process step", "Visits per shift", "Cycle time (s)", "Operators", "Buffer", "Rack", "Boxes", "Box size (m)"])
    for i, r in enumerate(machines(), start=1):
        name, typ, x, y, rot, w, d, qty, step, freq, cyc, ops, buf, rack, boxes, box = r
        ws.append([f"M{i:02d}", name, typ, x, y, rot, w, d, qty, step, freq, cyc, ops, buf, rack, boxes, box])
    notes = wb.create_sheet("Notes")
    notes.append(["Coordinates are metres from the top-left outer corner of the plan."])
    wb.save(path)


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    img = draw_plan()
    png = io.BytesIO()
    img.save(png, "PNG")
    png.seek(0)

    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = "Machine shop floor plan"
    width = Inches(8.4)
    height = int(width * img.height / img.width)
    slide.shapes.add_picture(png, Inches(0.8), Inches(1.6), width=width, height=height)
    prs.save(out / "machine-shop-plan.pptx")

    write_xlsx(out / "machine-shop.xlsx")

    pdf = canvas.Canvas(str(out / "machine-shop-brief.pdf"), pagesize=(612, 792))
    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(54, 730, "Machine shop brief")
    pdf.setFont("Helvetica", 11)
    pdf.drawString(54, 708, "Hall 24 m x 14 m. Receiving dock on the right wall. Floor plan below.")
    pdf.drawImage(ImageReader(img), 54, 380, width=504, height=int(504 * img.height / img.width))
    pdf.save()


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "tests/fixtures/twin"))

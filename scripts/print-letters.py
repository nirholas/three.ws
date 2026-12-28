#!/usr/bin/env python3
"""Write api/_lib/print/letters.json, the outlines stand text is printed in.

    pip install fonttools
    python3 scripts/print-letters.py

The source is api/_lib/fonts/IBMPlexSans-SemiBold.ttf (OFL 1.1). The output is in
three.js' typeface format, which the server reads without a font parser.
"""

import json
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
RANGES = [(0x20, 0x7E), (0xA1, 0x17F), (0x218, 0x21B), (0x386, 0x3CE), (0x400, 0x45F), (0x490, 0x491), (0x1E9E, 0x1E9E), (0x2013, 0x2014), (0x2018, 0x201E), (0x20AC, 0x20AC)]

font = TTFont(ROOT / "api/_lib/fonts/IBMPlexSans-SemiBold.ttf")
cmap, shapes = font.getBestCmap(), font.getGlyphSet()
glyphs = {}
for lo, hi in RANGES:
    for code in range(lo, hi + 1):
        if code not in cmap or code == 0xAD:
            continue
        pen = DecomposingRecordingPen(shapes)
        shapes[cmap[code]].draw(pen)
        out = []
        for op, points in pen.value:
            if op == "moveTo":
                out += ["m", *points[0]]
            elif op == "lineTo":
                out += ["l", *points[0]]
            elif op == "qCurveTo":
                off, end = list(points[:-1]), points[-1]
                assert end is not None, "a contour without an on-curve point"
                for i, control in enumerate(off):
                    last = i == len(off) - 1
                    to = end if last else tuple((a + b) / 2 for a, b in zip(control, off[i + 1]))
                    out += ["q", *to, *control]
            else:
                assert op in ("closePath", "endPath"), op
        text = " ".join(v if isinstance(v, str) else f"{v:g}" for v in out)
        glyphs[chr(code)] = {"ha": shapes[cmap[code]].width, **({"o": text} if text else {})}

hhea = font["hhea"]
box = {"yMin": font["head"].yMin, "xMin": font["head"].xMin, "yMax": font["head"].yMax, "xMax": font["head"].xMax}
data = {
    "familyName": "three.ws print letters",
    "source": "Outlines of IBM Plex Sans SemiBold, Copyright 2017 IBM Corp., SIL Open Font License 1.1",
    "resolution": font["head"].unitsPerEm,
    "ascender": hhea.ascent,
    "descender": hhea.descent,
    "underlinePosition": 0,
    "underlineThickness": 0,
    "boundingBox": box,
    "glyphs": glyphs,
}
target = ROOT / "api/_lib/print/letters.json"
target.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace(chr(0x2014), "\\u2014").replace(chr(0x2013), "\\u2013") + "\n", encoding="utf-8")
print(f"{len(glyphs)} letters, {target.stat().st_size // 1024} KB, capital height {font['OS/2'].sCapHeight / font['head'].unitsPerEm}")

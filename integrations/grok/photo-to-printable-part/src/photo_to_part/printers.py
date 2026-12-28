"""Build volumes of common printers, for ``--printer``.

The names and sizes are the ones three.ws/print uses
(https://github.com/nirholas/three.ws/blob/main/api/_lib/print/printers.js), so one id works in
both. They are the printable volume, which can be a little less than the maker's headline size.
The page also keeps 5 mm clear at each edge, for a brim, and cuts a longer part into pieces.
Use ``--bed`` for a printer that isn't listed.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Printer:
    name: str
    bed_mm: tuple[float, float, float]


PRINTERS: dict[str, Printer] = {
    "bambu-a1-mini": Printer("Bambu Lab A1 mini", (180, 180, 180)),
    "bambu-a1": Printer("Bambu Lab A1", (256, 256, 256)),
    "bambu-p1s": Printer("Bambu Lab P1S", (256, 256, 250)),
    "bambu-x1c": Printer("Bambu Lab X1 Carbon", (256, 256, 250)),
    "ender-3": Printer("Creality Ender-3", (220, 220, 250)),
    "ender-3-v2": Printer("Creality Ender-3 V2", (220, 220, 250)),
    "ender-3-s1": Printer("Creality Ender-3 S1", (220, 220, 270)),
    "ender-3-v3-se": Printer("Creality Ender-3 V3 SE", (220, 220, 250)),
    "ender-3-v3-ke": Printer("Creality Ender-3 V3 KE", (220, 220, 245)),
    "creality-k1": Printer("Creality K1", (220, 220, 250)),
    "creality-k1c": Printer("Creality K1C", (220, 220, 250)),
    "creality-k1-max": Printer("Creality K1 Max", (300, 300, 300)),
    "elegoo-neptune-4": Printer("Elegoo Neptune 4", (230, 230, 265)),
    "elegoo-neptune-4-pro": Printer("Elegoo Neptune 4 Pro", (230, 230, 265)),
    "elegoo-neptune-4-plus": Printer("Elegoo Neptune 4 Plus", (325, 325, 385)),
    "elegoo-neptune-4-max": Printer("Elegoo Neptune 4 Max", (426, 426, 480)),
    "elegoo-centauri-carbon": Printer("Elegoo Centauri Carbon", (246, 256, 256)),
    "prusa-mini": Printer("Prusa MINI+", (180, 180, 180)),
    "prusa-mk3s": Printer("Prusa MK3S+", (250, 210, 210)),
    "prusa-mk4s": Printer("Prusa MK4S", (250, 210, 220)),
    "prusa-core-one": Printer("Prusa CORE One", (250, 220, 270)),
    "prusa-xl": Printer("Prusa XL", (360, 360, 360)),
    "qidi-q1-pro": Printer("Qidi Q1 Pro", (245, 245, 240)),
    "sovol-sv06": Printer("Sovol SV06", (220, 220, 250)),
    "sovol-sv08": Printer("Sovol SV08", (350, 350, 345)),
    "voron-2.4-250": Printer("Voron 2.4 (250)", (250, 250, 225)),
    "voron-2.4-300": Printer("Voron 2.4 (300)", (300, 300, 275)),
    "voron-2.4-350": Printer("Voron 2.4 (350)", (350, 350, 325)),
    "voron-trident-300": Printer("Voron Trident (300)", (300, 300, 250)),
}


def get_printer(text: str) -> tuple[str, Printer]:
    """The id and build volume for an id or a name, whatever its case: "Bambu Lab A1"."""
    wanted = text.strip().lower()
    for key, printer in PRINTERS.items():
        if wanted in (key, printer.name.lower()):
            return key, printer
    raise ValueError(
        f"no printer called {text!r}; use --bed WxDxH in mm, or one of: {', '.join(PRINTERS)}"
    )

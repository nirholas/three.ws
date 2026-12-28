"""Flatten OrcaSlicer's vendor profiles into the files its command line accepts.

The desktop app resolves `inherits` chains itself; the command line wants each
profile complete. This runs once, at image build, for the printers in
PRINTERS, and writes <out>/<printer>/{machine,process,<material>}.json plus an
index the server reads. A printer or material that cannot be resolved fails the
build, so the image never offers one it cannot slice.
"""

import json
import sys
from pathlib import Path

# three.ws printer id (api/_lib/print/printers.js) -> OrcaSlicer machine preset.
# Bambu Lab printers are not here on purpose: they take print jobs from Bambu
# Studio, not from a web page or a plain G-code file, and Send to printer
# already opens the plate there.
PRINTERS = {
    "prusa-mini": ("Prusa", "Prusa MINI 0.4 nozzle"),
    "prusa-mk3s": ("Prusa", "Prusa MK3S 0.4 nozzle"),
    "prusa-mk4s": ("Prusa", "Prusa MK4S 0.4 nozzle"),
    "prusa-core-one": ("Prusa", "Prusa CORE One 0.4 nozzle"),
    "prusa-xl": ("Prusa", "Prusa XL 0.4 nozzle"),
    "ender-3": ("Creality", "Creality Ender-3 0.4 nozzle"),
    "ender-3-v2": ("Creality", "Creality Ender-3 V2 0.4 nozzle"),
    "ender-3-s1": ("Creality", "Creality Ender-3 S1 0.4 nozzle"),
    "ender-3-v3-se": ("Creality", "Creality Ender-3 V3 SE 0.4 nozzle"),
    "ender-3-v3-ke": ("Creality", "Creality Ender-3 V3 KE 0.4 nozzle"),
    "creality-k1": ("Creality", "Creality K1 (0.4 nozzle)"),
    "creality-k1c": ("Creality", "Creality K1C 0.4 nozzle"),
    "creality-k1-max": ("Creality", "Creality K1 Max (0.4 nozzle)"),
    "elegoo-neptune-4": ("Elegoo", "Elegoo Neptune 4 0.4 nozzle"),
    "elegoo-neptune-4-pro": ("Elegoo", "Elegoo Neptune 4 Pro 0.4 nozzle"),
    "elegoo-neptune-4-plus": ("Elegoo", "Elegoo Neptune 4 Plus 0.4 nozzle"),
    "elegoo-neptune-4-max": ("Elegoo", "Elegoo Neptune 4 Max 0.4 nozzle"),
    "elegoo-centauri-carbon": ("Elegoo", "Elegoo Centauri Carbon 0.4 nozzle"),
    "sovol-sv06": ("Sovol", "Sovol SV06 0.4 nozzle"),
    "sovol-sv08": ("Sovol", "Sovol SV08 0.4 nozzle"),
    "qidi-q1-pro": ("Qidi", "Qidi Q1 Pro 0.4 nozzle"),
    "voron-2.4-250": ("Voron", "Voron 2.4 250 0.4 nozzle"),
    "voron-2.4-300": ("Voron", "Voron 2.4 300 0.4 nozzle"),
    "voron-2.4-350": ("Voron", "Voron 2.4 350 0.4 nozzle"),
    "voron-trident-300": ("Voron", "Voron Trident 300 0.4 nozzle"),
}
MATERIALS = {"pla": "PLA", "petg": "PETG"}

# A plastic (PTFE) tube reaches down to the nozzle in these and gives off fumes
# when it gets too hot. OrcaSlicer's PETG preset asks for 255 C on them.
LINED_HOTENDS = {"ender-3", "ender-3-v2"}
LINED_MAX_C = 240


def load(root, vendor, kind):
    found = {}
    for lib in ("OrcaFilamentLibrary", vendor):
        for path in sorted((root / lib / kind).rglob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            if "name" in data:
                found[data["name"]] = data
    return found


def flatten(profiles, name, seen=()):
    if name in seen:
        raise ValueError(f"inherits loop at {name}")
    own = profiles[name]
    parent = own.get("inherits")
    base = flatten(profiles, parent, (*seen, name)) if parent else {}
    return {**base, **own}


def finish(profile, kind):
    profile = {k: v for k, v in profile.items() if k not in ("inherits", "instantiation", "setting_id")}
    return {**profile, "type": kind, "from": "system"}


def pick_filament(filaments, material, machine):
    options = []
    for name in filaments:
        if not name.startswith((f"Generic {material}", f"Bambu {material} Basic", f"Prusament {material}")):
            continue
        flat = flatten(filaments, name)
        fits = flat.get("compatible_printers") or []
        if flat.get("instantiation") == "true" and (not fits or machine in fits):
            exact = name.split(" @")[0] == f"Generic {material}"
            options.append((not exact, not fits, name, flat))
    if not options:
        raise LookupError(f"no {material} profile for {machine}")
    return min(options, key=lambda o: o[:3])[3]


def pick_process(processes, machine):
    """The maker's default, or its standard 0.20 mm profile when the default is not in the set."""
    default = machine["default_print_profile"]
    if default in processes:
        return flatten(processes, default)
    options = []
    for name in processes:
        flat = flatten(processes, name)
        if flat.get("instantiation") == "true" and machine["name"] in (flat.get("compatible_printers") or []):
            if float(flat.get("layer_height", 0)) == 0.2:
                options.append(("Standard" not in name, len(name), name, flat))
    if not options:
        raise LookupError(f"no 0.20 mm process for {machine['name']}")
    return min(options, key=lambda o: o[:3])[3]


def main(root, out):
    root, out = Path(root), Path(out)
    index = {}
    for printer, (vendor, machine_name) in PRINTERS.items():
        machine = flatten(load(root, vendor, "machine"), machine_name)
        process = pick_process(load(root, vendor, "process"), machine)
        filaments = load(root, vendor, "filament")
        folder = out / printer
        folder.mkdir(parents=True, exist_ok=True)
        # Left alone, the command line assumes a cool plate and heats some beds to 35 C,
        # where nothing sticks. This is the plate the app itself assumes.
        process["curr_bed_type"] = "High Temp Plate"
        # On an "i3" (moving bed) printer the slicer turns long objects along Y. The
        # plate is already laid out for this bed, so it is printed as it lies.
        machine["printer_structure"] = "undefine"
        files = {"machine": finish(machine, "machine"), "process": finish(process, "process")}
        for key, material in MATERIALS.items():
            filament = pick_filament(filaments, material, machine_name)
            if printer in LINED_HOTENDS:
                for field in ("nozzle_temperature", "nozzle_temperature_initial_layer"):
                    filament[field] = [str(min(int(n), LINED_MAX_C)) for n in filament[field]]
            files[key] = finish(filament, "filament")
        for key, data in files.items():
            (folder / f"{key}.json").write_text(json.dumps(data), encoding="utf-8")
        index[printer] = {k: v["name"] for k, v in files.items()}
    (out / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    print(json.dumps(index, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:])

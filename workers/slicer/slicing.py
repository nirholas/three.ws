"""One plate in, one checked G-code file out, by running OrcaSlicer's command line."""

import json
import os
import re
import resource
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path

from gcode_check import UnsafeGcode, check, stl_size

ORCA = os.environ.get("ORCA_BIN", "/opt/orca/bin/orca-slicer")
ORCA_LIBS = os.environ.get("ORCA_LIBS", "/opt/orca/lib/orca-runtime:/opt/orca/bin")
PROFILES = Path(os.environ.get("PROFILES_DIR", "/opt/profiles"))
TIMEOUT_S = float(os.environ.get("SLICE_TIMEOUT_S", "75"))
MATERIALS = ("pla", "petg")


class SliceError(Exception):
    """kind: request | fit | thin | timeout | slicer"""

    def __init__(self, kind, message, detail=""):
        super().__init__(message)
        self.kind = kind
        self.detail = detail


def printers():
    return json.loads((PROFILES / "index.json").read_text(encoding="utf-8"))


def _limits():
    os.setsid()
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (512 * 1024 * 1024,) * 2)


def _run(args, cwd, timeout):
    # The slicer sees no variable of this service, least of all its key.
    env = {"PATH": "/usr/bin:/bin", "HOME": cwd, "XDG_RUNTIME_DIR": cwd, "TMPDIR": cwd, "LD_LIBRARY_PATH": ORCA_LIBS}
    with open(Path(cwd, "log.txt"), "wb") as log:
        proc = subprocess.Popen(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, preexec_fn=_limits)
        try:
            return proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            raise SliceError("timeout", "This plate is too detailed to slice here. Open it in a slicer instead.")
        finally:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()


def _too_thin(folder):
    """Heights in mm where the model is thinner than a line of plastic, as the slicer reports them."""
    try:
        plates = json.loads((folder / "result.json").read_text(encoding="utf-8")).get("sliced_plates") or []
    except (OSError, ValueError):
        return []
    text = " ".join(str(p.get("warning_message") or "") for p in plates)
    return [float(low) for low, _ in re.findall(r"empty layers between ([\d.]+) and ([\d.]+)", text)]


def _number(value):
    return float(value[0] if isinstance(value, list) else value)


def slice_plate(stl, printer, material="pla", supports=True):
    """Returns (gcode bytes, report). Raises SliceError, or UnsafeGcode from the check."""
    if printer not in printers():
        raise SliceError("request", "That printer is not supported.")
    if material not in MATERIALS:
        raise SliceError("request", f"Material must be one of {', '.join(MATERIALS)}.")
    try:
        model = stl_size(stl)
    except ValueError as exc:
        raise SliceError("request", f"The plate could not be read: {exc}.")

    source = PROFILES / printer
    machine = json.loads((source / "machine.json").read_text(encoding="utf-8"))
    process = json.loads((source / "process.json").read_text(encoding="utf-8"))
    filament = json.loads((source / f"{material}.json").read_text(encoding="utf-8"))
    corners = [tuple(float(n) for n in c.split("x")) for c in machine["printable_area"]]
    xs, ys = zip(*corners)
    bed = (min(xs), min(ys), max(xs), max(ys))
    height = _number(machine["printable_height"])
    if model[2] > height or model[0] > bed[2] - bed[0] or model[1] > bed[3] - bed[1]:
        raise SliceError("fit", "This plate is larger than the printer.")

    bed_c = _number(filament.get("hot_plate_temp_initial_layer") or filament["hot_plate_temp"])
    deadline = time.monotonic() + TIMEOUT_S
    work = tempfile.mkdtemp(prefix="slice-")
    try:
        Path(work, "plate.stl").write_bytes(stl)

        def attempt(name, settings):
            folder = Path(work, name)
            folder.mkdir()
            (folder / "process.json").write_text(json.dumps({**process, **settings}), encoding="utf-8")
            code = _run(
                [
                    ORCA, "--datadir", f"{folder}/data", "--slice", "0",
                    "--load-settings", f"{source}/machine.json;{folder}/process.json",
                    "--load-filaments", f"{source}/{material}.json",
                    "--outputdir", str(folder), f"{work}/plate.stl",
                ],
                str(folder),
                max(1, deadline - time.monotonic()),
            )
            out = folder / "plate_1.gcode"
            if code != 0 or not out.is_file():
                log = (folder / "log.txt").read_text(encoding="utf-8", errors="replace")[-600:]
                if "inside the print volume" in log or "exclusion area" in log:
                    raise SliceError("fit", "This plate does not fit the area the printer can reach.", log)
                thin = _too_thin(folder)
                if thin:
                    at = " and ".join(f"{mm:.0f} mm" for mm in thin[:3])
                    raise SliceError("thin", f"Parts of this model are too thin for this printer at this size, {at} above the bed. Make it bigger, or pick a thicker model.")
                raise SliceError("slicer", "This plate could not be sliced. Open it in a slicer instead.", f"exit {code}: {log}")
            with open(out, encoding="utf-8", errors="replace") as lines:
                report = check(lines, bed=bed, height=height, model=model, bed_c=bed_c)
            return out.read_bytes(), {**report, "size_mm": [round(n, 1) for n in model]}

        on = {"enable_support": "1" if supports else "0"}
        try:
            return attempt("first", {**on, "support_type": "tree(auto)"})
        except (SliceError, UnsafeGcode) as exc:
            if isinstance(exc, SliceError) and exc.kind != "slicer":
                raise
        # On a full plate the brim or the branches of a tree support reach past the
        # edge. Straight supports and no brim stay inside the plate.
        return attempt("second", {**on, "support_type": "normal(auto)", "brim_type": "no_brim", "skirt_loops": "0"})
    finally:
        shutil.rmtree(work, ignore_errors=True)

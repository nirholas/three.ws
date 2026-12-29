"""The child side of the sandbox. ``sandbox.run_program`` starts this in a fresh process.

It runs in three phases:

1. **setup** (trusted): import build123d and install an audit hook.
2. **user**: run ``part.py`` with a small builtins table and a filtered build123d.
   The audit hook refuses sockets, subprocesses, ctypes, and file writes.
3. **export**: check that ``result`` is a valid solid, then write the
   requested STEP, STL and 3MF files and ``meta.json`` into the working folder.
   The audit hook stays on, with two changes, both only while no model code is
   on the call stack: those exact files may be written, and ctypes may be used
   (build123d's 3MF writer calls lib3mf through it). So even if model code ran
   again here (say, through a method it replaced on a build123d class, which
   the AST check also refuses), it could do no more than in the user phase.

The model's code cannot reach the phase flag: it has no access to globals,
frames, or any name that starts with an underscore.
"""

from __future__ import annotations

import builtins
import json
import math
import os
import sys
import types
from pathlib import Path
from typing import NoReturn

# Events refused while the model's code runs. Prefix match on the audit event name.
_BLOCKED_EVENT_PREFIXES = (
    "socket.",
    "subprocess.",
    "os.system",
    "os.exec",
    "os.posix_spawn",
    "os.spawn",
    "os.fork",
    "os.forkpty",
    "os.kill",
    "os.killpg",
    "os.remove",
    "os.unlink",
    "os.rename",
    "os.rmdir",
    "os.mkdir",
    "os.symlink",
    "os.link",
    "os.chmod",
    "os.chdir",
    "os.putenv",
    "os.truncate",
    "shutil.",
    "ctypes.",
    "urllib.",
    "http.",
    "ftplib.",
    "smtplib.",
    "webbrowser.",
    "sys._current_frames",
    "sys.settrace",
    "sys.setprofile",
    "code.__new__",
    "function.__new__",
    "marshal.",
    "pickle.",
)

_BLOCKED_IMPORTS = frozenset(
    {"socket", "ssl", "subprocess", "ctypes", "urllib", "http", "ftplib", "smtplib", "asyncio",
     "multiprocessing", "pty", "shutil", "webbrowser", "pickle", "marshal", "importlib"}
)  # fmt: skip

_SAFE_BUILTIN_NAMES = (
    "abs", "all", "any", "bool", "dict", "divmod", "enumerate", "filter", "float", "frozenset",
    "int", "isinstance", "len", "list", "map", "max", "min", "pow", "print", "range",
    "reversed", "round", "set", "sorted", "str", "sum", "tuple", "zip", "True", "False",
    "None", "ValueError", "TypeError", "ZeroDivisionError", "ArithmeticError", "Exception",
)  # fmt: skip


def _filtered_build123d() -> types.SimpleNamespace:
    """build123d's public names, minus modules and its file readers and writers."""
    import build123d

    from photo_to_part.sandbox import _is_banned_name

    allowed: dict[str, object] = {}
    for name in build123d.__all__:
        value = getattr(build123d, name, None)
        if value is None or isinstance(value, types.ModuleType) or _is_banned_name(name):
            continue
        allowed[name] = value
    namespace = types.SimpleNamespace(**allowed)
    namespace.__all__ = sorted(allowed)
    return namespace


def _filtered_math() -> types.SimpleNamespace:
    names = [n for n in dir(math) if not n.startswith("_")]
    namespace = types.SimpleNamespace(**{n: getattr(math, n) for n in names})
    namespace.__all__ = names
    return namespace


def main(workdir_arg: str) -> None:
    workdir = Path(workdir_arg)
    job = json.loads((workdir / "job.json").read_text(encoding="utf-8"))
    source = (workdir / "part.py").read_text(encoding="utf-8")
    meta_path = workdir / "meta.json"

    def finish(meta: dict[str, object], code: int) -> NoReturn:
        meta_path.write_text(json.dumps(meta), encoding="utf-8")
        sys.stdout.flush()
        raise SystemExit(code)

    # --- setup (trusted) ----------------------------------------------------------------------
    import build123d

    modules = {"build123d": _filtered_build123d(), "math": _filtered_math()}
    phase = ["setup"]  # a list cell, so the closure below sees changes

    # Reads are allowed only inside the Python installation (build123d loads data files from
    # there); writes only to the outputs, and only in the export phase.
    read_roots = tuple(
        os.path.join(os.path.realpath(root), "")
        for root in {sys.prefix, sys.base_prefix, sys.exec_prefix}
        if root
    )
    writable = {os.path.realpath(workdir / name) for name in [*job["outputs"], "meta.json"]}
    write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND

    def model_code_on_stack() -> bool:
        # The model's code is compiled as "part.py"; every function it defines carries that name.
        frame: types.FrameType | None = sys._getframe(2)
        while frame is not None:
            if frame.f_code.co_filename == "part.py":
                return True
            frame = frame.f_back
        return False

    def audit(event: str, args: tuple[object, ...]) -> None:
        if phase[0] == "setup":
            return
        # build123d's 3MF writer drives lib3mf, a C library, through ctypes. Allow that only in
        # the export phase, and only when no model code is anywhere on the call stack.
        if event.startswith("ctypes.") and phase[0] == "export" and not model_code_on_stack():
            return
        if event.startswith(_BLOCKED_EVENT_PREFIXES):
            raise PermissionError(f"sandbox: {event} is not allowed in part code")
        if event == "import" and args and str(args[0]).split(".")[0] in _BLOCKED_IMPORTS:
            raise PermissionError(f"sandbox: importing {args[0]} is not allowed in part code")
        if event == "open" and args:
            # open() reports (path, mode, flags); os.open reports (path, None, flags).
            target, mode = args[0], args[1] if len(args) > 1 else None
            flags = args[2] if len(args) > 2 and isinstance(args[2], int) else 0
            writing = bool(flags & write_flags) or any(c in str(mode or "") for c in "wax+")
            if not isinstance(target, (str, bytes, os.PathLike)):
                if writing:  # an already-open file descriptor
                    raise PermissionError("sandbox: writing files is not allowed in part code")
                return
            path = os.path.realpath(os.fsdecode(target))
            if writing:
                if phase[0] == "export" and path in writable and not model_code_on_stack():
                    return
                raise PermissionError("sandbox: writing files is not allowed in part code")
            if not path.startswith(read_roots):
                raise PermissionError(f"sandbox: reading {path} is not allowed in part code")

    sys.addaudithook(audit)

    def safe_import(
        name: str,
        globals_: object = None,
        locals_: object = None,
        fromlist: tuple[str, ...] = (),
        level: int = 0,
    ) -> object:
        if level or name not in modules:
            raise ImportError(f"sandbox: only build123d and math can be imported, not {name!r}")
        return modules[name]

    safe_builtins = {n: getattr(builtins, n) for n in _SAFE_BUILTIN_NAMES}
    safe_builtins["__import__"] = safe_import
    namespace: dict[str, object] = {"__builtins__": safe_builtins, "__name__": "part"}

    # --- user ---------------------------------------------------------------------------------
    code = compile(source, "part.py", "exec")
    phase[0] = "user"
    try:
        exec(code, namespace)
    except BaseException as error:
        phase[0] = "export"
        line = _error_line(error)
        message = f"{type(error).__name__}: {error}"
        finish({"ok": False, "error": f"part.py{line}: {message}"[:3000]}, 1)
    phase[0] = "export"

    # --- export (trusted) ---------------------------------------------------------------------
    result = namespace.get("result")
    if isinstance(result, (build123d.BuildPart,)):
        result = result.part
    if not isinstance(result, build123d.Shape):
        finish(
            {
                "ok": False,
                "error": f"`result` must be a build123d Part, got {type(result).__name__}",
            },
            1,
        )
    solids = result.solids()
    volume = float(result.volume)
    if not solids or volume <= 0:
        finish(
            {"ok": False, "error": "`result` has no solid volume (is it a sketch or a face?)"}, 1
        )
    if not result.is_valid:
        finish(
            {"ok": False, "error": "`result` is not a valid solid (self-intersecting or broken)"}, 1
        )

    box = result.bounding_box()
    outputs = set(job["outputs"])
    if "part.step" in outputs:
        build123d.export_step(result, str(workdir / "part.step"))
    if "part.stl" in outputs:
        build123d.export_stl(result, str(workdir / "part.stl"), tolerance=job["stl_tolerance"])
    if "part.3mf" in outputs:
        mesher = build123d.Mesher()
        mesher.add_shape(result, linear_deflection=job["stl_tolerance"])
        mesher.write(str(workdir / "part.3mf"))
    finish(
        {
            "ok": True,
            "volume_mm3": volume,
            "area_mm2": float(result.area),
            "solids": len(solids),
            "bbox_min": [box.min.X, box.min.Y, box.min.Z],
            "bbox_max": [box.max.X, box.max.Y, box.max.Z],
        },
        0,
    )


def _error_line(error: BaseException) -> str:
    tb = error.__traceback__
    line = None
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == "part.py":
            line = tb.tb_lineno
        tb = tb.tb_next
    return f" line {line}" if line else ""


if __name__ == "__main__":
    main(sys.argv[1])

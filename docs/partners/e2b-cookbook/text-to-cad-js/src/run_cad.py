"""Build a build123d program on the OpenCascade kernel and report one JSON line.

Usage: python3 run_cad.py [program.py] [out_dir]

The last line of stdout is always the verdict, and the exit code is always 0,
so the caller reads the verdict instead of guessing from a crash:

  {"ok": true, "size_mm": [x, y, z], "volume_mm3": v, "solids": n, "files": [...]}
  {"ok": false, "kind": "syntax|runtime|result|invalid", "message": "...", "line": n}

`line` is the failing line of the program itself, so a model can repair the
exact feature the kernel rejected.
"""

import json
import sys
import traceback
from pathlib import Path

from build123d import BuildPart, Compound, Shape, Unit, export_step, export_stl

SOURCE = Path(sys.argv[1] if len(sys.argv) > 1 else "/home/user/part.py")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "/home/user/out")
FILENAME = "<part>"


def report(**verdict) -> None:
    print(json.dumps(verdict))
    sys.exit(0)


def failing_line(exc: BaseException):
    line = None
    for frame in traceback.extract_tb(exc.__traceback__):
        if frame.filename == FILENAME:
            line = frame.lineno
    return line


def resolve(namespace: dict) -> Shape:
    value = namespace.get("result")
    if isinstance(value, BuildPart):
        value = value.part
    if isinstance(value, (list, tuple)):
        value = Compound(children=[v.part if isinstance(v, BuildPart) else v for v in value])
    if not isinstance(value, Shape):
        report(ok=False, kind="result", message="Assign the finished solid to a variable named `result`.", line=None)
    if not value.solids():
        report(ok=False, kind="result", message="`result` has no solid volume. Build a 3D part, not a sketch or a surface.", line=None)
    return value


def main() -> None:
    source = SOURCE.read_text()
    try:
        code = compile(source, FILENAME, "exec")
    except SyntaxError as exc:
        report(ok=False, kind="syntax", message=str(exc.msg), line=exc.lineno)

    namespace = {"__name__": "__part__"}
    try:
        exec(code, namespace)  # noqa: S102  (runs inside a disposable E2B sandbox)
    except (Exception, SystemExit) as exc:  # noqa: BLE001  (the program's own error, reported with its line)
        report(ok=False, kind="runtime", message=f"{type(exc).__name__}: {exc}"[:800], line=failing_line(exc))

    shape = resolve(namespace)
    if not shape.is_valid:
        report(ok=False, kind="invalid", message="The kernel built the shape but it is not a valid solid (self-intersecting or open faces).", line=None)

    size = shape.bounding_box().size
    OUT.mkdir(parents=True, exist_ok=True)
    export_step(shape, str(OUT / "part.step"), unit=Unit.MM)
    # Mesh finer for small parts, coarser for big ones.
    tolerance = min(max(max(size.X, size.Y, size.Z) / 1000, 0.01), 0.5)
    export_stl(shape, str(OUT / "part.stl"), tolerance=tolerance, angular_tolerance=0.15)
    report(
        ok=True,
        size_mm=[round(size.X, 3), round(size.Y, 3), round(size.Z, 3)],
        volume_mm3=round(float(shape.volume), 3),
        solids=len(shape.solids()),
        files=["part.step", "part.stl"],
    )


if __name__ == "__main__":
    main()

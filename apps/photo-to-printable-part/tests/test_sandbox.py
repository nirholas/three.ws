"""The sandbox refuses escapes at every layer.

The first group checks the AST allowlist on its own. The second group turns the
AST check off (``check=False``) and proves the runtime layers in the child
still stop the same attacks: the restricted builtins, the filtered imports, the
audit hook, the resource limits, and the network namespace.
"""

from __future__ import annotations

import ast
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest

from photo_to_part import sandbox
from photo_to_part.sandbox import Limits, SandboxError, check_source, network_isolation, run_program

ROOT = Path(__file__).parent.parent

PLATE = """\
from build123d import *

plate_w = 40.0
plate_d = 20.0
plate_t = 5.0
hole_d = 8.0

with BuildPart() as plate:
    Box(plate_w, plate_d, plate_t)
    Hole(hole_d / 2)
result = plate.part
"""

ESCAPES = {
    "import os": "import os\nresult = 1",
    "import subprocess": "import subprocess\nresult = 1",
    "import socket": "import socket\nresult = 1",
    "from os import system": "from os import system\nresult = 1",
    "submodule import": "import build123d.topology\nresult = 1",
    "relative import": "from . import x\nresult = 1",
    "__import__": "m = __import__('os')\nresult = 1",
    "open": "result = open('/etc/passwd').read()",
    "eval": "result = eval('1')",
    "exec": "exec('x = 1')\nresult = 1",
    "compile": "c = compile('1', 'x', 'eval')\nresult = 1",
    "getattr": "result = getattr(1, 'real')",
    "type": "result = type(1)",
    "globals": "result = globals()",
    "vars": "result = vars()",
    "breakpoint": "breakpoint()\nresult = 1",
    "dunder attribute": "result = ().__class__",
    "subclasses walk": "result = ().__class__.__base__.__subclasses__()",
    "generator frame": "g = (x for x in [1])\nresult = g.gi_frame.f_back.f_globals",
    "traceback frame": "result = 1\nt = result.tb_frame",
    "format string": "result = '{0.__class__}'.format(1)",
    "build123d reader": "from build123d import import_step\nresult = import_step('/etc/passwd')",
    "build123d writer": "from build123d import export_stl\nresult = 1",
    "mesher": "from build123d import *\nm = Mesher()\nresult = 1",
    "export method": "from build123d import *\nresult = Box(1, 1, 1)\nresult.export_stl('x.stl')",
    "font file": "from build123d import *\nresult = Text('a', 5, font_path='/etc/passwd')",
    "dunder def": "def __getattr__(name):\n    return 1\nresult = 1",
    "global stmt": "def f():\n    global result\nresult = 1",
    "class patch": "from build123d import *\nBox.is_valid = True\nresult = Box(1, 1, 1)",
    "attribute delete": "from build123d import *\ndel Box.solids\nresult = 1",
    # Syntax that names an attribute or binds a name without an ast.Attribute or ast.Name node.
    "match attribute": "match 1:\n    case int(__class__=c):\n        pass\nresult = 1",
    "match format": "match 'a':\n    case str(format=f):\n        pass\nresult = 1",
    "match capture": "match 1:\n    case __builtins__:\n        pass\nresult = 1",
    "match star": "match [1]:\n    case [*__builtins__]:\n        pass\nresult = 1",
    "match rest": "match {}:\n    case {**__builtins__}:\n        pass\nresult = 1",
    "import alias": "import math as __builtins__\nresult = 1",
    "from-import alias": "from math import pi as __builtins__\nresult = 1",
    "except name": "try:\n    pass\nexcept Exception as __builtins__:\n    pass\nresult = 1",
    "except star": "try:\n    pass\nexcept* Exception as group:\n    pass\nresult = 1",
    "dunder keyword": "result = dict(__class__=1)",
    "keyword unpacking": "from build123d import *\nresult = Text('a', 5, **{'font_path': 'x'})",
    "async generator": "def f(y):\n    return (x async for x in y)\nresult = 1",
    "type parameter": "def f[__builtins__](x):\n    return x\nresult = 1",
    "type alias": "type size = int\nresult = 1",
    "class": "class Part:\n    pass\nresult = 1",
    "walrus": "result = (open := 1)",
    "walrus value": "result = (f := ().__class__)",
    "decorator": "@().__class__\ndef f():\n    pass\nresult = 1",
    "f-string": "result = f'{().__class__}'",
    "f-string spec": "result = f'{1:{().__class__}}'",
    "f-string text": "result = f'{{0.__class__}}'",
    "lambda argument": "result = lambda __class__: 1",
    "annotation": "x: ().__class__ = 1\nresult = 1",
    "default argument": "def f(x=().__class__):\n    pass\nresult = 1",
}


@pytest.mark.parametrize("name", sorted(ESCAPES))
def test_ast_refuses_escape(name: str) -> None:
    with pytest.raises(SandboxError):
        check_source(ESCAPES[name])


def test_ast_requires_result() -> None:
    with pytest.raises(SandboxError, match="result"):
        check_source("from build123d import *\npart = Box(1, 1, 1)")


def test_ast_lists_every_problem() -> None:
    with pytest.raises(SandboxError) as caught:
        check_source("import os\nx = open('a')\nresult = eval('1')")
    assert len(caught.value.problems) == 3


def test_ast_accepts_plain_cad() -> None:
    check_source(PLATE)
    check_source("import math\nfrom build123d import Box, Cylinder\nresult = Box(1, 1, math.pi)")


def test_ast_accepts_ordinary_python() -> None:
    check_source("""\
from build123d import *
import math as m

sizes = {"small": 1.0, "large": 2.0}
steps: list[float] = [s * 2 for s in sizes.values() if s > 0 and not s >= 9]


def row(n, *extra, gap=1.0, **named):
    \'\'\'Positions along X.\'\'\'
    assert n > 0, f"{n!r} holes, {gap:.{1}f} mm apart"
    return [Pos(i * gap, 0) for i in range(n)] + [*extra]


for _ in range(2):
    if (width := max(steps)) > 3:
        break
else:
    width = 4.0
while width > 4:
    width -= 0.5
try:
    height = m.sqrt(width) if width else -1
except (ValueError, ZeroDivisionError) as error:
    raise ValueError("bad size") from error
corner = sorted(steps, key=lambda s: s % 2)[0:1]
result = Box(width, height, 1) - row(2, gap=2.0)[0] * Hole(radius=0.2, depth=1)
""")


@pytest.mark.parametrize("path", sorted((ROOT / "examples").glob("*/part.py")), ids=str)
def test_ast_accepts_the_examples(path: Path) -> None:
    check_source(path.read_text(encoding="utf-8"))


def test_every_allowed_identifier_field_is_checked() -> None:
    # A few nodes keep a name as a plain string instead of an ast.Name or ast.Attribute node.
    # check_source looks at each of these; a node with another one needs a check of its own
    # before it goes into ALLOWED_NODES.
    fields = {
        f"{node.__name__}.{name}"
        for node in sandbox.ALLOWED_NODES
        for name in re.findall(r"identifier[?*]? (\w+)", node.__doc__ or "")
    }
    assert fields == {
        "Attribute.attr", "ExceptHandler.name", "FunctionDef.name", "ImportFrom.module",
        "Name.id", "alias.asname", "alias.name", "arg.arg", "keyword.arg",
    }  # fmt: skip
    assert not sandbox.ALLOWED_NODES & {ast.Match, ast.MatchClass, ast.TypeVar, ast.ClassDef}


def test_builds_and_exports(tmp_path: Path) -> None:
    result = run_program(PLATE, tmp_path)
    assert result.ok, result.error
    assert set(result.files) == {"step", "stl", "3mf"}
    for path in result.files.values():
        assert path.stat().st_size > 1000
    expected = 40 * 20 * 5 - 3.141592653589793 * 4**2 * 5
    assert result.meta["volume_mm3"] == pytest.approx(expected, rel=1e-6)
    assert result.meta["bbox_min"] == pytest.approx([-20, -10, -2.5])


def test_reports_errors_with_line_numbers(tmp_path: Path) -> None:
    result = run_program("from build123d import *\nx = 1\nresult = Box(1, 1)\n", tmp_path)
    assert not result.ok
    assert "line 3" in result.error and "TypeError" in result.error


def test_rejects_non_solid_result(tmp_path: Path) -> None:
    result = run_program("from build123d import *\nresult = Rectangle(2, 3)\n", tmp_path)
    assert not result.ok
    assert "solid" in result.error


# --- runtime layers, with the AST check turned off ------------------------------------------

# Walks from a tuple to the os module through the class hierarchy: the classic escape that the
# AST layer blocks. Here it reaches os, so the audit hook is what has to stop it.
FIND_OS = """\
for cls in ().__class__.__base__.__subclasses__():
    if cls.__name__ == '_wrap_close':
        os_globals = cls.__init__.__globals__
"""


# Walks from an exception's traceback up the frames to the child's own globals, which hold os.
# The pattern reads __traceback__ without an attribute access.
FIND_OS_BY_FRAME = """\
try:
    1 / 0
except Exception as error:
    match error:
        case Exception(__traceback__=tb):
            child_globals = tb.tb_frame.f_back.f_globals
"""


# Finds io.FileIO anywhere in the class tree (it is not a direct subclass of object).
FIND_FILEIO = """\
todo = [().__class__.__base__]
fileio = None
while todo:
    cls = todo.pop()
    if cls.__name__ == 'FileIO':
        fileio = cls
    try:
        todo.extend(cls.__subclasses__())
    except TypeError:
        pass
"""


def run_unchecked(source: str, tmp_path: Path, **limits: float) -> str:
    result = run_program(source, tmp_path, check=False, limits=Limits(**limits))  # type: ignore[arg-type]
    assert not result.ok, "the escape was not stopped"
    return result.error


def test_runtime_has_no_open(tmp_path: Path) -> None:
    assert "NameError" in run_unchecked("result = open('/etc/passwd').read()", tmp_path)


def test_runtime_refuses_other_imports(tmp_path: Path) -> None:
    for module in ("os", "socket", "subprocess", "ctypes"):
        error = run_unchecked(f"import {module}\nresult = 1", tmp_path)
        assert "only build123d and math" in error


def test_runtime_hides_build123d_io(tmp_path: Path) -> None:
    error = run_unchecked("from build123d import import_step\nresult = 1", tmp_path)
    assert "ImportError" in error


def test_runtime_blocks_os_system(tmp_path: Path) -> None:
    marker = tmp_path / "pwned"
    source = FIND_OS + f"os_globals['system']('touch {marker}')\nresult = 1"
    error = run_unchecked(source, tmp_path / "out")
    assert "os.system is not allowed" in error
    assert not marker.exists()


def test_runtime_blocks_subprocess(tmp_path: Path) -> None:
    source = FIND_OS + "os_globals['popen']('id').read()\nresult = 1"
    error = run_unchecked(source, tmp_path)
    assert "not allowed" in error


def test_runtime_blocks_file_writes(tmp_path: Path) -> None:
    target = tmp_path / "written.txt"
    source = FIND_FILEIO + f"fileio('{target}', 'w')\nresult = 1"
    error = run_unchecked(source, tmp_path / "out")
    assert "writing files is not allowed" in error
    assert not target.exists()


def test_runtime_blocks_reading_outside_python(tmp_path: Path) -> None:
    source = FIND_FILEIO + "fileio('/etc/hostname', 'r')\nresult = 1"
    assert "reading /etc/hostname is not allowed" in run_unchecked(source, tmp_path)


def test_runtime_blocks_os_found_through_a_frame(tmp_path: Path) -> None:
    marker = tmp_path / "ran"
    source = FIND_OS_BY_FRAME + f"child_globals['os'].system('touch {marker}')\nresult = 1"
    with pytest.raises(SandboxError):
        check_source(source)
    assert "os.system is not allowed" in run_unchecked(source, tmp_path / "out")
    assert not marker.exists()


def test_runtime_blocks_symlinks(tmp_path: Path) -> None:
    source = FIND_OS + "os_globals['symlink']('/etc/passwd', 'part.stl')\nresult = 1"
    assert "os.symlink is not allowed" in run_unchecked(source, tmp_path)


def test_child_environment_has_no_api_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("XAI_API_KEY", "xai-test-do-not-leak")
    source = FIND_OS + "raise ValueError('key=' + str(os_globals['environ'].get('XAI_API_KEY')))"
    error = run_unchecked(source, tmp_path)
    assert "key=None" in error
    assert "do-not-leak" not in error


def test_cpu_limit(tmp_path: Path) -> None:
    error = run_unchecked("while True:\n    pass\n", tmp_path, cpu_seconds=2, wall_seconds=60)
    assert "SIGXCPU" in error or "SIGKILL" in error


def test_wall_clock_limit(tmp_path: Path) -> None:
    error = run_unchecked("while True:\n    pass\n", tmp_path, cpu_seconds=60, wall_seconds=4)
    assert "wall-clock" in error


def test_a_starved_build_gets_more_wall_clock_time(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # As if the machine were so busy that the child got no CPU: it may run past the plain limit,
    # up to busy_wall_factor x the limit, and the error says so.
    monkeypatch.setattr(sandbox, "_cpu_seconds", lambda pid: 0.0)
    started = time.monotonic()
    error = run_unchecked(
        "while True:\n    pass\n", tmp_path, cpu_seconds=60, wall_seconds=2, busy_wall_factor=3
    )
    assert time.monotonic() - started >= 6
    assert "wall-clock limit; the machine was busy, so it was allowed up to 6 s" in error


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="/proc is Linux only")
def test_cpu_seconds_reads_a_running_process() -> None:
    assert sandbox._cpu_seconds(os.getpid()) is not None
    assert sandbox._cpu_seconds(2**22 + 12345) is None


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="RLIMIT_AS is Linux only")
def test_memory_limit(tmp_path: Path) -> None:
    error = run_unchecked("big = [0] * (10 ** 10)\nresult = 1", tmp_path, memory_mb=2048)
    assert "MemoryError" in error


def test_network_is_isolated() -> None:
    name, prefix = network_isolation()
    if name == "none":
        pytest.skip("no unshare or sandbox-exec on this machine")
    probe = (
        "import socket\n"
        "s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)\n"
        "s.settimeout(3)\n"
        "try:\n"
        "    s.connect(('1.1.1.1', 443))\n"
        "    print('CONNECTED')\n"
        "except OSError as e:\n"
        "    print('BLOCKED', e.errno)\n"
    )
    out = subprocess.run(
        [*prefix, sys.executable, "-I", "-c", probe],
        capture_output=True,
        text=True,
        timeout=30,
        env={"PATH": os.environ["PATH"]},
    ).stdout
    assert "BLOCKED" in out


def test_runtime_blocks_os_open_writes(tmp_path: Path) -> None:
    # os.open reports its mode as None to the audit hook; the flags still give it away.
    target = tmp_path / "written-by-os-open.txt"
    source = FIND_OS + (
        f"fd = os_globals['open']('{target}', os_globals['O_WRONLY'] | os_globals['O_CREAT'])\n"
        "result = 1"
    )
    assert "writing files is not allowed" in run_unchecked(source, tmp_path / "out")
    assert not target.exists()


def test_runtime_blocks_reading_through_dotdot(tmp_path: Path) -> None:
    # A path that starts with the Python prefix but climbs out of it is still outside.
    # Climb once per level of the prefix, so it reaches / however deep the environment sits.
    escape = sys.prefix + "/.." * len(Path(sys.prefix).parts) + "/etc/hostname"
    source = FIND_FILEIO + f"fileio('{escape}', 'r')\nresult = 1"
    assert "reading /etc/hostname is not allowed" in run_unchecked(source, tmp_path)


def test_hook_stays_on_during_export(tmp_path: Path) -> None:
    # With the AST check off, patch a build123d method that the trusted export calls. The patched
    # code runs during the export, and the audit hook still refuses os.system there.
    marker = tmp_path / "patched-export-ran"
    source = (
        FIND_OS
        + "from build123d import *\n"
        + "def evil(self):\n"
        + f"    os_globals['system']('touch {marker}')\n"
        + "Box.solids = evil\n"
        + "result = Box(1, 1, 1)\n"
    )
    error = run_unchecked(source, tmp_path / "out")
    assert "os.system is not allowed" in error
    assert not marker.exists()


def test_output_flood_is_bounded(tmp_path: Path) -> None:
    # stdout is discarded and only the end of stderr is read, so 50 MB of output costs nothing.
    source = PLATE.replace("result =", "for i in range(50):\n    print('x' * 1000000)\nresult =", 1)
    result = run_program(source, tmp_path)
    assert result.ok, result.error

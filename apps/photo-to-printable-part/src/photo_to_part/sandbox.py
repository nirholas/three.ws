"""Run model-written build123d code without trusting it.

Grok writes Python, and this module runs it. That code could do anything the
Python process can do, so it passes through four layers, and each one would
stop the common escapes on its own:

1. **An AST allowlist, here in the parent.** Only the syntax a CAD program needs
   is accepted (``ALLOWED_NODES``): no ``match``, classes, ``async``, generators
   with ``yield``, ``except*``, type parameters, or ``**`` in a call. Only
   ``build123d`` and ``math`` can be imported. Calls such as ``open``,
   ``eval``, ``exec``, ``getattr`` and ``__import__`` are refused, along with
   any attribute or name that starts with an underscore, frame and code
   attributes such as ``gi_frame`` and ``f_globals``, build123d's own file
   readers and writers, and any attribute assignment (which could patch
   build123d's classes).
2. **A restricted interpreter in the child.** The code runs with a small table
   of builtins, an import function that hands back a filtered copy of
   build123d, and a Python audit hook that refuses sockets, subprocesses,
   ``ctypes``, and file writes from the moment the model's code starts; during
   the export only the output files may be written.
3. **The operating system.** A separate process in a fresh temporary
   directory, with CPU, memory, file-size and open-file limits, a scrubbed
   environment (no API keys), and no network: a new network namespace through
   ``unshare`` on Linux, or a ``sandbox-exec`` profile on macOS.
4. **Allowlisted outputs.** The parent copies back only the files it asked for,
   only if they are regular files under a size cap.

This is a teaching example, not a hardened service. For untrusted users on a
shared server, also run the child in a container or VM.
"""

from __future__ import annotations

import ast
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

# --- what the model's code may use ----------------------------------------------------------

ALLOWED_MODULES = frozenset({"build123d", "math"})

# Builtins that are never available: they read files, run code, or reach the interpreter.
BANNED_NAMES = frozenset(
    {
        "open", "exec", "eval", "compile", "__import__", "globals", "locals", "vars",
        "getattr", "setattr", "delattr", "hasattr", "input", "breakpoint", "help", "dir",
        "memoryview", "type", "object", "super", "classmethod", "staticmethod", "property",
        "exit", "quit", "copyright", "credits", "license", "os", "sys", "subprocess",
        "socket", "importlib", "builtins", "ctypes", "Mesher", "export_to_pcbway",
    }
)  # fmt: skip

# build123d's file readers and writers, by prefix: import_step, export_stl, ExportSVG, ...
BANNED_PREFIXES = ("import_", "export_", "Export")

# Attributes that reach frames, code objects, or the class hierarchy without an underscore.
BANNED_ATTRIBUTES = frozenset(
    {
        "gi_frame", "gi_code", "gi_yieldfrom", "cr_frame", "cr_code", "cr_await",
        "ag_frame", "ag_code", "ag_await", "f_back", "f_globals", "f_locals",
        "f_builtins", "f_code", "tb_frame", "tb_next", "func_globals", "func_code",
        "mro", "write", "read", "write_stream", "save", "load", "format", "format_map",
    }
)  # fmt: skip

BANNED_KEYWORDS = frozenset({"font_path", "file_path", "filename", "file_name"})

# The syntax a program may use; any other node is refused, including ones a later Python adds.
# Several nodes keep a name as a plain string (ast.Attribute.attr, ast.alias.asname, ...), and
# check_source looks at each of those, so a node added here needs the same.
ALLOWED_NODES: frozenset[type[ast.AST]] = frozenset(
    {
        ast.Module, ast.Import, ast.ImportFrom, ast.alias,
        # statements
        ast.Expr, ast.Assign, ast.AugAssign, ast.AnnAssign, ast.Delete, ast.Pass, ast.If,
        ast.For, ast.While, ast.Break, ast.Continue, ast.With, ast.withitem, ast.Try,
        ast.ExceptHandler, ast.Raise, ast.Assert, ast.FunctionDef, ast.Return,
        # expressions
        ast.Name, ast.Attribute, ast.Constant, ast.Call, ast.keyword, ast.Starred,
        ast.Subscript, ast.Slice, ast.Tuple, ast.List, ast.Set, ast.Dict, ast.IfExp,
        ast.NamedExpr, ast.Lambda, ast.arguments, ast.arg, ast.JoinedStr, ast.FormattedValue,
        ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.comprehension,
        ast.Load, ast.Store, ast.Del,
        # operators
        ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.MatMult, ast.Div, ast.FloorDiv, ast.Mod,
        ast.Pow, ast.LShift, ast.RShift, ast.BitOr, ast.BitXor, ast.BitAnd,
        ast.UnaryOp, ast.UAdd, ast.USub, ast.Not, ast.Invert, ast.BoolOp, ast.And, ast.Or,
        ast.Compare, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.Is, ast.IsNot,
        ast.In, ast.NotIn,
    }
)  # fmt: skip

MAX_SOURCE_CHARS = 60_000
MAX_AST_NODES = 25_000

# The files a build may produce, and how large each may be.
OUTPUT_FILES = {"step": "part.step", "stl": "part.stl", "3mf": "part.3mf"}
MAX_OUTPUT_BYTES = 200 * 1024 * 1024
# The child's stdout is discarded and its stderr goes to a file (capped by RLIMIT_FSIZE); only
# this much of its end is read back, so a flood of output can't fill the parent's memory.
MAX_STDERR_BYTES = 64 * 1024


class SandboxError(ValueError):
    """The code was refused before it ran."""

    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        super().__init__("Refused model code: " + "; ".join(problems))


def _is_banned_name(name: str) -> bool:
    return name in BANNED_NAMES or name.startswith("__") or name.startswith(BANNED_PREFIXES)


def check_source(source: str) -> ast.Module:
    """Parse the program and refuse anything outside the allowlist.

    Returns the parsed module. Raises ``SandboxError`` listing every problem
    found, so the model can fix them all in one round.
    """
    if len(source) > MAX_SOURCE_CHARS:
        raise SandboxError(
            [f"program is {len(source)} characters; the limit is {MAX_SOURCE_CHARS}"]
        )
    try:
        tree = ast.parse(source, filename="part.py")
    except SyntaxError as error:
        raise SandboxError([f"syntax error on line {error.lineno}: {error.msg}"]) from error

    problems: list[str] = []
    nodes = 0

    def refuse(node: ast.AST, message: str) -> None:
        line = getattr(node, "lineno", "?")
        problems.append(f"line {line}: {message}")

    for node in ast.walk(tree):
        nodes += 1
        if type(node) not in ALLOWED_NODES:
            refuse(node, f"{type(node).__name__} syntax is not needed for CAD")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in ALLOWED_MODULES:
                    refuse(node, f"import of {alias.name!r} (only build123d and math)")
        elif isinstance(node, ast.ImportFrom):
            if node.level or node.module not in ALLOWED_MODULES:
                refuse(node, f"import from {node.module!r} (only build123d and math)")
            for alias in node.names:
                if alias.name != "*" and _is_banned_name(alias.name):
                    refuse(node, f"import of {alias.name!r}")
        elif isinstance(node, ast.alias):
            if node.asname and _is_banned_name(node.asname):
                refuse(node, f"import as {node.asname!r}")
        elif isinstance(node, ast.Name):
            if _is_banned_name(node.id):
                refuse(node, f"use of {node.id!r}")
        elif isinstance(node, ast.Attribute):
            attr = node.attr
            if isinstance(node.ctx, (ast.Store, ast.Del)):
                # `Box.solids = f` would patch build123d's real class for everything that runs
                # after the model's code, so no attribute is ever assigned or deleted.
                refuse(node, f"assigning or deleting attribute {attr!r}")
            elif (
                attr.startswith("_")
                or attr in BANNED_ATTRIBUTES
                or attr.startswith(BANNED_PREFIXES)
            ):
                refuse(node, f"attribute {attr!r}")
        elif isinstance(node, ast.keyword):
            if node.arg is None:
                # The names in a ** mapping are only known when the code runs.
                refuse(node, "** in a call (write each keyword argument out)")
            elif node.arg.startswith("_") or node.arg in BANNED_KEYWORDS:
                refuse(node, f"keyword argument {node.arg!r}")
        elif isinstance(node, ast.FunctionDef):
            if node.name.startswith("_"):
                refuse(node, f"definition of {node.name!r}")
        elif isinstance(node, ast.arg):
            if node.arg.startswith("__"):
                refuse(node, f"argument {node.arg!r}")
        elif isinstance(node, ast.ExceptHandler):
            if node.name and _is_banned_name(node.name):
                refuse(node, f"use of {node.name!r}")
        elif isinstance(node, ast.comprehension):
            if node.is_async:
                refuse(node.target, "async syntax is not needed for CAD")
        elif isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)):
            text = node.value if isinstance(node.value, str) else node.value.decode("latin-1")
            if "__" in text:
                refuse(node, "string containing '__'")

    if nodes > MAX_AST_NODES:
        problems.append(f"program has {nodes} syntax nodes; the limit is {MAX_AST_NODES}")
    if not any(
        isinstance(stmt, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "result" for t in stmt.targets)
        for stmt in tree.body
    ):
        problems.append("the program must assign the finished part to a top-level name `result`")
    if problems:
        raise SandboxError(problems)
    return tree


# --- running it -----------------------------------------------------------------------------


@dataclass
class Limits:
    wall_seconds: float = 120.0
    cpu_seconds: int = 120
    # A child that got under half a CPU was starved by a busy machine, not stuck: it gets up to
    # this many times wall_seconds (the CPU limit still applies). Without this, a loaded
    # machine can time out good code and trigger a needless model "fix".
    busy_wall_factor: float = 4.0
    memory_mb: int = 3072
    file_mb: int = 200
    open_files: int = 256


@dataclass
class BuildResult:
    ok: bool
    error: str = ""
    files: dict[str, Path] = field(default_factory=dict)
    meta: dict[str, object] = field(default_factory=dict)
    seconds: float = 0.0
    network_isolation: str = "none"


def _set_limits(limits: Limits) -> None:
    """Runs in the child between fork and exec. POSIX only."""
    import resource

    def cap(kind: int, value: int) -> None:
        _soft, hard = resource.getrlimit(kind)
        value = value if hard == resource.RLIM_INFINITY else min(value, hard)
        resource.setrlimit(kind, (value, value))

    cap(resource.RLIMIT_CPU, limits.cpu_seconds)
    cap(resource.RLIMIT_FSIZE, limits.file_mb * 1024 * 1024)
    cap(resource.RLIMIT_NOFILE, limits.open_files)
    cap(resource.RLIMIT_CORE, 0)
    # macOS does not enforce RLIMIT_AS, so this only bounds memory on Linux.
    if sys.platform.startswith("linux"):
        cap(resource.RLIMIT_AS, limits.memory_mb * 1024 * 1024)


_BOOT = (
    "import sys; sys.path.insert(0, sys.argv[2]); "
    "from photo_to_part.sandbox_child import main; main(sys.argv[1])"
)
_MACOS_PROFILE = "(version 1)(allow default)(deny network*)"
_isolation_cache: dict[str, list[str]] = {}


def network_isolation() -> tuple[str, list[str]]:
    """Find a way to start the child with no network. Returns (name, command prefix).

    Linux: ``unshare --user --map-root-user --net`` puts the child in a new
    network namespace with only a loopback device, which works without root
    wherever unprivileged user namespaces are enabled. macOS: ``sandbox-exec``
    with a profile that denies all network access. Set
    ``PHOTO_TO_PART_NETWORK=allow`` to skip this (not recommended), or
    ``require`` to fail when neither is available.
    """
    if "prefix" in _isolation_cache:
        cached = _isolation_cache["prefix"]
        return (cached[0] if cached else "none"), cached
    prefix: list[str] = []
    if os.environ.get("PHOTO_TO_PART_NETWORK", "").lower() != "allow":
        candidates: list[list[str]] = []
        if sys.platform.startswith("linux") and shutil.which("unshare"):
            candidates.append(["unshare", "--user", "--map-root-user", "--net"])
        if sys.platform == "darwin" and shutil.which("sandbox-exec"):
            candidates.append(["sandbox-exec", "-p", _MACOS_PROFILE])
        for candidate in candidates:
            try:
                probe = subprocess.run([*candidate, "true"], capture_output=True, timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                continue
            if probe.returncode == 0:
                prefix = candidate
                break
    if not prefix and os.environ.get("PHOTO_TO_PART_NETWORK", "").lower() == "require":
        raise RuntimeError(
            "PHOTO_TO_PART_NETWORK=require, but neither unshare nor sandbox-exec works"
        )
    _isolation_cache["prefix"] = prefix
    return (prefix[0] if prefix else "none"), prefix


def _child_env(workdir: Path) -> dict[str, str]:
    """A minimal environment: no API keys, no user Python settings, one thread per library."""
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": str(workdir),
        "TMPDIR": str(workdir),
        "LANG": "C.UTF-8",
        "OMP_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
    }
    return env


def _cpu_seconds(pid: int) -> float | None:
    """CPU time a process has used so far, from /proc (Linux); None where that isn't available."""
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="ascii")
        fields = stat[stat.rindex(")") + 2 :].split()
        return (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")
    except (OSError, ValueError, IndexError):
        return None


def _wait_for_child(process: subprocess.Popen[bytes], limits: Limits) -> bool:
    """Wait for the child within the wall-clock limit; False if it ran out of time.

    Past the limit, a child that has had less than half a CPU over the wait is starved by a
    busy machine, so it keeps going (up to ``busy_wall_factor`` x the limit).
    """
    started = time.monotonic()
    timeout = limits.wall_seconds
    longest = limits.wall_seconds * limits.busy_wall_factor
    while True:
        try:
            process.wait(timeout=timeout)
            return True
        except subprocess.TimeoutExpired:
            waited = time.monotonic() - started
            cpu = _cpu_seconds(process.pid)
            if cpu is None or cpu >= waited / 2 or waited >= longest:
                return False
            timeout = min(limits.wall_seconds / 4, longest - waited)


def run_program(
    source: str,
    out_dir: Path,
    *,
    outputs: tuple[str, ...] = ("step", "stl", "3mf"),
    limits: Limits | None = None,
    stl_tolerance: float = 0.01,
    check: bool = True,
) -> BuildResult:
    """Check ``source``, run it in the sandbox, and copy the allowed outputs to ``out_dir``.

    ``check=False`` skips the AST layer. Only the escape tests use it, to prove
    the runtime layers hold on their own.
    """
    limits = limits or Limits()
    if check:
        check_source(source)
    unknown = set(outputs) - set(OUTPUT_FILES)
    if unknown:
        raise ValueError(f"unknown outputs: {sorted(unknown)}")

    started = time.monotonic()
    isolation, prefix = network_isolation()
    with tempfile.TemporaryDirectory(prefix="photo-to-part-") as tmp:
        workdir = Path(tmp)
        (workdir / "part.py").write_text(source, encoding="utf-8")
        job = {"outputs": [OUTPUT_FILES[o] for o in outputs], "stl_tolerance": stl_tolerance}
        (workdir / "job.json").write_text(json.dumps(job), encoding="utf-8")
        # -I ignores PYTHONPATH and the current directory, so pass the folder this package is in.
        # That also works when the package is not installed (a copied Cursor skill).
        package_root = str(Path(__file__).resolve().parent.parent)
        command = [*prefix, sys.executable, "-I", "-c", _BOOT, str(workdir), package_root]
        child_env = _child_env(workdir)
        with tempfile.TemporaryFile() as stderr_file:
            process = subprocess.Popen(
                command,
                cwd=workdir,
                env=child_env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=stderr_file,
                preexec_fn=lambda: _set_limits(limits),
                start_new_session=True,
            )
            if not _wait_for_child(process, limits):
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                waited = time.monotonic() - started
                busy = (
                    f"; the machine was busy, so it was allowed up to "
                    f"{limits.wall_seconds * limits.busy_wall_factor:.0f} s"
                    if waited > limits.wall_seconds * 1.5
                    else ""
                )
                return BuildResult(
                    ok=False,
                    error=f"build stopped after {waited:.0f} s (wall-clock limit{busy})",
                    seconds=waited,
                    network_isolation=isolation,
                )
            size = stderr_file.seek(0, os.SEEK_END)
            stderr_file.seek(max(0, size - MAX_STDERR_BYTES))
            stderr = stderr_file.read().decode("utf-8", "replace")
        meta = _read_meta(workdir / "meta.json")
        if process.returncode != 0 or not meta.get("ok"):
            error = (
                str(meta.get("error") or "") or _tail(stderr) or _signal_reason(process.returncode)
            )
            return BuildResult(
                ok=False,
                error=error,
                meta=meta,
                seconds=time.monotonic() - started,
                network_isolation=isolation,
            )

        # Check every output before copying any, so a failure never leaves a mix of old and new
        # files in out_dir (rebuild writes into the run folder itself).
        for kind in outputs:
            source_path = workdir / OUTPUT_FILES[kind]
            info = (
                os.lstat(source_path) if source_path.exists() or source_path.is_symlink() else None
            )
            if info is None or not _is_regular(info.st_mode) or info.st_size > MAX_OUTPUT_BYTES:
                return BuildResult(
                    ok=False,
                    error=f"build did not produce a usable {OUTPUT_FILES[kind]}",
                    meta=meta,
                    seconds=time.monotonic() - started,
                    network_isolation=isolation,
                )
        out_dir.mkdir(parents=True, exist_ok=True)
        files: dict[str, Path] = {}
        for kind in outputs:
            target = out_dir / OUTPUT_FILES[kind]
            shutil.copyfile(workdir / OUTPUT_FILES[kind], target, follow_symlinks=False)
            files[kind] = target
        return BuildResult(
            ok=True,
            files=files,
            meta=meta,
            seconds=time.monotonic() - started,
            network_isolation=isolation,
        )


def _is_regular(mode: int) -> bool:
    import stat

    return stat.S_ISREG(mode)


def _read_meta(path: Path) -> dict[str, object]:
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return {}
    if not _is_regular(info.st_mode) or info.st_size > 1_000_000:
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _tail(text: str, lines: int = 12, chars: int = 3000) -> str:
    return "\n".join(text.strip().splitlines()[-lines:])[-chars:]


def _signal_reason(returncode: int) -> str:
    if returncode < 0:
        name = signal.Signals(-returncode).name
        hints = {"SIGXCPU": "CPU time limit", "SIGKILL": "killed (memory or time limit)"}
        return f"build process ended by {name} ({hints.get(name, 'signal')})"
    return f"build process exited with status {returncode}"

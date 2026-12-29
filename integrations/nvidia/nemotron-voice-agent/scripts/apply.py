#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0

"""Apply the three.ws face overlay to a checkout of NVIDIA's Nemotron Voice Agent blueprint.

    python3 scripts/apply.py /path/to/nemotron-voice-agent

What it changes, and nothing else:

1. Copies ``overlay/threews_face/`` to
   ``src/nemotron_voice_agent/pipecat/examples/threews_face/`` (a new example
   package beside the blueprint's own; no blueprint file is edited).
2. Adds the ``threews-face`` entry, between marker comments, to the end of
   ``pipecat.examples`` in ``examples_registry.yaml``: the blueprint's
   documented place to register an example. Running the script again
   replaces the block instead of adding a second one.
3. Installs the ``pipecat-threews`` plugin into the blueprint's ``.venv`` when
   that exists (skip with ``--no-install``). The plugin comes from this
   repository's ``integrations/pipecat/pipecat-threews`` when it is there,
   otherwise from PyPI.

Undo it with ``--remove``: the example package and the registry block go away.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
INTEGRATION_ROOT = HERE.parent
OVERLAY_MODULE = INTEGRATION_ROOT / "overlay" / "threews_face"
REGISTRY_BLOCK = INTEGRATION_ROOT / "overlay" / "registry-block.yaml"
LOCAL_PLUGIN = INTEGRATION_ROOT.parent.parent / "pipecat" / "pipecat-threews"
PYPI_PLUGIN = "pipecat-threews>=0.2.1"

EXAMPLES_REL = Path("src/nemotron_voice_agent/pipecat/examples")
GENERIC_PIPELINE_REL = EXAMPLES_REL / "generic" / "pipeline.py"
REGISTRY_REL = Path("examples_registry.yaml")
BEGIN_MARKER = "# >>> three.ws face overlay"
END_MARKER = "# <<< three.ws face overlay"
EXAMPLE_KEY = "threews-face"


class OverlayError(RuntimeError):
    """The blueprint checkout is not one this overlay knows how to change."""


def check_blueprint(root: Path) -> None:
    """Fail with a plain message unless ``root`` looks like a Nemotron Voice Agent checkout."""
    missing = [rel for rel in (GENERIC_PIPELINE_REL, REGISTRY_REL) if not (root / rel).is_file()]
    if missing:
        names = ", ".join(str(rel) for rel in missing)
        raise OverlayError(
            f"{root} is not a Nemotron Voice Agent checkout (missing {names}). "
            "Clone https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent and pass its path."
        )


def strip_block(text: str) -> str:
    """Return the registry text without a previously applied overlay block."""
    lines = text.splitlines(keepends=True)
    out: list[str] = []
    inside = False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith(BEGIN_MARKER):
            inside = True
            if out and not out[-1].strip():
                out.pop()
            continue
        if inside:
            if stripped.startswith(END_MARKER):
                inside = False
            continue
        out.append(line)
    if inside:
        raise OverlayError(f"examples_registry.yaml has '{BEGIN_MARKER}' without '{END_MARKER}'; fix it by hand")
    return "".join(out)


def insert_block(text: str, block: str) -> str:
    """Insert ``block`` as the last entry of ``pipecat.examples``.

    The block goes before the next top-level key after ``pipecat:`` (or at the
    end of the file), above any blank or comment lines that lead into that key.
    """
    lines = text.splitlines(keepends=True)
    try:
        pipecat_at = next(i for i, line in enumerate(lines) if line.rstrip() == "pipecat:")
    except StopIteration as exc:
        raise OverlayError("examples_registry.yaml has no top-level 'pipecat:' section") from exc
    if not any(line.rstrip() == "  examples:" for line in lines[pipecat_at:]):
        raise OverlayError("examples_registry.yaml has no 'pipecat.examples' mapping")
    end = len(lines)
    for i in range(pipecat_at + 1, len(lines)):
        line = lines[i]
        if line.strip() and not line.startswith((" ", "\t", "#")):
            end = i
            break
    while end > pipecat_at + 1 and (not lines[end - 1].strip() or lines[end - 1].lstrip().startswith("#")):
        end -= 1
    head = "".join(lines[:end])
    if head and not head.endswith("\n"):
        head += "\n"
    tail = "".join(lines[end:])
    body = block if block.endswith("\n") else block + "\n"
    return head + "\n" + body + tail


def check_registry(text: str, *, expect_example: bool) -> None:
    """Parse the registry the way the blueprint does and confirm the example is (or is not) there."""
    try:
        import yaml
    except ImportError as exc:
        raise OverlayError(
            "PyYAML is missing: run this script with the blueprint's own Python "
            "(`uv run --no-sync python .../apply.py .` from the blueprint root)"
        ) from exc

    data = yaml.safe_load(text)
    examples = ((data or {}).get("pipecat") or {}).get("examples") or {}
    if expect_example and EXAMPLE_KEY not in examples:
        raise OverlayError(f"'{EXAMPLE_KEY}' did not land under pipecat.examples")
    if not expect_example and EXAMPLE_KEY in examples:
        raise OverlayError(f"'{EXAMPLE_KEY}' is still under pipecat.examples")
    for key in examples:
        if key != EXAMPLE_KEY and not isinstance(examples[key], dict):
            raise OverlayError(f"pipecat.examples.{key} is no longer a mapping after the edit")


def apply_registry(root: Path) -> None:
    """Add (or replace) the overlay block in the blueprint's examples_registry.yaml."""
    path = root / REGISTRY_REL
    original = path.read_text(encoding="utf-8")
    updated = insert_block(strip_block(original), REGISTRY_BLOCK.read_text(encoding="utf-8"))
    check_registry(updated, expect_example=True)
    if updated != original:
        path.write_text(updated, encoding="utf-8")


def remove_registry(root: Path) -> None:
    """Take the overlay block out of examples_registry.yaml."""
    path = root / REGISTRY_REL
    original = path.read_text(encoding="utf-8")
    updated = strip_block(original)
    check_registry(updated, expect_example=False)
    if updated != original:
        path.write_text(updated, encoding="utf-8")


def copy_module(root: Path) -> Path:
    """Copy the example package into the blueprint's examples directory and return its path."""
    target = root / EXAMPLES_REL / "threews_face"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(OVERLAY_MODULE, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    return target


def install_plugin(root: Path, plugin: str | None) -> str:
    """Install pipecat-threews into the blueprint's .venv and say what was done."""
    python = root / ".venv" / "bin" / "python"
    if not python.exists():
        return "skipped: no .venv yet (run `uv sync --locked` in the blueprint, then apply again)"
    spec = plugin or (str(LOCAL_PLUGIN) if (LOCAL_PLUGIN / "pyproject.toml").is_file() else PYPI_PLUGIN)
    uv = shutil.which("uv")
    with tempfile.TemporaryDirectory(prefix="pipecat-threews-") as scratch:
        source = Path(spec)
        target = spec
        if source.is_dir():
            # setuptools writes build/ and *.egg-info into the source tree; build
            # from a copy so installing never leaves files in this repository.
            copy = Path(scratch) / source.name
            shutil.copytree(
                source, copy, ignore=shutil.ignore_patterns("build", "*.egg-info", ".*cache", "__pycache__")
            )
            target = str(copy)
        if uv:
            cmd = [
                uv,
                "pip",
                "install",
                "--quiet",
                "--reinstall-package",
                "pipecat-threews",
                "--python",
                str(python),
                target,
            ]
        else:
            cmd = [str(python), "-m", "pip", "install", "--quiet", "--force-reinstall", "--no-deps", target]
        subprocess.run(cmd, check=True, cwd=root)
    return f"installed {spec}"


def main(argv: list[str] | None = None) -> int:
    """Command-line entry point; returns the process exit code."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("blueprint", nargs="?", default=".", help="path to the nemotron-voice-agent checkout")
    parser.add_argument("--plugin", help="pip spec or path for pipecat-threews (default: this repo's copy, else PyPI)")
    parser.add_argument("--no-install", action="store_true", help="only copy files; do not install the plugin")
    parser.add_argument("--remove", action="store_true", help="take the overlay back out")
    args = parser.parse_args(argv)

    root = Path(args.blueprint).resolve()
    try:
        check_blueprint(root)
        if args.remove:
            target = root / EXAMPLES_REL / "threews_face"
            if target.exists():
                shutil.rmtree(target)
            remove_registry(root)
            print(f"three.ws face overlay removed from {root}")
            return 0
        target = copy_module(root)
        apply_registry(root)
        install = "skipped (--no-install)" if args.no_install else install_plugin(root, args.plugin)
    except (OverlayError, subprocess.CalledProcessError) as exc:
        print(f"apply.py: {exc}", file=sys.stderr)
        return 1
    print(f"three.ws face overlay applied to {root}")
    print(f"  example module: {target.relative_to(root)}")
    print(f"  registry entry: {EXAMPLE_KEY} in {REGISTRY_REL}")
    print(f"  plugin: {install}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""The copied skill's run.sh: it installs once, and again only when the copied code changes."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent.parent

# Stands in for the skill's Python: it logs each pip call, and creates the venv it is asked for.
PYTHON = """\
#!/bin/sh
case "$*" in
  "-m venv "*) mkdir -p "$3/bin"; cp "$0" "$3/bin/python"
     printf '#!/bin/sh\\necho ran "$@"\\n' > "$3/bin/photo-to-part"
     chmod +x "$3/bin/photo-to-part" ;;
  "-m pip install"*) echo pip >> "$PIP_LOG" ;;
esac
"""


def test_run_sh_installs_again_only_when_the_code_changed(tmp_path: Path) -> None:
    # Found 2026-12-21: a newer skill copied over an old one went on running the old code.
    scripts, log = tmp_path / "scripts", tmp_path / "pip.log"
    source = scripts / "src" / "photo_to_part"
    source.mkdir(parents=True)
    (source / "cli.py").write_text("one\n", encoding="utf-8")
    (scripts / "pyproject.toml").write_text("[project]\n", encoding="utf-8")
    shutil.copy(ROOT / "scripts" / "run.sh", scripts / "run.sh")
    python = tmp_path / "python"
    python.write_text(PYTHON, encoding="utf-8")
    python.chmod(0o755)

    def go() -> tuple[str, int]:
        done = subprocess.run(
            ["sh", str(scripts / "run.sh"), "--list"],
            env={"PATH": "/usr/bin:/bin", "PYTHON": str(python), "PIP_LOG": str(log)},
            capture_output=True, text=True, check=True, timeout=60,
        )  # fmt: skip
        assert done.stdout == "ran --list\n"
        return done.stderr, log.read_text().count("pip")

    said, first = go()
    assert "first run only" in said and first > 0
    assert go() == ("", first)
    (source / "cli.py").write_text("two\n", encoding="utf-8")
    said, after = go()
    assert "code has changed" in said and after > first
    assert go() == ("", after)

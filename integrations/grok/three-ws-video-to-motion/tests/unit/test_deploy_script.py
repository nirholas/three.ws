"""deploy/oracle/motion.sh release checkout.

The script runs on the Oracle server as root with umask 077. Docker copies host file modes into
the images, and both containers run as uid 10001, so the checked-out source must stay readable.
The first production deploy (2026-12-19) failed with PermissionError on /opt/app/v2m/__init__.py.
"""

import os
import stat
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "oracle" / "motion.sh"


def git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        [
            "git",
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.invalid",
            "-c",
            "init.defaultBranch=main",
            *args,
        ],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


@pytest.fixture()
def upstream(tmp_path: Path) -> tuple[Path, str, str]:
    """A repository with two commits, served the way the server's bare mirror is."""
    repo = tmp_path / "upstream"
    (repo / "src" / "v2m").mkdir(parents=True)
    git(repo, "init", "-q")
    git(repo, "config", "uploadpack.allowFilter", "true")
    git(repo, "config", "uploadpack.allowAnySHA1InWant", "true")
    (repo / "src" / "v2m" / "__init__.py").write_text("VERSION = 1\n")
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "one")
    first = git(repo, "rev-parse", "HEAD")
    (repo / "src" / "v2m" / "__init__.py").write_text("VERSION = 2\n")
    (repo / "src" / "v2m" / "cli.py").write_text("print('hi')\n")
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "two")
    return repo, first, git(repo, "rev-parse", "HEAD")


def fetch(root: Path, repo: Path, commit: str) -> Path:
    """Source the script (with its own umask 077) and run only the release checkout."""
    subprocess.run(
        [
            "bash",
            "-c",
            'set -euo pipefail; source "$1"; mkdir -p "$DIR/releases"; fetch_release "$2"',
            "test",
            str(SCRIPT),
            commit,
        ],
        env={**os.environ, "ROOT": str(root), "MOTION_REPO": str(repo)},
        check=True,
        capture_output=True,
        text=True,
    )
    return root / "motion" / "releases" / commit


def readable_by_others(p: Path) -> bool:
    return bool(p.stat().st_mode & stat.S_IROTH)


def test_release_files_are_readable_by_the_container_user(tmp_path, upstream):
    repo, _, second = upstream
    rel = fetch(tmp_path / "root", repo, second)
    assert git(rel, "rev-parse", "HEAD") == second
    for f in ("src/v2m/__init__.py", "src/v2m/cli.py"):
        assert readable_by_others(rel / f), f"{f} is {oct((rel / f).stat().st_mode & 0o777)}"
    assert (rel / "src" / "v2m").stat().st_mode & stat.S_IXOTH


def test_pinned_older_commit(tmp_path, upstream):
    repo, first, _ = upstream
    rel = fetch(tmp_path / "root", repo, first)
    assert git(rel, "rev-parse", "HEAD") == first
    assert (rel / "src" / "v2m" / "__init__.py").read_text() == "VERSION = 1\n"


def test_rerun_over_an_existing_release_keeps_files_readable(tmp_path, upstream):
    # A retry of the same commit re-runs the forced checkout over the existing release folder.
    repo, _, second = upstream
    root = tmp_path / "root"
    rel = fetch(root, repo, second)
    (rel / "src" / "v2m" / "__init__.py").chmod(0o600)
    fetch(root, repo, second)
    assert readable_by_others(rel / "src" / "v2m" / "__init__.py")


def test_unknown_commit_is_refused(tmp_path, upstream):
    repo, _, _ = upstream
    with pytest.raises(subprocess.CalledProcessError):
        fetch(tmp_path / "root", repo, "f" * 40)

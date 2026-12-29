"""The command line's own file handling; the capture itself is covered by the integration tests."""

import errno
import os
import sys
from types import SimpleNamespace

import pytest

from v2m import cli


def test_preview_is_moved_to_an_output_folder_on_another_filesystem(tmp_path, monkeypatch):
    def capture(_video, _opts, work, progress):
        path = os.path.join(work, "preview.webm")
        with open(path, "wb") as f:
            f.write(b"webm")
        return SimpleNamespace(preview_path=path, motion=None, report={})

    def across(*_a, **_kw):
        raise OSError(errno.EXDEV, "Invalid cross-device link")

    def stop(_rig):
        raise SystemExit  # the outputs after the preview are not under test

    monkeypatch.setattr(cli, "capture", capture)
    monkeypatch.setattr(cli.outputs, "bundled_rig", stop)
    monkeypatch.setattr(os, "replace", across)
    monkeypatch.setattr(os, "rename", across)
    monkeypatch.setattr(sys, "argv", ["v2m", "in.mp4", str(tmp_path / "out")])
    with pytest.raises(SystemExit):
        cli.main()
    assert (tmp_path / "out" / "preview.webm").read_bytes() == b"webm"

"""The model download, against a local folder instead of Hugging Face."""

import hashlib
import io

import pytest

import download_weights as dw


@pytest.fixture
def source(tmp_path, monkeypatch):
    src = tmp_path / "src"
    src.mkdir()
    (src / "model.json").write_bytes(b"good bytes")
    monkeypatch.setattr(dw, "FILES", {"model.json": (10, hashlib.sha256(b"good bytes").hexdigest())})
    return src


def test_a_file_is_downloaded_once(source, tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    assert dw.download("model.json", out, source.as_uri()) is True
    assert (out / "model.json").read_bytes() == b"good bytes"
    assert dw.download("model.json", out, source.as_uri()) is False


@pytest.mark.parametrize("served", [b"evil bytes", b"short", b"good bytes and more"])
def test_a_file_with_the_wrong_content_is_refused(source, tmp_path, served):
    (source / "model.json").write_bytes(served)
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(ValueError, match="does not match its checksum"):
        dw.download("model.json", out, source.as_uri())
    assert list(out.iterdir()) == []


def test_a_damaged_copy_is_replaced(source, tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    (out / "model.json").write_bytes(b"evil bytes")
    assert dw.download("model.json", out, source.as_uri()) is True
    assert (out / "model.json").read_bytes() == b"good bytes"


def test_a_download_stops_just_past_the_expected_size(source, tmp_path, monkeypatch):
    class Endless(io.BytesIO):
        sent = 0

        def read(self, n):
            Endless.sent += n
            assert Endless.sent < 1 << 24, "read far past the expected size"
            return b"x" * n

    monkeypatch.setattr(dw.urllib.request, "urlopen", lambda url, timeout: Endless())
    with pytest.raises(ValueError, match="does not match its checksum"):
        dw.download("model.json", tmp_path)
    assert Endless.sent == 11

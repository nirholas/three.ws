"""The gltfpack wrapper."""

import shutil
import subprocess

import pytest

import gltf_meshopt
from fixtures import textured_quad

MESHOPT = gltf_meshopt.MESHOPT_EXTENSION


def raw_glb(text: bytes) -> bytes:
    text += b" " * (-len(text) % 4)
    return (b"glTF" + (2).to_bytes(4, "little") + (20 + len(text)).to_bytes(4, "little")
            + len(text).to_bytes(4, "little") + b"JSON" + text)


def test_a_plain_file_passes_through():
    plain = textured_quad()
    assert gltf_meshopt.decode_if_meshopt(plain) == (plain, ".glb")


@pytest.mark.parametrize("text", [
    b'{"buffers":[{"uri":"../../etc/passwd"}]}',
    b'{"images":[{"uri":"file:///etc/passwd"}]}',
    b'{"buffers":[{"uri":"http://169.254.169.254/x"}]}',
])
def test_paths_are_refused_before_gltfpack_runs(monkeypatch, text):
    monkeypatch.setattr(gltf_meshopt.subprocess, "run", lambda *a, **k: pytest.fail("gltfpack ran"))
    with pytest.raises(ValueError, match="external"):
        gltf_meshopt.transcode_meshopt(raw_glb(text))


def test_a_repeated_key_cannot_hide_a_path():
    # Python keeps the last of two equal keys; gltfpack may read the first.
    text = b'{"buffers":[{"uri":"../../etc/passwd","uri":"data:,"}]}'
    assert b"passwd" not in gltf_meshopt.self_contained(raw_glb(text))


def test_a_missing_gltfpack_is_a_clear_error(monkeypatch):
    monkeypatch.setattr(gltf_meshopt, "GLTFPACK_BIN", "gltfpack-not-installed")
    with pytest.raises(ValueError, match="not installed"):
        gltf_meshopt.transcode_meshopt(textured_quad())


def test_gltfpack_gets_none_of_the_services_secrets(monkeypatch):
    seen = {}

    def run(command, **kwargs):
        seen.update(kwargs)
        return subprocess.CompletedProcess(command, 1, b"", b"")

    monkeypatch.setenv("HF_TOKEN", "hf_x")  # API_KEY is set in conftest.py
    monkeypatch.setattr(gltf_meshopt.subprocess, "run", run)
    with pytest.raises(ValueError, match="failed"):
        gltf_meshopt.transcode_meshopt(textured_quad())
    assert set(seen["env"]) == {"PATH"}


@pytest.mark.skipif(not shutil.which(gltf_meshopt.GLTFPACK_BIN), reason="needs gltfpack")
def test_a_compressed_file_is_decoded(tmp_path):
    (tmp_path / "in.glb").write_bytes(textured_quad())
    subprocess.run([gltf_meshopt.GLTFPACK_BIN, "-i", tmp_path / "in.glb", "-o", tmp_path / "out.glb", "-cc"], check=True)
    packed = (tmp_path / "out.glb").read_bytes()
    assert gltf_meshopt.uses_meshopt(gltf_meshopt.gltf_document(packed))
    decoded, suffix = gltf_meshopt.decode_if_meshopt(packed)
    assert suffix == ".glb" and not gltf_meshopt.uses_meshopt(gltf_meshopt.gltf_document(decoded))

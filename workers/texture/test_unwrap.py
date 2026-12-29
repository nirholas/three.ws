"""New UVs, made in a separate process."""

import subprocess
import time

import numpy as np
import pytest

pytest.importorskip("xatlas")

import unwrap
from inputs import InputError

QUAD = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], dtype=np.float64)
FACES = np.array([[0, 1, 2], [1, 3, 2]])


def test_a_quad_gets_uvs():
    vertex_map, faces, uv = unwrap.unwrap(QUAD, FACES)
    assert faces.shape == (2, 3) and len(vertex_map) == len(uv) == 4
    assert uv.min() >= 0 and uv.max() <= 1 and np.ptp(uv, axis=0).min() > 0.5


def test_an_endless_loop_is_stopped(monkeypatch):
    monkeypatch.setattr(unwrap, "TIMEOUT_S", 3.0)
    started = time.monotonic()
    with pytest.raises(InputError, match="too long"):
        unwrap.unwrap(QUAD * 1e30, FACES)  # xatlas never finishes this one
    assert time.monotonic() - started < 20


def test_a_crash_is_the_models_fault_and_a_python_error_is_not(monkeypatch):
    def ended(code):
        monkeypatch.setattr(unwrap.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, code, b"", b"why"))

    ended(-11)
    with pytest.raises(InputError, match="no UVs"):
        unwrap.unwrap(QUAD, FACES)
    ended(1)
    with pytest.raises(RuntimeError, match="why"):
        unwrap.unwrap(QUAD, FACES)


def test_the_process_gets_none_of_the_services_secrets(monkeypatch):
    seen = {}
    real = subprocess.run
    monkeypatch.setenv("HF_TOKEN", "hf_x")  # API_KEY is set in conftest.py
    monkeypatch.setattr(unwrap.subprocess, "run", lambda *a, **k: (seen.update(k), real(*a, **k))[1])
    unwrap.unwrap(QUAD, FACES)
    assert "PATH" in seen["env"] and not {"API_KEY", "HF_TOKEN"} & set(seen["env"])

"""The image installs requirements.txt with `uv pip install --torch-backend <backend>`, which
resolves torch only from that CUDA index. A lock re-resolved against plain PyPI (an automated
setuptools bump did this) pins a torch build that index does not carry, and the image stops
building. These tests keep the lock and the Dockerfile on the same CUDA build."""
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _backend() -> str:
    match = re.search(r"--torch-backend\s+(cu\d+)", (HERE / "Dockerfile").read_text())
    assert match, "the Dockerfile must pick a CUDA torch backend"
    return match.group(1)


def _pins() -> dict[str, str]:
    pins = {}
    for line in (HERE / "requirements.txt").read_text().splitlines():
        match = re.match(r"^([A-Za-z0-9_.-]+)==(\S+)", line)
        if match:
            pins[match.group(1).lower()] = match.group(2)
    return pins


def test_torch_and_torchvision_are_pinned_to_the_dockerfile_cuda_backend():
    backend = _backend()
    pins = _pins()
    for name in ("torch", "torchvision"):
        assert name in pins, f"{name} must be pinned"
        assert pins[name].endswith("+" + backend), f"{name}=={pins[name]} is not a +{backend} build"


def test_setuptools_stays_inside_the_range_the_pinned_torch_accepts():
    # torch 2.11+cu128 declares setuptools<82; a bump past it makes the lock unsatisfiable.
    pins = _pins()
    if pins["torch"].startswith("2.11."):
        major = int(pins["setuptools"].split(".")[0])
        assert major < 82, f"setuptools=={pins['setuptools']} is outside torch {pins['torch']}'s setuptools<82"


def test_cuda_runtime_libraries_match_the_backend_major_version():
    major = _backend()[2:4]
    stray = sorted(n for n in _pins() if re.match(r"nvidia-.*", n) and not n.endswith(f"-cu{major}"))
    assert stray == [], f"CUDA libraries outside cu{major}: {stray}"

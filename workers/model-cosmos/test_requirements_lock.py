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


def _version(pin: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.match(r"\d+(?:\.\d+)*", pin).group(0).split("."))


def test_setuptools_stays_inside_the_range_the_pinned_torch_accepts():
    # torch 2.11 declared setuptools<82, so a setuptools bump alone made the lock unsatisfiable.
    # torch 2.13 declares setuptools>=77.0.3 with no upper bound.
    pins = _pins()
    setuptools = _version(pins["setuptools"])
    if pins["torch"].startswith("2.11."):
        assert setuptools < (82,), f"setuptools=={pins['setuptools']} is outside torch {pins['torch']}'s setuptools<82"
    else:
        assert setuptools >= (77, 0, 3), f"setuptools=={pins['setuptools']} is below torch {pins['torch']}'s setuptools>=77.0.3"


# Patched floors for the advisories that hit this lock. Lowering a pin below one of these
# reopens a known vulnerability in the image.
PATCHED_FLOORS = {
    "torch": (2, 13, 0),  # GHSA-rrmf-rvhw-rf47: torch.jit.script memory corruption, <= 2.12.1
    "setuptools": (84, 1, 0),  # GHSA-h35f-9h28-mq5c (< 83.0.0) and GHSA-xmj3-9gf7-h52w (< 84.1.0)
    "filelock": (4, 3, 0),  # the filelock lock-handling advisories, < 4.3.0
}


def test_pins_are_at_or_above_the_patched_releases():
    pins = _pins()
    below = {
        name: pins[name]
        for name, floor in PATCHED_FLOORS.items()
        if _version(pins[name]) < floor
    }
    assert below == {}, f"pinned below the patched release: {below}"


def test_cuda_runtime_libraries_match_the_backend_major_version():
    major = _backend()[2:4]
    stray = sorted(n for n in _pins() if re.match(r"nvidia-.*", n) and not n.endswith(f"-cu{major}"))
    assert stray == [], f"CUDA libraries outside cu{major}: {stray}"

"""The build check must tell a machine without a GPU from a broken build."""

import sys

import pytest

import check_imports


@pytest.mark.parametrize("exc", [
    RuntimeError("0 active drivers ([]). There should only be one."),
    OSError("libcuda.so.1: cannot open shared object file: No such file or directory"),
    RuntimeError("Found no NVIDIA driver on your system."),
    RuntimeError("No CUDA GPUs are available"),
])
def test_a_missing_driver_is_accepted(exc):
    assert check_imports.is_missing_driver(exc)


@pytest.mark.parametrize("exc", [
    RuntimeError("2 active drivers ([cuda, hip]). There should only be one."),
    OSError("_C.cpython-310-x86_64-linux-gnu.so: cannot open shared object file"),
    ImportError("/usr/lib/_C.so: undefined symbol: _ZN2at4cuda9getStreamE"),
    RuntimeError("shape mismatch in sparse conv"),
])
def test_a_broken_build_is_not(exc):
    assert not check_imports.is_missing_driver(exc)


def test_a_source_folder_that_hides_the_compiled_package_is_found(tmp_path, monkeypatch):
    for name in ("cumesh", "o_voxel"):
        (tmp_path / name).mkdir()
        (tmp_path / name / "__init__.py").touch()
    (tmp_path / "cumesh" / "_C.cpython-310-x86_64-linux-gnu.so").touch()
    monkeypatch.setattr(sys, "path", [str(tmp_path), *sys.path])
    with pytest.raises(SystemExit, match="o_voxel is imported from .* no compiled extension"):
        check_imports.check_compiled()
    (tmp_path / "o_voxel" / "_C.so").touch()
    check_imports.check_compiled()

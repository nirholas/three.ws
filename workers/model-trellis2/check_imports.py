"""Check that TRELLIS.2 and its compiled extensions import. Runs in the image:

    docker run --rm --gpus all model-trellis2 python3 check_imports.py

The Docker build runs it too. A build machine has no GPU driver, so there an
import that stops only because of that counts as a pass.
"""

from __future__ import annotations

import glob
import importlib.util
import os
import re
import sys

# Libraries that the NVIDIA container runtime adds when a GPU is attached.
_DRIVER_LIBS = ("libcuda.so", "libnvidia", "libnvrtc")
# What Triton, which FlexGEMM imports, says on a machine without a GPU.
_NO_TRITON_DRIVER = re.compile(r"^0 active drivers \(.*\)\. There should only be one\.$")


def is_missing_driver(exc: BaseException) -> bool:
    """True when an import failed only because there is no GPU on this machine."""
    text = str(exc).strip()
    if "cannot open shared object file" in text:
        return any(lib in text for lib in _DRIVER_LIBS)
    lowered = text.lower()
    return bool(_NO_TRITON_DRIVER.match(text)) or any(
        words in lowered for words in ("no cuda gpus", "nvidia driver", "no gpu")
    )


def check_compiled() -> None:
    """The packages found first must be the installed ones, not source folders."""
    for name in ("cumesh", "o_voxel"):
        spec = importlib.util.find_spec(name)
        if spec is None:
            sys.exit(f"{name} is not installed")
        folder = os.path.dirname(spec.origin)
        if not glob.glob(os.path.join(folder, "_C*.so")):
            sys.exit(f"{name} is imported from {folder}, which has no compiled extension")


def main() -> None:
    check_compiled()
    try:
        import bake_raster

        bake_raster.install()
        import cumesh  # noqa: F401
        import flex_gemm  # noqa: F401
        from trellis2.pipelines import Trellis2ImageTo3DPipeline  # noqa: F401
    except ModuleNotFoundError:
        raise
    except Exception as exc:
        if not is_missing_driver(exc):
            raise
        print(f"no GPU here, so the imports were checked only up to: {type(exc).__name__}: {exc}")
        return
    print("all imports work")


if __name__ == "__main__":
    main()

"""Runs only inside the image: the patched AniGen imports without the packages
and code that patch_anigen.py removes."""

import importlib.util
import sys

import pytest

pytest.importorskip("torch", reason="torch is only in the image")
if importlib.util.find_spec("anigen") is None:
    pytest.skip("AniGen is only in the image", allow_module_level=True)


@pytest.fixture(autouse=True)
def driver():
    """Some CUDA packages cannot be imported on a machine without the NVIDIA
    driver, such as most build machines."""
    try:
        import anigen.pipelines  # noqa: F401
    except (ImportError, OSError, RuntimeError) as exc:
        text = str(exc).lower()
        if any(name in text for name in ("libcuda.so", "libnvidia", "nvidia driver", "no cuda gpus")):
            pytest.skip(f"no NVIDIA driver here: {exc}")
        raise


def test_anigen_imports_without_the_restricted_parts():
    import anigen.renderers.mesh_renderer  # noqa: F401
    import anigen.utils.postprocessing_utils as post
    from anigen.pipelines import AnigenImageTo3DPipeline  # noqa: F401
    from anigen.renderers import GaussianRenderer

    for name in ("nvdiffrast", "pymeshfix", "igraph"):
        assert name not in sys.modules and importlib.util.find_spec(name) is None
    with pytest.raises(RuntimeError):
        GaussianRenderer()
    with pytest.raises(RuntimeError):
        post.dr.rasterize


def test_attributes_move_to_a_simplified_mesh():
    """Every job needs this step. It fails without the rtree package."""
    import numpy as np
    import trimesh
    from anigen.utils.postprocessing_utils import barycentric_transfer_attributes

    mesh = trimesh.creation.icosphere(subdivisions=2)
    out = barycentric_transfer_attributes(mesh, mesh.vertices, mesh.vertices[::4])
    np.testing.assert_allclose(out, mesh.vertices[::4], atol=1e-5)

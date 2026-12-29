"""Patch an AniGen checkout: drop code that bars commercial use, and keep the
colours of the model.

    python patch_anigen.py ANIGEN_CHECKOUT

AniGen itself is MIT, but it loads parts that are not:

  nvdiffrast    "Nvidia Source Code License (1-Way Commercial)", section 3.3:
                non-commercial use only. Two modules import it at the top. Only
                texture baking and hole filling call it, and pipeline.py turns
                both off.
  DSINE         Imperial College licence, clause 2(b): non-commercial use only.
                Replaced by normal_estimator.py.
  Inria's Gaussian Splatting code
                Two files under anigen/ carry its header: non-commercial,
                research and evaluation use. Mesh output never calls them, but
                other modules import them. Replaced by stubs.
  pymeshfix (AGPL) and igraph (GPL)
                Used only by the hole filling that is turned off.

It also fixes a fault: AniGen simplifies the mesh before export but leaves the
vertex colours at the old vertex count. The exporter then drops them, and
without a baked texture the model comes out plain white.

Every edit first checks for the exact text it expects, so an AniGen version
that has changed stops the build instead of passing unpatched.
"""

from __future__ import annotations

import ast
import sys
import warnings
from pathlib import Path

# In postprocessing_utils.py: each import to remove, the name it binds, and the
# only top-level functions that may use that name.
REMOVED_IMPORTS = {
    "import nvdiffrast.torch as dr\n": ("dr", {"bake_vertex_colors_to_texture", "bake_texture"}),
    "from pymeshfix import _meshfix\n": ("_meshfix", {"_fill_holes"}),
    "import igraph\n": ("igraph", {"_fill_holes"}),
}
REMOVED_MODULES = ("nvdiffrast", "pymeshfix", "igraph")

SENTINEL = (
    "class _NotInstalled:\n"
    "    def __getattr__(self, name):\n"
    "        raise RuntimeError(\n"
    "            'removed by patch_anigen.py because of its licence; '\n"
    "            'run the pipeline with texture_size=0 and fill_holes=False'\n"
    "        )\n"
    "\n"
    "\n"
    "dr = _meshfix = igraph = _NotInstalled()\n"
)

NVDIFFRAST_IMPORT = "import nvdiffrast.torch as dr\n"
MESH_RENDERER_INIT = "    def __init__(self, rendering_options={}, device='cuda'):\n"

DSINE_LOAD_LINE = "        dsine_model = load_dsine(device)\n"
NORMAL_ESTIMATOR_LOAD = (
    "        from normal_estimator import load_normal_estimator\n"
    "        dsine_model = load_normal_estimator(device)\n"
)

SKIN_TRANSFER = (
    "            skin_weights = barycentric_transfer_attributes(orig_mesh, skin_weights, new_vertices)\n"
)
COLOR_TRANSFER = (
    "            if vertex_colors is not None:\n"
    "                vertex_colors = barycentric_transfer_attributes(orig_mesh, vertex_colors, new_vertices)\n"
)

INRIA_MARKER = "This software is free for non-commercial, research and evaluation use"
GAUSSIAN_STUBS = {
    "renderers/gaussian_render.py": (
        "# Stub written by patch_anigen.py. The original's licence bars commercial use.\n"
        "class GaussianRenderer:\n"
        "    def __init__(self, *args, **kwargs):\n"
        "        raise RuntimeError('Gaussian rendering was removed by patch_anigen.py')\n"
    ),
    "representations/gaussian/general_utils.py": (
        "# Stub written by patch_anigen.py. The original's licence bars commercial use.\n"
        "def _removed(*args, **kwargs):\n"
        "    raise RuntimeError('Gaussian output was removed by patch_anigen.py')\n"
        "\n"
        "\n"
        "inverse_sigmoid = strip_symmetric = build_scaling_rotation = _removed\n"
    ),
}


def _replace_once(path: Path, old: str, new: str) -> None:
    text = path.read_text()
    count = text.count(old)
    if count != 1:
        raise AssertionError(f"{path}: expected {old.strip()!r} once, found it {count} times; AniGen has changed")
    path.write_text(text.replace(old, new))


def _parse(path: Path) -> ast.Module:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", SyntaxWarning)  # "\m" in upstream docstrings
        return ast.parse(path.read_text(), str(path))


def _imported_modules(tree: ast.AST) -> set[str]:
    found = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and not node.level:
            found.add((node.module or "").split(".")[0])
    return found


def _top_level_users(tree: ast.Module, name: str) -> set[str]:
    return {
        getattr(node, "name", type(node).__name__)
        for node in tree.body
        if any(isinstance(n, ast.Name) and n.id == name for n in ast.walk(node))
    }


def patch_postprocessing_utils(path: Path) -> None:
    """Replace the three imports with an object that raises when it is used."""
    text = path.read_text()
    for line in REMOVED_IMPORTS:
        if f"\n{line}" not in text:
            raise AssertionError(f"{path}: {line.strip()!r} not found; AniGen has changed")
        text = text.replace(f"\n{line}", "\n", 1)
    tree = ast.parse(text)
    left = _imported_modules(tree) & set(REMOVED_MODULES)
    if left:
        raise AssertionError(f"{path}: still imports {sorted(left)}; AniGen has changed")
    for name, allowed in REMOVED_IMPORTS.values():
        unexpected = _top_level_users(tree, name) - allowed
        if unexpected:
            raise AssertionError(f"{path}: {name} is now used in {sorted(unexpected)}; check whether inference needs it")
    last_import = max(n.end_lineno for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom)))
    lines = text.splitlines(keepends=True)
    path.write_text("".join(lines[:last_import]) + "\n\n" + SENTINEL + "".join(lines[last_import:]))


def patch_mesh_renderer(path: Path) -> None:
    """Move the nvdiffrast import into MeshRenderer.__init__, which this worker
    never calls, so that importing the module works without it."""
    _replace_once(path, NVDIFFRAST_IMPORT, "")
    _replace_once(path, MESH_RENDERER_INIT, MESH_RENDERER_INIT + "        " + NVDIFFRAST_IMPORT)


def patch_pipeline(path: Path) -> None:
    """Swap the DSINE load for ours, and move the vertex colours to the
    simplified mesh the way AniGen already moves the skin weights."""
    _replace_once(path, DSINE_LOAD_LINE, NORMAL_ESTIMATOR_LOAD)
    _replace_once(path, SKIN_TRANSFER, SKIN_TRANSFER + COLOR_TRANSFER)


def replace_gaussian_code(package: Path) -> None:
    for name, stub in GAUSSIAN_STUBS.items():
        path = package / name
        if INRIA_MARKER not in path.read_text():
            raise AssertionError(f"{path}: Inria licence header not found; AniGen has changed")
        path.write_text(stub)


def verify(package: Path) -> None:
    """Fail if a restricted part is left: a load_dsine call anywhere, or a
    source file whose text limits it to non-commercial use."""
    problems = []
    for path in sorted(package.rglob("*.py")):
        name = path.relative_to(package)
        if "non-commercial" in path.read_text().lower():
            problems.append(f"{name}: non-commercial licence text")
        for node in ast.walk(_parse(path)):
            if isinstance(node, ast.Call):
                called = getattr(node.func, "id", getattr(node.func, "attr", None))
                if called == "load_dsine":
                    problems.append(f"{name}:{node.lineno}: calls load_dsine")
    if problems:
        raise AssertionError("restricted code is left in AniGen: " + "; ".join(problems))


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python patch_anigen.py ANIGEN_CHECKOUT", file=sys.stderr)
        return 2
    package = Path(argv[0]) / "anigen"
    patch_postprocessing_utils(package / "utils" / "postprocessing_utils.py")
    patch_mesh_renderer(package / "renderers" / "mesh_renderer.py")
    patch_pipeline(package / "pipelines" / "anigen_image_to_3d.py")
    replace_gaussian_code(package)
    verify(package)
    print(f"patched {package}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

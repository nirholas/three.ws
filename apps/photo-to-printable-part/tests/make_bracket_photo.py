"""Render tests/fixtures/bracket/photo-1.jpg from truth.py. Run once; the JPEG is committed."""

from pathlib import Path
from tempfile import TemporaryDirectory

from photo_to_part.render import Camera, load_mesh, photo_like
from photo_to_part.sandbox import run_program

HERE = Path(__file__).parent / "fixtures" / "bracket"

with TemporaryDirectory() as tmp:
    result = run_program((HERE / "truth.py").read_text(), Path(tmp), outputs=("stl",))
    assert result.ok, result.error
    mesh = load_mesh(Path(tmp) / "part.stl")
    photo_like(mesh, Camera(35, 30, perspective=True), 768, color=(210, 120, 60)).save(
        HERE / "photo-1.jpg", quality=88
    )

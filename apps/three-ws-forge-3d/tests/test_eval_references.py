"""eval/run_eval.py --references: a change after the Imagine step is re-tested without paying for images again."""

import json
import sys

import pytest

from forge_bot.render.turntable import Renderer
from tests.conftest import reference_jpeg

pytestmark = pytest.mark.render


@pytest.mark.parametrize(("saved", "paid_images"), [(True, 0), (False, 1)])
def test_saved_references_are_not_paid_for_again(world, tmp_path, monkeypatch, saved, paid_images):
    from eval import run_eval

    monkeypatch.setattr(run_eval, "HERE", tmp_path)
    monkeypatch.setattr(run_eval, "Renderer", lambda: Renderer(width=180, height=320, fps=8, seconds=1.0, workers=1))
    monkeypatch.setattr(run_eval, "strip", lambda video, out: None)  # tiles 144 frames; this clip has 8
    monkeypatch.setenv("XAI_API_KEY", "test-xai-key")
    monkeypatch.setenv("XAI_API_BASE", world.xai_sim.url)
    (tmp_path / "subjects").mkdir()
    subject = {"id": "mug", "category": "object", "license": "CC0", "page": "https://example.org"}
    (tmp_path / "subjects" / "MANIFEST.json").write_text(json.dumps([subject]))
    (tmp_path / "subjects" / "mug.jpg").write_bytes(reference_jpeg())
    (tmp_path / "out" / "old").mkdir(parents=True)
    if saved:
        (tmp_path / "out" / "old" / "mug-clay-ref.jpg").write_bytes(reference_jpeg())
    monkeypatch.setattr(sys, "argv", ["run_eval.py", "--mode", "live", "--styles", "clay", "--references", "old",
                                      "--out", "new", "--budget", "1", "--backend-url", world.fake3d.url])
    run_eval.main()
    row = json.loads((tmp_path / "out" / "new" / "results.json").read_text())["results"][0]
    assert not row.get("error"), row
    assert world.xai_sim.count("/v1/images/edits") == paid_images
    assert bool(row.get("reused_reference")) is saved
    assert (row["cost_usd"] < 0.01) is saved
    assert (tmp_path / "out" / "new" / "mug-clay-ref.jpg").exists()

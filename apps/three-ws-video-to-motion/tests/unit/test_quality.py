"""The ``quality`` option of create_motion_from_video picks the pose model (service.jobs.model_for)."""

from v2m.service.config import Settings
from v2m.service.jobs import model_for


def test_fast_uses_the_full_model():
    assert model_for("fast", "heavy") == "full"


def test_best_and_missing_use_the_server_default():
    assert model_for("best", "heavy") == "heavy"
    assert model_for(None, "heavy") == "heavy"  # jobs queued before quality existed
    assert model_for("best", "lite") == "lite"  # an operator's V2M_MODEL still wins for best


def test_the_default_server_model_is_heavy(monkeypatch, tmp_path):
    monkeypatch.delenv("V2M_MODEL", raising=False)
    monkeypatch.setenv("V2M_DATA", str(tmp_path))
    monkeypatch.setenv("V2M_SECRET", "x" * 64)
    assert Settings.from_env().model == "heavy"

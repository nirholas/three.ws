"""The Grok Imagine clip script's spending cap (scripts/imagine_clips.py).

Regression: on 2026-12-19 the script planned with $0.02 a second, started all four clips at once, and the API
charged $0.03 a second, so a $0.64 cap was passed by $0.32 before any cost was known.
"""

import importlib.util
from pathlib import Path

_PATH = Path(__file__).resolve().parents[2] / "scripts" / "imagine_clips.py"
_spec = importlib.util.spec_from_file_location("imagine_clips", _PATH)
assert _spec and _spec.loader
ic = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ic)


def test_planning_price_is_the_charged_720p_price():
    # $0.24 reported for an 8 s 720p lite clip
    assert ic.PRICE_PER_SECOND_USD * 8 >= 0.24


def test_the_four_clip_run_does_not_fit_the_old_cap():
    rate = ic.rate_per_second([])
    assert not ic.may_start(0.48, 8, rate, 0.64)  # the third clip would already pass $0.64
    assert ic.may_start(0.24, 8, rate, 0.64)


def test_rate_follows_the_highest_reported_price():
    clips = [{"cost_usd": 0.40, "duration_s": 8}, {"cost_usd": 0.24, "duration_s": 8}, {"duration_s": 8}]
    assert ic.rate_per_second(clips) == 0.05
    assert not ic.may_start(0.64, 8, ic.rate_per_second(clips), 1.0)


def test_exact_cap_is_allowed():
    assert ic.may_start(0.72, 8, 0.03, 0.96)
    assert not ic.may_start(0.72, 8, 0.03, 0.95)

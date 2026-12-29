import pytest

from request_policy import (
    IMAGE_MODE,
    SCRIBBLE_MODE,
    PromptRequired,
    pipeline_settings,
    resolve_mode,
    resolve_prompt,
    should_decimate,
)


@pytest.mark.parametrize("raw", [None, "", "photo", 7, "image"])
def test_anything_unknown_is_image_mode(raw):
    assert resolve_mode(raw) == IMAGE_MODE


@pytest.mark.parametrize("raw", ["scribble", "  Scribble "])
def test_scribble_mode(raw):
    assert resolve_mode(raw) == SCRIBBLE_MODE


@pytest.mark.parametrize("raw", [None, "", "   ", 0])
def test_scribble_needs_a_prompt(raw):
    with pytest.raises(PromptRequired):
        resolve_prompt(SCRIBBLE_MODE, raw)


def test_prompt_is_trimmed_and_dropped_in_image_mode():
    assert resolve_prompt(SCRIBBLE_MODE, "  a brass owl ") == "a brass owl"
    assert resolve_prompt(IMAGE_MODE, "a brass owl") == ""


def test_settings_match_the_upstream_scripts():
    assert pipeline_settings(IMAGE_MODE) == {
        "num_inference_steps": 50,
        "guidance_scale": 7.0,
        "use_flash_decoder": False,
    }
    assert pipeline_settings(SCRIBBLE_MODE, prompt="owl", scribble_confidence=0.9) == {
        "prompt": "owl",
        "num_inference_steps": 16,
        "guidance_scale": 0.0,
        "attention_kwargs": {"cross_attention_scale": 1.0, "cross_attention_2_scale": 0.9},
        "use_flash_decoder": False,
        "dense_octree_depth": 8,
        "hierarchical_octree_depth": 8,
    }


def test_decimation_only_when_asked_and_over_budget():
    assert should_decimate(500_000, 100_000)
    assert not should_decimate(50_000, 100_000)
    assert not should_decimate(50_000, 50_000)
    assert not should_decimate(500_000, None)

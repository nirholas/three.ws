"""The rules that turn a request into TRELLIS.2 settings."""

import pytest

from request_policy import (
    HOST_RAM_KILLED_AT_GIB,
    PIPELINE_TYPES,
    RESOLUTION_PRESETS,
    RESOLUTIONS,
    SAMPLER_DEFAULTS,
    SAMPLER_LIMITS,
    bake_params,
    clamp_to_ceiling,
    host_memory_ceiling,
    resolve_resolution,
    sampler_params,
    served_ceiling,
    step_down,
)

GIB = 1024 ** 3


@pytest.mark.parametrize("wanted,expected", [
    (512, 512), (1024, 1024), (1536, 1536), (2048, 1536), (700, 512), (900, 1024), (1, 512), (-5, 512),
])
def test_a_resolution_goes_to_the_nearest_supported_size(wanted, expected):
    assert resolve_resolution(wanted) == expected


@pytest.mark.parametrize("tier,expected", [
    ("draft", 512), ("standard", 1024), ("high", 1024), ("max", 1536), (" MAX ", 1536),
    ("nonsense", 1024), ("", 1024), (None, 1024),
])
def test_a_tier_maps_to_a_resolution(tier, expected):
    assert resolve_resolution(None, tier) == expected


def test_a_resolution_wins_over_a_tier():
    assert resolve_resolution(512, "max") == 512


def test_every_resolution_has_a_pipeline_type_and_a_preset():
    assert set(PIPELINE_TYPES) == set(RESOLUTION_PRESETS) == set(RESOLUTIONS)


def test_the_ceiling_caps_the_request():
    assert clamp_to_ceiling(1536, 1024) == 1024
    assert clamp_to_ceiling(512, 1024) == 512
    assert clamp_to_ceiling(1536, None) == 1536
    assert clamp_to_ceiling(1536, 100) == 512


def test_step_down_ends_at_the_smallest_size():
    assert (step_down(1536), step_down(1024), step_down(512)) == (1024, 512, None)


def test_bake_params_default_to_the_preset():
    assert bake_params(1024) == {"texture_size": 4096, "decimation_target": 1_000_000}


@pytest.mark.parametrize("sent,used", [(3072, 2048), (4096, 4096), (10**9, 4096), (10, 512), (0, 512), (-1, 512)])
def test_texture_size_is_a_power_of_two_within_limits(sent, used):
    assert bake_params(1024, texture_size=sent)["texture_size"] == used


@pytest.mark.parametrize("sent,used", [(10, 50_000), (10**9, 2_000_000), (70_000, 70_000)])
def test_the_face_budget_is_bounded(sent, used):
    assert bake_params(1024, decimation_target=sent)["decimation_target"] == used


# ── sampler ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("raw", [None, {}, "garbage", {"shape_slat": "x"}, {"other_stage": {"steps": 5}}])
def test_nothing_usable_means_no_overrides(raw):
    assert sampler_params(raw) == {}


def test_overrides_are_kept_per_stage():
    out = sampler_params({"shape_slat": {"steps": 20, "guidance_strength": 9}, "tex_slat": {"steps": "8", "rescale_t": 3}})
    assert out == {"shape_slat": {"steps": 20, "guidance_strength": 9.0}, "tex_slat": {"steps": 8}}
    assert isinstance(out["shape_slat"]["steps"], int)


def test_overrides_are_kept_within_limits():
    low, high = zip(*SAMPLER_LIMITS.values())
    out = sampler_params({"sparse_structure": {"steps": 10_000, "guidance_strength": -3},
                          "shape_slat": {"steps": 0, "guidance_strength": 999}})
    assert out == {"sparse_structure": {"steps": high[0], "guidance_strength": low[1]},
                   "shape_slat": {"steps": low[0], "guidance_strength": high[1]}}


@pytest.mark.parametrize("value", ["many", True, None, [], float("nan"), float("inf"), float("-inf"), 10**400])
def test_values_that_are_not_finite_numbers_are_dropped(value):
    assert sampler_params({"tex_slat": {"steps": value, "guidance_strength": value}}) == {}


def test_defaults_are_within_the_limits():
    assert sampler_params(SAMPLER_DEFAULTS) == SAMPLER_DEFAULTS


# ── host memory ──────────────────────────────────────────────────────────────


def test_a_host_at_a_known_kill_limit_is_capped():
    assert host_memory_ceiling(32 * GIB) == 512
    assert host_memory_ceiling(16 * GIB) == 512
    assert 512 not in HOST_RAM_KILLED_AT_GIB


@pytest.mark.parametrize("limit", [48 * GIB, None, 0])
def test_a_larger_or_unknown_limit_is_not_capped(limit):
    assert host_memory_ceiling(limit) is None


def test_the_tighter_ceiling_wins():
    assert served_ceiling(1536, 32 * GIB) == 512
    assert served_ceiling(1024, 80 * GIB) == 1024
    assert served_ceiling(1536, None) == 1536
    assert served_ceiling(None, None) is None

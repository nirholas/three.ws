"""The pipeline.json rewrite keeps every model local and RMBG-2.0 out."""

import json
import logging

import pytest

import pipeline_config

# microsoft/TRELLIS.2-4B's pipeline.json, cut down to what the rewrite touches
# and one block that must pass through unchanged.
UPSTREAM = {
    "name": "Trellis2ImageTo3DPipeline",
    "args": {
        "models": {
            "sparse_structure_decoder": "microsoft/TRELLIS-image-large/ckpts/ss_dec_conv3d_16l8_fp16",
            "sparse_structure_flow_model": "ckpts/ss_flow_img_dit_1_3B_64_bf16",
            "shape_slat_decoder": "ckpts/shape_dec_next_dc_f16c32_fp16",
            "shape_slat_flow_model_512": "ckpts/slat_flow_img2shape_dit_1_3B_512_bf16",
            "shape_slat_flow_model_1024": "ckpts/slat_flow_img2shape_dit_1_3B_1024_bf16",
            "tex_slat_decoder": "ckpts/tex_dec_next_dc_f16c32_fp16",
            "tex_slat_flow_model_512": "ckpts/slat_flow_imgshape2tex_dit_1_3B_512_bf16",
            "tex_slat_flow_model_1024": "ckpts/slat_flow_imgshape2tex_dit_1_3B_1024_bf16",
        },
        "shape_slat_sampler": {"name": "FlowEulerGuidanceIntervalSampler", "params": {"steps": 12}},
        "image_cond_model": {
            "name": "DinoV3FeatureExtractor",
            "args": {"model_name": "facebook/dinov3-vitl16-pretrain-lvd1689m"},
        },
        "rembg_model": {"name": "BiRefNet", "args": {"model_name": "briaai/RMBG-2.0"}},
        "default_pipeline_type": "1024_cascade",
    },
}


def fill_weights(root):
    """A weights folder with every required file, all but one of them empty."""
    for rel in pipeline_config.REQUIRED_PATHS:
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
    (root / "pipeline.json").write_text(json.dumps(UPSTREAM))


def test_the_non_commercial_background_model_is_replaced():
    out = pipeline_config.localize(UPSTREAM, "/w")
    assert "RMBG" not in json.dumps(out)
    assert out["args"]["rembg_model"] == {"name": "BiRefNet", "args": {"model_name": "/w/birefnet"}}


def test_no_model_name_points_at_the_hub():
    out = pipeline_config.localize(UPSTREAM, "/w")
    assert out["args"]["image_cond_model"]["args"]["model_name"] == "/w/dinov3"
    assert out["args"]["models"]["sparse_structure_decoder"] == "ss_dec/ckpts/ss_dec_conv3d_16l8_fp16"
    assert "facebook/" not in json.dumps(out) and "microsoft/" not in json.dumps(out)


def test_other_fields_pass_through_and_the_input_is_not_changed():
    before = json.dumps(UPSTREAM)
    out = pipeline_config.localize(UPSTREAM, "/w")
    assert json.dumps(UPSTREAM) == before
    assert out["args"]["shape_slat_sampler"] == UPSTREAM["args"]["shape_slat_sampler"]
    assert out["args"]["default_pipeline_type"] == "1024_cascade"


def test_every_model_in_the_config_is_checked_with_its_config_file():
    models = pipeline_config.localize(UPSTREAM, "/w")["args"]["models"].values()
    assert set(models) == set(pipeline_config.CHECKPOINTS)
    for name in models:
        assert {f"{name}.json", f"{name}.safetensors"} <= set(pipeline_config.REQUIRED_PATHS)


def test_missing_weights_names_every_absent_file(tmp_path):
    assert pipeline_config.missing_weights(tmp_path) == list(pipeline_config.REQUIRED_PATHS)
    fill_weights(tmp_path)
    assert pipeline_config.missing_weights(tmp_path) == []
    (tmp_path / "ckpts/tex_dec_next_dc_f16c32_fp16.json").unlink()
    assert pipeline_config.missing_weights(tmp_path) == ["ckpts/tex_dec_next_dc_f16c32_fp16.json"]


def test_the_config_folder_links_to_read_only_weights(tmp_path):
    root, out = tmp_path / "weights", tmp_path / "config"
    out.mkdir()
    fill_weights(root)
    root.chmod(0o555)
    try:
        pipeline_config.write_config_dir(root, out)
    finally:
        root.chmod(0o755)
    config = json.loads((out / "pipeline.json").read_text())
    assert config["args"]["rembg_model"]["args"]["model_name"] == str(root / "birefnet")
    for name in config["args"]["models"].values():
        assert (out / f"{name}.safetensors").is_file()
    assert json.loads((root / "pipeline.json").read_text()) == UPSTREAM


def test_the_loader_passes_local_names_and_refuses_hub_names(caplog):
    load = pipeline_config.local_only_loader(lambda path: f"loaded {path}", "/cfg")
    assert load("/cfg/ckpts/m") == "loaded /cfg/ckpts/m"
    with pytest.raises(pipeline_config.HubFallbackRefused, match="ckpts/m"):
        load("ckpts/m")


def test_the_loader_logs_the_first_error(caplog):
    def broken(path):
        raise ImportError("No module named 'flex_gemm'")

    with caplog.at_level(logging.ERROR, logger="trellis2"):
        with pytest.raises(ImportError):
            pipeline_config.local_only_loader(broken, "/cfg")("/cfg/ckpts/m")
    assert "flex_gemm" in caplog.text and "ckpts/m" in caplog.text

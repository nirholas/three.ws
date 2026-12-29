"""patch_dinov3.py must rewrite exactly the lines transformers 5 broke, or stop."""

import pytest

import patch_dinov3

UPSTREAM = """\
    def extract_features(self, image):
        hidden_states = self.model.embeddings(image, bool_masked_pos=None)
        position_embeddings = self.model.rope_embeddings(image)

        for i, layer_module in enumerate(self.model.layer):
            hidden_states = layer_module(
"""


def write(tmp_path, text):
    path = tmp_path / patch_dinov3.TARGET
    path.parent.mkdir(parents=True)
    path.write_text(text, encoding="utf-8")
    return path


def test_rewrites_both_names(tmp_path):
    path = write(tmp_path, UPSTREAM)
    patch_dinov3.main(tmp_path)
    text = path.read_text(encoding="utf-8")
    assert "position_embeddings = self.model.rotary_emb(image)\n" in text
    assert "in enumerate(self.model.model.layer):\n" in text
    assert "rope_embeddings" not in text


@pytest.mark.parametrize("text", [
    UPSTREAM.replace("rope_embeddings", "renamed"),
    UPSTREAM.replace("self.model.layer", "self.model.blocks"),
    UPSTREAM + UPSTREAM,
])
def test_stops_when_upstream_changed(tmp_path, text):
    path = write(tmp_path, text)
    with pytest.raises(SystemExit, match="expected exactly one match"):
        patch_dinov3.main(tmp_path)
    assert path.read_text(encoding="utf-8") == text


def test_patched_names_exist_in_the_installed_transformers():
    """The point of the patch: these are the attributes transformers really has."""
    pytest.importorskip("torch")
    transformers = pytest.importorskip("transformers")
    model = transformers.DINOv3ViTModel(transformers.DINOv3ViTConfig(
        hidden_size=32, intermediate_size=32, num_hidden_layers=2, num_attention_heads=2,
        image_size=32, patch_size=16))
    assert len(model.model.layer) == 2
    assert callable(model.rotary_emb)

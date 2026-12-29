import pytest

import patch_layernorm


def tree(tmp_path):
    for rel, old, _new in patch_layernorm.PATCHES:
        path = tmp_path / rel
        path.parent.mkdir(parents=True)
        path.write_text(f"import torch\n{old}x = 1\n")
    return tmp_path


def contents(root):
    return [(root / rel).read_text() for rel, _old, _new in patch_layernorm.PATCHES]


def test_imports_are_replaced_once(tmp_path):
    root = tree(tmp_path)
    patch_layernorm.main(root)
    for text in contents(root):
        assert "\nfrom torch.nn import LayerNorm\n" in text and "x = 1" in text
    with pytest.raises(SystemExit):
        patch_layernorm.main(root)


def test_a_changed_source_stops_the_build_and_changes_nothing(tmp_path):
    root = tree(tmp_path)
    (root / patch_layernorm.PATCHES[1][0]).write_text("import torch\n")
    before = contents(root)
    with pytest.raises(SystemExit, match="found 0"):
        patch_layernorm.main(root)
    assert contents(root) == before

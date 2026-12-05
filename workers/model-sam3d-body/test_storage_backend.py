import uuid

import pytest

from storage_backend import LocalStorage, artifact_name, validate_artifact_name


def test_artifact_names_are_canonical_and_bounded():
    rid = str(uuid.uuid4())
    assert artifact_name(rid, 3) == f"{rid}-p3.glb"
    with pytest.raises(ValueError):
        artifact_name(rid.upper(), 0)
    with pytest.raises(ValueError):
        artifact_name("../../etc/passwd", 0)


@pytest.mark.parametrize("name", ["../x.glb", "a.glb", "/etc/passwd", f"{uuid.uuid4()}.glb", f"{uuid.uuid4()}-p1.glb/../../x"])
def test_names_outside_the_pattern_are_refused(name):
    with pytest.raises(ValueError):
        validate_artifact_name(name)


def test_local_round_trip_and_miss(tmp_path):
    store = LocalStorage(tmp_path)
    name = artifact_name(str(uuid.uuid4()), 0)
    assert store.get(name) is None
    assert store.put(name, b"glTFdata") is None
    assert store.get(name) == b"glTFdata"
    assert not list((tmp_path / "results").glob("*.tmp"))

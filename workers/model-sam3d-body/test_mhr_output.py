"""Parameter-schema tests: field shapes against MHR's documented dimensions.

PersonResult here is built from zeros of the documented shapes to exercise the
validator and the GLB writer. These are inputs to our code, not outputs claimed
from the model."""

import dataclasses
import io
import json

import numpy as np
import pytest

import mhr_output as m


def make_person(**override):
    # A planar fan that references every vertex, so faces index the full array.
    verts = np.zeros((m.VERTEX_COUNT, 3), dtype=np.float32)
    verts[:, 0] = np.linspace(-0.5, 0.5, m.VERTEX_COUNT)
    verts[:, 1] = np.linspace(-0.9, 0.9, m.VERTEX_COUNT)
    idx = np.arange(m.FACE_COUNT * 3) % m.VERTEX_COUNT
    faces = idx.reshape(m.FACE_COUNT, 3).astype(np.int64)
    base = dict(
        bbox=(10.0, 20.0, 300.0, 700.0), detection_score=0.97, focal_length=1500.0,
        cam_t=np.array([0.0, 0.1, 4.0]),
        shape=np.zeros(m.SHAPE_DIM), scale=np.zeros(m.SCALE_DIM), body_pose=np.zeros(m.BODY_POSE_DIM),
        hand_pose=np.zeros(m.HAND_POSE_DIM), expression=np.zeros(m.EXPRESSION_DIM), global_rot=np.zeros(3),
        keypoints_2d=np.zeros((m.KEYPOINT_COUNT, 2)), keypoints_3d=np.zeros((m.KEYPOINT_COUNT, 3)),
        vertices=verts, faces=faces,
    )
    base.update(override)
    return m.PersonResult(**base)


def test_documented_dimensions_are_the_upstream_ones():
    assert m.PARAMETER_DIMS == {"shape": 45, "scale": 28, "body_pose": 130, "hand_pose": 108, "expression": 72, "global_rot": 3}
    assert (m.KEYPOINT_COUNT, m.VERTEX_COUNT, m.FACE_COUNT) == (70, 18439, 36874)


def test_a_well_formed_person_validates():
    m.validate_person(make_person())


@pytest.mark.parametrize("field", ["shape", "scale", "body_pose", "hand_pose", "expression", "global_rot"])
def test_wrong_parameter_width_is_rejected(field):
    wrong = np.zeros(m.PARAMETER_DIMS[field] + 1)
    with pytest.raises(m.InvalidModelOutput, match=field):
        m.validate_person(make_person(**{field: wrong}))


def test_non_finite_and_bad_geometry_are_rejected():
    bad = np.zeros(m.SHAPE_DIM)
    bad[3] = np.nan
    with pytest.raises(m.InvalidModelOutput, match="non-finite"):
        m.validate_person(make_person(shape=bad))
    with pytest.raises(m.InvalidModelOutput, match="vertices"):
        m.validate_person(make_person(vertices=np.zeros((10, 3), dtype=np.float32)))
    faces = make_person().faces.copy()
    faces[0, 0] = m.VERTEX_COUNT
    with pytest.raises(m.InvalidModelOutput, match="outside"):
        m.validate_person(make_person(faces=faces))
    with pytest.raises(m.InvalidModelOutput, match="focal_length"):
        m.validate_person(make_person(focal_length=0.0))


def test_json_matches_the_documented_shapes_and_is_serializable():
    out = m.person_to_json(make_person(), 0, include_keypoints_3d=True)
    for field, dim in {"shape": 45, "scale": 28, "body_pose": 130, "hand_pose": 108, "expression": 72, "global_rot": 3}.items():
        assert len(out[field]) == dim
    assert len(out["keypoints_2d"]) == 70 and all(len(p) == 2 for p in out["keypoints_2d"])
    assert len(out["keypoints_3d"]) == 70 and len(out["cam_t"]) == 3 and len(out["bbox"]) == 4
    assert (out["vertex_count"], out["face_count"]) == (18439, 36874)
    json.dumps(out)
    assert "keypoints_3d" not in m.person_to_json(make_person(), 0, include_keypoints_3d=False)


def test_glb_is_one_named_mesh_in_y_up_meters():
    import trimesh

    person = make_person()
    glb = m.mesh_to_glb(person.vertices, person.faces, "mhr_person_0")
    assert glb[:4] == b"glTF"
    scene = trimesh.load(io.BytesIO(glb), file_type="glb")
    assert list(scene.graph.nodes_geometry) == ["mhr_person_0"]
    mesh = next(iter(scene.geometry.values()))
    assert mesh.vertices.shape == (m.VERTEX_COUNT, 3) and mesh.faces.shape == (m.FACE_COUNT, 3)
    # Model axes are y down, z forward; the GLB is MHR native (y up): y is negated.
    assert mesh.vertices[:, 1].min() == pytest.approx(-person.vertices[:, 1].max(), abs=1e-4)


def test_dataclass_has_no_smpl_fields():
    names = {f.name for f in dataclasses.fields(m.PersonResult)}
    assert not any("smpl" in n for n in names)

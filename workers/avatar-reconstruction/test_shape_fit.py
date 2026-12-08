"""
shape_fit: the identity shape phase of an MHR reconstruction.

Run: python3 -m pytest -q test_shape_fit.py

Fixture provenance, stated plainly. The SAM 3D Body weights are gated (SAM
License, manual approval), so no live response has been recorded yet. Tests that
need a worker reply build it with `worker_reply`, which follows the documented
/v1/body schema of workers/model-sam3d-body (README "POST /v1/body") with
parameter vectors that are CLEARLY SYNTHETIC (named, hand-chosen, geometric).
They test the maths and the failure paths, not the model's accuracy. The shape
model they are applied through is real: templates/mhr_shape.npz is MHR's own
forward pass. Once weights are live, record a reply with
`python -m eval.record_sam_reply` style capture and add it beside these.
"""

import base64
import copy
import io
import json
import urllib.request

import httpx
import numpy as np
import pytest
from PIL import Image

import glb_ops
import mhr_shape
import recon_templates as rt
import shape_fit as sf

SPEC = rt.MHR
URL = "http://sam3d-body.test"
CFG = sf.Config(url=URL, api_key="k", timeout_s=5, retries=1, deadline_s=60, concurrency=2)


# ── synthetic parameter vectors (labelled, not model output) ─────────────────────

def vec(**by_index) -> np.ndarray:
    v = np.zeros(45)
    for k, val in by_index.items():
        v[int(k[1:])] = val
    return v


def person(shape, score=0.95, bbox=(100, 50, 500, 900), image=(640, 960)):
    return {
        "index": 0, "bbox": list(bbox), "detection_score": score,
        "shape": [float(x) for x in shape], "scale": [0.0] * 28,
    }, {"width": image[0], "height": image[1]}


def worker_reply(*people_and_image) -> dict:
    people = [p for p, _ in people_and_image]
    return {"request_id": "synthetic", "model": "sam3d-body", "output": "mhr",
            "image": people_and_image[0][1], "people": people, "skipped": []}


def blank(size=(64, 64)) -> Image.Image:
    return Image.new("RGB", size, (120, 120, 120))


# ── aggregation ──────────────────────────────────────────────────────────────────

def test_identical_photos_aggregate_to_the_same_vector():
    values = np.tile(np.linspace(-1, 1, 20), (4, 1))
    mean, rejected = sf.robust_weighted_mean(values, np.ones(4))
    np.testing.assert_allclose(mean, values[0])
    assert rejected == 0


def test_one_outlier_among_identical_photos_is_rejected():
    values = np.zeros((4, 3))
    values[3] = [2.5, 0.0, -2.5]
    mean, rejected = sf.robust_weighted_mean(values, np.ones(4))
    np.testing.assert_allclose(mean, 0.0, atol=1e-12)
    assert rejected == 2, "the two displaced components of the outlier photo are dropped"


def test_weights_pull_the_mean_and_two_photos_never_reject():
    values = np.array([[0.0], [1.0]])
    mean, rejected = sf.robust_weighted_mean(values, np.array([3.0, 1.0]))
    assert rejected == 0
    assert mean[0] == pytest.approx(0.25)


def test_a_component_with_every_cell_rejected_falls_back_to_the_median():
    values = np.array([[0.0], [0.0], [0.0], [9.0]])
    mean, _ = sf.robust_weighted_mean(values, np.array([0.0, 0.0, 0.0, 1.0]))
    assert mean[0] == pytest.approx(0.0), "all weight sat on the outlier; the median wins"


def test_head_comes_from_every_photo_and_body_only_from_whole_body_photos():
    head_only = sf.Observation(vec(c20=1.0, c0=2.0), 1.0, full_body=False)
    whole = sf.Observation(vec(c20=1.0, c0=-1.0, c41=0.5), 1.0, full_body=True)
    agg = sf.aggregate([head_only, whole])
    assert agg.head_photos == 2 and agg.body_photos == 1 and agg.body_applied
    assert agg.identity[20] == pytest.approx(1.0)
    assert agg.identity[0] == pytest.approx(-1.0), "the headshot's body guess must not enter"
    assert agg.identity[41] == pytest.approx(0.5)


def test_no_whole_body_photo_keeps_the_body_preset():
    agg = sf.aggregate([sf.Observation(vec(c3=2.0, c25=1.0), 1.0, full_body=False)])
    assert not agg.body_applied and agg.body_photos == 0
    np.testing.assert_array_equal(agg.identity[sf.BODY_IDS], 0.0)
    assert agg.identity[25] == pytest.approx(1.0)


def test_photos_below_the_weight_floor_do_not_count_and_none_usable_is_an_error():
    good = sf.Observation(vec(c22=1.0), 0.9, False)
    side_on = sf.Observation(vec(c22=-2.0), 0.0, False)
    agg = sf.aggregate([good, side_on])
    assert agg.head_photos == 1 and agg.identity[22] == pytest.approx(1.0)
    with pytest.raises(sf.WorkerError) as err:
        sf.aggregate([side_on])
    assert err.value.code == "no_usable_photo"


def test_frontality_and_confidence_set_the_photo_weight():
    reply = worker_reply(person(vec(), score=0.8))
    assert sf.observation_from_response(reply, 0.5).weight == pytest.approx(0.4)
    assert sf.observation_from_response(reply, None).weight == pytest.approx(0.8 * sf.UNKNOWN_FRONTALITY)
    assert sf.observation_from_response(reply, 7.0).weight == pytest.approx(0.8), "frontality is clamped to 1"


def test_the_largest_person_is_the_subject():
    small = person(vec(c20=9.0), bbox=(0, 0, 50, 80))
    big = person(vec(c20=1.0), bbox=(50, 10, 600, 900))
    obs = sf.observation_from_response(worker_reply(small, big), 1.0)
    assert obs.shape[20] == 1.0


@pytest.mark.parametrize("bad", [
    {"people": [], "image": {"width": 1, "height": 1}},
    {"people": [{"bbox": [0, 0, 1, 1], "shape": [0.0] * 44}], "image": {"width": 1, "height": 1}},
    {"people": [{"bbox": [0, 0, 1, 1], "shape": [float("nan")] + [0.0] * 44}], "image": {"width": 1, "height": 1}},
    {"people": [{"bbox": [0, 0, 1, 1]}], "image": {"width": 1, "height": 1}},
    {},
])
def test_malformed_replies_are_invalid_response(bad):
    with pytest.raises(sf.WorkerError) as err:
        sf.observation_from_response(bad, 1.0)
    assert err.value.code == "invalid_response"


@pytest.mark.parametrize("bbox,score,expected", [
    ((100, 50, 500, 900), 0.95, True),
    ((100, 50, 500, 900), 0.5, False),        # unsure detection
    ((100, 50, 500, 400), 0.95, False),       # half a body: not tall enough in frame
    ((100, 0, 500, 900), 0.95, False),        # touches the top edge: cropped
    ((100, 50, 500, 960), 0.95, False),       # touches the bottom edge: cropped
    ((100, 300, 500, 700), 0.95, False),      # under 60% of the frame height
    ((0, 50, 640, 900), 0.95, False),         # wider than tall: not standing
])
def test_full_body_gate(bbox, score, expected):
    p, image = person(vec(), score=score, bbox=bbox)
    assert sf.is_full_body(p, image) is expected


# ── worker client policy ─────────────────────────────────────────────────────────

def client_for(handler) -> tuple[httpx.Client, list]:
    calls = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return handler(len(calls), request)

    return httpx.Client(transport=httpx.MockTransport(wrapped)), calls


def err(status, code, headers=None):
    return httpx.Response(status, json={"error": {"code": code, "message": "m"}}, headers=headers or {})


def ask(client, sleeps=None, deadline=None):
    import time

    return sf.request_body(client, CFG, "AAAA", deadline or time.monotonic() + 60,
                           sleep=(sleeps.append if sleeps is not None else (lambda s: None)))


def test_request_carries_bearer_key_and_no_mesh():
    client, calls = client_for(lambda n, r: httpx.Response(200, json={"ok": 1}))
    assert ask(client) == {"ok": 1}
    req = calls[0]
    assert req.headers["authorization"] == "Bearer k" and str(req.url) == f"{URL}/v1/body"
    body = json.loads(req.content)
    assert body["include_mesh"] is False and body["image_base64"] == "AAAA"


def test_photo_problems_are_final_with_no_retry():
    client, calls = client_for(lambda n, r: err(422, "no_person_found"))
    with pytest.raises(sf.WorkerError) as e:
        ask(client)
    assert e.value.code == "no_person_found" and len(calls) == 1


def test_missing_weights_are_final_so_jobs_do_not_wait():
    client, calls = client_for(lambda n, r: err(503, "model_unavailable", {"Retry-After": "30"}))
    sleeps = []
    with pytest.raises(sf.WorkerError) as e:
        ask(client, sleeps)
    assert e.value.code == "model_unavailable" and len(calls) == 1 and sleeps == []


def test_out_of_memory_and_gateway_errors_retry_once_then_succeed():
    for status, code in ((503, "out_of_memory"), (502, "http_502"), (429, "http_429")):
        client, calls = client_for(lambda n, r, s=status, c=code: err(s, c) if n == 1 else httpx.Response(200, json={"ok": 1}))
        sleeps = []
        assert ask(client, sleeps) == {"ok": 1}
        assert len(calls) == 2 and len(sleeps) == 1 and sleeps[0] <= CFG.retry_after_cap_s


def test_retry_after_is_honoured_but_capped():
    client, _ = client_for(lambda n, r: err(503, "out_of_memory", {"Retry-After": "300"}) if n == 1 else httpx.Response(200, json={}))
    sleeps = []
    ask(client, sleeps)
    assert sleeps == [CFG.retry_after_cap_s]


def test_timeouts_and_transport_errors_retry_then_report_their_kind():
    def boom(kind):
        def handler(n, r):
            raise kind("x")
        return handler

    for exc, code in ((httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "transport")):
        client, calls = client_for(boom(exc))
        with pytest.raises(sf.WorkerError) as e:
            ask(client)
        assert e.value.code == code and len(calls) == CFG.retries + 1


def test_an_exhausted_budget_stops_before_any_request():
    import time

    client, calls = client_for(lambda n, r: httpx.Response(200, json={}))
    with pytest.raises(sf.WorkerError) as e:
        ask(client, deadline=time.monotonic() + 0.5)
    assert e.value.code == "deadline" and calls == []


def test_no_retry_when_the_wait_would_overrun_the_budget():
    import time

    client, calls = client_for(lambda n, r: err(502, "http_502"))
    with pytest.raises(sf.WorkerError):
        ask(client, deadline=time.monotonic() + 2.0)
    assert len(calls) == 1


def test_encoded_photo_is_a_bounded_jpeg():
    raw = base64.b64decode(sf.encode_photo(Image.new("RGBA", (4000, 3000), (1, 2, 3, 4))))
    img = Image.open(io.BytesIO(raw))
    assert img.format == "JPEG" and max(img.size) == sf.SEND_MAX_SIDE


# ── applying the shape to the real template ──────────────────────────────────────

@pytest.fixture(scope="module")
def template():
    return rt.load(SPEC, "neutral")


@pytest.fixture()
def glb(template):
    return copy.deepcopy(template)


def read(g, mesh, attr="POSITION"):
    prim = glb_ops._mesh_prim(g, mesh)
    return glb_ops._read_accessor(g, g.binary_blob(), getattr(prim.attributes, attr)).astype(np.float64)


def joint_world_from_nodes(g):
    skin = g.skins[0]
    parent_of = {c: i for i, n in enumerate(g.nodes) for c in (n.children or [])}
    world = {}

    def at(j):
        if j not in world:
            local = np.asarray(g.nodes[j].translation or [0, 0, 0], dtype=np.float64)
            world[j] = local + (at(parent_of[j]) if parent_of.get(j) is not None else 0)
        return world[j]

    return {j: at(j) for j in skin.joints}


def test_head_identity_moves_the_head_to_the_mhr_shape(glb):
    ident = vec(c20=1.5, c24=-1.0, c31=2.0)
    summary = sf.apply_identity(glb, ident, body=False)
    expected = mhr_shape.part_positions(mhr_shape.load(), ident, "Head")
    np.testing.assert_allclose(read(glb, "Head"), expected, atol=1.5e-3)
    assert summary["max_displacement_mm"] > 1.0 and summary["clamped"] == 0
    assert summary["floor_lift_mm"] == 0.0, "a head-only fit never touches the floor offset"


def test_body_components_are_ignored_unless_body_is_requested(glb, template):
    sf.apply_identity(glb, vec(c0=2.0, c5=-2.0, c42=1.0), body=False)
    np.testing.assert_allclose(read(glb, "Body"), read(template, "Body"), atol=1e-6)


def test_vertex_count_order_skin_weights_and_targets_survive(glb, template):
    sf.apply_identity(glb, vec(c0=1.0, c20=1.0, c35=-1.0), body=True)
    for mesh in ("Body", "Head", "Eyes", "Teeth", "Tongue", "Mouth"):
        assert read(glb, mesh).shape == read(template, mesh).shape
        for attr in ("JOINTS_0", "WEIGHTS_0", "TEXCOORD_0"):
            if getattr(glb_ops._mesh_prim(template, mesh).attributes, attr) is None:
                continue
            np.testing.assert_array_equal(read(glb, mesh, attr), read(template, mesh, attr))
        np.testing.assert_array_equal(
            glb_ops._read_accessor(glb, glb.binary_blob(), glb_ops._mesh_prim(glb, mesh).indices),
            glb_ops._read_accessor(template, template.binary_blob(), glb_ops._mesh_prim(template, mesh).indices))
    head_a, head_b = glb_ops._find_head_prim(glb), glb_ops._find_head_prim(template)
    assert len(head_a.targets) == len(head_b.targets)
    names = next(m for m in glb.meshes if m.name == "Head").extras["targetNames"]
    assert names == next(m for m in template.meshes if m.name == "Head").extras["targetNames"]
    assert {"jawOpen", "eyeBlinkLeft", "viseme_aa", "viseme_sil"} <= set(names)
    a = glb_ops._read_accessor(glb, glb.binary_blob(), head_a.targets[0]["POSITION"])
    b = glb_ops._read_accessor(template, template.binary_blob(), head_b.targets[0]["POSITION"])
    np.testing.assert_array_equal(a, b)


def test_skeleton_still_matches_the_skin_after_a_body_fit(glb):
    sf.apply_identity(glb, vec(c0=2.0, c1=-1.5, c7=1.0, c22=1.0), body=True)
    skin = glb.skins[0]
    ibm = glb_ops._read_accessor(glb, glb.binary_blob(), skin.inverseBindMatrices).reshape(-1, 4, 4)
    nodes = joint_world_from_nodes(glb)
    for k, j in enumerate(skin.joints):
        np.testing.assert_allclose(-ibm[k, 3, :3], nodes[j], atol=1e-5,
                                   err_msg=f"{glb.nodes[j].name}: node chain and inverse bind disagree")
        np.testing.assert_allclose(ibm[k, :3, :3], np.eye(3), atol=1e-6)
    pos = np.concatenate([read(glb, "Body"), read(glb, "Head")])
    lo, hi = pos.min(0) - 0.05, pos.max(0) + 0.05
    for j, w in nodes.items():
        if glb.nodes[j].name.startswith("mixamorig:") and "Toe_End" not in glb.nodes[j].name:
            assert (w >= lo).all() and (w <= hi).all(), f"{glb.nodes[j].name} left the body"


def test_body_fit_keeps_the_feet_on_the_floor_and_moves_each_joint_with_its_skin(template):
    """MHR's identity space keeps stature fixed (the top of the head and the soles
    do not move with components 0-19; stature lives in the bone-scale parameters),
    so a body fit changes proportions. The floor offset is still enforced, and each
    joint must shift by the skin-weighted mean displacement of the vertices it
    drives, checked here with an independent computation."""
    trial = copy.deepcopy(template)
    feet = read(template, "Body")[:, 1].min()
    summary = sf.apply_identity(trial, vec(c0=2.5, c1=-2.0, c4=1.5), body=True)
    assert read(trial, "Body")[:, 1].min() == pytest.approx(feet, abs=1e-5), "feet left the floor"
    assert summary["max_displacement_mm"] > 20 and summary["max_joint_shift_mm"] > 5

    skin = trial.skins[0]
    names = [trial.nodes[j].name for j in skin.joints]
    before, after = joint_world_from_nodes(template), joint_world_from_nodes(trial)
    for joint_name in ("mixamorig:Spine1", "mixamorig:LeftArm", "mixamorig:RightUpLeg"):
        j = skin.joints[names.index(joint_name)]
        slot = names.index(joint_name)
        num, den = np.zeros(3), 0.0
        for mesh in ("Body", "Head", "Eyes", "Teeth", "Tongue", "Mouth"):
            joints, weights = read(template, mesh, "JOINTS_0"), read(template, mesh, "WEIGHTS_0")
            delta = read(trial, mesh) - read(template, mesh)
            w = (weights * (joints == slot)).sum(axis=1)
            num += (w[:, None] * delta).sum(axis=0)
            den += w.sum()
        np.testing.assert_allclose(after[j] - before[j], num / den, atol=2e-5, err_msg=joint_name)


def test_every_component_is_clamped_to_the_range(glb, template):
    wild = vec(c20=40.0, c21=-40.0)
    capped = vec(c20=3.0, c21=-3.0)
    a, b = copy.deepcopy(template), copy.deepcopy(template)
    summary = sf.apply_identity(a, wild, body=False)
    sf.apply_identity(b, capped, body=False)
    assert summary["clamped"] == 2 and summary["parameters"][20] == 3.0 and summary["parameters"][21] == -3.0
    np.testing.assert_array_equal(read(a, "Head"), read(b, "Head"))
    assert summary["max_displacement_mm"] < 80, "a clamped prediction cannot deform the head"


def test_the_template_may_declare_its_own_range(glb):
    glb.extras["reconstruction"]["mhr"]["identityRange"] = 1.0
    summary = sf.apply_identity(glb, vec(c20=2.0), body=False)
    assert summary["parameters"][20] == 1.0 and summary["clamped"] == 1


def test_non_mhr_templates_are_refused(glb):
    del glb.extras["reconstruction"]["mhr"]
    with pytest.raises(ValueError, match="no MHR identity data"):
        sf.apply_identity(glb, vec(c20=1.0), body=False)


def test_the_saved_glb_stays_valid_after_a_fit(glb):
    sf.apply_identity(glb, vec(c0=1.0, c20=1.0), body=True)
    again = glb_ops.load_glb(glb_ops.save_glb(glb))
    assert read(again, "Head").shape[0] == 5579 and len(again.skins[0].joints) == 52
    for mesh in ("Body", "Head"):
        acc = again.accessors[glb_ops._mesh_prim(again, mesh).attributes.POSITION]
        pos = read(again, mesh)
        np.testing.assert_allclose(acc.min, pos.min(0), atol=1e-6)
        np.testing.assert_allclose(acc.max, pos.max(0), atol=1e-6)


# ── the phase: every failure keeps the template ──────────────────────────────────

def frontal(_img):
    return 1.0


def run_fit(template, handler, images=None, cfg=CFG):
    client, calls = client_for(handler)
    out, report = sf.fit(template, images or [blank(), blank()], template_key="mhr",
                         frontality=frontal, cfg=cfg, client=client)
    return out, report, calls


def ok_handler(shape, **kw):
    reply = worker_reply(person(shape, **kw))
    return lambda n, r: httpx.Response(200, json=reply)


def test_a_good_run_applies_reports_and_leaves_the_input_untouched(template):
    before = template.binary_blob()
    out, report, calls = run_fit(template, ok_handler(vec(c20=1.0, c0=1.5)))
    assert report["applied"] is True and report["body_applied"] is True
    assert report["head_photos"] == 2 and report["body_photos"] == 2 and len(calls) == 2
    assert report["parameters"][20] == 1.0 and report["parameters"][0] == 1.5
    assert report["confidence"] == pytest.approx(0.95) and report["latency_ms"] >= 0
    assert [p["status"] for p in report["photos"]] == ["ok", "ok"]
    assert out is not template and template.binary_blob() == before
    assert read(out, "Head").tolist() != read(template, "Head").tolist()
    json.dumps(report)


def test_a_headshot_only_run_keeps_the_body_preset(template):
    out, report, _ = run_fit(template, ok_handler(vec(c20=1.0, c0=2.0), bbox=(100, 100, 400, 330), image=(640, 480)))
    assert report["applied"] and report["body_applied"] is False and report["body_photos"] == 0
    assert report["parameters"][0] == 0.0
    below_neck = read(template, "Body")[:, 1] < 1.35
    np.testing.assert_allclose(read(out, "Body")[below_neck], read(template, "Body")[below_neck], atol=1e-6)


def test_an_outlier_photo_among_agreeing_photos_is_dropped(template):
    shapes = [vec(c20=1.0), vec(c20=1.0), vec(c20=1.0), vec(c20=-3.0)]
    replies = [worker_reply(person(s)) for s in shapes]
    order = iter(range(4))

    def handler(n, request):
        return httpx.Response(200, json=replies[next(order)])

    _, report, _ = run_fit(template, handler, images=[blank() for _ in shapes],
                           cfg=sf.Config(url=URL, api_key="k", concurrency=1))
    assert report["applied"] and report["parameters"][20] == 1.0
    assert report["rejected_outlier_cells"] >= 1


@pytest.mark.parametrize("handler,why", [
    (lambda n, r: err(503, "model_unavailable"), "model_unavailable"),
    (lambda n, r: err(422, "no_person_found"), "no_person_found"),
    (lambda n, r: httpx.Response(200, json={"people": []}), "invalid_response"),
    (lambda n, r: httpx.Response(200, content=b"<html>"), "invalid_response"),
])
def test_worker_failures_skip_the_phase_and_return_the_same_glb(template, handler, why):
    out, report, _ = run_fit(template, handler)
    assert out is template
    assert report["applied"] is False and why in report["skipped"]
    assert all(p["status"] == why for p in report["photos"])
    json.dumps(report)


def test_timeouts_skip_the_phase(template):
    def handler(n, r):
        raise httpx.ReadTimeout("slow")

    out, report, _ = run_fit(template, handler, cfg=sf.Config(url=URL, api_key="k", retries=0))
    assert out is template and report["applied"] is False and "timeout" in report["skipped"]


def test_unset_worker_url_skips_with_the_reason(template, monkeypatch):
    monkeypatch.delenv("SAM3D_BODY_URL", raising=False)
    out, report = sf.fit(template, [blank()], template_key="mhr", frontality=frontal)
    assert out is template and report["applied"] is False and report["skipped"] == "SAM3D_BODY_URL is not set"


def test_env_configuration(monkeypatch):
    monkeypatch.setenv("SAM3D_BODY_URL", "https://sam.example/ ")
    monkeypatch.setenv("API_KEY", "shared")
    monkeypatch.setenv("SAM3D_BODY_TIMEOUT_S", "12")
    cfg = sf.config_from_env()
    assert cfg.url == "https://sam.example" and cfg.api_key == "shared" and cfg.timeout_s == 12
    monkeypatch.setenv("SAM3D_BODY_API_KEY", "own")
    assert sf.config_from_env().api_key == "own"
    assert sf.enabled("mhr") and not sf.enabled("wolf3d") and not sf.enabled("parametric")


def test_a_failure_while_applying_leaves_the_template_intact(template, monkeypatch):
    before = template.binary_blob()

    def explode(g, identity, body):
        g.set_binary_blob(b"corrupt")
        raise RuntimeError("disk on fire")

    monkeypatch.setattr(sf, "apply_identity", lambda g, i, body: explode(g, i, body))
    out, report, _ = run_fit(template, ok_handler(vec(c20=1.0)))
    assert out is template and template.binary_blob() == before
    assert report["applied"] is False and "RuntimeError" in report["skipped"]


def test_a_failing_frontality_is_a_weight_not_a_gate(template):
    def broken(_img):
        raise RuntimeError("no mediapipe")

    client, _ = client_for(ok_handler(vec(c20=1.0)))
    _, report = sf.fit(template, [blank()], template_key="mhr", frontality=broken, cfg=CFG, client=client)
    assert report["applied"] and report["confidence"] == pytest.approx(0.95 * sf.UNKNOWN_FRONTALITY, abs=1e-3)


def test_the_report_never_leaks_parameters_into_logs(template, caplog):
    import logging

    caplog.set_level(logging.DEBUG)
    run_fit(template, ok_handler(vec(c20=1.2345)))
    assert "1.2345" not in caplog.text and "parameters" not in caplog.text


# ── whole job ────────────────────────────────────────────────────────────────────

def _photo_bytes():
    import smoke_test

    try:
        with urllib.request.urlopen(smoke_test.DEFAULT_PHOTO, timeout=60) as resp:
            return resp.read()
    except OSError as exc:
        pytest.skip(f"benchmark photo unreachable ({exc}); smoke_test.py covers this at image build")


def _job(monkeypatch, handler):
    import face_pipeline

    monkeypatch.setenv("RECON_TEMPLATE", "mhr")
    for model in (face_pipeline.FACE_LANDMARKER_MODEL, face_pipeline.FACE_DETECTOR_MODEL):
        if not model.exists():
            pytest.skip(f"MediaPipe model {model} is not on disk (the Dockerfile bakes it in)")
    photo = "data:image/png;base64," + base64.b64encode(_photo_bytes()).decode("ascii")
    real_client = httpx.Client
    monkeypatch.setattr(sf.httpx, "Client", lambda *a, **k: real_client(transport=httpx.MockTransport(handler)))
    report: dict = {}
    glb = glb_ops.load_glb(face_pipeline.process("shape-e2e", [photo], "neutral", report))
    return glb, report


def test_job_without_the_worker_succeeds_on_the_template_shape(monkeypatch):
    monkeypatch.delenv("SAM3D_BODY_URL", raising=False)
    glb, report = _job(monkeypatch, lambda r: err(503, "model_unavailable"))
    assert report["shape_fit"]["applied"] is False
    assert "SAM3D_BODY_URL" in report["shape_fit"]["skipped"]
    assert read(glb, "Head").shape[0] == 5579


def test_job_with_a_503_worker_succeeds_and_says_why(monkeypatch):
    monkeypatch.setenv("SAM3D_BODY_URL", URL)
    monkeypatch.setenv("API_KEY", "k")
    glb, report = _job(monkeypatch, lambda r: err(503, "model_unavailable"))
    assert report["shape_fit"]["applied"] is False
    assert "model_unavailable" in report["shape_fit"]["skipped"]
    assert read(glb, "Head").shape[0] == 5579


def test_job_with_a_shape_fit_keeps_the_rig_and_the_vertex_contract(monkeypatch, template):
    monkeypatch.setenv("SAM3D_BODY_URL", URL)
    monkeypatch.setenv("API_KEY", "k")
    reply = worker_reply(person(vec(c20=1.5, c26=-1.0), bbox=(100, 100, 400, 330), image=(640, 480)))
    glb, report = _job(monkeypatch, lambda r: httpx.Response(200, json=reply))
    assert report["shape_fit"]["applied"] is True
    head, _, faces = glb_ops.get_head_mesh_data(glb)
    t_head, _, t_faces = glb_ops.get_head_mesh_data(template)
    assert head.shape == t_head.shape
    np.testing.assert_array_equal(faces, t_faces)
    names = next(m for m in glb.meshes if m.name == "Head").extras["targetNames"]
    assert names == next(m for m in template.meshes if m.name == "Head").extras["targetNames"]
    assert len(names) == len(glb_ops._find_head_prim(glb).targets)
    assert [glb.nodes[j].name for j in glb.skins[0].joints] == glb_ops.template_info(glb)["skinJoints"]

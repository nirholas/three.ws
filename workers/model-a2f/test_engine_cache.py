"""TensorRT engine cache: keying, the trtexec command, hit, miss, rebuild.

GPU-free. trtexec and nvidia-smi are replaced by a recording `run` callable,
so these tests prove the decisions engine_cache makes, not TensorRT itself.
"""

import json
import subprocess
from pathlib import Path

import pytest

import engine_cache as ec

TRT_INFO = {
    "estimated_trt_builder_time": 150,
    "trt_build_param": {
        "cuda_in_graphics": ["--memPoolSize=tacticSharedMem:0.046875"],
        "batch": [
            "--minShapes=input:1x1x8320,emotion:1x1x26",
            "--maxShapes=input:{MAX_BATCH_SIZE}x1x8320,emotion:{MAX_BATCH_SIZE}x1x26",
            "--optShapes=input:{OPT_BATCH_SIZE}x1x8320,emotion:{OPT_BATCH_SIZE}x1x26",
        ],
    },
    "defaults": {"MAX_BATCH_SIZE": 128, "OPT_BATCH_SIZE": 8},
}
MODEL = {
    "networkInfoPath": "network_info.json",
    "networkPath": "network.trt",
    "emotionDatabasePath": "implicit_emo_db.npz",
    "modelConfigPath": "model_config.json",
    "modelDataPath": "model_data.npz",
    "blendshapePaths": {
        "skin": {"config": "bs_skin_config.json", "data": "bs_skin.npz"},
        "tongue": {"config": "bs_tongue_config.json", "data": "bs_tongue.npz"},
    },
}


def make_weights(root: Path) -> Path:
    """A model folder with the James layout (contents are stand-ins)."""
    w = root / "weights"
    w.mkdir()
    (w / "model.json").write_text(json.dumps(MODEL))
    (w / "trt_info.json").write_text(json.dumps(TRT_INFO))
    for name in [
        "network.onnx",
        "network_info.json",
        "implicit_emo_db.npz",
        "model_config.json",
        "model_data.npz",
        "bs_skin_config.json",
        "bs_skin.npz",
        "bs_tongue_config.json",
        "bs_tongue.npz",
    ]:
        (w / name).write_bytes(b"x" * 16)
    return w


class FakeRun:
    """Stands in for subprocess.run: records calls, 'builds' an engine file."""

    def __init__(self, *, build_ok=True, engine_bytes=b"ENGINE-BUILT"):
        self.calls = []
        self.build_ok = build_ok
        self.engine_bytes = engine_bytes

    def __call__(self, cmd, **kw):
        self.calls.append(cmd)
        if cmd[0] == "trtexec":
            if self.build_ok:
                out = next(a for a in cmd if a.startswith("--saveEngine=")).split("=", 1)[1]
                Path(out).write_bytes(self.engine_bytes)
                return subprocess.CompletedProcess(cmd, 0, "PASSED", "")
            return subprocess.CompletedProcess(cmd, 1, "", "Error: unsupported ONNX op")
        if cmd[0] == "nvidia-smi":
            return subprocess.CompletedProcess(cmd, 0, "NVIDIA L4\n", "")
        if cmd[0] == "dpkg-query":
            return subprocess.CompletedProcess(cmd, 0, "10.13.3.9-1+cuda12.9", "")
        raise AssertionError(f"unexpected command {cmd}")

    def builds(self):
        return [c for c in self.calls if c[0] == "trtexec"]


def test_engine_key_names_gpu_tensorrt_and_model():
    assert ec.engine_key("NVIDIA L4", "10.13.3") == "nvidia-l4-trt10.13.3-james-v2.3.1"
    assert ec.engine_key("NVIDIA RTX PRO 6000 Blackwell Server Edition", "10.13.3", "james-v2.3.1") == (
        "nvidia-rtx-pro-6000-blackwell-server-edition-trt10.13.3-james-v2.3.1"
    )


def test_parse_trt_version_reads_dpkg_and_plain_versions():
    assert ec.parse_trt_version("10.13.3.9-1+cuda12.9") == "10.13.3"
    assert ec.parse_trt_version("10.13.3") == "10.13.3"
    assert ec.parse_trt_version("garbage") == ""


def test_detect_gpu_and_trt_from_the_machine():
    run = FakeRun()
    assert ec.detect_gpu_name(run) == "NVIDIA L4"
    assert ec.detect_trt_version(run) == "10.13.3"


def test_detect_trt_falls_back_to_the_environment(monkeypatch):
    def no_dpkg(cmd, **kw):
        raise FileNotFoundError("dpkg-query")

    monkeypatch.setenv("TENSORRT_VERSION", "10.13.3.9-1+cuda12.9")
    assert ec.detect_trt_version(no_dpkg) == "10.13.3"


def test_trtexec_args_match_the_models_own_build_flags(tmp_path):
    p = tmp_path / "trt_info.json"
    p.write_text(json.dumps(TRT_INFO))
    args = ec.trtexec_args(p, Path("/w/network.onnx"), Path("/r/network.trt"))
    assert args == [
        "trtexec",
        "--onnx=/w/network.onnx",
        "--saveEngine=/r/network.trt",
        "--device=0",
        "--memPoolSize=tacticSharedMem:0.046875",
        "--minShapes=input:1x1x8320,emotion:1x1x26",
        "--maxShapes=input:128x1x8320,emotion:128x1x26",
        "--optShapes=input:8x1x8320,emotion:8x1x26",
    ]


def test_trtexec_args_refuse_a_placeholder_without_a_default(tmp_path):
    p = tmp_path / "trt_info.json"
    p.write_text(json.dumps({"trt_build_param": {"b": ["--maxShapes=input:{NOPE}x1"]}, "defaults": {}}))
    with pytest.raises(ValueError, match="NOPE"):
        ec.trtexec_args(p, Path("a"), Path("b"))


def test_missing_weights_name_the_download_script(tmp_path):
    with pytest.raises(ec.WeightsMissing, match="download_weights.py"):
        ec.prepare(tmp_path / "nowhere", tmp_path / "cache", tmp_path / "run", run=FakeRun())
    w = make_weights(tmp_path)
    (w / "bs_skin.npz").unlink()
    with pytest.raises(ec.WeightsMissing, match="bs_skin.npz"):
        ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun())


def test_cache_miss_builds_once_and_writes_the_cache(tmp_path):
    w = make_weights(tmp_path)
    run = FakeRun()
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=run)
    assert state.source == "built"
    assert state.key == "nvidia-l4-trt10.13.3-james-v2.3.1"
    assert len(run.builds()) == 1
    cached = tmp_path / "cache" / state.key / "network.trt"
    assert cached.read_bytes() == b"ENGINE-BUILT"
    assert (tmp_path / "run" / "network.trt").read_bytes() == b"ENGINE-BUILT"
    assert state.public() == {"key": state.key, "source": "built", "buildMs": state.build_ms, "cacheWrite": "ok"}
    # No partial or temporary engine file is left behind.
    assert sorted(p.name for p in cached.parent.iterdir()) == ["network.trt"]


def test_cache_hit_copies_and_never_builds(tmp_path):
    w = make_weights(tmp_path)
    cached = tmp_path / "cache" / "nvidia-l4-trt10.13.3-james-v2.3.1" / "network.trt"
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"ENGINE-CACHED")
    run = FakeRun()
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=run)
    assert state.source == "cache"
    assert run.builds() == []
    assert (tmp_path / "run" / "network.trt").read_bytes() == b"ENGINE-CACHED"
    assert state.public()["cacheWrite"] is None


def test_a_different_gpu_or_tensorrt_misses_the_cache(tmp_path):
    w = make_weights(tmp_path)
    other = tmp_path / "cache" / "nvidia-l4-trt10.13.2-james-v2.3.1" / "network.trt"
    other.parent.mkdir(parents=True)
    other.write_bytes(b"OLD-TRT")
    run = FakeRun()
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=run)
    assert state.source == "built"
    assert len(run.builds()) == 1


def test_force_build_replaces_a_bad_cache_entry(tmp_path):
    w = make_weights(tmp_path)
    cached = tmp_path / "cache" / "nvidia-l4-trt10.13.3-james-v2.3.1" / "network.trt"
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"CORRUPT")
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", force_build=True, run=FakeRun())
    assert state.source == "built"
    assert cached.read_bytes() == b"ENGINE-BUILT"


def test_an_unwritable_cache_never_fails_the_engine(tmp_path, monkeypatch):
    w = make_weights(tmp_path)

    def denied(src, dst, *a, **k):
        if "cache" in str(dst):
            raise PermissionError(13, "Permission denied", str(dst))
        return orig(src, dst, *a, **k)

    orig = ec.shutil.copyfile
    monkeypatch.setattr(ec.shutil, "copyfile", denied)
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun())
    assert state.source == "built"
    assert (tmp_path / "run" / "network.trt").read_bytes() == b"ENGINE-BUILT"
    assert "Permission denied" in state.cache_write_error
    assert state.public()["cacheWrite"] == "failed"


def test_an_unreadable_cache_is_a_miss(tmp_path, monkeypatch):
    w = make_weights(tmp_path)
    cached = tmp_path / "cache" / "nvidia-l4-trt10.13.3-james-v2.3.1" / "network.trt"
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"ENGINE-CACHED")
    orig = ec.shutil.copyfile
    calls = {"n": 0}

    def flaky(src, dst, *a, **k):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError(5, "Input/output error")
        return orig(src, dst, *a, **k)

    monkeypatch.setattr(ec.shutil, "copyfile", flaky)
    state = ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun())
    assert state.source == "built"
    assert any("cache read failed" in n for n in state.notes)


def test_a_failed_build_raises_with_the_trtexec_output(tmp_path):
    w = make_weights(tmp_path)
    with pytest.raises(ec.EngineBuildFailed, match="unsupported ONNX op"):
        ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun(build_ok=False))
    assert not (tmp_path / "run" / "network.building").exists()
    assert not (tmp_path / "run" / "network.trt").exists()


def test_the_run_folder_links_weights_and_points_model_json_at_the_engine(tmp_path):
    w = make_weights(tmp_path)
    ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun())
    run_dir = tmp_path / "run"
    model = json.loads((run_dir / "model.json").read_text())
    assert model["networkPath"] == "network.trt"
    assert (run_dir / "bs_skin.npz").is_symlink()
    assert (run_dir / "bs_skin.npz").resolve() == (w / "bs_skin.npz").resolve()
    # A second boot on the same instance re-links cleanly.
    ec.prepare(w, tmp_path / "cache", run_dir, run=FakeRun())
    assert (run_dir / "bs_skin.npz").is_symlink()


def test_an_unknown_gpu_cannot_key_the_cache(tmp_path):
    w = make_weights(tmp_path)
    with pytest.raises(ec.EngineBuildFailed, match="cannot key"):
        ec.prepare(w, tmp_path / "cache", tmp_path / "run", gpu_name="", trt_version="10.13.3", run=FakeRun())


def test_a_failed_cache_write_leaves_no_partial_file(tmp_path, monkeypatch):
    def disk_full(src, dst, *a, **k):
        Path(dst).write_bytes(b"HALF")
        raise OSError(28, "No space left on device")

    engine = tmp_path / "network.trt"
    engine.write_bytes(b"ENGINE")
    monkeypatch.setattr(ec.shutil, "copyfile", disk_full)
    assert "No space left" in ec.write_cache(engine, tmp_path / "cache" / "k" / "network.trt")
    assert list((tmp_path / "cache" / "k").iterdir()) == []


def test_two_containers_never_share_a_partial_file(tmp_path, monkeypatch):
    # Process ids repeat between containers that mount the same cache.
    names = []
    orig = ec.shutil.copyfile
    monkeypatch.setattr(ec.shutil, "copyfile", lambda s, d: (names.append(str(d)), orig(s, d))[1])
    engine = tmp_path / "network.trt"
    engine.write_bytes(b"ENGINE")
    for _ in range(2):
        assert ec.write_cache(engine, tmp_path / "cache" / "network.trt") is None
    assert len(set(names)) == 2


@pytest.mark.parametrize("name", ["/etc/passwd", "../outside.npz", ".."])
def test_model_json_cannot_name_a_file_outside_its_folder(tmp_path, name):
    w = make_weights(tmp_path)
    (tmp_path / "outside.npz").write_bytes(b"KEEP")
    (w / "model.json").write_text(json.dumps({**MODEL, "modelDataPath": name}))
    with pytest.raises(ec.WeightsMissing, match="outside its folder"):
        ec.prepare(w, tmp_path / "cache", tmp_path / "run", run=FakeRun())
    assert (tmp_path / "outside.npz").read_bytes() == b"KEEP"


def test_a_build_that_times_out_leaves_no_file(tmp_path):
    def slow(cmd, **kw):
        out = next(a for a in cmd if a.startswith("--saveEngine=")).split("=", 1)[1]
        Path(out).write_bytes(b"HALF")
        raise subprocess.TimeoutExpired(cmd, 1)

    w = make_weights(tmp_path)
    with pytest.raises(ec.EngineBuildFailed, match="did not run"):
        ec.build_engine(w, tmp_path / "network.trt", slow)
    assert not (tmp_path / "network.building").exists()


def test_child_commands_do_not_get_the_service_key(tmp_path, monkeypatch):
    monkeypatch.setenv("API_KEY", "secret")
    fake, envs = FakeRun(), []

    def run(cmd, **kw):
        envs.append(kw["env"])
        return fake(cmd, **kw)

    ec.prepare(make_weights(tmp_path), tmp_path / "cache", tmp_path / "run", run=run)
    assert len(envs) == 3
    assert all("API_KEY" not in e and "PATH" in e for e in envs)


def test_a_relative_weights_folder_works(tmp_path, monkeypatch):
    make_weights(tmp_path)
    monkeypatch.chdir(tmp_path)
    ec.prepare(Path("weights"), Path("cache"), Path("run"), run=FakeRun())
    assert (tmp_path / "run" / "bs_skin.npz").read_bytes() == b"x" * 16


@pytest.mark.parametrize("same", ["weights", "link"])
def test_the_run_folder_cannot_be_the_weights_folder(tmp_path, same):
    w = make_weights(tmp_path)
    (tmp_path / "link").symlink_to(w)
    before = {p.name: p.read_bytes() for p in w.iterdir()}
    with pytest.raises(ValueError, match="run folder and the weights folder"):
        ec.prepare(w, tmp_path / "cache", tmp_path / same, run=FakeRun())
    assert {p.name: p.read_bytes() for p in w.iterdir()} == before


@pytest.mark.parametrize("returncode,engine", [(1, b"HALF"), (0, b"")])
def test_a_bad_trtexec_result_is_refused(tmp_path, returncode, engine):
    def run(cmd, **kw):
        out = next(a for a in cmd if a.startswith("--saveEngine=")).split("=", 1)[1]
        Path(out).write_bytes(engine)
        return subprocess.CompletedProcess(cmd, returncode, "", "")

    w = make_weights(tmp_path)
    with pytest.raises(ec.EngineBuildFailed, match=f"exited {returncode}"):
        ec.build_engine(w, tmp_path / "network.trt", run)
    assert not list(tmp_path.glob("network.*"))


def test_an_empty_cached_engine_is_a_miss(tmp_path):
    cached = tmp_path / "cache" / "nvidia-l4-trt10.13.3-james-v2.3.1" / "network.trt"
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"")
    state = ec.prepare(make_weights(tmp_path), tmp_path / "cache", tmp_path / "run", run=FakeRun())
    assert state.source == "built"
    assert cached.read_bytes() == b"ENGINE-BUILT"


def test_a_build_has_a_time_limit(tmp_path):
    fake, limits = FakeRun(), []

    def run(cmd, **kw):
        limits.append(kw.get("timeout"))
        return fake(cmd, **kw)

    ec.build_engine(make_weights(tmp_path), tmp_path / "network.trt", run)
    assert limits == [ec.BUILD_TIMEOUT_S]

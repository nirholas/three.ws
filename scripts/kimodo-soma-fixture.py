"""Build tests/fixtures/kimodo-soma-walk-clip.json: a real walk, carried on
Kimodo's SOMA skeleton, through the Kimodo worker's own conversion.

The source is tests/fixtures/text2motion-walk-raw-clip.json, the current motion
engine's raw output for "a person walks forward at a relaxed, even pace with
natural arm swing" (motion-clips/mdm/17a31cc4-d24a-4c8c-84d4-40349b06c5d7.json,
values rounded to 1e-5). Its local rotations are run through forward
kinematics over HumanML3D's rest directions, with bone lengths taken from the
SOMA 77-joint rest skeleton, and the 22 joint positions are laid out in the
SOMA 77-joint order Kimodo's `posed_joints` uses (joints HumanML3D has no
counterpart for, the fingers, face and Neck2, sit at their nearest mapped
ancestor, which the conversion never reads). That array goes through
workers/model-kimodo/soma_to_clip.soma_motion_to_clip exactly as a Kimodo
sample does in production, at the API's default 30 fps.

Before writing, the script proves the round trip: every bone's world
direction in the new clip must match the source clip to within 2 degrees on
every frame, and the root path must match to within a millimetre. The JS tests
(tests/forge-motion-kimodo.test.js) then hold the fixture to the API's quality
gate and play it through libraryReadyClip.

    python3 scripts/kimodo-soma-fixture.py      (numpy required)

Any other raw current-engine clip (a `motion-clips/mdm/<task>.json` the worker
wrote) goes through the same path for the browser rig check in
scripts/nvidia-kimodo-eval.mjs:

    python3 scripts/kimodo-soma-fixture.py --source <clip.json> --out <out.json>
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
WORKER = ROOT / "workers" / "model-kimodo"
sys.path.insert(0, str(WORKER))

from motion_decode import _quat_multiply, _quat_rotate  # noqa: E402
from smpl_to_clip import SMPL_TO_WOLF3D  # noqa: E402
from soma_to_clip import (  # noqa: E402
    HUMANML3D_PARENTS,
    SOMA77_JOINTS,
    SOMA_TO_HUMANML3D,
    T2M_RAW_OFFSETS,
    soma_motion_to_clip,
)
from test_soma_to_clip import soma77_rest_tpose_m  # noqa: E402

SOURCE = ROOT / "tests" / "fixtures" / "text2motion-walk-raw-clip.json"
OUT = ROOT / "tests" / "fixtures" / "kimodo-soma-walk-clip.json"
OUT_FPS = 30
MAX_BONE_ERROR_DEG = 2.0
MAX_ROOT_ERROR_M = 1e-3


def local_quats(clip: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(T,22,4) local quaternions in HumanML3D order, (T,3) root, (T,) times."""
    tracks = {t["name"]: t for t in clip["tracks"]}
    times = np.asarray(tracks["Hips.position"]["times"], dtype=np.float64)
    n = len(times)
    quats = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (n, 22, 1))
    for joint, bone in SMPL_TO_WOLF3D.items():
        track = tracks.get(f"{bone}.quaternion")
        if track is not None:
            quats[:, joint] = np.asarray(track["values"], dtype=np.float64).reshape(n, 4)
    root = np.asarray(tracks["Hips.position"]["values"], dtype=np.float64).reshape(n, 3)
    return quats, root, times


def global_quats(local: np.ndarray) -> np.ndarray:
    glob = local.copy()
    for j in range(1, 22):
        glob[:, j] = _quat_multiply(glob[:, HUMANML3D_PARENTS[j]], local[:, j])
    return glob


def bone_lengths() -> np.ndarray:
    _, _, rest = soma77_rest_tpose_m()
    index = [SOMA77_JOINTS.index(name) for name in SOMA_TO_HUMANML3D]
    joints = rest[index]
    lengths = np.zeros(22)
    for j in range(1, 22):
        lengths[j] = np.linalg.norm(joints[j] - joints[HUMANML3D_PARENTS[j]])
    return lengths


def forward_kinematics(local: np.ndarray, root: np.ndarray) -> np.ndarray:
    """(T,22,3) world joint positions: a joint's rotation carries its children."""
    glob = global_quats(local)
    lengths = bone_lengths()
    unit = T2M_RAW_OFFSETS / np.maximum(np.linalg.norm(T2M_RAW_OFFSETS, axis=1, keepdims=True), 1e-12)
    pos = np.zeros((local.shape[0], 22, 3))
    pos[:, 0] = root
    for j in range(1, 22):
        p = HUMANML3D_PARENTS[j]
        offset = np.broadcast_to(unit[j] * lengths[j], (local.shape[0], 3))
        pos[:, j] = pos[:, p] + _quat_rotate(glob[:, p], offset)
    return pos


def to_soma77(h3d: np.ndarray) -> np.ndarray:
    _, parents, _ = soma77_rest_tpose_m()
    mapped = {name: i for i, name in enumerate(SOMA_TO_HUMANML3D)}
    out = np.zeros((h3d.shape[0], len(SOMA77_JOINTS), 3))
    for k, name in enumerate(SOMA77_JOINTS):
        a = k
        while SOMA77_JOINTS[a] not in mapped:
            a = parents[a]
        out[:, k] = h3d[:, mapped[SOMA77_JOINTS[a]]]
    return out


def bone_directions(local: np.ndarray) -> np.ndarray:
    """(T,21,3) world direction of every bone (child joints 1..21)."""
    glob = global_quats(local)
    unit = T2M_RAW_OFFSETS / np.maximum(np.linalg.norm(T2M_RAW_OFFSETS, axis=1, keepdims=True), 1e-12)
    dirs = []
    for j in range(1, 22):
        p = HUMANML3D_PARENTS[j]
        dirs.append(_quat_rotate(glob[:, p], np.broadcast_to(unit[j], (local.shape[0], 3))))
    return np.stack(dirs, axis=1)


def resample_rows(values: np.ndarray, src_t: np.ndarray, dst_t: np.ndarray) -> np.ndarray:
    flat = values.reshape(values.shape[0], -1)
    out = np.stack([np.interp(dst_t, src_t, flat[:, c]) for c in range(flat.shape[1])], axis=1)
    return out.reshape((len(dst_t),) + values.shape[1:])


def round_clip(clip: dict) -> dict:
    for track in clip["tracks"]:
        track["times"] = [round(t, 5) for t in track["times"]]
        track["values"] = [round(v, 5) for v in track["values"]]
    clip["duration"] = round(clip["duration"], 5)
    return clip


def served_basis(clip: dict) -> str | None:
    """The library basis a clip is already in, or None for raw worker output.
    libraryReadyClip writes userData as a JSON string, AnimationClip.toJSON()
    as an object; both carry `basis`."""
    data = clip.get("userData")
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except ValueError:
            return None
    return data.get("basis") if isinstance(data, dict) else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, default=SOURCE, help="raw current-engine clip JSON")
    parser.add_argument("--out", type=Path, default=OUT, help="where to write the SOMA-carried clip")
    parser.add_argument("--fps", type=int, default=OUT_FPS, help="output frame rate (the API's default request is 30)")
    args = parser.parse_args()
    out_fps: int = args.fps
    source_path: Path = args.source.resolve()
    out_path: Path = args.out.resolve()
    source = json.loads(source_path.read_text())
    basis = served_basis(source)
    if basis:
        print(
            f"{source_path.name} is a served clip (basis {basis}), not raw worker output: its rotations are"
            " against the library's canonical rest, so reading them over HumanML3D's rest directions"
            " turns the body upside down. Pass a motion-clips/mdm/<task>.json the worker wrote.",
            file=sys.stderr,
        )
        return 1
    local, root, times = local_quats(source)
    soma = to_soma77(forward_kinematics(local, root))
    duration = float(times[-1])
    n_out = int(round(duration * out_fps)) + 1
    name = "kimodo-soma-walk" if source_path == SOURCE else f"kimodo-soma-{source.get('name') or source_path.stem}"
    clip = soma_motion_to_clip(soma, fps=out_fps, n_frames=n_out, name=name)

    # Round trip: compare against the source sampled at the same instants.
    out_local, out_root, out_times = local_quats(clip)
    src_pos = resample_rows(forward_kinematics(local, root), times, out_times)
    src_dirs = np.zeros((n_out, 21, 3))
    for j in range(1, 22):
        d = src_pos[:, j] - src_pos[:, HUMANML3D_PARENTS[j]]
        src_dirs[:, j - 1] = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-12)
    got = bone_directions(out_local)
    err = np.degrees(np.arccos(np.clip(np.sum(got * src_dirs, axis=2), -1.0, 1.0)))
    root_err = float(np.abs(out_root - src_pos[:, 0]).max())
    worst = float(err.max())
    print(f"{n_out} frames at {out_fps} fps; worst bone direction error {worst:.3f} deg; root error {root_err * 1000:.4f} mm")
    if worst > MAX_BONE_ERROR_DEG or root_err > MAX_ROOT_ERROR_M:
        print("round trip out of tolerance; fixture not written", file=sys.stderr)
        return 1

    clip = round_clip(clip)
    try:
        label = source_path.relative_to(ROOT)
    except ValueError:
        label = source_path.name
    clip["userData"] = {
        "fixture": f"{label} through SOMA-77 positions and workers/model-kimodo/soma_to_clip.py",
    }
    out_path.write_text(json.dumps(clip, separators=(",", ":")) + "\n")
    print(f"wrote {out_path} ({out_path.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

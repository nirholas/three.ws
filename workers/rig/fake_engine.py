"""Stands in for engine_worker.py in the tests: same process, same messages,
but the joints come from fixtures.py instead of the model.

If the file named by FAKE_ENGINE_HANG exists, a job hangs.
"""

import os
import time

import numpy as np
import trimesh

import engine_worker
from fixtures import MIXAMO_JOINT_NAMES, MIXAMO_PARENTS, skeleton_for


class FakeEngine:
    def init(self):
        leaked = [k for k in ("API_KEY", "RIG_NONHUMAN_API_KEY") if k in os.environ]
        assert not leaked, f"keys reached the engine: {leaked}"

    def device_name(self):
        return "none (test)"

    def predict(self, path):
        print("models print to stdout; this must not disturb the answers")
        while os.path.exists(os.environ.get("FAKE_ENGINE_HANG", "")):
            time.sleep(0.05)
        mesh = trimesh.load(path, force="mesh")
        joints, weights = skeleton_for(mesh)
        return {"verts": np.asarray(mesh.vertices, np.float32), "weights": weights,
                "joints": joints, "parents": MIXAMO_PARENTS, "names": MIXAMO_JOINT_NAMES}


if __name__ == "__main__":
    engine_worker.serve(FakeEngine())

"""The process that owns the GPU: loads the model once, then rigs one job at a time.

children.py starts it, sends one JSON line per job on stdin and reads one JSON
line per answer from stdout. Being a process, it can be killed when a job takes
too long, which a thread cannot.

    job     {"folder": ..., "blendshapes": true}   geometry.glb and input.glb in the
                                                   folder, output.glb written to it
    answer  {"ok": true} | {"invalid": reason} | {"failed": message}
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path
from types import SimpleNamespace

from blendshapes import head_mask_from_weights, load_template, transfer_blendshapes
from rig_glb import InvalidMeshError, build_rigged_glb
from worker_security import safe_error

ARKIT_TEMPLATE = os.environ.get("ARKIT_TEMPLATE", "/app/assets/arkit_template.npz")


def rig(engine, template: dict, folder: Path, want_blendshapes: bool) -> None:
    pred = engine.predict(str(folder / "geometry.glb"))
    blend = None
    if want_blendshapes:
        mask = head_mask_from_weights(pred["weights"], pred["names"])
        blend = transfer_blendshapes(template, pred["verts"], mask)
    rigged = build_rigged_glb(
        (folder / "input.glb").read_bytes(),
        SimpleNamespace(vertices=pred["verts"]),
        pred["joints"],
        pred["parents"],
        pred["weights"],
        blendshape_data=blend,
        joint_names=pred["names"],
    )
    (folder / "output.glb").write_bytes(rigged)


def serve(engine) -> None:
    """engine has init(), device_name() and predict(path); see engine_mia.py."""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    # The model prints to stdout, from Python and from C. Keep the real one for
    # answers and send everything else to the log.
    answers = os.fdopen(os.dup(1), "w")
    os.dup2(2, 1)

    def answer(message: dict) -> None:
        print(json.dumps(message), file=answers, flush=True)

    template = load_template(ARKIT_TEMPLATE)
    engine.init()
    answer({"ready": True, "device": engine.device_name()})
    for line in sys.stdin:
        job = json.loads(line)
        try:
            rig(engine, template, Path(job["folder"]), bool(job["blendshapes"]))
            answer({"ok": True})
        except InvalidMeshError as exc:
            answer({"invalid": str(exc)})
        except Exception as exc:
            answer({"failed": safe_error(exc, context="rigging")})


if __name__ == "__main__":
    import engine_mia

    serve(engine_mia)

"""Download the pose models and verify their SHA-256.

The BlazePose GHUM 3D models are published by Google under Apache-2.0 in the
MediaPipe model bucket. Only the two .tflite files inside each bundle are used;
the MediaPipe runtime is not.

Usage: python scripts/fetch_models.py [DEST_DIR] [lite|full|heavy ...]
"""
import hashlib
import os
import sys
import urllib.request

BASE = "https://storage.googleapis.com/mediapipe-models/pose_landmarker"
MODELS = {
    "lite": ("pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
             "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"),
    "full": ("pose_landmarker_full/float16/latest/pose_landmarker_full.task",
             "4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad"),
    "heavy": ("pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task",
              "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b"),
}


def fetch(dest: str, name: str) -> str:
    path_part, sha = MODELS[name]
    out = os.path.join(dest, f"pose_landmarker_{name}.task")
    if os.path.exists(out) and hashlib.sha256(open(out, "rb").read()).hexdigest() == sha:
        return out
    data = urllib.request.urlopen(f"{BASE}/{path_part}", timeout=120).read()
    got = hashlib.sha256(data).hexdigest()
    if got != sha:
        raise SystemExit(f"{name}: sha256 mismatch (got {got}, want {sha}); refusing to use it")
    os.makedirs(dest, exist_ok=True)
    with open(out + ".part", "wb") as f:
        f.write(data)
    os.replace(out + ".part", out)
    return out


if __name__ == "__main__":
    dest = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("V2M_MODELS", "models")
    for n in sys.argv[2:] or list(MODELS):
        print(fetch(dest, n))

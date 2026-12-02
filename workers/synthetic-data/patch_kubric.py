"""Build-time patch of the pinned Kubric checkout: drop its TensorFlow dependency.

Kubric uses TensorFlow only for tf.io.gfile (open and copy files). The worker
reads and writes local paths, so those calls become plain open and shutil, and
a 500 MB wheel never enters the image. Fails the build if a pattern is missing.
"""
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
FILES = ["kubric/file_io.py", "kubric/simulator/pybullet.py", "kubric/assets/asset_source.py", "kubric/renderer/blender.py"]
for rel in FILES:
    path = root / rel
    src = path.read_text()
    out = src.replace("import tensorflow as tf\n", "import shutil\n")
    out = out.replace("using tf.io.gfile (", "using open (")
    out = out.replace("tf.io.gfile.GFile(", "open(")
    out = re.sub(r"tf\.io\.gfile\.copy\(([^,()]+(?:\([^()]*\))?),\s*([^,()]+(?:\([^()]*\))?)(?:,\s*overwrite=True)?\)", r"shutil.copyfile(\1, \2)", out)
    if "tf." in out or "tensorflow" in out:
        sys.exit(f"{rel}: tensorflow reference left after patch")
    path.write_text(out)
utils = root / "kubric/utils.py"
text = utils.read_text()
patched = re.sub(r"  # -- report generated_images to hyperparameter tuner\n  import hypertune.*?metric_value=42\)\n", "", text, flags=re.S)
if patched == text:
    sys.exit("kubric/utils.py: hypertune block not found")
utils.write_text(patched)
print("kubric patched")

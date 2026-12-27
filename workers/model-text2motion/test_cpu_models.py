"""The CPU image carries MoMask only (Dockerfile.cpu sets TEXT2MOTION_MODELS and
TEXT2MOTION_DEFAULT_MODEL to momask). A request naming MDM, or none, must then
run on MoMask instead of trying to load a backend the image does not have, and
the device follows TEXT2MOTION_DEVICE.

    python3 test_cpu_models.py
"""

import importlib
import os
import sys
import tempfile

with tempfile.TemporaryDirectory() as files:
    os.environ.update({
        "API_KEY": "test-key",
        "FILES_DIR": files,
        "PUBLIC_FILES_BASE": "https://t2m.example/files",
        "TEXT2MOTION_MODELS": "momask",
        "TEXT2MOTION_DEFAULT_MODEL": "momask",
        "TEXT2MOTION_DEVICE": "cpu",
    })
    os.environ.pop("GCS_BUCKET", None)
    sys.modules.pop("main", None)
    main = importlib.import_module("main")

    assert main.CANONICAL_MODELS == ("momask",), main.CANONICAL_MODELS
    assert main.DEFAULT_MODEL == "momask", main.DEFAULT_MODEL
    for asked in (None, "", "mdm", "MDM", "momask", "unknown"):
        assert main.canonical_model(asked) == "momask", asked
    assert main._device() == "cpu"

    # A default naming a backend the image lacks falls back to one it has.
    os.environ["TEXT2MOTION_DEFAULT_MODEL"] = "mdm"
    sys.modules.pop("main", None)
    main = importlib.import_module("main")
    assert main.DEFAULT_MODEL == "momask", main.DEFAULT_MODEL

print("test_cpu_models: all checks pass")

import os
import tempfile

# main.py reads its settings when it is imported.
os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = tempfile.mkdtemp(prefix="texture-test-")
os.environ["PUBLIC_FILES_BASE"] = "http://localhost:8080/files"
for name in ("GCS_BUCKET", "BACKEND", "HF_TOKEN", "INPAINT_SPACE", "INPAINT_STEPS",
             "MAX_CONCURRENT", "MAX_WAITING", "JOB_TIMEOUT_S"):
    os.environ.pop(name, None)

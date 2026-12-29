import os
import tempfile

os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = tempfile.mkdtemp(prefix="panodepth-test-")
os.environ["PUBLIC_FILES_BASE"] = "https://depth.example/files"
os.environ.pop("GCS_BUCKET", None)
# The image build has real weights at the default path. The tests must not depend on them.
os.environ["WEIGHTS_PATH"] = "/nonexistent/model.pt"

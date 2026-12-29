"""The downloader against a local server, and the template builder on a tiny
made-up face model: python test_download_assets.py
"""

import hashlib
import http.server
import shutil
import sys
import tempfile
import threading
from pathlib import Path

import numpy as np

import build_arkit_template
import download_assets
from blendshapes import load_template

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


class Host(http.server.BaseHTTPRequestHandler):
    tokens: list = []

    def do_GET(self):
        self.tokens.append((self.path, self.headers["authorization"]))
        if self.path.startswith("/gated"):
            self.send_response(403)
        elif self.path.startswith("/hub"):
            self.send_response(302)
            # The same server under another host name.
            self.send_header("location", f"http://localhost:{self.server.server_port}/store")
        else:
            self.send_response(200)
        self.end_headers()
        if self.path == "/store":
            self.wfile.write(b"weights")

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Host)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{server.server_port}"


def fails(call, expected: str) -> bool:
    try:
        call()
    except RuntimeError as exc:
        return expected in str(exc)
    return False


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    good = hashlib.sha256(b"weights").hexdigest()
    download_assets.fetch(f"{BASE}/hub", root / "a" / "bw.pth", good, token="secret")
    check("a file is downloaded", (root / "a" / "bw.pth").read_bytes() == b"weights")
    check("the token stays with the first host",
          Host.tokens == [("/hub", "Bearer secret"), ("/store", None)], str(Host.tokens))
    download_assets.fetch(f"{BASE}/hub", root / "a" / "bw.pth", good)
    check("a correct file is not fetched again", len(Host.tokens) == 2)
    # The image links these folders to a volume that may be empty.
    (root / "volume").mkdir()
    (root / "link").symlink_to(root / "volume" / "weights")
    download_assets.fetch(f"{BASE}/store", root / "link" / "bw.pth", good)
    check("a link to a missing folder is filled", (root / "volume" / "weights" / "bw.pth").is_file())
    shutil.rmtree(root / "volume")
    (root / "link").unlink()
    check("a wrong checksum is refused",
          fails(lambda: download_assets.fetch(f"{BASE}/hub", root / "b.pth", "0" * 64), "checksum"))
    check("and leaves nothing behind", [p.name for p in root.iterdir()] == ["a"])
    download_assets.BONES = f"{BASE}/gated"
    check("a missing permission is explained",
          fails(lambda: download_assets.fetch_bones(root / "m", "secret"), "Ask for access"))
    check("a missing token is explained", fails(lambda: download_assets.fetch_bones(root / "m", ""), "HF_TOKEN"))

    # ── the template builder ─────────────────────────────────────────────────
    model = root / "FaceXModel"
    model.mkdir()

    def obj(name: str, up: float) -> None:
        (model / f"{name}.obj").write_text(f"v 0 {up} 0\nv 2 {up} 0\nvt 0 0\nf 1 2 1\n")

    obj("generic_neutral_mesh", 0)
    for sources in build_arkit_template.ICT_SOURCES.values():
        for source in sources:
            if source != "tongueOut":
                obj(source, 1)
    build_arkit_template.build(str(root), str(root / "t.npz"))
    template = load_template(str(root / "t.npz"))
    index = template["names"].index
    check("all 52 shapes are written", len(template["names"]) == 52)
    check("the head is centred", np.allclose(template["verts"], [[-1, 0, 0], [1, 0, 0]]))
    check("a one-sided shape is copied", np.allclose(template["deltas"][index("jawOpen")], [0, 1, 0]))
    check("two halves are added", np.allclose(template["deltas"][index("browInnerUp")], [0, 2, 0]))
    check("tongueOut is zero", not template["deltas"][index("tongueOut")].any())
    (model / "browInnerUp_L.obj").unlink()
    check("a missing half is an error",
          fails(lambda: build_arkit_template.build(str(root), str(root / "t.npz")), "browInnerUp"))

print(f"\n{PASS} checks passed")

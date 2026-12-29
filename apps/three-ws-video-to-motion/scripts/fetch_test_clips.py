"""Download the test/benchmark clips listed in tests/clips.json and verify their SHA-256.

The clips are CC BY / CC BY-SA / CC0 videos from Wikimedia Commons (authors and licenses in
tests/clips.json). They are used only for testing and are not redistributed in this repository.
Downloads are sequential and spaced out to respect Wikimedia's rate limits.

Usage: python scripts/fetch_test_clips.py [DEST_DIR]   (default: .cache/clips)
"""
import hashlib
import json
import os
import shutil
import sys
import time
import urllib.request

UA = {"User-Agent": "three-ws-video-to-motion-tests/0.1"}
here = os.path.dirname(os.path.abspath(__file__))
dest = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "..", ".cache", "clips")
os.makedirs(dest, exist_ok=True)
clips = json.load(open(os.path.join(here, "..", "tests", "clips.json")))
for c in clips:
    path = os.path.join(dest, c["file"])
    if os.path.exists(path) and hashlib.sha256(open(path, "rb").read()).hexdigest() == c["sha256"]:
        continue
    for attempt in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(c["url"], headers=UA), timeout=120) as r, open(path + ".part", "wb") as f:
                shutil.copyfileobj(r, f)
            break
        except Exception as e:  # 429 from Wikimedia: back off
            print("retry", c["file"], e, file=sys.stderr)
            time.sleep(30 * (attempt + 1))
    else:
        sys.exit(f"could not download {c['file']}")
    got = hashlib.sha256(open(path + ".part", "rb").read()).hexdigest()
    if got != c["sha256"]:
        os.remove(path + ".part")
        sys.exit(f"{c['file']}: sha256 mismatch")
    os.replace(path + ".part", path)
    print("ok", c["file"])
    time.sleep(10)
print("all clips in", os.path.abspath(dest))

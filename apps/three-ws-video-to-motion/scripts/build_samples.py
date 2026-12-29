"""Build the CC0 sample motions shipped in src/v2m/samples_data/ (list_sample_motions).

Each sample is captured with the real pipeline from a CC0 video on Wikimedia Commons (tests/clips.json) and
stored with every output file, a looped version where the move is cyclic, and its source in sample.json.
The motions are CC0 like their sources.

Usage: python scripts/build_samples.py CLIPS_DIR [MODELS_DIR]
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "src"))

from v2m.motion.loop import make_loop  # noqa: E402
from v2m.pipeline import CaptureOptions, capture  # noqa: E402
from v2m.service.jobs import write_motion_outputs  # noqa: E402

OUT = os.path.join(HERE, "..", "src", "v2m", "samples_data")

# id, clip file, trim, person, rig, loop, title, description
SAMPLES = [
    ("sample_igbo_dance", "beautiful-igbo-cultural-dancers.webm", (0.0, 8.0), None, "mannequin", True,
     "Igbo cultural dance (loop)",
     "A dancer's rhythmic steps and arm swings from a performance of Igbo cultural dancers, made into a seamless "
     "in-place loop."),
    ("sample_igbo_dance_walk", "beautiful-igbo-cultural-dancers.webm", (0.0, 12.0), None, "blocky", False,
     "Igbo cultural dance (with travel)",
     "The same performance as a 12-second clip with root motion kept: the dancer steps forward with the group."),
    ("sample_poi_juggling", "juggling-with-swing-poi.webm", (12.0, 20.0), None, "mannequin", False,
     "Swing poi juggling",
     "A standing performer swinging poi in a dim room: steady stance, fast circling arms. The quality report shows "
     "what low light and partly hidden legs do to a capture."),
]


def main() -> None:
    clips_dir = sys.argv[1]
    if len(sys.argv) > 2:
        os.environ["V2M_MODELS"] = sys.argv[2]
    meta = {c["file"]: c for c in json.load(open(os.path.join(HERE, "..", "tests", "clips.json")))}
    os.makedirs(OUT, exist_ok=True)
    for sid, file, (a, b), person, rig, loop, title, desc in SAMPLES:
        src = meta[file]
        if src["license"] != "CC0":
            raise SystemExit(f"{file} is {src['license']}; samples must come from CC0 videos")
        dest = os.path.join(OUT, sid)
        shutil.rmtree(dest, ignore_errors=True)
        with tempfile.TemporaryDirectory() as work:
            res = capture(os.path.join(clips_dir, file), CaptureOptions(person=person, trim_start=a, trim_end=b), work)
            report = dict(res.report)
            report["people"] = res.people
            motion = res.motion
            offset = 0.0
            if loop:
                motion, info = make_loop(motion, in_place=True)
                report["loop"] = info
                offset = info["start_s"]
            files = write_motion_outputs(motion, rig, dest, report, preview_video=res.preview_path,
                                         video_offset=offset, kind="loop" if loop else "capture", root_motion=not loop)
        with open(os.path.join(dest, "sample.json"), "w") as f:
            json.dump({"title": title, "description": desc, "license": "CC0-1.0",
                       "source": {"title": src["title"], "page": src["page"], "author": src["author"],
                                  "license": src["license"], "trim_s": [a, b]}}, f, indent=1)
        print(sid, files["files"], {k: report.get(k) for k in ("tracked_share", "jitter_mm", "warnings")})


if __name__ == "__main__":
    main()

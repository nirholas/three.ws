#!/usr/bin/env python3
"""Test double for native/a2f_serve: speaks the same line protocol without a GPU.

It answers 30 frames per second of
audio; jawOpen follows the loudness of each frame's window and the other poses
carry the emotion vector, so a test can see audio and emotion reach the output.

Behaviour switches, from the environment:
  FAKE_A2F_FAIL=<reason>     answer FAIL <reason> at start and exit 1
  FAKE_A2F_CRASH_ON=<n>      exit without answering on the n-th request
  FAKE_A2F_CRASH_ONCE=<path> exit on the first request unless <path> exists
                             (created on the way out), so a restart then serves
  FAKE_A2F_ERROR_ON=<n>      answer ERROR on the n-th request and keep running
  FAKE_A2F_HANG_ON=<n>       never answer the n-th request
  FAKE_A2F_GARBLE_ONCE=<path> as CRASH_ONCE, but send a broken reply with
                             lines left over and keep running
  FAKE_A2F_NAN=1             answer weights that are not numbers
  FAKE_A2F_DELAY=<seconds>   wait before READY and before each answer
  FAKE_A2F_MODEL_JSON_MUST_HAVE=<file>  FAIL unless model.json names this engine
                             file and it exists

It always refuses to start when it can see API_KEY.
"""

import json
import os
import struct
import sys
import time

POSES = ["jawOpen", "mouthClose", "browInnerUp"]
EMOTION_SIZE = 10
RATE = 16000


def main() -> int:
    out = sys.stdout
    if len(sys.argv) < 2:
        out.write("FAIL usage\n")
        out.flush()
        return 1
    if os.environ.get("FAKE_A2F_FAIL"):
        out.write(f"FAIL {os.environ['FAKE_A2F_FAIL']}\n")
        out.flush()
        return 1
    if "API_KEY" in os.environ:
        out.write("FAIL the service key reached the native process\n")
        out.flush()
        return 1
    must = os.environ.get("FAKE_A2F_MODEL_JSON_MUST_HAVE")
    if must:
        model = json.load(open(sys.argv[1]))
        if model.get("networkPath") != must or not os.path.isfile(os.path.join(os.path.dirname(sys.argv[1]), must)):
            out.write(f"FAIL engine {must} not loadable\n")
            out.flush()
            return 1
    crash_on = int(os.environ.get("FAKE_A2F_CRASH_ON", "0"))
    error_on = int(os.environ.get("FAKE_A2F_ERROR_ON", "0"))
    hang_on = int(os.environ.get("FAKE_A2F_HANG_ON", "0"))
    delay = float(os.environ.get("FAKE_A2F_DELAY", "0"))
    time.sleep(delay)

    out.write(f"READY {len(POSES)} {EMOTION_SIZE} 30 1 {RATE}\n")
    for p in POSES:
        out.write(p + "\n")
    out.flush()

    stdin = sys.stdin.buffer
    n = 0
    while True:
        line = stdin.readline()
        if not line:
            return 0
        line = line.decode().strip()
        if line == "QUIT":
            return 0
        parts = line.split()
        if len(parts) < 3 or parts[0] != "ANIMATE":
            out.write("ERROR bad request line\n")
            out.flush()
            continue
        samples, n_emotion = int(parts[1]), int(parts[2])
        emotion = [float(v) for v in parts[3 : 3 + n_emotion]]
        pcm = struct.unpack(f"<{samples}f", stdin.read(samples * 4))
        n += 1
        time.sleep(delay)
        if crash_on and n == crash_on:
            return 3
        once = os.environ.get("FAKE_A2F_CRASH_ONCE")
        if once and not os.path.exists(once):
            open(once, "w").close()
            return 3
        garble = os.environ.get("FAKE_A2F_GARBLE_ONCE")
        if garble and not os.path.exists(garble):
            open(garble, "w").close()
            out.write("FRAMES 2 3 1.0\n0 0.5\nleft over\n")
            out.flush()
            continue
        if hang_on and n == hang_on:
            time.sleep(3600)
        if error_on and n == error_on:
            out.write("ERROR inference exploded\n")
            out.flush()
            continue
        frames = samples * 30 // RATE
        hop = RATE / 30
        out.write(f"FRAMES {frames} {len(POSES)} 12.5\n")
        for i in range(frames):
            win = pcm[int(i * hop) : int((i + 1) * hop)] or (0.0,)
            loud = sum(abs(v) for v in win) / len(win)
            if os.environ.get("FAKE_A2F_NAN"):
                loud = float("nan")
            e0 = emotion[0] if emotion else 0.0
            e6 = emotion[6] if len(emotion) > 6 else 0.0
            out.write(f"{int(i * hop)} {loud * 2:.5f} {e0:.5f} {e6:.5f}\n")
        out.flush()


if __name__ == "__main__":
    sys.exit(main())

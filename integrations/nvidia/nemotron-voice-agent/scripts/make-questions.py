#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
"""Speak scripts/questions.txt with NVIDIA Magpie TTS, one 16 kHz mono WAV per line.

The output is the simulated caller for measure-sync.mjs (and a valid dataset
for the blueprint's own benchmarking_tools/scaling-perf/benchmark.py). Run it
with the blueprint's Python, which already has the Riva client:

    cd /path/to/nemotron-voice-agent
    uv run --no-sync python /path/to/scripts/make-questions.py ./questions

The caller uses Magpie's Jason voice so it never sounds like the agent (Aria).
NVIDIA_API_KEY comes from the environment or the blueprint's .env.
"""

from __future__ import annotations

import argparse
import os
import sys
import wave
from pathlib import Path

import riva.client
from dotenv import load_dotenv

# NVIDIA's hosted Magpie TTS Multilingual function on NVCF.
MAGPIE_FUNCTION_ID = "877104f7-e885-42b9-8de8-f6e4c6303969"
HERE = Path(__file__).resolve().parent


def main() -> int:
    """Synthesize every question and write NN.wav files."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out", help="directory to write NN.wav files into")
    parser.add_argument("--voice", default="Magpie-Multilingual.EN-US.Jason")
    parser.add_argument("--lines", default=str(HERE / "questions.txt"))
    parser.add_argument("--rate", type=int, default=16000)
    args = parser.parse_args()

    load_dotenv(".env")
    key = os.environ.get("NVIDIA_API_KEY")
    if not key:
        print("make-questions: set NVIDIA_API_KEY or run from the blueprint directory with its .env", file=sys.stderr)
        return 1

    auth = riva.client.Auth(
        uri="grpc.nvcf.nvidia.com:443",
        use_ssl=True,
        metadata_args=[["function-id", MAGPIE_FUNCTION_ID], ["authorization", f"Bearer {key}"]],
    )
    tts = riva.client.SpeechSynthesisService(auth)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    lines = [line.strip() for line in Path(args.lines).read_text().splitlines() if line.strip()]
    for i, text in enumerate(lines, 1):
        reply = tts.synthesize(text, voice_name=args.voice, language_code="en-US", sample_rate_hz=args.rate)
        path = out / f"{i:02d}.wav"
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(args.rate)
            w.writeframes(reply.audio)
        print(f"{path}  {len(reply.audio) / 2 / args.rate:.2f} s  {text}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

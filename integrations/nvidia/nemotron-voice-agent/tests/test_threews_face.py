# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0

"""Tests for the three.ws face overlay, run inside a blueprint checkout it was applied to.

    cd /path/to/nemotron-voice-agent
    uv run --no-sync python -m pytest -q /path/to/three.ws/integrations/nvidia/nemotron-voice-agent/tests

``scripts/verify.sh`` does this against a fresh clone. The audio fixtures are
real replies synthesized by NVIDIA Magpie TTS Multilingual (voice Aria), the
speech lane the blueprint's Generic Assistant uses; see
``tests/fixtures/README.md``.
"""

from __future__ import annotations

import wave
from pathlib import Path

import pytest
from nemotron_voice_agent.pipecat.examples.generic import pipeline as generic_pipeline
from nemotron_voice_agent.pipecat.examples.threews_face import pipeline as face
from nemotron_voice_agent.pipecat.runtime import examples_registry
from pipecat.frames.frames import (
    TTSAudioRawFrame,
    TTSStartedFrame,
    TTSStoppedFrame,
    TTSTextFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.processors.filters.identity_filter import IdentityFilter
from pipecat.processors.frameworks.rtvi import RTVIServerMessageFrame
from pipecat.runner.types import RunnerArguments
from pipecat.services.nvidia.tts import NvidiaTTSService
from pipecat.tests.utils import run_test
from pipecat_threews import ThreeWsAvatarProcessor

FIXTURES = Path(__file__).parent / "fixtures"


def magpie_tts() -> NvidiaTTSService:
    """The blueprint's own TTS service class; constructing it opens no connection."""
    return NvidiaTTSService(api_key="constructed-only-no-request-is-made")


def read_wav(name: str) -> tuple[bytes, int]:
    """Return the PCM bytes and sample rate of a fixture."""
    with wave.open(str(FIXTURES / name), "rb") as w:
        assert w.getnchannels() == 1
        assert w.getsampwidth() == 2
        return w.readframes(w.getnframes()), w.getframerate()


def audio_frames(pcm: bytes, sample_rate: int, chunk_ms: int = 20) -> list[TTSAudioRawFrame]:
    """Split PCM into the 20 ms chunks a streaming TTS service pushes."""
    step = sample_rate * 2 * chunk_ms // 1000
    return [
        TTSAudioRawFrame(audio=pcm[i : i + step], sample_rate=sample_rate, num_channels=1)
        for i in range(0, len(pcm), step)
    ]


def test_registry_lists_the_example_with_the_overlay_bot():
    """apply.py registered the example where the blueprint looks it up."""
    example = examples_registry.find("threews-face")
    assert example["key"] == "threews-face"
    assert example["bot"] == "nemotron_voice_agent.pipecat.examples.threews_face.pipeline:bot"


def test_generic_pipeline_builds_through_face_pipeline():
    """Importing the overlay rebinds the name the Generic Assistant builds its pipeline from."""
    assert generic_pipeline.Pipeline is face.FacePipeline
    assert issubclass(face.FacePipeline, Pipeline)


def test_outside_a_face_session_the_pipeline_is_unchanged():
    """A Generic Assistant session in the same process gets exactly its own processors."""
    tts = magpie_tts()
    before, after = IdentityFilter(), IdentityFilter()
    built = face.FacePipeline([before, tts, after])
    assert built.processors[1:-1] == [before, tts, after]


def test_inside_a_face_session_the_avatar_processor_follows_tts():
    """The processor lands right after the TTS service, in RTVI mode, on the avatar topic."""
    tts = magpie_tts()
    before, after = IdentityFilter(), IdentityFilter()
    token = face._FACE_SESSION.set(True)
    try:
        built = face.FacePipeline([before, tts, after])
    finally:
        face._FACE_SESSION.reset(token)
    inner = built.processors[1:-1]
    assert inner[:2] == [before, tts]
    assert isinstance(inner[2], ThreeWsAvatarProcessor)
    assert inner[3] is after
    assert len(inner) == 4


def test_a_pipeline_without_tts_is_refused():
    """No TTS means nothing for the face to follow; fail loudly, not silently."""
    with pytest.raises(RuntimeError, match="needs a TTS service"):
        face.with_avatar_processor([IdentityFilter(), IdentityFilter()])


def test_session_body_uses_the_face_prompt_unless_the_client_sent_one():
    """The face prompt fills an empty body; client prompt text always wins."""
    filled = face.face_session_body({"pipeline_mode": "threews-face"})
    assert filled["prompt_key"] == "threews_face_assistant"
    assert "avatar" in filled["prompt_content"]
    kept = face.face_session_body({"prompt_content": "Answer in French."})
    assert kept["prompt_content"] == "Answer in French."
    assert face.face_session_body(None)["prompt_key"] == "threews_face_assistant"


@pytest.mark.asyncio
async def test_bot_builds_the_generic_session_with_the_face(monkeypatch):
    """bot() runs the Generic Assistant's bot with the face flag set, and clears it after."""
    seen: dict = {}

    async def generic_bot(runner_args):
        # The Generic Assistant builds its pipeline from its module-global name.
        seen["pipeline"] = generic_pipeline.Pipeline([IdentityFilter(), magpie_tts(), IdentityFilter()])
        seen["body"] = runner_args.body

    monkeypatch.setattr(generic_pipeline, "bot", generic_bot)
    args = RunnerArguments()
    args.body = {"pipeline_mode": "threews-face"}
    await face.bot(args)
    assert any(isinstance(p, ThreeWsAvatarProcessor) for p in seen["pipeline"].processors)
    assert seen["body"]["prompt_key"] == "threews_face_assistant"
    assert face._FACE_SESSION.get() is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("fixture", "text", "gesture"),
    [
        ("magpie-aria-greeting.wav", ["Hello!", "I'm Nemotron, speaking through a three.ws avatar."], "wave"),
        ("magpie-aria-agree.wav", ["Yes, I can help with that."], "nod"),
        ("magpie-aria-farewell.wav", ["Thanks for talking with me.", "Goodbye!"], "wave"),
    ],
)
async def test_real_magpie_audio_passes_through_untouched(fixture, text, gesture):
    """Every audio frame leaves the processor byte-identical and in order; cues follow the reply."""
    pcm, sample_rate = read_wav(fixture)
    chunks = audio_frames(pcm, sample_rate)
    assert len(chunks) > 40
    processor = face.with_avatar_processor([magpie_tts()])[1]

    # Magpie through the blueprint: one TTSTextFrame per sentence, no inter-frame spaces.
    frames = [TTSStartedFrame()]
    frames += [TTSTextFrame(sentence, "sentence") for sentence in text]
    frames += chunks
    frames.append(TTSStoppedFrame())
    down, _ = await run_test(processor, frames_to_send=frames)

    out_audio = [f for f in down if isinstance(f, TTSAudioRawFrame)]
    assert [f.audio for f in out_audio] == [f.audio for f in chunks]
    assert b"".join(f.audio for f in out_audio) == pcm
    assert all(f.sample_rate == sample_rate for f in out_audio)

    cues = [f.data for f in down if isinstance(f, RTVIServerMessageFrame)]
    assert all(c["source"] == face.AVATAR_TOPIC for c in cues)
    assert {"source": face.AVATAR_TOPIC, "type": "transcript", "text": " ".join(text)} in cues
    assert {"source": face.AVATAR_TOPIC, "type": "gesture", "name": gesture} in cues
    # The cues are published at the end of the reply, after its last audio frame.
    last_audio = max(i for i, f in enumerate(down) if isinstance(f, TTSAudioRawFrame))
    first_cue = min(i for i, f in enumerate(down) if isinstance(f, RTVIServerMessageFrame))
    assert first_cue > last_audio

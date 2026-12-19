# Copyright 2026 three.ws
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""``ThreeWsAvatarProcessor`` behind Pipecat's own Grok Voice realtime service.

``examples/grok_realtime_bot.py`` puts the processor after
``GrokRealtimeLLMService`` (speech to speech, no separate STT or TTS). That
service does not emit frames in the order a cascade TTS service does: it
turns xAI's ``response.output_audio_transcript.delta`` events into
``TTSTextFrame`` s as they arrive and only pushes ``TTSStartedFrame`` on the
first ``response.output_audio.delta``. xAI streams the transcript ahead of
the audio, so the opening words of a reply reach the processor *before* the
turn has started.

These tests replay a recorded xAI server event sequence (the documented
Grok Voice realtime event shapes, no network) through the real upstream
service's receive loop, then hand the exact frames it produced to the
processor, so an upstream change in frame order fails here instead of
silently clipping what the avatar says.
"""

from __future__ import annotations

import asyncio
import base64
import importlib.util
import json
from pathlib import Path

import pytest
from pipecat.frames.frames import (
    Frame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    OutputTransportMessageUrgentFrame,
    SystemFrame,
    TranscriptionFrame,
    TTSStartedFrame,
    TTSStoppedFrame,
    TTSTextFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.services.xai.realtime import events
from pipecat.services.xai.realtime.llm import GrokRealtimeLLMService
from pipecat.tests.utils import SleepFrame, run_test
from pipecat.transports.livekit.transport import LiveKitParams, LiveKitTransport

from pipecat_threews.avatar import ThreeWsAvatarProcessor

# 10 ms of 24 kHz 16-bit mono silence, the shape of one xAI audio delta.
_AUDIO_DELTA = base64.b64encode(b"\x00\x00" * 240).decode()


def _assistant_turn(response_id: str, item_id: str, words: list[str]) -> list[dict]:
    """A reply as xAI streams it: first transcript delta, then audio, then the rest."""
    first, *rest = words
    seq: list[dict] = [
        {
            "type": "response.output_audio_transcript.delta",
            "event_id": f"{response_id}-t0",
            "response_id": response_id,
            "item_id": item_id,
            "delta": first,
        },
        {
            "type": "response.output_audio.delta",
            "event_id": f"{response_id}-a0",
            "response_id": response_id,
            "item_id": item_id,
            "output_index": 0,
            "content_index": 0,
            "delta": _AUDIO_DELTA,
        },
    ]
    for i, word in enumerate(rest, start=1):
        seq.append(
            {
                "type": "response.output_audio_transcript.delta",
                "event_id": f"{response_id}-t{i}",
                "response_id": response_id,
                "item_id": item_id,
                "delta": word,
            }
        )
    seq += [
        {
            "type": "response.output_audio.done",
            "event_id": f"{response_id}-ad",
            "response_id": response_id,
            "item_id": item_id,
        },
        {
            "type": "response.output_audio_transcript.done",
            "event_id": f"{response_id}-td",
            "response_id": response_id,
            "item_id": item_id,
        },
    ]
    return seq


class _RecordedSocket:
    """Async-iterable stand-in for the websocket, yielding recorded server events."""

    def __init__(self, server_events: list[dict]) -> None:
        self._messages = [json.dumps(e) for e in server_events]

    def __aiter__(self):
        return self._iterate()

    async def _iterate(self):
        for message in self._messages:
            yield message


async def _frames_grok_emits(
    server_events: list[dict], *, directions: list | None = None
) -> list[Frame]:
    """Run the real ``GrokRealtimeLLMService`` receive loop over recorded events.

    ``directions``, when given, collects the direction each frame was pushed in
    (``None`` for a broadcast, which goes both ways).
    """
    service = GrokRealtimeLLMService(
        api_key="replay-only",
        settings=GrokRealtimeLLMService.Settings(
            session_properties=events.SessionProperties(
                voice="eve",
                audio=events.AudioConfiguration(
                    input=events.AudioInput(format=events.PCMAudioFormat(rate=16000)),
                    output=events.AudioOutput(format=events.PCMAudioFormat(rate=24000)),
                ),
            )
        ),
    )
    emitted: list[Frame] = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        emitted.append(frame)
        if directions is not None:
            directions.append(direction)

    async def capture_broadcast(frame_cls, **kwargs):
        emitted.append(frame_cls(**kwargs))
        if directions is not None:
            directions.append(None)

    service.push_frame = capture
    service.broadcast_frame = capture_broadcast
    service._websocket = _RecordedSocket(server_events)
    await service._receive_task_handler()
    return emitted


def _published(frames) -> list[dict]:
    return [f.message for f in frames if isinstance(f, OutputTransportMessageUrgentFrame)]


@pytest.mark.asyncio
async def test_grok_emits_the_opening_words_before_the_turn_starts():
    """Pin the upstream frame order the processor has to cope with."""
    frames = await _frames_grok_emits(_assistant_turn("r1", "a1", ["Hello! ", "I'm here."]))
    kinds = [
        type(f) for f in frames if isinstance(f, TTSStartedFrame | TTSTextFrame | TTSStoppedFrame)
    ]
    assert kinds == [TTSTextFrame, TTSStartedFrame, TTSTextFrame, TTSStoppedFrame]


@pytest.mark.asyncio
async def test_grok_reply_publishes_the_whole_transcript_and_its_gesture():
    """The first transcript delta must not be lost to the late TTSStartedFrame."""
    frames = await _frames_grok_emits(
        _assistant_turn("r1", "a1", ["Hello! ", "Mount Everest ", "is the tallest mountain."])
    )

    down_frames, _ = await run_test(ThreeWsAvatarProcessor(), frames_to_send=frames)

    assert _published(down_frames) == [
        {"type": "transcript", "text": "Hello! Mount Everest is the tallest mountain."},
        {"type": "gesture", "name": "wave"},
    ]


@pytest.mark.asyncio
async def test_interrupted_grok_reply_does_not_leak_into_the_next_one():
    """Text from a reply the user talked over is dropped, not prefixed to the next."""
    interrupted = await _frames_grok_emits(_assistant_turn("r1", "a1", ["Well, ", "the answer"]))
    # Barge-in lands before xAI's audio.done: keep everything up to the
    # TTSStoppedFrame, which a truncated response never sends.
    cut = next(i for i, f in enumerate(interrupted) if isinstance(f, TTSStoppedFrame))
    second = await _frames_grok_emits(_assistant_turn("r2", "a2", ["Yes, ", "go ahead."]))

    down_frames, _ = await run_test(
        ThreeWsAvatarProcessor(),
        frames_to_send=[*interrupted[:cut], SleepFrame(sleep=0.05), InterruptionFrame(), *second],
    )

    assert _published(down_frames) == [
        {"type": "transcript", "text": "Yes, go ahead."},
        {"type": "gesture", "name": "nod"},
    ]


class _Emit(SystemFrame):
    """Test-only marker: tells ``_GrokAt`` to push recorded frame ``index``."""

    def __init__(self, index: int) -> None:
        super().__init__()
        self.index = index


class _GrokAt(FrameProcessor):
    """Stands where ``GrokRealtimeLLMService`` sits and re-pushes the frames it emitted.

    Each frame goes out in the direction the real service pushed it, so the
    upstream transcription frames reach whatever sits *before* the service,
    exactly as in ``examples/grok_realtime_bot.py``.
    """

    def __init__(self, frames: list[Frame], directions: list) -> None:
        super().__init__()
        self._frames = frames
        self._directions = directions

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if not isinstance(frame, _Emit):
            await self.push_frame(frame, direction)
            return
        recorded = self._frames[frame.index]
        sent = self._directions[frame.index]
        if sent is None:  # a broadcast: the user aggregator gets it upstream
            await self.push_frame(recorded, FrameDirection.UPSTREAM)
        else:
            await self.push_frame(recorded, sent)


def _user_turn(item_id: str, interim: list[str], final: str) -> list[dict]:
    """A caller's turn as xAI streams it: VAD start, cumulative interim text, VAD stop, final text."""
    seq: list[dict] = [
        {
            "type": "input_audio_buffer.speech_started",
            "event_id": f"{item_id}-s",
            "audio_start_ms": 0,
            "item_id": item_id,
        }
    ]
    seq += [
        {
            "type": "conversation.item.input_audio_transcription.updated",
            "event_id": f"{item_id}-u{i}",
            "item_id": item_id,
            "transcript": text,
        }
        for i, text in enumerate(interim)
    ]
    seq.append(
        {
            "type": "input_audio_buffer.speech_stopped",
            "event_id": f"{item_id}-e",
            "audio_end_ms": 1400,
            "item_id": item_id,
        }
    )
    if final:
        seq.append(
            {
                "type": "conversation.item.input_audio_transcription.completed",
                "event_id": f"{item_id}-c",
                "item_id": item_id,
                "transcript": final,
            }
        )
    return seq


async def _avatar_messages_for_user_turns(server_events: list[dict], *, tap: bool = True):
    """Replay a caller's turns through aggregator, tap, Grok's frames and the processor."""
    directions: list = []
    frames = await _frames_grok_emits(server_events, directions=directions)
    service = GrokRealtimeLLMService(api_key="replay-only")
    aggregators = LLMContextAggregatorPair(LLMContext())
    avatar = ThreeWsAvatarProcessor()
    stages = [aggregators.user()]
    if tap:
        stages.append(avatar.user_transcript_tap())
    stages += [_GrokAt(frames, directions), avatar]

    to_send: list[Frame] = [service.service_metadata_frame(), SleepFrame(sleep=0.05)]
    for i in range(len(frames)):
        to_send += [_Emit(i), SleepFrame(sleep=0.05)]
    to_send.append(SleepFrame(sleep=0.2))

    down_frames, _ = await run_test(Pipeline(stages), frames_to_send=to_send)
    return frames, _published(down_frames)


@pytest.mark.asyncio
async def test_grok_sends_the_callers_words_upstream_only():
    """Pin why the tap exists: the transcript never flows past the service."""
    directions: list = []
    frames = await _frames_grok_emits(
        _user_turn("u1", ["what is the"], "What is the tallest mountain?"), directions=directions
    )
    text_dirs = [
        d
        for f, d in zip(frames, directions)
        if isinstance(f, TranscriptionFrame | InterimTranscriptionFrame)
    ]
    assert text_dirs == [FrameDirection.UPSTREAM, FrameDirection.UPSTREAM]


@pytest.mark.asyncio
async def test_grok_server_vad_reaches_the_avatar_with_the_callers_words():
    """Grok's speech_started/stopped become listen events carrying this turn's text.

    xAI only completes the transcript after speech_stopped, so the latest
    interim text is what ``speech_ended`` can carry; it reaches the
    processor through ``user_transcript_tap()`` placed before the service.
    """
    _, published = await _avatar_messages_for_user_turns(
        _user_turn(
            "u1",
            ["what is the", "what is the tallest mountain"],
            "What is the tallest mountain?",
        )
    )

    assert published == [
        {"type": "speech_started"},
        {"type": "speech_ended", "transcript": "what is the tallest mountain"},
    ]


@pytest.mark.asyncio
async def test_late_final_transcript_never_lands_on_the_next_turn():
    """Turn one's late final text must not be reported for a silent turn two."""
    _, published = await _avatar_messages_for_user_turns(
        _user_turn("u1", ["hello there"], "Hello there.") + _user_turn("u2", [], "")
    )

    assert published == [
        {"type": "speech_started"},
        {"type": "speech_ended", "transcript": "hello there"},
        {"type": "speech_started"},
        {"type": "speech_ended", "transcript": ""},
    ]


@pytest.mark.asyncio
async def test_without_the_tap_the_listen_events_still_arrive():
    """The tap only adds text; listen events never depend on it."""
    _, published = await _avatar_messages_for_user_turns(_user_turn("u1", ["hi"], "Hi."), tap=False)

    assert published == [
        {"type": "speech_started"},
        {"type": "speech_ended", "transcript": ""},
    ]


def _load_example():
    path = Path(__file__).resolve().parent.parent / "examples" / "grok_realtime_bot.py"
    spec = importlib.util.spec_from_file_location("grok_realtime_bot", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_example_configures_grok_voice_with_the_avatar_persona():
    """The example's service is Grok Voice realtime with its voice and instructions."""
    example = _load_example()
    llm = example.build_grok_service("key-from-env", voice="rex")

    assert isinstance(llm, GrokRealtimeLLMService)
    assert llm._settings.model == "grok-voice-latest"
    assert llm._settings.session_properties.voice == "rex"
    assert llm._settings.session_properties.instructions == example.INSTRUCTIONS


def test_example_streams_the_callers_words_while_they_speak():
    """grok-transcribe sends interim text before the turn ends; its input rate matches the pipeline."""
    example = _load_example()
    audio_in = example.build_grok_service("key-from-env")._settings.session_properties.audio.input

    assert audio_in.transcription.model == "grok-transcribe"
    assert audio_in.format.rate == example.INPUT_SAMPLE_RATE


def test_example_places_the_avatar_processor_around_grok():
    """The processor sits between Grok and the output, its transcript tap just before Grok."""
    example = _load_example()
    transport = LiveKitTransport(
        "ws://127.0.0.1:7880",
        "unused-token",
        "grok-avatar",
        params=LiveKitParams(audio_in_enabled=True, audio_out_enabled=True),
    )
    llm = example.build_grok_service("key-from-env")

    stages = example.build_pipeline(transport, llm).processors
    at = stages.index(llm)
    avatar = stages[at + 1]

    assert isinstance(avatar, ThreeWsAvatarProcessor)
    assert stages[at + 2] is transport.output()
    # The caller's words travel upstream from Grok, so the tap sits just before it.
    assert stages[at - 1]._avatar is avatar


def test_example_refuses_to_start_without_an_xai_key(monkeypatch):
    """No key is a clear exit message, not a websocket auth failure later."""
    example = _load_example()
    monkeypatch.delenv("XAI_API_KEY", raising=False)

    with pytest.raises(SystemExit, match="XAI_API_KEY"):
        asyncio.run(example.main())

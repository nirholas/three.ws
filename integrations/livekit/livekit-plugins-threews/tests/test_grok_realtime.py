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

"""``AvatarSession`` on an ``AgentSession`` driven by Grok Voice realtime.

``examples/grok_realtime_agent.py`` gives the session one model,
``livekit-plugins-xai``'s ``xai.realtime.RealtimeModel``. That plugin
reports the caller's words as interim transcripts while they speak and only
marks one final when the reply's first audio arrives, which is *after* the
session has already moved the user from ``speaking`` to ``listening``. The
sequences below are the order ``AgentActivity`` emits those events in for a
realtime model (``_on_input_speech_stopped`` updates the user state, then
emits an empty interim transcript; the final one lands with the reply), so
the avatar's ``speech_ended`` is checked against what Grok really sends.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
from pathlib import Path

import pytest

from livekit.agents import AgentSession
from livekit.agents.llm import ChatMessage
from livekit.agents.voice.events import (
    AgentStateChangedEvent,
    ConversationItemAddedEvent,
    UserInputTranscribedEvent,
    UserStateChangedEvent,
)
from livekit.agents.voice.io import TextOutput
from livekit.plugins import threews, xai


class _RecordingParticipant:
    def __init__(self) -> None:
        self.identity = "agent-grok"
        self.published: list[dict] = []

    async def publish_data(self, payload, *, reliable=True, topic="") -> None:
        assert topic == "threews.avatar"
        self.published.append(json.loads(payload))


class _Room:
    def __init__(self) -> None:
        self.local_participant = _RecordingParticipant()


def _grok_user_turn(session: AgentSession, interim: list[str], final: str) -> None:
    session.emit(
        "user_state_changed", UserStateChangedEvent(old_state="listening", new_state="speaking")
    )
    for text in interim:
        session.emit(
            "user_input_transcribed", UserInputTranscribedEvent(transcript=text, is_final=False)
        )
    session.emit(
        "user_state_changed", UserStateChangedEvent(old_state="speaking", new_state="listening")
    )
    session.emit("user_input_transcribed", UserInputTranscribedEvent(transcript="", is_final=False))
    session.emit(
        "user_input_transcribed", UserInputTranscribedEvent(transcript=final, is_final=True)
    )


async def _started_avatar() -> tuple[AgentSession, threews.AvatarSession, _Room]:
    session = AgentSession(llm=xai.realtime.RealtimeModel(api_key="replay-only"))
    avatar = threews.AvatarSession()
    room = _Room()
    await avatar.start(session, room=room)
    return session, avatar, room


@pytest.mark.asyncio
async def test_speech_ended_carries_what_the_caller_said_this_turn():
    """The final transcript arrives late; the turn's interim text must be used."""
    session, avatar, room = await _started_avatar()

    _grok_user_turn(
        session,
        interim=["what is the", "what is the tallest mountain"],
        final="What is the tallest mountain?",
    )
    await asyncio.gather(*avatar._publish_tasks)
    await avatar.aclose()

    assert room.local_participant.published == [
        {"type": "speech_started"},
        {"type": "speech_ended", "transcript": "what is the tallest mountain"},
    ]


@pytest.mark.asyncio
async def test_speech_ended_never_reports_the_previous_turn():
    """The late final transcript of turn one must not be attributed to turn two."""
    session, avatar, room = await _started_avatar()

    _grok_user_turn(session, interim=["hello there"], final="Hello there.")
    session.emit(
        "user_state_changed", UserStateChangedEvent(old_state="listening", new_state="speaking")
    )
    session.emit(
        "user_state_changed", UserStateChangedEvent(old_state="speaking", new_state="listening")
    )
    await asyncio.gather(*avatar._publish_tasks)
    await avatar.aclose()

    assert room.local_participant.published[-1] == {"type": "speech_ended", "transcript": ""}


class _RoomTranscription(TextOutput):
    """Stands in for RoomIO's synchronized transcription output."""

    def __init__(self) -> None:
        super().__init__(label="RoomTranscription", next_in_chain=None)
        self.text = ""
        self.flushes = 0

    async def capture_text(self, text: str) -> None:
        self.text += text

    def flush(self) -> None:
        self.flushes += 1


async def _speak_reply(session: AgentSession, deltas: list[str]) -> None:
    """What the agent does with a reply's text: stream it into the transcription output."""
    out = session.output.transcription
    for delta in deltas:
        await out.capture_text(delta)
    out.flush()


def _reply_played(session: AgentSession, text: str) -> None:
    """What the session emits once the reply has finished playing."""
    session.emit(
        "conversation_item_added",
        ConversationItemAddedEvent(item=ChatMessage(role="assistant", content=[text])),
    )


async def _avatar_on_started_session():
    """Avatar started before AgentSession.start(), as the example does; then RoomIO wires up."""
    session, avatar, room = await _started_avatar()
    room_transcription = _RoomTranscription()
    session.output.transcription = room_transcription
    session.emit(
        "agent_state_changed",
        AgentStateChangedEvent(old_state="initializing", new_state="listening"),
    )
    return session, avatar, room, room_transcription


@pytest.mark.asyncio
async def test_reply_reaches_the_avatar_when_its_text_is_complete_not_after_playback():
    """The transcript must not wait for conversation_item_added, which fires after the audio.

    With Grok Voice, conversation_item_added arrives 0.2-0.4 s *after* the
    reply's last audio frame, so waiting for it would start the avatar talking
    as the voice stops.
    """
    session, avatar, room, room_transcription = await _avatar_on_started_session()

    await _speak_reply(session, ["Hello! ", "Mount Everest ", "is the tallest."])
    await asyncio.gather(*avatar._publish_tasks)
    published_at_flush = list(room.local_participant.published)

    _reply_played(session, "Hello! Mount Everest is the tallest.")
    await asyncio.gather(*avatar._publish_tasks)
    await avatar.aclose()

    assert published_at_flush == [
        {"type": "transcript", "text": "Hello! Mount Everest is the tallest."},
        {"type": "gesture", "name": "wave"},
    ]
    assert room.local_participant.published == published_at_flush, "published twice"
    # The room's own transcription still gets every word and the flush.
    assert room_transcription.text == "Hello! Mount Everest is the tallest."
    assert room_transcription.flushes == 1


@pytest.mark.asyncio
async def test_text_tap_is_installed_once_and_removed_on_close():
    session, avatar, _room, room_transcription = await _avatar_on_started_session()
    tap = session.output.transcription

    for state in ("thinking", "speaking", "listening"):
        session.emit(
            "agent_state_changed", AgentStateChangedEvent(old_state="listening", new_state=state)
        )

    assert session.output.transcription is tap
    assert tap.next_in_chain is room_transcription
    await avatar.aclose()
    assert session.output.transcription is room_transcription


@pytest.mark.asyncio
async def test_without_a_transcription_output_the_played_reply_is_published():
    """No transcription output (e.g. RoomOptions(text_output=False)): fall back to the item."""
    session, avatar, room = await _started_avatar()
    session.emit(
        "agent_state_changed",
        AgentStateChangedEvent(old_state="initializing", new_state="listening"),
    )

    _reply_played(session, "Yes, it is.")
    await asyncio.gather(*avatar._publish_tasks)
    await avatar.aclose()

    assert room.local_participant.published == [
        {"type": "transcript", "text": "Yes, it is."},
        {"type": "gesture", "name": "nod"},
    ]


@pytest.mark.asyncio
async def test_with_transcription_disabled_the_played_reply_is_published():
    """Disabled transcription never reaches the tap, so the item path must still publish."""
    session, avatar, room, _ = await _avatar_on_started_session()
    session.output.set_transcription_enabled(False)

    _reply_played(session, "Sure thing.")
    await asyncio.gather(*avatar._publish_tasks)
    await avatar.aclose()

    assert room.local_participant.published == [{"type": "transcript", "text": "Sure thing."}]


def _load_example():
    path = Path(__file__).resolve().parent.parent / "examples" / "grok_realtime_agent.py"
    spec = importlib.util.spec_from_file_location("grok_realtime_agent", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.asyncio
async def test_example_session_runs_on_grok_voice_realtime(monkeypatch):
    """The example's only model is xAI's Grok Voice realtime, with the chosen voice."""
    monkeypatch.setenv("XAI_API_KEY", "key-from-env")
    example = _load_example()

    session = example.build_session(voice="Rex")

    assert isinstance(session.llm, xai.realtime.RealtimeModel)
    assert session.llm.model == "grok-voice-latest"
    assert session.llm._opts.voice == "Rex"


def test_example_fails_fast_without_an_xai_key(monkeypatch):
    """No key is a setup error naming XAI_API_KEY, not a websocket failure later."""
    monkeypatch.delenv("XAI_API_KEY", raising=False)
    example = _load_example()

    with pytest.raises(ValueError, match="XAI_API_KEY"):
        example.build_session()

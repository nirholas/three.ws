#
# Copyright (c) 2026, three.ws
#
# SPDX-License-Identifier: Apache-2.0
#

"""Frame processor publishing three.ws avatar motion data from a pipeline."""

import re

from pipecat.frames.frames import (
    Frame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    OutputTransportMessageUrgentFrame,
    TranscriptionFrame,
    TTSStartedFrame,
    TTSStoppedFrame,
    TTSTextFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.processors.frameworks.rtvi import RTVIServerMessageFrame

DEFAULT_TOPIC = "threews.avatar"

MESSAGE_FORMATS = ("raw", "rtvi")

# Gesture cues are a best-effort read of the assistant's own final text, the
# same heuristic family three.ws's browser widget uses for lip sync
# (packages/agent-3d/src/runtime/lipsync.js) and the one its LiveKit plugin uses
# (livekit-plugins-threews): no NLU model, just the opening/closing words a
# turn is likely to use. A miss just means no gesture fires, never a wrong
# one, so the pattern favors precision over recall.
_GREETING_RE = re.compile(
    r"^\s*(hi|hello|hey there|hey|greetings|good (morning|afternoon|evening))\b",
    re.IGNORECASE,
)
_FAREWELL_RE = re.compile(
    r"\b(goodbye|bye for now|take care|farewell)[.!]?\s*$",
    re.IGNORECASE,
)
_AGREEMENT_RE = re.compile(
    r"^\s*(yes|yeah|yep|absolutely|definitely|of course)\b",
    re.IGNORECASE,
)
_DISAGREEMENT_RE = re.compile(
    r"^\s*(no|nope|not quite|not really|unfortunately)\b",
    re.IGNORECASE,
)


def gesture_for_text(text: str) -> str | None:
    """Best-effort gesture slot name for a line of assistant speech.

    Args:
        text: The assistant's finished turn, as spoken by the TTS service.

    Returns:
        One of the animation slot names three.ws avatars know (``wave``,
        ``nod``, ``shrug``; see
        ``packages/agent-3d/src/runtime/animation-slots.js``), or ``None`` if
        the text does not read like a greeting, farewell, agreement or
        disagreement.
    """
    if _GREETING_RE.search(text) or _FAREWELL_RE.search(text):
        return "wave"
    if _AGREEMENT_RE.search(text):
        return "nod"
    if _DISAGREEMENT_RE.search(text):
        return "shrug"
    return None


class ThreeWsAvatarProcessor(FrameProcessor):
    """Publishes three.ws avatar motion data alongside a Pipecat pipeline.

    three.ws avatars (the ``<agent-3d>`` web component) render entirely on
    the visitor's own device: the 3D model, its rig and its animation clip
    library already live in the browser. This processor never synthesizes
    video or audio of its own. Instead it taps the TTS and user-turn frames
    already flowing through the pipeline and republishes them as small JSON
    messages via ``OutputTransportMessageUrgentFrame``, which any transport
    with a data channel (LiveKit, Daily, a WebSocket transport) delivers to
    connected clients:

    - ``{"type": "transcript", "text": "..."}`` for every finished assistant
      turn, which the browser times into visemes locally
      (``packages/agent-3d/src/runtime/lipsync.js``).
    - ``{"type": "gesture", "name": "wave" | "nod" | "shrug"}`` when the
      turn's text reads like a greeting, farewell, agreement or
      disagreement.
    - ``{"type": "speech_started"}`` / ``{"type": "speech_ended", "transcript": "..."}``
      around the user's own turns, so the avatar can switch to a listening
      pose.

    Place one instance late in the pipeline, after the TTS service and
    before ``transport.output()``, so it observes both the assistant's
    ``TTSTextFrame`` frames and the user's ``UserStartedSpeakingFrame``,
    ``UserStoppedSpeakingFrame`` and ``TranscriptionFrame`` frames on their
    way out.

    Example::

        pipeline = Pipeline(
            [
                transport.input(),
                stt,
                context_aggregator.user(),
                llm,
                tts,
                ThreeWsAvatarProcessor(),
                transport.output(),
                context_aggregator.assistant(),
            ]
        )
    """

    def __init__(self, *, topic: str = DEFAULT_TOPIC, message_format: str = "raw") -> None:
        """Initialize the processor.

        Args:
            topic: The transport data-channel topic to publish on. Defaults
                to ``"threews.avatar"``, the topic three.ws's LiveKit client
                (``packages/agent-3d/src/runtime/livekit-voice.js``) subscribes to.
            message_format: ``"raw"`` (the default) sends each payload as an
                ``OutputTransportMessageUrgentFrame``, for clients that read
                the data channel directly (three.ws's LiveKit client).
                ``"rtvi"`` sends it as an ``RTVIServerMessageFrame`` with a
                ``source`` field set to ``topic``, for apps whose browser
                side is Pipecat's own client SDK (``@pipecat-ai/client-js``),
                which only surfaces RTVI-labelled messages, through
                ``onServerMessage``. NVIDIA's Nemotron Voice Agent blueprint
                is one such app.

        Raises:
            ValueError: If ``message_format`` is not ``"raw"`` or ``"rtvi"``.
        """
        super().__init__()
        if message_format not in MESSAGE_FORMATS:
            raise ValueError(
                f"message_format must be one of {MESSAGE_FORMATS}, got {message_format!r}"
            )
        self._topic = topic
        self._message_format = message_format
        self._tts_text_buffer = ""
        self._buffer_spaced = False
        self._speaking_tts = False
        self._last_user_transcript = ""
        self._user_speaking = False

    def _append_tts_text(self, frame: TTSTextFrame) -> None:
        """Add one TTS text part to the turn buffer, spacing parts the way Pipecat's aggregators do.

        Sentence-level services (NVIDIA Magpie, for one) send each sentence
        without a trailing space and leave ``includes_inter_frame_spaces``
        False, so two such parts need a space between them. Word-timestamp
        services mark parts that already carry their spaces; those are joined
        as they are.
        """
        text = frame.text
        if not text:
            return
        spaced = bool(getattr(frame, "includes_inter_frame_spaces", False))
        buffer = self._tts_text_buffer
        if buffer:
            if not spaced and not self._buffer_spaced:
                buffer += " "
            elif (
                spaced != self._buffer_spaced and not buffer[-1].isspace() and not text[0].isspace()
            ):
                buffer += " "
        self._tts_text_buffer = buffer + text
        self._buffer_spaced = spaced

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        """Observe TTS and user-turn frames, then forward every frame unchanged.

        Args:
            frame: The frame being processed.
            direction: The direction the frame is flowing in the pipeline.
        """
        await super().process_frame(frame, direction)

        # Text is buffered whether or not the turn has started: speech-to-speech
        # services (Grok Voice realtime, OpenAI Realtime) stream the transcript
        # ahead of the audio and only push TTSStartedFrame on the first audio
        # chunk, so a reply's opening words arrive before its start frame. A
        # reply that never finishes is discarded on the interruption or the
        # next user turn instead, so it cannot prefix the following reply.
        if isinstance(frame, TTSStartedFrame):
            self._speaking_tts = True
        elif isinstance(frame, TTSTextFrame):
            self._append_tts_text(frame)
        elif isinstance(frame, TTSStoppedFrame) and self._speaking_tts:
            self._speaking_tts = False
            text = " ".join(self._tts_text_buffer.split())
            self._tts_text_buffer = ""
            if text:
                await self._publish({"type": "transcript", "text": text})
                gesture = gesture_for_text(text)
                if gesture:
                    await self._publish({"type": "gesture", "name": gesture})
        elif isinstance(frame, TranscriptionFrame) and frame.finalized:
            self._note_user_transcript(frame.text, interim=False)
        elif isinstance(frame, InterimTranscriptionFrame):
            self._note_user_transcript(frame.text, interim=True)
        elif isinstance(frame, InterruptionFrame):
            self._speaking_tts = False
            self._tts_text_buffer = ""
        elif isinstance(frame, UserStartedSpeakingFrame):
            self._speaking_tts = False
            self._tts_text_buffer = ""
            self._last_user_transcript = ""
            self._user_speaking = True
            await self._publish({"type": "speech_started"})
        elif isinstance(frame, UserStoppedSpeakingFrame):
            self._user_speaking = False
            await self._publish({"type": "speech_ended", "transcript": self._last_user_transcript})

        await self.push_frame(frame, direction)

    def _note_user_transcript(self, text: str, *, interim: bool) -> None:
        """Remember what the user said this turn, for the ``speech_ended`` message.

        Interim text only counts while the user is speaking: speech-to-speech
        services (Grok Voice realtime) mark a transcript final only after the
        turn has ended, so the latest interim text is the best transcript
        available when ``speech_ended`` goes out. A late final transcript
        still replaces it until the next turn starts.
        """
        text = text.strip() if text else ""
        if not text or (interim and not self._user_speaking):
            return
        self._last_user_transcript = text

    def user_transcript_tap(self) -> FrameProcessor:
        """A pass-through processor that feeds this avatar the user's words.

        Speech-to-speech services push the user's transcription *upstream*
        (Pipecat's ``GrokRealtimeLLMService`` sends ``InterimTranscriptionFrame``
        and ``TranscriptionFrame`` back towards the user context aggregator),
        so a processor placed after the service never sees them and every
        ``speech_ended`` message would carry an empty transcript. Place the
        returned tap directly before the speech-to-speech service::

            Pipeline([
                transport.input(),
                aggregators.user(),
                avatar.user_transcript_tap(),
                llm,
                avatar,
                transport.output(),
                aggregators.assistant(),
            ])

        Cascade pipelines (STT, LLM, TTS) do not need it: their transcription
        frames already flow downstream past the processor.

        Returns:
            A ``FrameProcessor`` that forwards every frame unchanged.
        """
        return _UserTranscriptTap(self)

    async def _publish(self, payload: dict) -> None:
        if self._message_format == "rtvi":
            frame = RTVIServerMessageFrame(data={"source": self._topic, **payload})
        else:
            frame = OutputTransportMessageUrgentFrame(message=payload)
        await self.push_frame(frame, FrameDirection.DOWNSTREAM)


class _UserTranscriptTap(FrameProcessor):
    """Forwards every frame, reporting user transcription frames to an avatar processor."""

    def __init__(self, avatar: ThreeWsAvatarProcessor) -> None:
        """Initialize the tap.

        Args:
            avatar: The processor whose ``speech_ended`` messages need the text.
        """
        super().__init__()
        self._avatar = avatar

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        """Note transcription text from either direction, then forward the frame.

        Args:
            frame: The frame being processed.
            direction: The direction the frame is flowing in the pipeline.
        """
        await super().process_frame(frame, direction)
        if isinstance(frame, TranscriptionFrame):
            self._avatar._note_user_transcript(frame.text, interim=False)
        elif isinstance(frame, InterimTranscriptionFrame):
            self._avatar._note_user_transcript(frame.text, interim=True)
        await self.push_frame(frame, direction)

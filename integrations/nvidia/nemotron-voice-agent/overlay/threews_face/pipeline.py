# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0

"""three.ws face for the Nemotron Voice Agent: the Generic Assistant plus avatar cues.

This example runs the blueprint's own Generic Assistant cascade (Nemotron
streaming ASR, Nemotron LLM, Magpie TTS) without copying it. The one change is
a ``ThreeWsAvatarProcessor`` placed right after the TTS service, which
republishes each finished reply, the gesture it implies and the user's turn
boundaries as RTVI server messages. The face page in
``integrations/nvidia/nemotron-voice-agent/web`` reads those messages and
drives the avatar's mouth from the bot's audio track itself, so the processor
never touches or delays a single audio frame.

How the processor gets in without a fork: the Generic Assistant builds its
``Pipeline`` from the name ``Pipeline`` in its own module. Importing this
module rebinds that name to :class:`FacePipeline`, a ``Pipeline`` subclass
that inserts the processor only while a ``threews-face`` session is being
built (a ``ContextVar`` set by :func:`bot`). Any other session, including a
Generic Assistant session in the same server process, builds exactly the
pipeline it always did.
"""

from __future__ import annotations

from collections.abc import Sequence
from contextvars import ContextVar

from pipecat.pipeline.pipeline import Pipeline
from pipecat.processors.frame_processor import FrameProcessor
from pipecat.runner.types import RunnerArguments
from pipecat.services.tts_service import TTSService
from pipecat_threews import ThreeWsAvatarProcessor

from nemotron_voice_agent.pipecat.examples.generic import pipeline as generic_pipeline
from nemotron_voice_agent.pipecat.runtime.utils import load_prompt_catalog, resolve_prompt

_FACE_SESSION: ContextVar[bool] = ContextVar("threews_face_session", default=False)

#: Topic carried as ``source`` on every message, so the page can tell avatar
#: cues apart from the blueprint's own server messages (latency metrics).
AVATAR_TOPIC = "threews.avatar"


def with_avatar_processor(processors: Sequence[FrameProcessor]) -> list[FrameProcessor]:
    """Return ``processors`` with a ``ThreeWsAvatarProcessor`` right after the first TTS service.

    Raises ``RuntimeError`` when there is no TTS service: without one there is
    no spoken reply for the face to follow, and a silent face is a broken demo.
    """
    result: list[FrameProcessor] = []
    inserted = False
    for processor in processors:
        result.append(processor)
        if not inserted and isinstance(processor, TTSService):
            result.append(ThreeWsAvatarProcessor(topic=AVATAR_TOPIC, message_format="rtvi"))
            inserted = True
    if not inserted:
        raise RuntimeError("threews-face needs a TTS service in the pipeline to follow the spoken reply")
    return result


class FacePipeline(Pipeline):
    """``Pipeline`` that adds the avatar processor while a ``threews-face`` session is built."""

    def __init__(self, processors: Sequence[FrameProcessor], *args, **kwargs):
        """Build the pipeline, with the avatar processor added inside a face session."""
        if _FACE_SESSION.get():
            processors = with_avatar_processor(processors)
        super().__init__(processors, *args, **kwargs)


# Rebind the name the Generic Assistant builds its pipeline from. Outside a
# threews-face session FacePipeline is indistinguishable from Pipeline.
generic_pipeline.Pipeline = FacePipeline


def face_session_body(body: object) -> dict:
    """Return the session body with this example's prompt filled in.

    The Generic Assistant resolves prompts against its own ``prompts.yaml``.
    When the client sent no prompt text, this example's catalog (beside this
    file) supplies it, so the agent knows it is speaking through a face. A
    client that sends ``prompt_content`` keeps it.
    """
    session = dict(body) if isinstance(body, dict) else {}
    if not session.get("prompt_content"):
        catalog = load_prompt_catalog(__file__)
        requested = session.get("prompt_key", "")
        key, content = resolve_prompt(__file__, "", requested if requested in catalog else "")
        session["prompt_key"] = key
        session["prompt_content"] = content
    return session


async def bot(runner_args: RunnerArguments) -> None:
    """Run one Generic Assistant session with the three.ws avatar processor in its pipeline."""
    runner_args.body = face_session_body(runner_args.body)
    token = _FACE_SESSION.set(True)
    try:
        await generic_pipeline.bot(runner_args)
    finally:
        _FACE_SESSION.reset(token)


__all__ = [
    "AVATAR_TOPIC",
    "FacePipeline",
    "bot",
    "face_session_body",
    "with_avatar_processor",
]

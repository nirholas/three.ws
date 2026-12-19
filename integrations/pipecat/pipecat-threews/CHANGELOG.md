# Changelog

All notable changes to `pipecat-threews` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `ThreeWsAvatarProcessor.user_transcript_tap()`: a pass-through processor
  to place right before a speech-to-speech service, so the user's words reach
  `speech_ended`. `InterimTranscriptionFrame` text now counts for the turn
  while the user is speaking.

### Fixed

- With Grok Voice realtime, every `speech_ended` carried an empty
  `transcript`: `GrokRealtimeLLMService` pushes the caller's transcription
  upstream, so the processor (placed after the service) never saw it, and
  xAI only completes the transcript after the turn has ended. Found in a
  live run; `examples/grok_realtime_bot.py` now uses the tap and turns on
  `grok-transcribe` streaming transcription.
- `examples/grok_realtime_bot.py` kept the Grok session (billed per minute
  while open) running in an empty room after the visitor left. It now ends
  the pipeline on `on_participant_left`.

## [0.2.1] - 2026-12-08

### Fixed

- Replies from TTS services that emit one `TTSTextFrame` per sentence with no
  space between them (NVIDIA Magpie through the Nemotron Voice Agent
  blueprint, for example) were published run together ("Hello!I'm..."). The
  processor now joins frames that do not carry their own inter-frame spaces
  with a single space, leaves word-level frames that do carry them untouched,
  and collapses repeated whitespace in the published transcript.

## [0.2.0] - 2026-12-08

### Added

- `ThreeWsAvatarProcessor(message_format="rtvi")` sends every payload as an
  `RTVIServerMessageFrame` with a `source` field, so apps whose browser side
  is Pipecat's own client SDK (`@pipecat-ai/client-js`, which drops messages
  without the RTVI label) receive them through `onServerMessage`. An unknown
  `message_format` raises `ValueError` at construction. Used by
  `integrations/nvidia/nemotron-voice-agent`.

- `examples/grok_realtime_bot.py`: Pipecat's own Grok Voice realtime service
  (`pipecat.services.xai.realtime.llm.GrokRealtimeLLMService`, speech to
  speech) driving the avatar over a LiveKit room, with the `grok` extra
  (`pip install "pipecat-threews[grok]"`).
- `dev` extra with the test dependencies the README already pointed at.

### Fixed

- The first words of a speech-to-speech reply were dropped. Grok Voice (and
  any OpenAI Realtime style service) streams the transcript ahead of the
  audio, so its first `TTSTextFrame` arrives before `TTSStartedFrame`; the
  processor now buffers that text and discards an unfinished reply on
  `InterruptionFrame` or the next user turn instead. Covered by
  `tests/test_grok_realtime.py`, which replays xAI server events through the
  real upstream service.
- Both examples no longer pass `allow_interruptions` to `PipelineParams`;
  Pipecat 1.x ignores it (interruptions are on by default).

## [0.1.0] - 2026-10-13

### Added

- `ThreeWsAvatarProcessor`, a Pipecat frame processor that republishes a
  pipeline's TTS transcript, best-effort gesture cues, and user speech
  boundaries as JSON transport messages for three.ws's `<agent-3d>` web
  component to render client-side.
- `gesture_for_text`, the text heuristic used to decide a gesture cue.
- Foundational example (`examples/avatar_bot.py`) joining a local LiveKit
  room and speaking a scripted demo through a real local `espeak-ng` TTS
  service.

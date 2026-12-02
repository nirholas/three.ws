# What changed from Convai Evals

This toolkit descends from Convai Evals (Apache-2.0). It keeps the design and swaps the backend.

## Kept

- The scenario format and its JSON schema, the report schema, the CSV adapter.
- The headless runner with a worker pool of sessions, and the web UI and CLI around it.
- Latency analysis (time to first chunk, total time), the failure classifier, structure checks, the
  LLM judge, the batch script, recipes and docs.

## Mapped

- A voice turn was a streamed audio call. Here it is `/api/tts/speak` to a 16 kHz mono WAV, then
  `/api/asr`, then `/api/chat` with the transcript. The ASR round trip is included in voice latency.
- "Abstain" and "no call" were checks on a character's tool calls. Here they are checks on the
  `actions` in the `done` event of `/api/chat`: `required_actions`, `forbidden_actions`, `no_actions`.
- The judge was a Convai-hosted model. Here it is a three.ws agent asked for JSON scores through
  `/api/chat`.
- Characters became three.ws agents, listed from `/api/agents` (your account) and
  `/api/agents/public`.

## Dropped, and why

- Lipsync scenarios: the API returns no viseme or lipsync data to measure, only text, actions and audio.
- Priority and preemption scenarios: `/api/chat` has no interrupt or priority channel, so a
  second message cannot preempt a running reply.
- Dynamic-context turns: there is no out-of-band context channel. A scenario that used one now
  fails validation with a message telling the author to use a text turn.

Nothing in the repo fakes these features.

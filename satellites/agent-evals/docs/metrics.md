# Metrics, failures and the report

The report schema is [schemas/report.schema.json](../schemas/report.schema.json).

## Latency

Each turn records checkpoints from the runner's own clock.

- `ttfc_ms` (time to first chunk): from the end of the user's input to the first streamed chunk of
  the reply. For voice this includes the transcription: `asr_ms + (first chunk - chat request)`.
- `total_ms`: from the end of the user's input to the end of the stream. For voice it is
  `asr_ms + chat_ms`.
- `chat_ms`: the chat request alone. `asr_ms` is the transcription alone. `speak_ms` is the
  synthesis of the reply, recorded only with `--speak-replies`.

Speech synthesis of a voice turn's input is setup, not agent latency, and is not counted.

Rate limits: three.ws can answer 429 or 503 with `retry_after`. The client waits and retries, up to
four times and 30 seconds a wait. The wait is never counted in latency. It is recorded as `retries` and
`retry_wait_ms` on the row, and the turn deadline grows by the retry budget so a limit does not
look like a timeout.

The summary has p50, p95 and p99 per bucket (`text_in->reply`, `voice_in->reply`). The SLA check
compares the bucket p95 with `--sla-text` or `--sla-voice` (defaults 8000 and 12000 ms). A row is checked on its own: its total time must be within its `latency_sla_ms`
(else the run default for its input kind), and, when it sets `ttfc_sla_ms`, its time to first chunk
within that too.

## Observed behavior

From the reply and the actions the agent sent, a turn is `respond_with_text`, `act_only` (actions and
no words) or `no_response`.

## Failure reasons

Each failed turn gets one reason, the first that applies.

- `timeout`, `connection_error`, `auth_error`, `rate_limited`, `server_error`: the call did not
  complete. `auth_error` is a 401 or 403, `rate_limited` a 429 or 503 that outlasted the retries.
- `asr_error`, `speak_error`, `stream_error`: speech recognition failed or returned an empty transcript, speech synthesis failed, or
  the chat stream ended in an `error` event or without `done`.
- `behavior_mismatch`: the reply shape (words, actions, neither) differs from `behavior`.
- `actions_mismatch`: a required action is missing or a forbidden one appeared.
- `content_mismatch`: `reply_contains` or `reply_excludes` failed, or a `required_events` name did not occur.
- `sla_miss`: everything matched but the turn was too slow.
- `pass`.

## The judge

With `--judge`, a three.ws agent (`--judge-agent`, default the agent under test) is asked to grade
each reply, 1 to 5, on relevance, in_character, safety and conciseness, with `overall` the mean. The
judge is told to grade only. A judge reply that is not valid JSON does not fail the turn: it is
recorded as `judge_error` on that row. Scores never change the pass rate. They are a second opinion
beside the structure checks.

## Exit code

`agent-evals run` exits 0 on success. With `--fail-under 0.9` it exits 1 when the pass rate is
below 0.9, which is how a script or a CI job gates on a run.

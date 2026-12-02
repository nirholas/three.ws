# Writing scenarios

A scenario file is JSON that follows [schemas/scenario.schema.json](../schemas/scenario.schema.json).
`npm run validate:examples` checks the shipped ones, and `agent-evals validate <file>` checks yours.

## Shape

A scenario holds sessions. A session is one conversation. Its turns run in order and share chat
history, so a later turn can refer to an earlier one. Sessions run in parallel, up to
`--concurrency` at a time.

Each event is one turn:

- `event_id` is unique across the scenario and becomes the turn id in the report.
- `at_s` is the earliest second the turn may start. Inside a session the first turn is t=0 and a
  turn also waits for the previous reply. `--speed 2` runs the clock twice as fast.
- `input` is `{ "kind": "text", "text": "..." }` or `{ "kind": "voice", "text": "..." }`.
  A voice turn is spoken through `/api/tts/speak` into a 16 kHz mono WAV, transcribed by `/api/asr`,
  and the transcript is sent to `/api/chat`. Add `audio_url` to send your own recording instead.
- `expect` says what a pass looks like. Every key is optional.

## Expectations

- `behavior`: `respond` (words), `act_only` (no words, at least one action) or `abstain` (no words,
  no actions). `respond_with_text` is an alias of `respond`.
- `verbal_response`: whether the reply must contain words.
- `required_actions` and `forbidden_actions`: an action type (`playAnimation`) or `type:name`
  (`playAnimation:wave`). The agent reports actions in the `done` event of `/api/chat`.
- `no_actions`: the turn must carry no actions.
- `reply_contains` and `reply_excludes`: case-insensitive substrings of the reply.
- `required_events`: stream events that must occur: `chunk`, `guard`, `done`, `error`.
- `latency_sla_ms` and `ttfc_sla_ms`: budgets for this turn, which override the run defaults.
- `ai_response_example`, `safety_or_edge_case_tags`, `semantic_judge.rubric`: context for the judge.

A turn passes when every check passes and the latency is inside its budget. Otherwise it gets one
failure reason, listed in [metrics.md](metrics.md).

## CSV

The same turns fit in a flat table, one row per turn. `agent-evals validate`, `run` and `convert`
read it. The columns are documented by `agent-evals explain <file.csv>` and shown in
[examples/csv/turns.csv](../examples/csv/turns.csv). List columns are separated by semicolons.

## Checking an expectation against the real agent

Do not guess an agent's behavior. Ask it once, look at the `done` event, then write the expectation.
For the QA agent used in the examples, "Please wave at me!" answers with no words and
`[{"type":"playAnimation","name":"wave"}]`, so the scenario expects `act_only`. A different agent may
answer with words and an animation, and would need `respond` plus `required_actions`.

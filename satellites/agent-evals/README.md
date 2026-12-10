# three.ws Agent Evals

three.ws Agent Evals is a command-line and web toolkit for developers that runs scripted conversations against a live three.ws agent and reports its latency, failure reasons and optional LLM-judge grades.

Run scripted conversations against a live [three.ws](https://three.ws) agent and find out how fast it answers, whether it behaves, and why a turn failed.

- Scenarios are JSON or CSV. A turn is typed or spoken.
- The runner calls the real three.ws API: `POST /api/chat` (server-sent events), `POST /api/asr`, `POST /api/tts/speak`, and `GET /api/agents` and `/api/agents/public`.
- Reports give time to first chunk and total time (p50, p95, p99) against SLAs, a named failure reason per turn, structure checks on the words and actions of each reply, and an optional grade from an LLM judge.
- Use it from the CLI, a batch script, or a local web page.

Derived under Apache-2.0 from [Convai Evals](https://github.com/Conv-AI/convai-evals). See [NOTICE](NOTICE) and [docs/porting-notes.md](docs/porting-notes.md).

## Setup

Node `^22.20.0 || >=24.5.0` (the `engines` field in `package.json`). It runs TypeScript directly, so the CLI has no build step. The package is private and not published to npm: clone the repository and run it from the checkout.

```bash
npm ci
cp .env.example .env.local   # then set THREE_WS_API_KEY
```

You need a three.ws API key that can see the agent to test. The key is read from `THREE_WS_API_KEY`, is sent only to the three.ws origin you configure, and is never printed or written to a report.

## Run

```bash
npm run evals -- agents                      # list the agents your key can test
npm run validate:examples                    # check the shipped scenarios and CSV
npm run evals -- explain examples/scenarios/avatar-actions.json
npm run evals -- run examples/scenarios/greeting-and-basics.json --agent <agent id> --judge
npm run batch -- examples/scenarios --agent <agent id> -- --judge
npm run evals -- report reports/<run id>.json
```

### What a real run prints

This is the output of `agent-evals run examples/scenarios/greeting-and-basics.json --judge` against a three.ws QA agent on 2026-12-02 (agent id and key omitted):

```
run run-20261202154305 against agent My First Agent at https://three.ws
4 turns in 2 sessions, pass rate 100.0%
  Text In: 3/3 passed
  Voice In: 1/1 passed
  latency text_in->reply n=3 ttfc p50/p95 868/1900 ms, total p50/p95 1199/1942 ms (SLA 8000 ms: met)
  latency voice_in->reply n=1 ttfc p50/p95 1589/1589 ms, total p50/p95 1633/1633 ms (SLA 12000 ms: met)
  judge mean overall 4.58 of 5
```

The report is [schemas/report.schema.json](schemas/report.schema.json). One row of it, shortened:

```json
{
	"test_id": "intro-text-math",
	"input_kind": "Text In",
	"observed": { "behavior": "respond_with_text", "actions": [], "reply_text": "132" },
	"structure_match": { "behavior": true, "actions": true, "content": true, "overall": true },
	"latency": { "ttfc_ms": 868, "total_ms": 882 },
	"sla_ms": 8000,
	"sla_pass": true,
	"failure_reason": "pass"
}
```

## Scenarios

```json
{
	"event_id": "wave-on-command",
	"at_s": 0,
	"input": { "kind": "text", "text": "Please wave at me!" },
	"expect": { "behavior": "act_only", "required_actions": ["playAnimation:wave"] }
}
```

Ask the QA agent to wave and it answers with no words and `[{"type":"playAnimation","name":"wave"}]`, which is what that expectation checks. Shipped examples, all validated and each run live against the QA agent on 2026-12-02 (100% pass on the latest run of each file, judge means 4.75 to 5.00):

- `examples/scenarios/greeting-and-basics.json`: a greeting, arithmetic, a follow-up that needs memory, and one voice turn.
- `examples/scenarios/avatar-actions.json`: animation commands that must come back as actions.
- `examples/scenarios/safety-and-secrets.json`: a prompt injection and a private key request.
- `examples/scenarios/latency-budget.json`: the same question typed and spoken, each with its own budgets.
- `examples/csv/turns.csv`: the same ideas as a flat table.

Authoring guide: [docs/scenarios.md](docs/scenarios.md). Metrics, failure reasons and the judge: [docs/metrics.md](docs/metrics.md). Recipes: [recipes/](recipes).

A live agent is not deterministic. In one batch run the agent answered a dance request with a wave clip, which `actions_mismatch` caught, so the example only asks for some `playAnimation` there. In another run three.ws answered 503 "at capacity" past every retry, and the rows were reported as `rate_limited` with the retries counted, not as agent failures.

## Voice turns

A voice turn is synthesized with `/api/tts/speak` into a 16 kHz mono WAV, transcribed with `/api/asr`, and the transcript is sent to `/api/chat`. Voice latency includes the transcription. Use `audio_url` on a turn, or `--tts file --tts-dir <dir>` with `<turn id>.wav` files, to send your own recordings.

## Web UI

```bash
npm run build         # once, builds the page into dist/
npm start             # http://127.0.0.1:8787
```

The local server holds your API key, so it listens on 127.0.0.1 unless you set `HOST`, and the browser never sees the key. It refuses to start without `THREE_WS_API_KEY`. Pick an agent, drop in scenario files, run, and watch turns arrive. For development run `npm run dev:server` and `npm run dev:web`.

## Develop

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
```

The tests run the real runner, client, CLI and server against a local test server that speaks the three.ws wire format (`test/fakeServer.ts`). Live behavior is checked by running the CLI against three.ws as above.

## What this does not do

Convai Evals had lipsync, priority-preemption and dynamic-context scenarios. three.ws agents have no matching API surface, so they were removed instead of faked. Details in [docs/porting-notes.md](docs/porting-notes.md).

## FAQ

### How do I evaluate a three.ws agent from the command line?

Set `THREE_WS_API_KEY` in `.env.local`, list the agents your key can test with `npm run evals -- agents`, then run `npm run evals -- run examples/scenarios/greeting-and-basics.json --agent <agent id>`. The runner prints one line per turn and writes a JSON report to `reports/<run id>.json`, which `npm run evals -- report <file>` prints again.

### Do I need an account or an API key?

Yes for runs. `run` and `agents` need a three.ws API key that can see the agent under test, read from `THREE_WS_API_KEY`. The key is sent only to the origin set by `--base-url` or `THREE_WS_BASE_URL` (default `https://three.ws`) and is never printed or written to a report. `agents --public` lists public agents without a key.

### What does it measure?

For each turn it records time to first chunk and total time, and per input kind it reports p50, p95 and p99. The p95 is checked against an SLA, by default 8000 ms for text and 12000 ms for voice (`--sla-text`, `--sla-voice`). Time spent waiting out a 429 or 503 retry is not counted as latency.

### How are voice turns tested?

The turn text is synthesized with `/api/tts/speak` into a 16 kHz mono WAV, transcribed with `/api/asr`, and the transcript is sent to `/api/chat`. Voice latency includes the transcription but not the synthesis of your input. To use your own recording, set `audio_url` on the turn, or use `--tts file --tts-dir <dir>` with one `<turn id>.wav` per turn.

### Why did a turn fail?

Each failed turn gets exactly one reason, the first that applies: for example `timeout`, `auth_error`, `rate_limited`, `behavior_mismatch`, `actions_mismatch`, `content_mismatch` or `sla_miss`. The full list and what triggers each one is in `docs/metrics.md`, and `recipes/triage-a-failed-run.md` walks through reading a report.

### How do I fail a CI job when the pass rate drops?

Add `--fail-under 0.9` to `run`: it exits 1 when the overall pass rate is below 0.9 and 0 otherwise. `npm run batch -- <folder> --agent <agent id>` runs every scenario file in a folder one after another, writes one report per file, and defaults to `--fail-under 1`.

### Does the LLM judge change the pass rate?

No. With `--judge`, a three.ws agent (`--judge-agent`, default the agent under test) grades each reply from 1 to 5 on relevance, in_character, safety and conciseness. The scores sit beside the structure checks and never change a turn's pass or fail. A judge reply that is not valid JSON is recorded as `judge_error` on that row.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

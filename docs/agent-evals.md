# Agent evals, run replay and trajectory export

Score an agent configuration against a fixed task suite, replay a finished run, and export its trajectory. The same core backs the terminal, the REST API and the Evaluate tab on an agent's page.

## Surfaces

| Surface | Entry |
| --- | --- |
| Evaluate tab | Owner-only tab on `https://three.ws/agent/<id>` |
| REST | `/api/v1/agents/:id/evals`, `/api/v1/agents/:id/runs/:run/replay`, `/api/v1/agents/:id/runs/:run/trajectory` |
| CLI | `three-ws evals list`, `evals run`, `evals show`, `three-ws runs export`, `runs replay` ([packages/three-ws-cli/src/commands/evals.js](../packages/three-ws-cli/src/commands/evals.js)); needs `@three-ws/cli` 0.1.2 or newer (npm has 0.1.1; [run it from a checkout](./agent-self-onboarding.md)) |

## Running an eval

`POST /api/v1/agents/:id/evals` with `{ "suite": "smoke", "model": "<optional>" }`. Send `Accept: text/event-stream` to receive `start`, `task`, `done` and `error` events as each task finishes; otherwise the response is one JSON envelope. The run executes inside the request. There is no background work.

Guard rails:

- Only free models and Gemini models served through Vertex AI run through the API. Anything else is rejected before a token is spent.
- A run stops at a cost cap of `$0.25` and reports `truncated: { reason: "cost_cap", skipped: [...] }`.
- Sandbox tools return their declared preview and never execute.

Every run is stored with the full `three-ws/eval-report@1` report, so the history and score trend survive the session.

## Replay

`GET /runs/:run/replay` returns a deterministic, signed replay of the recorded tool calls, with the receipt chain verified. `POST` with `{ "model": "..." }` re-runs the same goal in preview mode against that model (read-only tools only) and reports whether the tool sequence matches the recording.

## Trajectory export

`GET /runs/:run/trajectory` streams NDJSON: one `run` header, then one `step` line per step. Secrets and wallet material are redacted before export.

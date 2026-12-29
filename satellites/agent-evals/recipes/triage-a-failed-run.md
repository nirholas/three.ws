# Recipe: triage a failed run

1. Print the summary of the saved report: `npm run evals -- report reports/<run id>.json`.
   Look at `failures_by_reason` first. It tells you which kind of problem you have.
2. `rate_limited`, `timeout`, `server_error`, `connection_error`: the platform, not the agent.
   Lower `--concurrency`, add `--stagger 1000`, and rerun. Rows carry `retries` and `retry_wait_ms`.
3. `auth_error`: the key is wrong, expired or cannot see that agent. Run `npm run evals -- agents`.
4. `behavior_mismatch` or `actions_mismatch`: open the row in `per_row` and compare `expected` with
   `observed`. If the agent's behavior is right and the scenario guessed wrong, fix the scenario.
   If the agent regressed, the row is your reproduction.
5. `content_mismatch`: loosen `reply_contains` to the one fact that must appear, or move the
   judgment to a `semantic_judge` rubric.
6. `sla_miss`: compare `ttfc_ms` with `total_ms`. A slow first chunk is model or queue time. A big
   gap between them is a long reply. For voice, `asr_ms` shows how much is speech recognition.
7. Rerun only the failing file: `npm run evals -- run examples/scenarios/<file>.json --agent <id>`.

# Work-order runner: clear the queue with several sessions at once

`scripts/work-orders.mjs` runs the open work orders in [prompts/incomplete/](../../prompts/incomplete/) through unattended Claude Code sessions (`claude -p`), one session per order, several at a time. It is the fast way to drain the queue. [Evolve](evolve.md) works the same queue one order at a time around the clock; [fleet evolve](fleet-evolve.md) does the equivalent for the owner's other repositories.

```bash
npm run orders:start -- --concurrency 6 --first 184,182 --last 452
npm run orders           # status: running, retired, parked, held
npm run orders:scale 8   # change the number of parallel sessions while it runs
npm run orders:stop      # stop the loop and every running session
```

Set the model with `ORDERS_MODEL` (an alias or a full id) before `orders:start`.

## What it does

1. Reads `prompts/incomplete/` on every tick, so an order that a session retires drops out and an order someone files while it runs is picked up.
2. Starts the next order whenever a slot is free: the `--first` numbers in the order given, then every other order by filename (the filename is the ranking, see [RUN-ORDER.md](../../prompts/RUN-ORDER.md)), then the `--last` numbers. `--only` limits the run to the numbers named and `--skip` leaves numbers out. Starts are spaced `ORDERS_STAGGER_SEC` apart so a burst of new sessions does not stall the machine.
3. Each session is told to run its order to 100% as [prompts/README.md](../../prompts/README.md) describes and to end one of three ways:
   - every definition-of-done line verified: the order moves to `prompts/archive/` in its own closing commit
   - only an owner step remains: the order moves to `prompts/awaiting-owner/` with the exact command recorded
   - agent work is left: the order stays put with a dated "Runner status" paragraph under its title, and the runner tries it once more (`ORDERS_MAX_ATTEMPTS`, default 2) before parking it
4. Stops when nothing runnable is left, or at `--hours` when that is given.

## How it differs from Evolve

| | Evolve | Work-order runner |
|---|---|---|
| Sessions | one at a time | `--concurrency` at a time |
| Where they work | the `evolve` branch in `../.evolve-wt`, landed by fast-forward | the shared tree on `main`, committed directly |
| The 900 band | skipped (owner-blocked by convention) | run: the session does what an agent can and moves the order to `awaiting-owner/` |
| Runs | around the clock, refills the queue, sweeps production | until the queue is empty |

Working in the shared tree is what the campaign orders were written for: one order per agent, a dev port per order, explicit-path commits. The runner gives each session the port `4000` plus its order number, which is the port the forge-hardening orders already name for themselves.

Do not run it while Evolve's queue lane is active: both would pick the same lowest-numbered order. `npm run evolve:pause` first.

## Guard rails

Nothing leaves the machine.

- **The Evolve deny rules apply:** `git push`, Cloud Build submits, `gcloud run deploy`, `--set-env-vars`, every `deploy:*` script, `db:migrate`, registry and changelog pushes, transfers and every money-moving skill fail even in bypass-permissions mode.
- **git refuses pushes:** the session environment rewrites every push URL to a scheme with no remote helper.
- **The session is told** that every CLAUDE.md gate is forbidden, not paused, whatever the order says about approval, with one exception: a written owner approval inside the order for a specific commit under the coin gate. Otherwise a diff that references a crypto project other than $THREE is saved as a patch under `.git/work-orders/held/` and left out of the commit.
- **Sharing the tree:** sessions commit with `git commit --only -- <paths>`, never stash, reset, clean or revert anything they did not write, and stand down when another session is plainly mid-way through the same order.
- **Load:** targeted test files while working and the full `npm test` once at the end, one dev server per session, no root `npm ci`, no image or model pulls.
- **Disk:** no session starts while less than `ORDERS_MIN_FREE_GB` (default 5) is free; `daemon.log` records when that hold begins and lifts. Each session's scratch directory is removed when it ends.

## Shipping what it built

```bash
npm run orders              # what was retired, what is parked, what is held
git log --oneline threews/main..main
git push threews main       # owner gate 2
npm run deploy:gcp:full     # the CLAUDE.md deploy runbook
```

Orders in `prompts/awaiting-owner/` each name the owner's remaining step. Parked orders are still in `prompts/incomplete/`; their "Runner status" paragraph says what is left.

## Sessions killed from outside

A session that dies from a signal the runner did not send (another agent's `pkill -f`, the OOM killer) is recorded as `killed` and does not spend one of its order's attempts, up to `ORDERS_MAX_KILLS` such kills per order; after that it counts like any crash, so an order that dies every time still parks. The next session on that order is told the uncommitted edits it finds are the killed session's work, to continue rather than report as someone else's.

Each session's command line carries no instruction text: the prompt goes in on stdin and the runner's instructions in `.git/work-orders/prompts/<order>.system.md`. On 2026-12-08 an agent in another repo ran `pkill -f "vitest run"` and killed all twelve running sessions, because the instructions then sat in each session's argv. Never kill by pattern on this machine; kill the PIDs you started.

## Usage limits

When the subscription hits its limit a session ends with a limit error. The runner records `limited`, does not count the attempt, and starts nothing for `ORDERS_LIMIT_BACKOFF_MIN` (default 15) minutes. `npm run orders:scale 0` holds new sessions without stopping the running ones.

## Files

All runtime state lives under the git common dir, never in the tree: `.git/work-orders/state.json` (attempts, outside kills, running sessions), `prompts/` (each session's instructions file), `control.json` (live concurrency), `runs.jsonl` (one record per session: order, attempt, outcome, where the order file ended up, minutes, the `main` commit before and after, session id), `logs/<time>-<number>.jsonl` (the full transcript), `held/` (coin-gate patches) and `daemon.log`. Each session is also a normal Claude Code session named `order <file>`, so `claude --resume` opens it.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ORDERS_MODEL` | `opus` | Model passed to `claude --model` |
| `ORDERS_EFFORT` | unset | Passed to `--effort` when set |
| `ORDERS_MAX_ATTEMPTS` | `2` | Tries per order before it is parked |
| `ORDERS_MAX_KILLS` | `3` | Outside kills per order that are forgiven before they count as attempts |
| `ORDERS_RUN_TIMEOUT_MIN` | `300` | A session running longer is stopped |
| `ORDERS_STAGGER_SEC` | `45` | Minimum gap between two session starts |
| `ORDERS_MIN_FREE_GB` | `5` | Free disk below which no session starts |
| `ORDERS_LIMIT_BACKOFF_MIN` | `15` | Wait after a usage-limit error |

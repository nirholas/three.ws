# Fleet evolve: spend an idle Claude window on every other repo

`scripts/fleet-evolve.mjs` runs unattended Claude Code sessions (`claude -p`) across the account's top public GitHub repos, several at a time, until a deadline. It is the sibling of [Evolve](evolve.md): Evolve works the three.ws queue one session at a time, the fleet works everything else in parallel. Both bill to the Claude subscription this machine is signed in to, so a usage window that would otherwise expire unused does real work.

```bash
npm run fleet:start -- --hours 8 --concurrency 5 --top 14 --with-evolve
npm run fleet            # status: what is running, commits per repo, how to ship
npm run fleet:scale 8    # change the number of parallel sessions while it runs
npm run fleet:stop       # stop the loop and every running session
```

Set the model with `FLEET_MODEL` (an alias or a full id) before `fleet:start`.

## What it does

1. Lists the public, non-archived, non-fork repos of `FLEET_OWNER` (default `nirholas`) live from GitHub, drops empty ones and the skip list (`three.ws`, which Evolve owns, and `fresh-start`, a written record with no code to build), and keeps the `--top` most starred. `--forks` includes forked repos too. `--repos a,b,c` names repos explicitly instead.
2. Keeps a dedicated blobless clone of each under `~/.fleet-evolve/repos/<repo>` on the local branch `fleet/work`. Your own checkouts of those repos are never touched.
3. Runs one session per repo at a time, up to `--concurrency` repos at once. Every repo gets one pass before any repo gets a second.
4. Each pass looks through one lens, in this order, then starts over:

| Pass | What the session is told to do |
|---|---|
| `triage` | Reproduce and fix every reported bug test-first, apply good open pull requests with credit, and make the README install and quick start work exactly as written. |
| `harden` | Fix the build, type check, lint and tests at the root, cover untested core paths, and fix security defects it can prove with a test. |
| `innovate` | Ship the single most valuable missing feature end to end: implementation, tests, docs, example. |
| `polish` | Check every README and docs claim against the code, run every example, and tidy the first five minutes of the developer experience. |
| `discover` | Make the project findable by people and by AI agents: crawlable site, titles, canonicals, structured data, llms.txt, and a README and package metadata that answer first. Nothing invented, everything checked. |

   Each pass also names the pinned third-party skills that fit its lens (`skills` in `PASSES`): debugging and test-first skills for triage, Trail of Bits and Sentry security skills for harden, `mcp-builder` and `frontend-design` for innovate, web-quality skills for polish, and the SEO and AI-search skills for discover. The loop installs or refreshes them before the first session. The list, the vetting rules and why some popular skills are left out are in [Third-party skills](third-party-skills.md).
5. A notes file per repo, `~/.fleet-evolve/notes/<repo>.md`, carries what each pass shipped and left to the next pass. It also holds the replies the owner should post on issues and pull requests, since a session never posts.
6. After the deadline no new session starts; running ones finish. `--rounds N` also ends the run once every repo has had N passes (or is parked), so `--rounds` equal to the number of passes gives each repo every lens, and every skill, exactly once. With `--with-evolve` it also starts Evolve at the beginning (on the same model) and pauses it at the end, so nothing keeps drawing on the next usage window.

## Two fleets at once

A second fleet runs beside the first when it has its own `FLEET_HOME` and a `FLEET_SKIP` that names the first fleet's repos, so no clone is worked by two sessions. For example, every remaining public repo, forks included, once through every lens:

```bash
FLEET_HOME=~/.fleet-skills FLEET_SKIP=three.ws,fresh-start,<repos the first fleet works> \
  node scripts/fleet-evolve.mjs start --top 1000 --forks --rounds 5 --concurrency 4 --hours 168
FLEET_HOME=~/.fleet-skills node scripts/fleet-evolve.mjs status
```

Every command (`status`, `scale`, `stop`) needs the same `FLEET_HOME`. Both fleets share the free-disk guard, so keep their combined concurrency within what the machine and the plan can carry.

## Guard rails

Nothing leaves the machine.

- **Pushes are blocked three ways:** the Evolve deny rules (`git push`), the Evolve environment that rewrites every push URL to a dead scheme, and a dead push URL written into each clone's `origin`.
- **Writes to GitHub and registries are denied:** creating, merging, commenting on, closing or editing pull requests and issues, releases, repository settings, workflows, secrets, any `gh api` call with a method or field, and `npm`, `pnpm`, `yarn`, `twine`, `cargo` and `docker` publishing.
- **Everything Evolve denies is denied here too:** deploys, migrations, transfers and every money-moving skill.
- **The session is told** it is unattended, that every gated action is forbidden, and the house engineering rules (real implementations, test-first bug fixes, descriptive commits, no secrets).
- **Disk:** no session starts while less than `FLEET_MIN_FREE_GB` (default 3) is free, and `daemon.log` records both when that hold begins and when it lifts. When a session ends, the ignored files in its clone (`node_modules`, build output) and the session's own scratch directory under the system temp folder are deleted.

## Shipping what it built

```bash
npm run fleet
git -C ~/.fleet-evolve/repos/<repo> log --stat origin/HEAD..fleet/work    # review
git -C ~/.fleet-evolve/repos/<repo> push https://github.com/nirholas/<repo> fleet/work
```

The push is the owner's gate. It lands as a `fleet/work` branch on GitHub to merge or open as a pull request. Read the diff first: these repos cover chains and tokens other than $THREE by design, so the owner's review at push time is the approval for that content.

## Usage limits

When the subscription hits its limit a session ends with a limit error. The runner records `limited`, does not count the pass, and starts nothing for `FLEET_LIMIT_BACKOFF_MIN` (default 15) minutes. Interactive sessions share the same plan: `npm run fleet:scale 0` holds new fleet sessions without stopping the running ones.

## Draining and restarting

The daemon loads its code and prompts once, at `fleet:start`, and `fleet:stop` ends every running session. To pick up a change to the script without losing work in progress:

1. `npm run fleet:scale 0`. No new session starts; `daemon.log` records the change.
2. Wait until `npm run fleet` shows nothing running.
3. `npm run fleet:stop`, then `fleet:start` again with the hours that remain.

Cloning never blocks the loop: a large repo is cloned in the background while the other sessions keep running, and its slot is reserved until the clone is ready. A repo whose clone fails `FLEET_MAX_FAILS` times is parked until the next start.

## Files

Everything lives under `FLEET_HOME` (default `~/.fleet-evolve`): `repos/` (clones), `notes/`, `logs/<time>-<repo>-<pass>.jsonl` (full transcript), `runs.jsonl` (one record per session), `state.json`, `control.json` (live concurrency) and `daemon.log`. Each session is also a normal Claude Code session named `fleet <repo> <pass>`, so `claude --resume` opens it.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `FLEET_MODEL` | `opus` | Model passed to `claude --model` (and to Evolve with `--with-evolve`) |
| `FLEET_EFFORT` | unset | Passed to `--effort` when set |
| `FLEET_OWNER` | `nirholas` | GitHub account whose repos are worked |
| `FLEET_SKIP` | `three.ws,fresh-start` | Comma-separated repos to leave out |
| `FLEET_HOME` | `~/.fleet-evolve` | Clones, notes, logs and state |
| `FLEET_MIN_FREE_GB` | `3` | Free disk below which no session starts |
| `FLEET_RUN_TIMEOUT_MIN` | `150` | A session running longer is stopped |
| `FLEET_LIMIT_BACKOFF_MIN` | `15` | Wait after a usage-limit error |
| `FLEET_MAX_FAILS` | `3` | Consecutive failures before a repo is parked |

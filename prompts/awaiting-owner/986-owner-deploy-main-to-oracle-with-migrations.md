# Owner runbook: deploy three.ws `main` to production on Oracle `three-ws-amd`, applying the pending database migrations in order first

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/986-owner-deploy-main-to-oracle-with-migrations.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else.** It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order (Step 0 refuses to deploy while another session is deploying). Its path in the repo is `prompts/awaiting-owner/986-owner-deploy-main-to-oracle-with-migrations.md`.

**Priority:** P1 (Coinbase credits and plans, /withdraw and terms v5, bodycam receipts and the x402 2.34 follow-ups all wait on it). **Area:** ops / production deploy. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md` ("Deploy `main` to three.ws", "rerun `npm run x402:probe` and `npm run smoke:x402-facilitator`"), `docs/partners/coinbase-todo.md` ("Deploy credits and plans"), `docs/3d-studio-roadmap.md` Grok build queue ("Deploy c593d3b and 6de32f7 ... run one real one-image Forge job").

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope.** This file approves: building `main` on `three-ws-amd`, applying the migrations that are pending in `api/_lib/migrations/` with the release's own `scripts/apply-migrations.mjs`, switching the app to that release, rolling back if it fails, and at most one Forge job in task 8, sent only if the self-host lane measures as serving. It does not approve anything else: no worker deploys, no `app.env` edits, no cron installs, no tunnel changes, no x402 payments, no `--settle` smoke runs. Batch anything else into the one owner list in the report.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref `git push threews HEAD:refs/wip/986-owner-deploy`, deleted once on main.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit.
- Stage explicit paths only (never `git add -A` / `git add .`); other sessions share worktrees. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it.
- Never write the em-dash or en-dash characters anywhere (code, docs, commits).
- Secrets never go into git and are never printed. `app.env`, `tunnel.env` and the ssh key stay where they are.
- Disk: `/home` is usually full on the operator machine. Clone into `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-986`) and pass `--cache /tmp/npm-cache` to npm. On the server, check `df -h /` before building (a release is several GB).
- `npm run db:migrate` APPLIES migrations immediately: never run it from the operator machine against production. Migrations run only from the built release on the server, dry run first, exactly as `docs/ops/oracle-production.md` "Deploy with migrations" says.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one. Rules: `prompts/finish/_context/grok-startups-00-CONTEXT.md`.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): never change a working lane, `trellis_selfhost` by name. Task 8 only reads what the lane does.
- No GitHub Actions. A commit that names a crypto project other than $THREE is a stop-and-ask: keep such text out of commits and put it in the report.
- Never call Coinbase or xAI a "partner".

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-986 2>/dev/null || git -C /tmp/tws-986 pull --rebase
cd /tmp/tws-986 && git log origin/main --oneline -5
FULL=$(git rev-parse origin/main); echo "main=$FULL"
curl -s https://three.ws/api/version | python3 -m json.tool | grep -E '"(commit|dirty|builtAt)"'
curl -s -o /dev/null -w 'home %{http_code}\n' https://three.ws/
LIVE=$(curl -s https://three.ws/api/version | python3 -c 'import json,sys;print(json.load(sys.stdin)["commit"])')
git merge-base --is-ancestor "$LIVE" "$FULL" && echo "live is an ancestor of main"
git log --oneline "$LIVE..$FULL" | wc -l
for c in 41b579805e27ddbedd95162ab6a29296aaa6a81f c593d3b26912a23d0f6473c81ffcfaca73585853 6de32f7b5110544f163745846310ad56893b8ce5; do git merge-base --is-ancestor $c "$LIVE" && echo "$c already live" || echo "$c NOT live"; done
# operator access (do not print contents)
test -f ~/.ssh/oracle_three_ws && test -f ~/.oci-three-ws-ip && echo "ssh access files present"
SSH="ssh -i $HOME/.ssh/oracle_three_ws -o ConnectTimeout=15 ubuntu@$(cat ~/.oci-three-ws-ip)"
# is anyone else deploying? any hit here = stop and wait (see Never blocked)
pgrep -af 'up\.sh' || true
$SSH 'pgrep -af "up\.sh" ; systemctl list-units "three-ws-deploy-*" --state=running --no-legend ; sudo docker ps --format "{{.Names}} {{.Image}} {{.Status}}"; df -h /; ls -1dt /opt/three-ws/releases/*/ | head; readlink /opt/three-ws/current'
```

If `/api/version` already reports `main`'s commit with `"dirty": false` and the migration dry run in task 3 lists nothing pending, the deploy is done: run only tasks 6 to 9 and report.

## What is known (re-verify)

Measured 2026-12-18 about 18:25 UTC:

- Production serves `6c04cf10c71f725ff96fb1a22724e6f156e1c2bc` with `"dirty": true`, built 2026-12-18 08:40 UTC by a full deploy started as the systemd unit `three-ws-deploy-6c04cf10` (log `/opt/three-ws/up-6c04cf10c71f725ff96fb1a22724e6f156e1c2bc.log`). The server's `/opt/three-ws/up.sh` was replaced with main's copy then (backup `up.sh.bak-20261218`).
- GitHub's compare API reports `41b57980` (usd export on Oracle), `c593d3b` (Grok turnaround views), `6de32f7` (`editXaiImage`) and the x402 2.34 commits `0049e4c`, `7f09074`, `6ad4648`, `6c3199e`, `b10a6a0` as ancestors of the live commit, so their code is already live. Main was 8 commits ahead, including `6c27bf109` (agent-3d 1.5.3 to a GitHub Release archive, lost 1.5.2 retired) and `0995952ee` (every 1.5.2 pin moved to 1.5.3). Those touch the `publish:lib` / `pin:agent-3d` build steps: read the build log for them.
- The live release before 6c04cf10 (265afe7b) was hand-patched for the multiplayer server (`wss://mp.three.ws`, container `multiplayer`) and the OpenUSD export worker (`usd.three.ws`, container `usd-export`); backups in `/opt/three-ws/dist-patch-backup-20261218T082048Z`. A deploy of any commit before `41b57980` would undo that. `main` is after it; the guard in task 1 enforces it anyway.
- Migrations were NOT applied by the 08:40 deploy (operator note). Candidates, all in `api/_lib/migrations/` on main: `20261208120000_x402_batch_settlement`, `20261208150000_forge_creation_title`, `20261210190000_google_cloud_marketplace`, `20261210210000_sandbox_e2b_backend`, `20261211230000_bodycam_anchors`, `20261211231000_agent_bodycam_frames`, `20261215210000_safety_reports`, `20261216050000_safety_reports_withdrawal` (the /withdraw kind, terms v5), `20261216200000_coinbase_topups`, `20261217100000_credit_holds`, `20261217110000_coinbase_purchases`. This list is a hint only. The dry run in task 3 is the truth: `scripts/apply-migrations.mjs` tracks applied files in `schema_migrations` (filename + sha256) and exits 3 on drift, 5 on a failed apply.
- Deploy mechanics: `deploy/oracle/up.sh` builds `releases/<commit>` while the live release serves, `BUILD_ONLY=1` stops before the switch, a re-run for a built commit switches in seconds, and a release that does not answer 200 within three minutes is rolled back automatically. Full record: `docs/ops/oracle-production.md`. `.claude/skills/deploy-runbook/SKILL.md` describes the retired Google Cloud path; its order of build steps is what `up.sh` runs, but its `gcloud` steps do not apply.
- `/api/health` reports Google Cloud subsystems as down (sniper, KMS, GPU workers); it is not the uptime signal. `https://three.ws/` answering 200 is.
- `npm run x402:probe` = `scripts/probe-x402-live.mjs` (unpaid requests only). `npm run smoke:x402-facilitator` = `scripts/x402-facilitator-smoke-test.mjs` (verify-only by default; `--settle` spends and is NOT approved here).
- Turnaround views: `extendWithTurnaroundViews` in `api/_lib/forge-views.js` runs only when `laneWantsTurnaroundViews(backendId, tierId)` is true, which is `trellis_selfhost` and a tier other than `draft`. The submit response from `POST /api/forge` carries `reference_image_urls`, `views_requested`, `views_used` and `multiview` (`viewsReport`). App log lines to read: `[forge] turnaround views`, `[forge] dropped a painted turnaround view`, `[text-to-image] turnaround view failed`.

## Tasks

1. **Guard the commit.** `FULL=$(git -C /tmp/tws-986 rev-parse origin/main)`; `git -C /tmp/tws-986 merge-base --is-ancestor 41b579805e27ddbedd95162ab6a29296aaa6a81f "$FULL"` must succeed, or stop: deploying it would undo the mp/usd patch.
2. **Put main's `up.sh` on the server and build without switching.** Compare first, then copy:
   ```bash
   git -C /tmp/tws-986 show "$FULL":deploy/oracle/up.sh > /tmp/up-986.sh
   sha256sum /tmp/up-986.sh; $SSH 'sudo sha256sum /opt/three-ws/up.sh'
   scp -i ~/.ssh/oracle_three_ws /tmp/up-986.sh ubuntu@$(cat ~/.oci-three-ws-ip):/tmp/up-986.sh
   $SSH "sudo cp /opt/three-ws/up.sh /opt/three-ws/up.sh.bak-\$(date -u +%Y%m%dT%H%M%SZ) && sudo install -m 0755 /tmp/up-986.sh /opt/three-ws/up.sh"
   $SSH "sudo systemd-run --unit three-ws-deploy-${FULL:0:8} --collect bash -c 'BUILD_ONLY=1 THREE_WS_COMMIT=$FULL bash /opt/three-ws/up.sh > /opt/three-ws/up-$FULL.log 2>&1'"
   ```
   The build takes about 20 minutes. Wait with a polling loop that sleeps between checks (`$SSH "systemctl is-active three-ws-deploy-${FULL:0:8}; tail -3 /opt/three-ws/up-$FULL.log"`), not by re-running it. Success is the line `BUILD_ONLY=1: ... is ready; the live site is unchanged`. On `build of ... failed`, read the log, record the failing step, and stop: the live site is unchanged.
3. **Dry-run the migrations from the release.**
   ```bash
   $SSH "sudo docker run --rm --env-file /opt/three-ws/app.env -v /opt/three-ws/releases/$FULL:/app -w /app node:24 node scripts/apply-migrations.mjs"
   ```
   Record the pending list. Read every pending file (`git -C /tmp/tws-986 show $FULL:api/_lib/migrations/<file>`). A statement that drops a table or a column, deletes or truncates rows, or rewrites existing data is outside this approval: apply nothing, stop, and report the file. Dropping and re-adding a CHECK constraint (as `20261216050000_safety_reports_withdrawal.sql` does) is fine. Exit 3 (drift) means a file changed after it was applied: stop and report; never `--restamp` here.
4. **Apply them, in filename order.** Same command with `--apply`. The script applies in order and stops at the first failure (exit 5), naming the ones still pending. Then run the dry run again: it must list nothing pending.
5. **Switch.** `$SSH "sudo THREE_WS_COMMIT=$FULL bash /opt/three-ws/up.sh 2>&1 | tail -20"`. Expect `app is serving <FULL>`. If up.sh prints `rolled back to ...`, the old release is serving again: collect `sudo docker logs --tail 80 app`, record it, and stop (the migrations stay; they only add tables or widen checks, which the previous code ignores).
6. **Verify the site.**
   - `curl -s https://three.ws/api/version` shows `commit` = `$FULL`; `curl -s -o /dev/null -w '%{http_code}' https://three.ws/` is 200.
   - Sweep the pages from inside the release (its `node_modules` are installed there): `$SSH "sudo docker run --rm -v /opt/three-ws/releases/$FULL:/app -w /app node:24 node scripts/check-pages.mjs --base https://three.ws" | tail -15`.
   - The mp/usd workers survive: `sudo docker ps` shows `app`, `cloudflared`, `multiplayer` and `usd-export` Up. For each HTML file in `/opt/three-ws/dist-patch-backup-20261218T082048Z`, the same path under `/opt/three-ws/releases/$FULL/dist/` contains `mp.three.ws` (`grep -c`).
   - New routes answer: `curl -s -o /dev/null -w '%{http_code}\n' https://three.ws/withdraw` and `https://three.ws/report` are 200.
7. **x402 checks against production** (both cost nothing):
   ```bash
   $SSH "sudo docker run --rm -v /opt/three-ws/releases/$FULL:/app -w /app node:24 node scripts/probe-x402-live.mjs" | tail -25
   $SSH "sudo docker run --rm --env-file /opt/three-ws/app.env -v /opt/three-ws/releases/$FULL:/app -w /app node:24 node scripts/x402-facilitator-smoke-test.mjs" | tail -25
   ```
   Record pass/fail per route. A failure is "Found, not fixed" unless it is a regression this deploy caused, in which case roll back (see Rollback) and report.
8. **Grok turnaround views: confirm they are still live, then measure the self-host lane before spending a job.** This deploy does not ship `c593d3b` or `6de32f7`: Step 0 measured them as ancestors of the commit that was already live. After the switch, confirm they are still in what serves (`git -C /tmp/tws-986 merge-base --is-ancestor c593d3b26912a23d0f6473c81ffcfaca73585853 "$FULL"` and the same for `6de32f7`, plus `grep -c synthesizeTurnaroundViews /opt/three-ws/releases/$FULL/api/_mcp3d/text-to-image.js` on the server). Then measure whether the only lane that paints views can serve at all:
   ```bash
   curl -s https://three.ws/api/nvidia/stats | python3 -c 'import json,sys; d=json.load(sys.stdin); [print(l["id"], l.get("jobs",{}).get("7d"), l.get("last_probe")) for l in d.get("lanes",[])+d.get("other_lanes",[]) if l["id"]=="trellis_selfhost"]'
   $SSH "sudo grep -c -E '^(MODEL_TRELLIS_URL|GCP_RECONSTRUCTION_KEY)=.' /opt/three-ws/app.env"   # trellis_selfhost requiresEnv (api/_lib/forge-tiers.js); 2 = both set. Counts only, never print values
   ```
   On 2026-12-18 `trellis_selfhost` had 0 jobs in 7 days: its GPU worker lived on Google Cloud and has had no host since that account closed. If the measurement shows no serving host (no recent jobs and no configured worker URL, or a probe that fails), **record that as the result and do not submit a Forge job**: the turnaround check cannot run until the lane has a GPU host, which is an owner step, and that is not a failure of this deploy. Only if the lane shows recent finished jobs or a working probe, run exactly one one-image job (approved spend: one job) on a public-domain photo of a single object (a Wikimedia Commons file URL; record it):
   ```bash
   curl -s -X POST https://three.ws/api/forge -H 'content-type: application/json' \
     -d '{"image_url":"<photo URL>","backend":"trellis_selfhost","tier":"standard"}' | tee /tmp/forge-986.json | python3 -m json.tool | grep -E '"(backend|views_requested|views_used|multiview|views_note|error|message)"'
   $SSH "sudo docker logs --since 10m app 2>&1 | grep -E 'turnaround|forge\]' | tail -20"
   ```
   Pass: `backend` is `trellis_selfhost`, `views_used` is greater than 1 and `multiview` is true. If another `backend` answered or the lane errored, record the response and log lines; changing the lane is not this order's job. If the lane served but `views_used` is 1, record the outcome the log names (`none`, `failed`, `timed_out`, `rejected`) under "Found, not fixed". Never submit a second job.
9. **Record it.** Append one dated entry each to `prompts/finish/_context/x402-sdk-PROGRESS.md`, `prompts/finish/_context/coinbase-PROGRESS.md` and `prompts/finish/_context/studio-PROGRESS.md` (deployed commit, migrations applied, check results), and update the live-release line and the "Pending migrations" row in `docs/ops/oracle-production.md`. Commit by path and push. Leave the owner-gated checkboxes in the source docs to their owners' orders; tick only "Deploy `main` to three.ws" in `docs/ops/x402-sdk-upgrade-2026-12.md`, "Deploy credits and plans" in `docs/partners/coinbase-todo.md` and the "Deploy c593d3b and 6de32f7" line in `docs/3d-studio-roadmap.md` as deployed (they went live with 6c04cf10 on 2026-12-18), each with the date. Leave that line's "run one real one-image Forge job" half open unless task 8 ran a job that passed, and note the lane measurement next to it.
10. When every definition-of-done line holds, `git mv` this file to `prompts/archive/` in its own commit and push. A task 8 that measured the lane as unavailable and recorded it counts as done for this order: the remaining Forge job belongs with the GPU host, an owner step, and goes in the report's owner list.

## Rollback

- **App:** `$SSH "sudo THREE_WS_COMMIT=<previous full hash> bash /opt/three-ws/up.sh"`. The previous release (the one `readlink /opt/three-ws/current` showed in Step 0, `6c04cf10...` on 2026-12-18) is kept on disk (`KEEP_RELEASES` default 3, the previous one always kept), so it switches in seconds.
- **up.sh:** restore the `up.sh.bak-<timestamp>` copy made in task 2.
- **Database:** the expected migrations only create tables or widen a CHECK constraint, so older code runs on the new schema and no schema rollback is needed. Never write a down-migration on production in this order.
- **Never** roll back to a commit before `41b57980` (it would undo mp.three.ws and usd.three.ws).

## Definition of done

- [ ] `curl -s https://three.ws/api/version` reports `commit` equal to the `$FULL` you deployed, and `https://three.ws/` answers 200.
- [ ] The release's `apply-migrations.mjs` dry run lists nothing pending (output in the report).
- [ ] `check-pages.mjs --base https://three.ws` result recorded; `/withdraw` and `/report` answer 200.
- [ ] `docker ps` on the server shows `app`, `cloudflared`, `multiplayer`, `usd-export` Up; patched pages in the new release contain `mp.three.ws`.
- [ ] `probe-x402-live.mjs` and `x402-facilitator-smoke-test.mjs` outputs recorded.
- [ ] `c593d3b` and `6de32f7` confirmed still live; the `trellis_selfhost` measurement recorded; and either one Forge job's `backend`, `views_requested`, `views_used`, `multiview` recorded, or the measured reason no job was sent (lane has no GPU host).
- [ ] Progress entries and `docs/ops/oracle-production.md` committed and pushed: `git log origin/main --oneline -5` shows them.

## Never blocked

| Blocker | Answer |
| --- | --- |
| Another session is running `up.sh` or a `three-ws-deploy-*` unit is active | Do not start a second build. Poll every few minutes (sleeping between checks) for up to 60 minutes; if it finished and deployed a commit that already contains `main`, skip to task 3. If it is still running after that, stop and report the unit name. |
| `/home` full on the operator machine | Everything local lives in `/tmp/tws-986`; the build runs on the server. |
| Server disk under 10 GB free | `sudo docker system prune -f` (dangling only) and remove releases older than the two newest that are not `current` or the rollback target. Never delete `/opt/three-ws/src` unless a newer release has served cleanly (per oracle-production.md). |
| ssh times out | `~/.oci-cli-venv/bin/oci compute instance list -c <tenancy ocid>` to see if the instance is stopped (trial credit). A stopped instance is an owner step; stop and report. |
| Build fails in `publish:lib` or `pin:agent-3d` | Read the log lines around it; the 1.5.3 archive moved to a GitHub Release (`6c27bf109`). Record the exact error and stop; the live site is unchanged. Fixing the build is a separate order. |
| `apply-migrations.mjs` exits 2 (no `DATABASE_URL`) | The `--env-file /opt/three-ws/app.env` flag is missing from the command. Never copy the env file anywhere. |
| A migration fails (exit 5) | Do not switch. Record the error and the still-pending list, roll nothing back by hand, stop. |
| up.sh rolls back by itself | That is the safety net working. Record the 40 app log lines it printed and stop. |
| `trellis_selfhost` has no host (0 jobs, no worker URL) | Expected since the Google Cloud closure. Record the measurement, send no job, list "a GPU host for the self-host lane" as an owner step. Never retry with another backend. |
| Push rejected | `git pull --rebase` and push again; never force. |

## Report

- Step 0 output (live commit before, `main` commit, ancestry lines, the "anyone deploying" check).
- The deployed `$FULL`, build duration, and the switch line from up.sh.
- Migrations: the dry-run list before, what `--apply` printed, the dry-run list after.
- Each verification line from tasks 6 to 8 with its result, including the Forge response fields.
- Commits pushed (`git log origin/main --oneline -5`). What is live now vs only on main.
- Owner steps, batched in one list (for example: crons still not scheduled on the server, Upstash/Redis URL dead, GPU lanes need a GPU host).
- Found, not fixed.

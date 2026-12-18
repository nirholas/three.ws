# Owner runbook: open the three.ws Wallet MCP plugin PR to `coinbase/agents`, under nirholas

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/993-owner-open-three-ws-plugin-pr-to-coinbase-agents.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** one public pull request to `coinbase/agents` from nirholas's fork, adding `skills/wallet-mcp/plugins/three-ws.md` built from the draft in this repo, plus answering review comments on that same PR. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/993-owner-open-three-ws-plugin-pr-to-coinbase-agents.md`.

**Priority:** P1 (Coinbase plan, priority 1). **Area:** partners / agent commerce. **Written:** 2026-12-18. **Source:** `docs/partners/coinbase-todo.md`, Priority 1, "Open the PR. The PR to coinbase/agents is public and under nirholas."

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** fork `coinbase/agents` to nirholas (if not forked yet), one commit adding the plugin file (and the tag-vocabulary line in `plugin-spec.md` only if the plugin introduces a new tag, as the spec requires), one PR, and replies on that PR. It does NOT approve: any payment, any message to Coinbase staff outside the PR (the curation ask in the to-do goes through the owner's contact), edits to `references/plugins.md` (the spec says maintainers add that row on acceptance), or changes to other plugins.
- **Never call Coinbase a "partner"**, in the PR, the plugin or the commit. three.ws is a third-party plugin author.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18) for three.ws: `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone). The fork is also a nirholas repo and the owner wants no branches there: commit on the fork's `main` and open the PR from `nirholas:main`. Never force-push.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only.
- Never write the em-dash or en-dash characters in what you write (the PR, the plugin text you change, commits).
- Disk: `/home` is usually full. Clone into `/tmp`.
- Public text promises only what three.ws really does today (owner rule): every tool, price and chain in the plugin must answer that way live when the PR opens.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-993 2>/dev/null || git -C /tmp/tws-993 pull --rebase
cd /tmp/tws-993 && git log origin/main --oneline -3
git cat-file -e origin/main:docs/partners/coinbase-wallet-mcp-plugin/three-ws.md && echo "DRAFT PRESENT" || echo "DRAFT MISSING"
gh search prs --repo coinbase/agents --author nirholas --json number,title,state,url
gh api repos/nirholas/agents --jq '.full_name+" fork of "+.parent.full_name' 2>/dev/null || echo "no fork yet"
gh api repos/coinbase/agents/contents/skills/wallet-mcp/plugins --jq '.[].name' | tr '\n' ' '
gh api user --jq .login
```

**If the draft is missing, stop here.** Writing it is a separate buildable order (the to-do's "Write the plugin" and the items before it). Append a dated entry to `prompts/finish/_context/coinbase-PROGRESS.md` saying the PR run found no draft, commit, push, add a `**Status (YYYY-MM-DD):** waiting for the plugin draft` line under this file's title, commit, push, and report. Open nothing.

If an open PR by nirholas already adds `three-ws.md`, do not open another: go to task 6 (review comments) and report.

## What is known (re-verify)

Checked 2026-12-18:

- The draft does not exist on `main` yet. No PR by nirholas exists on `coinbase/agents`.
- `coinbase/agents` (default branch `main`): a plugin is one file at `skills/wallet-mcp/plugins/<slug>.md`, YAML frontmatter plus a fixed body in the order `skills/wallet-mcp/references/plugin-spec.md` defines. Required frontmatter: `title` (`"<Protocol> Plugin"`), `description`, `tags` (3 to 5, from the shared vocabulary, which includes `ai-agents` and `agent-commerce`; a new tag must be added to the vocabulary list in the spec), `name`, `version`, `integration` (`cli-only`, `http-api`, `external-mcp`, `semantic-base-tool`, `hybrid`), `chains` (Wallet MCP chain strings, for example `base`). Optional: `requires.shell`, `requires.allowlist`, `requires.externalMcp` (remote: `url`, `transport` http or sse), `requires.cliPackage`, `auth`, `risk`.
- The spec names a `plugin-review` skill at `.claude/skills/plugin-review/` for self-checks, but that path is not on `coinbase/agents` `main` (checked 2026-12-18). Use it if a fresh clone has it; otherwise review against the spec by hand (task 3).
- `skills/wallet-mcp/references/plugins.md` says maintainers add the table row when they accept a plugin: do not edit it.
- `CONTRIBUTING.md`: conventional PR title (for example `feat(wallet-mcp): add three.ws plugin`), signed commits, README/changelog where relevant, the PR template, review before merge. The template (`.github/PULL_REQUEST_TEMPLATE.md`) has Description, Change type, Validation (list checks run and not run; one box is "Signed commits"), Release considerations. Recent accepted plugin PRs were opened by Coinbase engineers (for example #74, Aave); recent merges are titled `feat(wallet-mcp): ...`.
- Accepted plugins worth reading before submitting: `bitrefill.md`, `venice.md`, `opensea.md` (the to-do names them), plus `brickken.md` (agent identity, x402 approval).

## Tasks

1. **Re-validate the draft live.** For every endpoint the draft lists: an unpaid request must answer 402 with a v2 `PAYMENT-REQUIRED` header offering `exact` on `eip155:8453` with USDC, at the price the draft states (`npm run x402:probe -- --base=https://three.ws` covers three.ws's catalog; or `curl -si` per URL and decode the header with `base64 -d`). If `docs/partners/coinbase-wallet-mcp-plugin/try-it-log.md` exists, cite its latest successful run in the PR's Validation section; if it does not, say "no paid end-to-end run yet" there. A mismatch between the draft and live behavior stops the PR: report it.
2. **Fork and copy.** `gh repo fork coinbase/agents --clone=false` (skip if the fork exists), then `gh repo sync nirholas/agents` and `git clone https://github.com/nirholas/agents /tmp/cb-agents-993`. Copy the draft to `/tmp/cb-agents-993/skills/wallet-mcp/plugins/three-ws.md`. Keep the draft's text; fix only what the spec check in task 3 requires, and carry every fix back into the three.ws draft too.
3. **Self-check against the spec.** If `/tmp/cb-agents-993/.claude/skills/plugin-review/` exists, run it (`/plugin-review` in a Claude Code session opened there) and fix its findings. Otherwise check by hand, writing each line's verdict into the PR's Validation section: every required frontmatter field present and typed as the spec says; `name: three-ws` matches the filename; `chains` only lists Wallet MCP chain strings; tags come from the vocabulary (or the new tag is added to the spec's list in the same commit); body sections in the spec's canonical order with their exact names; `requires.allowlist` lists every host the plugin fetches; risk tags match what the endpoints do; no credentials, personal data or private infrastructure in the text. Run the repo's own checks that apply to skills: `python3 -m unittest discover -s tests` and `python3 scripts/build-distributions.py /tmp/cb-dist-993` (record results; failures in files you did not touch are "Found, not fixed").
4. **Commit signed, on the fork's `main`.** Check for a registered signing key: `gh api user/ssh_signing_keys --jq '.[].title'` and whether its private half is in `~/.ssh`. If one is, commit with `git -c gpg.format=ssh -c user.signingkey=<path to .pub> -c commit.gpgsign=true -c user.name=nirholas -c user.email=22895867+nirholas@users.noreply.github.com commit -S ...`. If none is, create the file through the API instead (`gh api -X PUT repos/nirholas/agents/contents/skills/wallet-mcp/plugins/three-ws.md -f message='feat(wallet-mcp): add three.ws plugin' -f content="$(base64 -w0 three-ws.md)" -f branch=main`) and read `gh api repos/nirholas/agents/commits/main --jq .commit.verification.verified`. Leave the "Signed commits" box unchecked if it is `false`, and list "register an SSH signing key on GitHub" as an owner step.
5. **Open the PR.** `gh pr create --repo coinbase/agents --head nirholas:main --base main --title 'feat(wallet-mcp): add three.ws plugin' --body-file /tmp/pr-993.md`, the body following the template: what three.ws offers agents through the plugin (3D models, avatars, motion or voice as the draft lists), how it routes (HTTP API plus `initiate_x402_request`, `exact` on Base), Change type "Skill workflow", Validation with every check run and not run, Release considerations (no Coinbase approval is implied; the curation ask is separate). Plain words, no "partner", no claims the endpoints do not back.
6. **Review comments.** Read `gh pr view <n> --repo coinbase/agents --comments`. Answer questions and push requested fixes to the fork's `main` (same signing rule), keeping the three.ws draft in step. Do not argue scope with maintainers; record declined requests in the report.
7. **Record it.** Tick "Open the PR" in `docs/partners/coinbase-todo.md` with the PR URL and date, append the PR URL to `prompts/finish/_context/coinbase-PROGRESS.md`, commit by path, push. Then `git mv` this file to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] Step 0 shows the draft present (otherwise the order ends after the "draft missing" record, which is pushed).
- [ ] Every endpoint in the plugin answered its probe as the plugin states (output in the report).
- [ ] `gh pr view <n> --repo coinbase/agents --json state,url,headRefName` shows an open PR from `nirholas:main` adding `skills/wallet-mcp/plugins/three-ws.md`.
- [ ] The commit's `verification.verified` value is recorded; the PR's Validation section lists checks run and not run.
- [ ] The to-do tick and the progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| Draft missing | Stop after the record (Step 0). |
| Fork exists with unrelated commits on `main` | `gh repo sync nirholas/agents --force` only if those commits are not part of an open PR (check `gh search prs --repo coinbase/agents --author nirholas`); otherwise stop and report. |
| No signing key | API commit (task 4); if still unverified, open the PR with the box unchecked and the owner step listed. |
| `build-distributions.py` or tests fail on main without your file | Record as "Found, not fixed"; your PR adds one Markdown file. |
| A draft endpoint answers differently live | Stop before opening the PR; report the endpoint and both values. |
| Push to three.ws rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output. Probe results per endpoint. The spec check verdicts.
- The PR URL, its commit, and `verification.verified`.
- Commits pushed in three.ws. Owner steps in one list (signing key, the curation ask through the owner's contact). Found, not fixed.

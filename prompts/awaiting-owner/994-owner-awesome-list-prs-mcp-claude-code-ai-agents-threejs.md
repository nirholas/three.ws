# Owner runbook: open (or bring up to date) the three.ws entries for awesome-mcp-servers, awesome-claude-code, awesome-ai-agents and awesome-threejs

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/994-owner-awesome-list-prs-mcp-claude-code-ai-agents-threejs.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** at most one open three.ws submission per list, made the way each list's contributing rules require (a PR where the list takes PRs), plus updates and replies on those submissions. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/994-owner-awesome-list-prs-mcp-claude-code-ai-agents-threejs.md`.

**Priority:** P3. **Area:** distribution. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md`, "Grok build queue (2026-12-18)": "Open PRs to awesome-mcp-servers, awesome-claude-code, awesome-ai-agents, awesome-threejs (needs owner OK)".

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** for each of the four lists, one submission for three.ws (or its MCP server), opened only where none is open, through the channel the list's own rules name; rebasing or editing nirholas's existing PR branches on nirholas's forks; replying on those PRs. It does NOT approve: signing a CLA or any legal agreement, creating or claiming accounts (Glama, anything else), web-form submissions that the list says must be made by hand in the browser, or PRs to any other list.
- **three.ws is never called a partner of anyone** (not Coinbase, xAI, NVIDIA, Microsoft, OpenAI or any list owner). Descriptions say what three.ws does today, nothing more (owner rule: promise only what is true now).
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18) for three.ws: `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone). Fork branches for list PRs already exist (`add-three-ws`, `add-3d-agent-mcp`); a list PR needs a fork branch, so a new one, if any, uses `add-three-ws` on nirholas's fork of that list. Never force-push except `--force-with-lease` on nirholas's own fork branch after a rebase the list asked for.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only.
- Never write the em-dash or en-dash characters in anything you write (entries, PR text, commits).
- Disk: `/home` is usually full. Clone into `/tmp` with `--filter=blob:none`.
- A list entry that names a crypto project other than $THREE is a stop-and-ask; keep entries to 3D, avatars, MCP and agents.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-994 2>/dev/null || git -C /tmp/tws-994 pull --rebase
for r in punkpeye/awesome-mcp-servers hesreallyhim/awesome-claude-code e2b-dev/awesome-ai-agents AxiomeCG/awesome-threejs; do
  echo "== $r archived=$(gh api repos/$r --jq .archived)"
  gh search prs --repo $r --author nirholas --json number,title,state,url --jq '.[]|"PR #\(.number) \(.state) \(.title)"'
  gh search issues --repo $r --author nirholas --json number,title,state --jq '.[]|"issue #\(.number) \(.state) \(.title)"'
  gh api repos/$r/contents/README.md --jq .content | base64 -d | grep -n -i -E 'three\.ws|3d-agent-mcp|nirholas' | head -3
done
for p in "punkpeye/awesome-mcp-servers 16161" "e2b-dev/awesome-ai-agents 1714" "AxiomeCG/awesome-threejs 55"; do set -- $p; gh pr view $2 --repo $1 --json state,mergeable,headRefName,comments --jq '"\(.state) \(.mergeable) \(.headRefName) comments=\(.comments|length)"'; done
curl -s -o /dev/null -w 'glama listing %{http_code}\n' https://glama.ai/mcp/servers/nirholas/3d-agent-mcp
gh api repos/nirholas/3d-agent-mcp/readme --jq .content | base64 -d | grep -c -i glama
gh api repos/nirholas/three.ws --jq '"stars \(.stargazers_count) created \(.created_at)"'
```

A list with an open three.ws PR gets no second PR: its task is to bring that PR up to date.

## What is known (re-verify)

Checked 2026-12-18:

- **awesome-mcp-servers** (punkpeye, about 99k stars): PR #16161 "Add nirholas/3d-agent-mcp" is open (since 2026-10-10, branch `add-3d-agent-mcp`), adding `nirholas/3d-agent-mcp` (the npm package `@three-ws/mcp-server`, registry `io.github.nirholas/3d-agent-mcp`) to Art & Culture. The list's `CONTRIBUTING.md` requires a backlink to the server's Glama listing (`https://glama.ai/mcp/servers`) in the repo README, noted in the PR description; its bots and maintainer asked for the Glama listing, a quality score and the badge. `https://glama.ai/mcp/servers/nirholas/3d-agent-mcp` answered 404 and the `nirholas/3d-agent-mcp` README has no Glama badge. The list is for installable servers with a public GitHub repo; remote-only servers belong in `awesome-remote-mcp-servers`. Other open nirholas PRs there (#22448, #19531, #16159) are other projects: leave them.
- **awesome-claude-code** (hesreallyhim): `CONTRIBUTING.md` says recommendations must be made **only through the web UI issue form** (`https://github.com/hesreallyhim/awesome-claude-code/issues/new?template=recommend-resource.yml`), one resource at a time, or the submitter risks being restricted from the repo. PRs are not accepted. The resource must be 14 days old with continued activity, or have 100 or more stars (three.ws: 309 stars, created 2026-01-08). It welcomes resources specific to Claude Code: three.ws has a Claude Code plugin manifest in `.claude-plugin/` (`marketplace.json`). Nothing has been submitted.
- **awesome-ai-agents** (e2b-dev): PR #1714 "Add three.ws" is open and mergeable (branch `add-three-ws`), blocked on e2b's CLA bot: the CLA at `https://e2b.dev/docs/cla` is not on file for nirholas. Signing it is a legal agreement: an owner step.
- **awesome-threejs** (AxiomeCG): PR #55 "Add three.ws to Tools > 3D modeling" is open and mergeable, no review yet. `contributing.md` asks for `- [Name](link): short description by [@author](profile)` in the right category. An older #45 (`@three-ws/motion`) was closed.

## Tasks

1. **awesome-mcp-servers (#16161).** If Step 0 shows the Glama listing live (200) with a score: add the badge block Glama gives to `nirholas/3d-agent-mcp`'s README (a nirholas repo: commit on its `main`, push), mention the backlink in a PR comment, and rebase `add-3d-agent-mcp` on the list's current `main` if GitHub says it conflicts. If the listing is still 404: nothing to submit; the Glama submission and claim is an owner step (it needs a Glama sign-in). Do not open a new PR.
2. **awesome-claude-code.** Do not open a PR or create the issue from the CLI: the list requires the web form, and breaking that rule can get nirholas restricted. Prepare the form answers for one resource (choose the three.ws Claude Code plugin if `.claude-plugin/marketplace.json` describes a working install; else `@three-ws/mcp-server` as an MCP server for Claude Code): name, link, author, category, a two-sentence description of what it does in Claude Code today, and how to install it (`claude plugin marketplace add nirholas/three.ws` or `claude mcp add`, whichever the repo documents; check the README before writing it). Before writing, run the install command in a scratch Claude Code config (`CLAUDE_CONFIG_DIR=/tmp/cc-994`) and confirm it works. Put the answers in the report as the owner step "paste these into the form".
3. **awesome-ai-agents (#1714).** Read the latest comments. If the CLA bot still blocks, that is the owner step ("sign the e2b CLA, then comment `@cla-bot check` on #1714"). If GitHub reports conflicts, rebase `add-three-ws` on the list's `main` on nirholas's fork and push with `--force-with-lease`. Check the entry's text still matches what three.ws does today; correct it on the branch if not.
4. **awesome-threejs (#55).** Same checks: mergeable, entry format per `contributing.md`, description true today, link reachable (`curl -s -o /dev/null -w '%{http_code}' https://three.ws/` 200). Update the branch if anything is off. No new PR.
5. **A list with no three.ws submission and PRs allowed** (only possible if Step 0 shows one was closed since 2026-12-18): read its contributing rules again, fork (`gh repo fork <list> --clone=false`), clone into `/tmp`, add one line in the right category in the list's format and order, commit on branch `add-three-ws` of the fork, push, `gh pr create --repo <list> --head nirholas:add-three-ws` with a short body (what it is, license Apache-2.0, link). One PR per list.
6. **Record it.** In `docs/3d-studio-roadmap.md`, tick the "Open PRs to awesome-..." line with the date and the four outcomes (PR URLs, and which wait on owner steps), append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`, commit by path, push. If owner steps remain (CLA, Glama, web form), leave this file here with a `**Status (YYYY-MM-DD):**` line naming them; otherwise `git mv` it to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] For each of the four lists, the report shows exactly one three.ws submission (URL and state) or the named owner step that must come first.
- [ ] No list got a duplicate PR (Step 0 search rerun at the end shows the same or fewer open nirholas PRs per list, plus at most one new one).
- [ ] Every entry's description matches three.ws today; links answer 200.
- [ ] The awesome-claude-code form answers are in the report, with the install command checked.
- [ ] Roadmap tick and progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| Glama listing missing | Owner step (Glama sign-in to submit and claim). The PR stays as it is. |
| CLA bot blocks | Owner step (a legal agreement). Never sign for the owner. |
| awesome-claude-code wants the web form | Owner step with the prepared answers. Never use the CLI or a PR there. |
| PR branch conflicts | Rebase on the list's `main` on nirholas's fork, `--force-with-lease`, nothing else. |
| Maintainer asked for changes | Make them on the branch if they are true to the product; otherwise reply once, politely, and record it. |
| `/home` full | Clone lists into `/tmp` with `--filter=blob:none` (awesome-mcp-servers is large). |
| Push to three.ws rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output.
- Per list: submission URL and state, what you changed, what waits on the owner.
- The awesome-claude-code form answers.
- Commits pushed. Owner steps in one list (Glama claim, e2b CLA, the claude-code web form). Found, not fixed.

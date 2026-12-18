# Owner runbook: open one GitHub issue on nirholas/three.ws for each "Now" row of the 3D studio roadmap

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/995-owner-open-github-issue-per-studio-now-row.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** public issues on `nirholas/three.ws`, one per Now row of `docs/3d-studio-roadmap.md`, each titled with the row's ID and name and linking the roadmap and the row's work order. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order (it skips rows that already have an issue). Its path in the repo is `prompts/awaiting-owner/995-owner-open-github-issue-per-studio-now-row.md`.

**Priority:** P3. **Area:** planning / studio roadmap. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md`, "Grok build queue (2026-12-18)": "Open a GitHub issue per Now item in this page (owner asked to consider)", and its "How to work an item" rule 1 ("Claim it: open an issue titled with the ID and name ... and link this page").

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** creating the issues described here, with the existing `enhancement` label, and editing their bodies if you got one wrong. No other issues, labels, milestones, projects or comments elsewhere.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18). `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone, `https://github.com/nirholas/three.ws`). Never force-push, never a PR or a branch.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only. Re-read `docs/3d-studio-roadmap.md` right before editing it: other sessions edit it.
- Never write the em-dash or en-dash characters (issue titles and bodies included; if a row's text contains one, replace it with a comma or colon in the issue).
- Issue text copies the roadmap's own words; it promises nothing the row does not. A row that names a crypto project other than $THREE is a stop-and-ask (none did on 2026-12-18).
- Never call Coinbase or xAI a "partner".

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-995 2>/dev/null || git -C /tmp/tws-995 pull --rebase
cd /tmp/tws-995 && git log origin/main --oneline -3
# Now rows, from the table's Phase column (the last cell)
awk -F'|' '/^\| [A-Z][0-9]+ \|/ { id=$2; ph=$(NF-1); gsub(/^ +| +$/,"",id); gsub(/^ +| +$/,"",ph); if (ph=="Now") print id }' docs/3d-studio-roadmap.md | tr '\n' ' '; echo
# names from the "### Now" list
sed -n '/^### Now/,/^### Next/p' docs/3d-studio-roadmap.md
# work orders per ID (incomplete, then archive)
for id in $(awk -F'|' '/^\| [A-Z][0-9]+ \|/ { id=$2; ph=$(NF-1); gsub(/^ +| +$/,"",id); gsub(/^ +| +$/,"",ph); if (ph=="Now") print id }' docs/3d-studio-roadmap.md); do
  l=$(echo $id | tr A-Z a-z); echo "$id: $(ls prompts/incomplete/ prompts/archive/ 2>/dev/null | grep -E "^[0-9]+-studio-$l-" | tr '\n' ' ')"
done
gh issue list --repo nirholas/three.ws --state all --limit 300 --json number,title --jq '.[]|"#\(.number) \(.title)"' | grep -E '^#[0-9]+ [A-Z][0-9]+ ' || echo "no roadmap-ID issues yet"
gh label list --repo nirholas/three.ws --limit 100 --json name --jq '.[].name' | grep -x enhancement
```

The sparse clone may lack `prompts/archive/`; if `ls` finds nothing there, query it with `gh api repos/nirholas/three.ws/contents/prompts/archive --jq '.[].name' | grep -E "studio-<id>-"`.

Skip every ID that already has an issue whose title starts with `<ID> `.

## What is known (re-verify)

Measured 2026-12-18:

- The table rows with Phase `Now` were: G4, G5, G6, G8, P2, P3, M4, M5, S2, S3, R3, R6, W2, W3, E2, A2, A3, A5. The `### Now` list names sixteen of them: G5 Instant draft preview lane; G6 Texture any uploaded mesh; G4 Report and show PBR maps per lane; G8 "More like this" variants; P2 Run saved workflows by API and MCP (covers A5); P3 Embed the workflow in its outputs; M4 UV unwrap step; M5 Texture baking step; S2 Phone video or photo set to splat; S3 Splat editor; R3 Post-processing presets; R6 Performance inspector overlay; W2 Physics in Scene Studio and Scene Forge; W3 Navmesh and `walk_to` for agents; E2 Drag from the catalog into Scene Studio; A2 MCP control of a live Scene Studio session.
- A5's row says "Ships with P2" and the list says P2 "covers A5": A5 gets no issue of its own; P2's issue says it covers A5. A3 is Now in the table but absent from the list: it gets an issue titled from its capability cell up to the first colon ("A3 Agent drives the user's open desktop 3D suite").
- Work orders on `main`: the studio campaign's orders `002` to `065` are all in `prompts/incomplete/` (named `NNN-studio-<lowercase id>-<slug>.md`, for example `002-studio-g5-instant-draft-preview.md`, `018-studio-a3-live-desktop-3d-suite-addon.md`), so every Now ID except A5 (folded into P2) has one: `006-studio-p2-run-workflows-api-mcp.md` for P2. A finished order moves to `prompts/archive/` with the same name, so look there too. If an ID still matches no file at run time, say "none yet" in its issue.
- No issue titled with a roadmap ID existed. The repo has the `enhancement` label.
- Rule 1 of "How to work an item" in the roadmap: the issue title is the ID and name, for example `W3 Navmesh and walk_to for agents`, and it links the roadmap page.

## Tasks

1. **Build the list** from Step 0: for each Now ID except A5, the title `<ID> <name>` (name from the `### Now` list, backticks removed, A3 as above, any dash characters replaced), the row cells (Capability, Status, What we have, What is missing, Size), and the work order path if one exists (`prompts/incomplete/<file>` or `prompts/archive/<file>`).
2. **Write each body** to `/tmp/issue-995-<ID>.md`, plain and short:
   ```
   Roadmap row <ID> (Now): <Capability cell>

   Status: <Status>. Size: <Size>.
   What we have: <What we have, or "nothing yet">.
   What is missing: <What is missing>.

   Roadmap: https://github.com/nirholas/three.ws/blob/main/docs/3d-studio-roadmap.md
   Work order: https://github.com/nirholas/three.ws/blob/main/prompts/incomplete/<file> (paste it into a fresh Claude Code chat to build it)
   ```
   For P2 add a line "Covers A5 (agents run whole pipelines)". When no work order exists yet, write "Work order: none yet (checked <date>)". Keep relative links in the row cells pointed at the blob URL on main.
3. **Create the issues, skipping existing ones**, one at a time:
   ```bash
   gh issue list --repo nirholas/three.ws --state all --search "\"<ID> \" in:title" --json number,title --jq '.[]|select(.title|startswith("<ID> "))|.number'
   gh issue create --repo nirholas/three.ws --title "<ID> <name>" --label enhancement --body-file /tmp/issue-995-<ID>.md
   ```
   Record each issue number. Never create a second issue for an ID; fix a wrong body with `gh issue edit <n> --body-file ...`.
4. **Link them back.** Re-read `docs/3d-studio-roadmap.md` on the latest `main`, then append ` (#<n>)` to each item in the `### Now` list (and add the A3 issue next to its table row's ID only if the file has no other place for it; do not restructure the table). Tick the Grok build queue line "Open a GitHub issue per Now item in this page" with the date. Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` listing ID to issue number. Commit by path (`docs: link the studio roadmap's Now rows to their GitHub issues`), push.
5. `git mv` this file to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] `gh issue list --repo nirholas/three.ws --state all --limit 300 --json title --jq '.[].title' | grep -cE '^(G4|G5|G6|G8|P2|P3|M4|M5|S2|S3|R3|R6|W2|W3|E2|A2|A3) '` prints 17 (or the count of Now rows minus A5 at run time), and no ID appears twice.
- [ ] Every issue body links the roadmap, and the work order when one exists (spot-check three with `gh issue view <n>`).
- [ ] The roadmap's Now list carries the issue numbers; the queue line is ticked; the progress entry is written; all pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| The roadmap changed (rows added or moved out of Now) | The table on `main` at run time is the source. Issues for rows that left Now stay; note them in the report. |
| An ID matches two order files | Link both (one may be a follow-up); never guess one. |
| `gh` rate limit (secondary limit on issue creation) | Sleep 60 seconds between creations, then continue. |
| Another session edited the roadmap | `git pull --rebase`, re-read, re-apply your one-line additions. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output. A table: ID, issue number and URL, work order linked (or none).
- IDs skipped because an issue existed. Commits pushed. Found, not fixed.

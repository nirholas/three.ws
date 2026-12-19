# Owner runbook: record the live demo for `nirholas/prompt-to-3d-animation` and swap it in for the fixture recording

**How to run:** paste this whole file into a fresh Claude Code chat on a machine where the xAI key for this project is available (the workstation that ran the live tests on 2026-12-19), or say "run prompts/awaiting-owner/996-owner-prompt-to-3d-animation-live-demo.md". **Pasting this file is the owner's approval for exactly: one live recording run against the xAI API (one plan, one or two Grok Imagine clips, one or two checks: $0.86 to $1.71, never more than $2.47), and pushing the result to `main` of `nirholas/prompt-to-3d-animation`, plus the mirror refresh in three.ws.** It depends on no other order and can run in parallel with every other order except 997, which waits for it.

**Priority:** P2. **Area:** integrations/grok. **Written:** 2026-12-19. **Source:** `PENDING.md` P3A-3 in the private working repo `nirholas/prompt-to-3d-animation1`. The first attempt on 2026-12-19 left a truncated `media/demo.mp4` (no `moov` box) that was removed; `media/cut-demo.py` now writes to a `.part` file and only moves a file that decodes.

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws root and `AGENTS.md` in the repo first. Finish 100% in this session; never end with a question.
- The xAI key: use it only from the environment or `.env` at the repo root, where the owner put it. Never print it, copy it, commit it, or look for it anywhere else. If it is not there, stop and report that one line.
- Commit identity `nirholas <22895867+nirholas@users.noreply.github.com>`. Stage explicit paths. `git pull --rebase` before pushing; never force-push.
- Never write the em-dash or en-dash characters.

## Steps

1. `git clone https://github.com/nirholas/prompt-to-3d-animation /tmp/p3a && cd /tmp/p3a/examples/prompt-to-3d-animation/typescript && npm ci && npx playwright-core install --with-deps chromium`. Needs `ffmpeg` (libx264 and drawtext) and `fonts-dejavu-core`.
2. From the repo root: `bash media/record-demo.sh "a victory dance"`. It refuses to record against the mock, writes `media/demo.mp4` and the three screenshots, and prints the video's length. Watch it: the video and the 3D view play side by side, the check shows a real score, and nothing says "Fixture".
3. Open each new screenshot and `media/demo.mp4` (a contact sheet: `ffmpeg -i media/demo.mp4 -vf "fps=1/5,scale=640:-1,tile=2x3" -frames:v 1 /tmp/sheet.png`). Make sure the saved-folder line shows no private path. If it does, re-take only `screenshot-3-result.png` after cropping that line, or say so in the report.
4. README: replace the fixture paragraph under the hero image with `▶ [Watch the demo](media/demo.mp4)` and a one-line caption naming the move, its score and its cost from `output/<move>/report.json`; delete `media/demo-fixture.mp4` and change the `media/` line in "Repository layout" to "Demo video and screenshots". Update both drafts in `drafts/` to say the demo is recorded.
5. Commit ("Live demo recording and screenshots"), push to `main`.
6. In three.ws: `bash scripts/sync-grok-mirrors.sh prompt-to-3d-animation`, commit `integrations/grok/prompt-to-3d-animation`, push.
7. Report: the move, score, cost and length of the demo, both commit SHAs.

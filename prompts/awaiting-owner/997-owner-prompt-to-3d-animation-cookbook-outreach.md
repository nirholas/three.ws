# Owner runbook: offer Prompt to 3D Animation to the xAI cookbook (PR #883 comment, then the cookbook PR, then optionally cursor/cookbook)

**How to run:** these are owner actions under the owner's own GitHub account, in order, and each waits on the one before. An agent may prepare each step (fork, copy, catalog check, filled-in body) but the owner posts the comment and opens each pull request.

**Gates:** (1) order [996](../archive/996-owner-prompt-to-3d-animation-live-demo.md) has landed (done 2026-12-19), so `media/demo.mp4` in `nirholas/prompt-to-3d-animation` is a live recording; (2) Eric Zakariasson has said a 3D example is welcome in the xAI cookbook. Until both are true, nothing here is shared.

**Priority:** P2. **Area:** integrations/grok. **Written:** 2026-12-19. **Source:** `PENDING.md` P3A-5, P3A-6, P3A-7 in the private working repo.

## Steps

1. **PR #883 comment.** Post `drafts/pr-883-comment.md` (the part below its `---`) in https://github.com/nirholas/three.ws/pull/883, attaching `media/demo.mp4`.
2. **xai-cookbook PR.** Fork https://github.com/xai-org/xai-cookbook, copy `examples/prompt-to-3d-animation/` from the repo into the fork's `examples/` unchanged (without `node_modules/`, `output/`, `models/`, `test-results/`), run `uv run catalog/build.py && uv run catalog/build.py --check` in the fork, commit, and open `[Content] Prompt to 3D Animation` with the body in `drafts/xai-cookbook-pr.md` (below its `---`), attaching `media/demo.mp4`. Ask the maintainers where to host the demo for the front matter's `video:` field.
3. **Optional, only after step 2 is settled:** offer it to https://github.com/cursor/cookbook with `drafts/cursor-cookbook-pr.md`.
4. When the PRs are open, record their URLs in the private working repo's `PENDING.md`, and delete `drafts/` from `nirholas/prompt-to-3d-animation` once the cookbook PR is merged or closed.

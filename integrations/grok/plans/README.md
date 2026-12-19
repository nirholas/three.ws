# Contribution prompts

Each file is a complete, self-contained build prompt. Run any of them, in any order, at any time, in a fresh Claude Code session (for example, paste "Read and execute ~/contribution-prompts/03-web-3d-toolkit-plugin.md"). None of them depends on another. If a run is interrupted, running the same prompt again continues from the `LEDGER.md` in its repo.

Each run builds into its own **private** repo (or a ledger lane in three.ws), tests and audits the work, and finishes with an **Owner actions** list: making repos public, submitting, deploying, providing keys. Nothing goes public without you.

| # | Prompt | Venues | Repo |
|---|---|---|---|
| 01 | [Prompt to 3D Animation](01-prompt-to-3d-animation.md) | xai-org/xai-cookbook, then cursor/cookbook | nirholas/prompt-to-3d-animation |
| 02 | [Photo to Printable Part](02-photo-to-printable-part.md) | cursor/cookbook xAI section, then xai-cookbook | nirholas/photo-to-printable-part |
| 03 | [Web 3D toolkit plugin](03-web-3d-toolkit-plugin.md) | grok-build.directory, Cursor Marketplace, xai-org/plugin-marketplace, grok-bot.directory, Claude Code | nirholas/three-ws-3d-toolkit |
| 04 | [Video to Motion app](04-video-to-motion-app.md) | grok-bot.directory (app and bot), grok-build.directory, Cursor Marketplace | nirholas/three-ws-video-to-motion (not three-ws-motion, which is another project) |
| 05 | [Forge in X Chat](05-xchat-forge-bot.md) | X (X Chat), three.ws | nirholas/forge-xchat + a three.ws lane |
| 06 | [X Chat in X's API simulator](06-x-playground-xchat.md) | xdevplatform/playground (+ a small xchat-agent-skeleton patch) | nirholas/x-playground-xchat |
| 08 | [xAI SDK contributions](08-xai-sdk-contributions.md) | xai-org/xai-sdk-python (PRs), xai-org/xai-sdk-ts (issues) | nirholas/xai-sdk-work |
| 09 | [Grok Bot 3D Studio](09-grok-bot-3d-studio.md) | grok-bot.directory (app and 3 bots), x.ai/bot/marketplace pitch, grok-build.directory, Cursor Marketplace | a three.ws lane + nirholas/grok-bot-3d-studio |

## Every venue found on 2026-12-18, and what covers it

| Venue | Covered by | Notes |
|---|---|---|
| xai-org/xai-cookbook | 01, 02 | Ask the maintainers first whether a recipe like this is welcome |
| cursor/cookbook (has an xAI section) | 02, 01 | Merges outside work |
| xai-org/plugin-marketplace (official Grok Build catalog) | 03 | 1,000+ open PRs; only Unity touches 3D |
| grok-build.directory | 03, 04, 09 | Self-submit |
| grok-bot.directory | 03, 04, 09 | Self-submit, listed in minutes |
| x.ai/bot/marketplace (official, curated) | 09 | No open form; prompt drafts the pitch |
| Cursor Marketplace (cursor.com/marketplace/publish) | 03, 04, 09 | Publish form |
| cursor/plugins repo | via the Cursor Marketplace form | Only Cursor staff merge there |
| cursor.directory | via grok-build.directory | Same codebase (cursor/community-plugins) |
| xai-org/xai-sdk-python | 08 | Merges outside contributors |
| xai-org/xai-sdk-ts | 08 | Issues only (CONTRIBUTING asks for issues) |
| xdevplatform/playground | 06 | Has no X Chat support yet |
| xdevplatform/xchat-agent-skeleton | 06 (patch), 05 (built on it) | CLA required |
| X Chat (bots on X) | 05 | No X Chat bots listed anywhere |
| xdevplatform/samples, xdevplatform/xmcp | skipped | Only X staff merged since October, and xmcp has merged nothing since April. Revisit if 06 lands |
| xai-org/grok-build | skipped | A mirror synced from xAI's internal repo; no PRs merged |
| xai-org/x-algorithm, grok-prompts, grok-1 | skipped | Not contribution venues |

Notes:
- 01 and 04 both do motion capture, on purpose. 01 is a teaching recipe that runs on your own computer; 04 is a hosted product.
- 05 and 09 both build on Forge: 05 for everyone on X, 09 for business teams in Slack and Teams. Each works in its own three.ws ledger lane.
- No xAI key was found on the machine on 2026-12-18. Prompts build against fixtures and put the live runs in owner actions.
- The machine's root disk is often above 95% full. Every prompt pauses cleanly instead of filling it.

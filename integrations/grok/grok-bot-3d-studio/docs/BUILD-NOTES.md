# Build notes: three.ws 3D Studio for Grok Bot

How this app was built and checked. There are two parts:

- the MCP server in [nirholas/three.ws](https://github.com/nirholas/three.ws), served at `https://three.ws/api/mcp-studio/teams` (code: `api/mcp-studio/teams.js`, `api/_mcp-studio/teams/`; reference: https://three.ws/docs/grok-bot-3d-studio);
- this repository: the plugin package, skills, three bot templates, listing text, the demo, the security review and the live test harness.

## Where the server code is

Commits on three.ws `main`:

| Commit | What |
|---|---|
| 6cc087d | the teams server (`api/mcp-studio/teams.js`, `api/_mcp-studio/teams/*`) and small additive shared edits |
| fa95df3 | tests: tools, guards, policy, quotas, workspace isolation, a real MP4 encode |
| 58c4851 | privacy policy v11, section 10f |
| a0b77f7 | docs `docs/grok-bot-3d-studio.md`, `scripts/studio-lane-health.mjs`, changelog and pages entries |
| e981464 | load test, 20 workspaces |
| 8d24756, 26eed52, 5a36cd1 | background turntables; transport cap per workspace; rig offline reading |
| fb1265f | end-to-end test with the MCP SDK client against a deployment |
| c2c9f6c0 | review pass 1 fixes (refunds, busy photos, stale-upload sweep and its cron, call budget, clean errors) |
| 7c138183 | review pass 2 fixes (seamless MP4, per-job refunds, lineage-aware print check, pre-auth cap) |
| db7777d1 | review pass 3 fixes; the release that first served `/api/mcp-studio/teams` (2026-12-19) |
| 94c1273 | `/api/forge-upload` accepts the platform's on-behalf credential, so `get_photo_upload_url` works (found by the live run) |
| 9893b61 | `gifenc` loads under plain Node ESM, so turntables render (found by the live run) |

## Decisions and why

- **Path.** `/api/mcp-studio` already serves the free three.ws studio under tool names other clients depend on. The teams app is a fourth surface of the same handler at `/api/mcp-studio/teams`, with its own curated tool set and no crypto, token, wallet or payment tool, text or quota rule: Grok Bot's users are businesses.
- **Auth.** Grok Bot connectors support OAuth with dynamic client registration, so the workspace is the three.ws account the connector signs in as. A pasted three.ws connector key also works. `?auth=oauth` answers 401 with the protected-resource document to start OAuth; the plain URL answers anonymous discovery calls and returns a sign-in result for tools.
- **Scopes.** Teams grants are limited to `avatars:read avatars:write profile offline_access`, with no wallet scope, so a connector has no spend box to tick. A read-only grant may only list models and make AR links.
- **No paid lane.** The hosted game-ready worker is gated behind a paid hold, so game-ready runs in-process through the free remesh endpoint, and so do low-poly restyles, posters, turntables and rig bakes. Cost per model on every lane the server uses: $0.
- **Allowances.** Per workspace per day: 25 new or regenerated models, 120 outputs, 60 photo uploads; 1,500 new models a day across the platform. A call that does no work (a refusal, an offline step, a busy generator) is refunded.
- **Rate limits** are keyed on the workspace or token, never the IP, because agent platforms call from shared addresses. A per-address cap (3,000 a minute) runs only before a bearer is checked.
- **Photos.** Deleted when the job ends; kept for the retry a busy attempt asks for; swept within about seven hours if no job collects them (hourly cron `studio-teams-photo-sweep`). Models are unlisted.
- **Content policy.** The forge's classification, plus no real people's likenesses, no real weapons or weapon parts, and no other companies' logos on request. `make_printable` re-checks the prompt of the source model through a per-workspace lineage record, so a derived file cannot dodge the weapon check.
- **Offline lanes** answer `lane_unavailable` in one sentence with what still works, instead of a failure the bot has to interpret.
- **Demo.** Simulated chat, real studio files, labelled on every frame; the model is a CC0 stand-in because generation was degraded during the build.

## Competitor check

On 2026-12-18 grok-bot.directory had about 10,800 apps. The 3D ones: 2dto3d, hyper3d-rodin, easyrender, img2cad, 3dassets, 3dmockups, 3dstudioco render and cursormesh. The closest, 2dto3d, turns a photo of a real object into a GLB with a viewer, AR and an embed; it is free when the user's own agent builds the model in their own Blender, otherwise $2 a model. This app adds, from one connector and free within a daily allowance: text and sketch input, edits in plain words, restyles, turntable videos, channel-sized posters, game-ready LODs with engine import notes, rigging with library motions, and watertight STL/3MF with a printability report.

Re-checked 2026-12-19 (13,529 URLs in the directory's sitemap): new 3D entries were plan-to-3d (2D drawings to GLB/STL/OBJ/STEP), meshmend (local STL repair), a 3D animation clip bot and several 3D-printing bots that run local tools. Hyper3D Rodin is still the strongest pure generator, and it is paid. None offers edit, game-ready, rig, turntable, AR and print from one connector.

## Lane health (production, 2026-12-18)

The three.ws host has no GPU, and several GPU workers had gone away, so every forge pipeline was tested against production with a free account before the scope was set.

| Pipeline | Result | Evidence |
|---|---|---|
| Text to 3D | degraded | queued behind a saturated image step; image rungs open or out of credit |
| Photo to 3D | down | mesh stage missed after 28.9 s; `/api/forge` 502 after 31 s and 73 s |
| Sketch to 3D | unconfigured | sketch worker not configured |
| Stylize (voxel, brick, voronoi) | unconfigured | 503 |
| Game-ready worker | gated | 402 paid hold |
| Optimize (in-process) | ok | 5,626 to 3,000 triangles, textures kept |
| Auto-rig | unconfigured | 501 |
| Text to motion | unconfigured | 503 |
| Upload | ok | presign 200, PUT 200, public URL 200 |
| Poster render | ok | 1024 px PNG in 1.8 s |
| AR launch | ok | 200 Quick Look page |

Second pass, `node scripts/studio-lane-health.mjs` in three.ws (5 runs per live lane):

| Lane | State | OK | Median | p90 | Evidence |
|---|---|---|---|---|---|
| optimize | ok | 5/5 | 0.3 s | 4.9 s | 5,626 to 2,500 triangles |
| printable | ok | 5/5 | 10.8 s | 11.0 s | watertight, score 86 |
| poster | ok | 5/5 | 1.0 s | 1.3 s | 307,883 bytes |
| ar | ok | 5/5 | 0.1 s | 0.2 s | 200 |
| upload_presign | ok | 5/5 | 0.1 s | 0.3 s | 200 |
| text_to_3d | degraded | 0/1 | 494.8 s | | no model within 8 min |
| photo_to_3d | degraded | 0/1 | 505.1 s | | no model within 8 min |

Scope that followed: offer every tool, report offline lanes as `lane_unavailable`, and run game-ready, low-poly, posters, turntables and rig bakes in-process. On 2026-12-19 the forge health endpoint still reported text and photo generation degraded (free GPU Spaces failing, image rungs out of credit), so generation time is still unmeasured.

## Production end-to-end run (2026-12-19 00:03 UTC)

`tests/mcp-studio-teams-live.test.js` in three.ws, with the MCP SDK client against production's studio pipelines, 7 passed:

| Step | Result |
|---|---|
| create_model | generation lane down ("Could not generate the model right now" after 240 s); the run continued on a CC0 stand-in GLB, labelled `live: false` |
| edit_model | still pending after 256 s (lane degraded) |
| make_game_ready | ok, 1.9 s: 5,626 to LODs of 4,000 / 1,999 / 999 triangles |
| rig_and_animate (rigged model) | ok, 10.6 s: "wave", 53/53 bones |
| rig_and_animate (static model) | auto-rig offline, reported as such |
| make_printable | ok, 9.8 s: watertight STL, score 86 |
| ar_link | ok, 77 ms, launch page 200 |

## Tests

The relevant three.ws suites, run with vitest 5.1.2 on Node 26.15.0 in a sparse checkout holding only the packages they import:

```
$ npx vitest run tests/mcp-studio-teams.test.js tests/mcp-studio-teams-load.test.js \
    tests/mcp-studio-teams-live.test.js tests/render-cpu-min-spin.test.js tests/mcp-studio-ratelimit.test.js \
    tests/privacy-retention.test.js tests/cron-profile.test.js tests/privacy-crons.test.js \
    tests/cron-scheduler-sync.test.js tests/cron-auth-fail-closed.test.js
[load] 20 workspaces, wall 8826 ms, per-workspace median 7890 ms, p90 8489 ms, peak concurrent renders 3
 Test Files  9 passed | 1 skipped (10)
      Tests  196 passed | 7 skipped (203)
```

The teams suite is 112 tests: every tool, schema, limit, refund, guard and policy rule, workspace isolation (one workspace cannot see, poll or derive from another's models), the photo clean-up and sweep, the call budget, a real H.264 encode and the HTTP transport. The 7 skipped are the live end-to-end suite, which needs a three.ws key.

## Directory checks

`scripts/directory-check.mjs` runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin` (from cursor/community-plugins at 3fc94aabe4ff):

```
$ npx tsx scripts/directory-check.mjs --local http://127.0.0.1:18931/api/mcp-studio/teams 'http://127.0.0.1:18931/api/mcp-studio/teams?auth=oauth'
  /api/mcp-studio/teams             ok: true, auth: none,  server: three-ws-3d-studio-teams, tools: 12
  /api/mcp-studio/teams?auth=oauth  ok: true, auth: oauth
$ npx tsx scripts/directory-check.mjs                    (2026-12-19 07:32 UTC, production)
  https://three.ws/api/mcp-studio/teams?auth=oauth  ok: true, auth: oauth
  https://three.ws/api/mcp-studio/teams             ok: true, auth: none, server: three-ws-3d-studio-teams, tools: 12
$ curl -s -o /dev/null -w '%{http_code}' https://three.ws/.well-known/oauth-protected-resource/api/mcp-studio/teams   -> 200
```

With the MCP TypeScript SDK client: protocol 2025-06-18, 12 tools, every tool with an object schema, a description and annotations; an anonymous tool call answers `sign_in_required`. By hand, `?auth=oauth` answers 401 with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/api/mcp-studio/teams"`; `GET` answers 405.

## Review

Four passes on 2026-12-19; every verified finding was fixed.

1. **Independent review** with no build context (the spec and both diffs only): 14 findings, fixed in three.ws c2c9f6c0 and here. Busy results deleted photos and then asked for a retry with them; allowance was spent on calls that did no work; `get_job` re-rendered on every poll; the 40 s call budget was not enforced; photo deletion depended on polling; the clean-up could reach another account's object; `make_printable` ignored the stored prompt; the upload size limit disagreed with the upload endpoint; CPU restyles were charged as models; internal error text leaked; turntable links were returned before the files existed; failed turntable entries were never pruned.
2. **Code review** of the server and this repository: 14 findings, fixed in 7c138183 and here. MP4 turntables spun ten times; per-job refunds when `get_job` was busy; only the first weapon word was checked; the print check could be bypassed through derived outputs; no cap before bearer checks; photos deleted before the retry the result asked for; rigging before checking the motion; `get_job` starting renders; finished LODs and posters lost on a later failure; `get_job` writes for read-only grants; `directory-check.mjs` reusing a shared temp folder.
3. **Security pass on the fixes**: 7 findings, fixed in db7777d1. Refunds triggered by a status-check hiccup or outside the charge window; lineage overwritable across workspaces and bypassable with a query string; a failed upload delete dropped from the sweep; a preview copy cleared before deletion; `not_printable` refunded after a repair ran; turntable renders shared across workspaces; object keys in logs.
4. **Security review of the whole server diff** (31 files at db7777d1 against the commit before the lane): no finding at high confidence. Checked: workspace isolation (signed job handles bound to the workspace, per-workspace storage keys, per-account idempotency and lineage, owner-filtered SQL and photo deletion), OAuth audience and scope binding, the origin of internal calls, SSRF (the URL guard plus re-validation in every downstream fetcher), the ffmpeg arguments, the `ar_link` embed snippet, and error and log leakage. Noted below the bar: a connector key is not checked against OAuth write scopes (the existing studio behaviour, own account only), and the print check judges a re-hosted model by its title.

To report a security problem, see [SECURITY.md](../SECURITY.md).

## Live run of the bot templates (2026-12-19)

Grok Bot itself was not available to test in, so `scripts/live-bot-run.mjs` plays the part: each bot's instructions and its skills become the system prompt for Grok (`grok-4.7`, xAI Responses API), the deployed studio's own tool list becomes Grok's tools, and every tool call runs against production. The chat, thread attachments and earlier thread messages are simulated and labelled so in each transcript. Each of the 15 conversation starters runs as a fresh thread. A starter passes when Grok called the tools the request needs, replied, and every link in its replies came from a tool result or the thread (no invented links). A pass does not mean a model was made: on the day, generation was down.

```
set -a; . <xai key file>; . <three.ws key file>; set +a
node scripts/live-bot-run.mjs            # writes tests/live-bots/results/
```

**First round: 7 of 15.** It found two problems in the templates, fixed in this repository:

- a bot posted "On it, about two minutes" as a reply on its own, which ends its turn, so the work never started. The start line now goes in the same reply as the first tool call, and a reply never ends on a promise of work;
- while the generator was busy, bots repeated the starting call without limit (up to 39 calls in one thread). They now stop after six busy answers or about five minutes, and after two failed generations, and say nothing was made.

It also showed the bots advising people to reconnect the app when only the photo upload had failed. The skills now say to offer a public link to the photo or a model from a description, and to suggest reconnecting only when `list_my_models` also says the app is not signed in.

**Second round, with the fixes: 12 of 15** ([results/summary.md](../tests/live-bots/results/summary.md), one transcript per starter next to it). The three that did not pass are the starters with attached photos or a sketch. All three were blocked by the server's photo upload, described below, and in all three the bot said so plainly, confirmed the connection was fine and offered the two ways on. In the twelve that passed:

- posters, AR links and the product-page embed, and game-ready LODs with Unreal import steps came back and were handed over correctly;
- when turntables failed, both bots retried once and then sent posters instead, saying why;
- when generation was busy or failing, or the daily allowance ran out, every reply said nothing was made, and the daily-limit replies gave the reset time.

Cost of the live runs: $2.52 in xAI usage across both rounds and a smoke test ($0.74 for the second round: 76 model calls, 742k input tokens of which 82% cached, 27k output). The studio itself cost nothing.

**Two server problems found by the live run** (in three.ws; both fixed in three.ws 94c1273 and 9893b61, deployed to production on 2026-12-19 and re-tested live, see the next section):

1. `get_photo_upload_url` fails for every workspace with `sign_in_required`. The teams server asks `/api/forge-upload` for the upload URL with the platform's internal credential for the signed-in account, but that endpoint only reads a session, API key or OAuth bearer, so it answers 401. Fix: resolve the caller in `api/forge-upload.js` with `resolveCreator`, as `/api/forge` does. Until then, a photo or sketch can be passed as a public https link.
2. Every turntable fails (`render_failed`): `gifenc` 1.0.3 has only a default export under Node, so the named import in `api/_lib/render-cpu.js` gives `GIFEncoder is not a function`. The tests resolve the package's ESM build and pass. Fix: take the functions from the default export when the named one is missing. Until then, the bots send posters instead.

## Server fixes, deployed and re-tested (2026-12-19)

Both problems above were fixed in three.ws (94c1273: `/api/forge-upload` resolves the caller with `resolveCreator`; 9893b61: the turntable's GIF encoder takes `gifenc`'s functions from the default export under plain Node), each with a test that failed before the fix. Production was updated to three.ws main at fc91e3dd at 11:21 UTC: pages 200, every container up, `/api/mcp-studio/teams` answering `initialize` as `three-ws-3d-studio-teams`, and no new kinds of error in the app log in the 10 minutes after.

Direct calls to the deployed server with the QA connector key, before and after the deploy:

| Call | Before (87466d3b) | After (fc91e3dd) |
|---|---|---|
| `get_photo_upload_url` (PNG, 7,765 bytes) | `sign_in_required` | presigned upload URL in 0.6 s; PUT 200; `public_url` 200 |
| `make_turntable` square 5 s of a CC0 model, then `get_job` | `render_failed` after 31 s | done in 31 s: MP4 (video/mp4, 63 KB) and GIF (GIF89a, 480x480, 36 frames), both 200 |
| `make_turntable` portrait 5 s of another CC0 model, polled every 15 s | | done in 37 s; `get_job` answered in 0.3 to 4.9 s while it rendered |

`scripts/live-bot-run.mjs` again, on the four starters that had failed or fallen back (results in [tests/live-bots/retest-2026-12-19/](../tests/live-bots/retest-2026-12-19/summary.md)): **4 of 4**.

| Bot | Starter | Before | After |
|---|---|---|---|
| 3d-studio | 2 (two attached sneaker photos) | upload `sign_in_required` | both uploaded (PUT 200), `create_model` called with the two `public_url`s |
| 3d-studio | 3 (attached lamp sketch) | upload `sign_in_required` | uploaded, `create_model` called with the sketch |
| product-3d-and-ar | 1 (attached mug photo) | upload `sign_in_required` | uploaded, `create_model` called with the photo |
| product-3d-and-ar | 2 (Stories and feed turntables) | `render_failed` twice, posters sent instead | both MP4s delivered: portrait 720x1280 and square 720x720 |

The three photo and sketch starters stopped at `create_model` with `daily_limit`: the QA workspace had used its 25 models for the day in the earlier run. Every bot said nothing was made and gave the reset time. So the photo path is proven up to the model request; a model generated from an uploaded photo is still unmeasured (generation was degraded all day anyway, see Lane health). In the turntable thread one `get_job` poll timed out on the harness's 120 s limit while the portrait rendered; the bot polled again and delivered both files. A repeat portrait render with polls every 15 s did not reproduce it.

Cost of the re-test: $0.16 in xAI usage. The studio itself cost nothing.

## Anonymous re-check on three models (2026-12-19, evening)

This pass had an xAI key but no three.ws connector key, so `scripts/live-bot-run.mjs` gained
`--anonymous`: the studio answers `tools/list` without a key and every `tools/call` with `sign_in_required`. That
checks the first step of each starter (the right tool, arguments that fit the tool's `inputSchema`, links taken
from the thread) and the sign-in handling the skills ask for; nothing is made. All 15 starters, each model once:

```
set -a; . <xai key file>; set +a
node scripts/live-bot-run.mjs --anonymous --model <model> --out <dir>
```

| Model | Result | Cost (xAI-reported) | Model calls |
|---|---|---|---|
| `grok-4.7` | 15 of 15 | $0.405 | 44 |
| `grok-4.3` | 14 of 15 | $0.181 | 31 |
| `grok-4.20-0309-non-reasoning` | 14 of 15 | $0.158 | 34 |

- Every reply said nothing was made and pointed to the sign-in link from the tool result. On `grok-4.7` the bots
  then called `list_my_models` before telling people to reconnect, as the skill asks; the cheaper models mostly
  skipped that check.
- `grok-4.20-0309-non-reasoning`, product-3d-and-ar starter 2 (turntables of the bottle from earlier in the
  thread): it called `get_photo_upload_url` for a made-up 1,024-byte JPEG instead of `make_turntable` on the GLB
  link it had.
- `grok-4.3`, game-asset-artist starter 1: after `create_model` failed it called `make_game_ready` with a GLB link
  it made up (`https://three.ws/api/mcp-studio/teams/models/<uuid>.glb`). The run's link check only read replies,
  so it was counted as a pass; the check now also reads tool arguments (`invented_arg_urls`), and the table counts
  it as a failure. A re-run of that starter and two others on `grok-4.3` passed with the new check ($0.029).
- Other harness changes from this pass: arguments are checked against each tool's schema (`schema_errors`); a
  reply that drops a signed link's query string is a failure (`dropped_query_urls`); each transcript lists every
  model call with its cost; prices for the `grok-4.20` models; `--out` accepts an absolute path.

Not covered without a key: everything after the first call (uploads, generation, jobs, turntables, posters,
game-ready, rigging, printing). The full run needs `THREEWS_API_KEY` for a test workspace.

## Known limits

- Text-to-3D and photo-to-3D were degraded on production during the build and the live runs; generation times, and a live model generated from text or from an uploaded photo, are still unmeasured.
- The policy reads words, not pixels or geometry: a photo of a real person described in neutral words, or a model from another site sent to `make_printable` with no title, is judged by its text only.
- Without Redis there is no stale-upload record, no print lineage and no cross-process turntable marks; the upload result says so.
- Allowance refunds are best effort; a refund that cannot reach the store is dropped.

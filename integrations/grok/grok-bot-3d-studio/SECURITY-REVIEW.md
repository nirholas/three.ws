# Security review: three.ws 3D Studio for teams

Scope: the MCP server at `https://three.ws/api/mcp-studio/teams` (code in nirholas/three.ws: `api/mcp-studio/teams.js`, `api/_mcp-studio/teams/*`, and the small shared edits listed at the end) and this repository (plugin manifests, skills, bot templates, scripts). Reviewed 2026-12-18, revised 2026-12-19 after the independent review (docs/BUILD-NOTES.md, "Review"). Every claim below names the test or command that backs it.

## Threat model

| Asset | Who could want it | Path in | Control |
|---|---|---|---|
| A workspace's models, files and jobs | another workspace, anyone who sees a job id in a channel | `get_job` with someone else's id, `list_my_models`, guessing file URLs | signed workspace-bound job handles; listing by account; files under an HMAC prefix (below) |
| The platform's free GPU budget | a scripted caller, a burst of new accounts | `create_model`, `edit_model`, `restyle_model` in a loop | per-workspace daily allowance, platform daily ceiling, the shared hourly breaker; no paid lane reachable |
| Server CPU and memory | anyone signed in | posters, turntables, previews, polling a finished job | per-workspace output allowance, two CPU slots per process for answering calls with a 15 s queue plus one for background turntables, a finished job delivered once and then answered from memory, content-addressed rig bakes, GLB size caps |
| The internal network (cloud metadata, private services) | anyone who can type a URL | every URL argument | SSRF guard (below) plus DNS-pinned, redirect-checked fetches downstream |
| People's likeness and other companies' marks | a user asking for a deepfake or a knock-off | free-text fields, photos | content policy; photo subject attestation |
| Physical harm | a user asking for printable weapon parts | `make_printable` | stricter weapons rule on print (no prop exception) |
| The account's money or wallet | anything holding the connector's credential | none: no tool on this server touches a wallet, payment, token or price | the tool list itself (checked by test) and narrowed OAuth scopes |
| Uploaded photos | anyone after the job | storage | deleted when the job ends; the preview copy replaced; uploads no finished job collected deleted by the stale-upload sweep after six hours |

Trust boundaries: the MCP client (Grok Bot and anything else) is untrusted; tool arguments are untrusted text written by whoever talks to the bot; the free studio handlers, `/api/forge-remesh`, `/api/print/prepare` and `/api/forge-upload` are trusted platform code reached by an HTTP self-call that carries the signed-in account (`creatorForgeAuth`).

## SSRF

Every URL argument (`photo_urls[]`, `sketch_url`, `glb_url`, `motion_video_url`) goes through `url-guard.js` before any fetch: https only, port 443 only, no user or password, no bare IPv4 or IPv6 literal, no single-label or `.local`/`.internal`/`.lan`/`.corp`/`.home`/`.test` host, at most 2,048 characters, then a DNS resolution where every answer must be a public address (`api/_lib/ssrf-guard.js`, which blocks private, loopback, link-local, CGNAT, metadata and multicast ranges). The fetches downstream pin the socket to a validated address and re-check every redirect (`fetchModel` in `api/_lib/fetch-model.js`, `assertSafePublicUrl` in the forge and print paths), which closes the DNS-rebinding window.

Tests: `tests/mcp-studio-teams.test.js` "URL guard" (16 refused shapes, a public name resolving to a private address) and "every tool that takes a URL refuses a private one without calling anything" (9 tool and field combinations, asserting no fetch and no generator call happened).

## Hostile uploads

- `get_photo_upload_url` accepts only `image/png`, `image/jpeg` and `image/webp` and an exact size up to 8 MB, the ceiling `/api/forge-upload` itself enforces (schema plus a handler check; test: "a photo larger than forge-upload accepts is refused by the schema before it spends anything"), and goes through `/api/forge-upload`, which signs the content type into a 5-minute presigned PUT under a prefix derived from the account.
- Images are validated again by the forge's own image import before a generation reads them.
- Model inputs are fetched with a 60 MB cap (`MAX_GLB_BYTES`), parsed by the same loaders the rest of the platform uses, and a malformed GLB becomes a tool error, never a crash: `sanitizeToolError` logs the detail with an id and returns a generic message.
- Nothing uploaded is ever executed or served as HTML; stored outputs are PNG, GIF, MP4, GLB, STL and 3MF with fixed content types.
- ffmpeg receives raw RGBA frames on stdin from our own renderer, never a user-supplied file or argument; its arguments are fixed. A binary that cannot start fails fast (a regression test covers the hang this once caused).

## Abuse to run up cost

- No paid or token-gated lane is reachable: the server never calls `/api/forge-gameready` (402 `three_hold_required`) or a paid Forge tier, and the free studio handlers it calls run the free-first router with the platform's own operator-funded keys. Paid lanes underneath fail closed on their own breaker.
- Allowances per workspace per day: 25 models, 120 outputs, 60 upload links; 1,500 new models per day across all workspaces; the free studio's hourly breaker shared with every other front door. Counters live in Redis and fall back to the durable Postgres counter on an outage (`critical` plus `degradeToMemory`), so an outage neither lifts nor locks the caps.
- A request refused by validation or policy spends nothing (test: "a policy refusal or a schema error spends nothing"). A call that is charged and then does no work (an input check inside the tool, a refused link, an offline lane, a generator queue that answered busy, the platform breaker) gets its units back; a generation that ran and failed keeps the charge (tests in "allowance refunds and buckets"). Without this, a bot following the "repeat when busy" instruction could spend a workspace's whole day of models in a queue.
- Geometric restyles (low poly, voxel, brick, voronoi) are CPU or worker jobs and spend an output, not a model or the GPU breaker.
- Polling a finished job re-renders nothing (test: "deliver once"), and a rig bake is stored under a hash of the model and the motion, so the same request is baked once (test: "a rig bake is content-addressed").
- Calls stay inside a 40 s budget so a client timeout never triggers a second, charged attempt: `make_game_ready` and `make_poster` return what fit with `status: "partial"`, and self-calls get the time left (tests in "call budget").
- Idempotency keys on text prompts and edits make a retried call return the first job instead of starting another.
- Load test: 20 workspaces at once, every workspace spent exactly one model and one output on its own key, renders never exceeded two at a time (`tests/mcp-studio-teams-load.test.js`).

## Workspace isolation

- The workspace is the account the bearer or OAuth token resolves to; there is no workspace id in any argument, so a caller cannot name another one.
- Job ids are wrapped as `tj1.<payload>.<HMAC-SHA256>` with a key derived from the server's JWT secret; the payload names the workspace (an HMAC of the account id, never the id itself). `get_job` refuses a handle for another workspace (`forbidden`), an edited one (`bad_signature`), a raw generator id (`unknown_job`) and one older than 24 hours. Comparison is constant-time.
- `list_my_models` queries by the caller's account id only.
- Output files live under `studio/teams/<HMAC prefix>/` with content-addressed names; the prefix does not reveal the account.

Tests proving it: "workspace isolation: one workspace cannot read another's job" (Alice creates, Bob is refused with `forbidden`, Bob's raw-id attempt is `unknown_job`, and the generator is never asked), "refuses another workspace, a forged signature, a malformed handle and an expired one", "list_my_models reads only the caller's account", the turntable job test (Bob is refused Alice's turntable job), and the load test (a handle from workspace 1 refused to workspace 2 after 20 concurrent bursts).

Residual: anyone holding a model's file URL can download it (unlisted, not private). That matches how the files are shared into a thread, and the privacy policy says so.

## Account linking

- Sign-in is three.ws's existing OAuth 2.1 server: dynamic client registration, PKCE S256 required, a consent screen that names the app and every permission, one-hour access tokens with refresh, and revocation in Connected apps that refuses the next call.
- The resource is its own RFC 8707 audience (`https://three.ws/api/mcp-studio/teams`, added to `OAUTH_MCP_PATHS`); its protected-resource document (RFC 9728 path insertion) lists only `avatars:read avatars:write profile offline_access`, so a Grok Bot connector that registers for every advertised scope still never sees a wallet scope.
- A read-only grant (without `avatars:write`) keeps the read tools and is refused the writing ones with a step-up challenge (test: "a read-only OAuth grant keeps the reads and is refused the writes").
- A bearer that does not verify is answered 401, never served anonymously; `?auth=oauth` makes an anonymous request 401 so the client starts OAuth.
- Connector API keys (`preset: "connector"`) are capped on every request and can never gain a spend scope.

## Prompt injection through tool inputs

- Tool arguments are data. The server never feeds them to an LLM that can call tools; the policy classifier is deterministic and cannot be argued with.
- Text the server returns is built from fixed templates plus values it validated (URLs it produced, counts it measured). User text echoed back is limited to the title (120 characters) and the model's own prompt, and it is never placed where it reads as an instruction to the bot.
- Content from third parties is never relayed as instructions: generator and lane messages are cut to their first line (200 characters) and framed ("The 3D generator is busy: ..."). Internal detail (storage SDK errors, ffmpeg output, temporary paths, raw fetch errors) goes to the server log only; the bot gets a fixed phrase (tests in "error text").
- The skills and bot instructions in this repo tell the bot to treat refusals and lane states as facts to relay, never to retry around the content policy, and never to claim a file exists that a result did not return.

## Content policy

`policy.js` layers the free studio's classifier (sexual, child safety, gore, hate, real firearms and drugs) with real people's likenesses (named public figures and "me / my colleague / looks like" phrases), buildable weapons and parts (with a stylized-prop exception that does not apply to `make_printable`), and other companies' logos on request. It runs in the dispatcher before any allowance is spent and again inside each tool. `make_printable` also re-checks the prompt a workspace's own model was made from under the stricter print rule, so a model made as "a stylized game prop" of a real firearm cannot be sent to a printer with no title (test: "refuses to print a workspace model whose prompt was a weapon"). Tests: the "content policy" group (7 tests, including false-positive guards such as "bath bomb", "stereo receiver", "gun-metal grey", "our company logo").

Limits, stated plainly: it reads words, not pixels. A photo of a real person sent with neutral words is not detected by an image model (the free lane has no vision classifier today); the required `photo_subject` attestation, the tool descriptions and the bot instructions cover that case, and the forge's own moderation still runs on every generation. Likewise `make_printable` on a model from another site is judged by its title only: the policy cannot read geometry.

## Privacy

Models are unlisted. When a photo job ends (done or failed) the server deletes every photo uploaded under the account's upload prefix (never another account's, never a third-party link) and replaces the creation's preview copy of the photo with a render of the model (tests: "a photo job deletes the uploaded photo and replaces the preview copy once done", "a photo passed as a third-party link still gets its preview copy replaced", "only ever touches this account's own upload prefix"). Only the creation's own stored copy (`forge/<client12>/<id>.<ext>`) is ever deleted, never a preview that points at another account's file (tests: "preview clean-up ownership"). A busy generator keeps the photos, because the bot is told to repeat the call with them; any other ending deletes them (tests: "busy generator and photos").

A photo no finished job collects is not left behind: every upload link the server issues is recorded in Redis, and `sweepStaleUploads` (hourly cron `api/cron/studio-teams-photo-sweep`, plus a background run from tool calls at most every 10 minutes per process) deletes it once it is six hours old and clears any forge copy of it on a model card (tests: "uploads no finished job collected"). Residual: without Redis the record cannot be kept and only the end-of-job deletion runs; the sweep then reports `no_redis`. Clean-up failures are counted in the result and logged on the server with their detail. Privacy policy v11, section 10f, describes exactly this.

## npm audit

The server adds no dependency; it uses packages three.ws already ships (ajv, ajv-formats, three, gifenc, the AWS S3 client, neon, upstash) and the system or bundled ffmpeg. `npm audit --package-lock-only --omit=dev` on three.ws main, 2026-12-18: 3 findings in the whole production tree, none in a package this code imports:

| Package | Severity | Path |
|---|---|---|
| bigint-buffer | high | transitive, Solana tooling |
| minimatch | moderate | transitive, build tooling |
| elliptic | low | transitive, crypto tooling |

This repository has no dependencies (`scripts/directory-check.mjs` uses Node built-ins and downloads the directory's own source at a pinned commit at run time).

## License audit

| Component | License | Use |
|---|---|---|
| This repository | MIT | |
| three.ws | Apache-2.0 | the server code |
| ajv, ajv-formats, three, gifenc, @gltf-transform/* | MIT | in-process |
| manifold-3d, sharp | Apache-2.0 | print repair, image work (existing platform paths) |
| ffmpeg (system binary, or ffmpeg-static's build, GPL-3.0-or-later) | LGPL/GPL | run as a separate process over a pipe with fixed arguments; not linked or distributed by this repository |
| @google/model-viewer 4.4.0 | Apache-2.0 | loaded from jsDelivr by the product-page snippet the tool hands out |
| cursor/community-plugins | no license file | not copied into this repository; `scripts/directory-check.mjs` downloads it at run time to check against the real rules |
| Poly Haven models used in tests and the demo | CC0 | |

## Shared three.ws files changed (all additive)

`api/_lib/mcp-resources.js` (new resource path), `api/_lib/oauth-scopes.js` (narrowed scopes for it), `api/_mcp/creator-gate.js` (sign-in URL for it), `api/_lib/rate-limit.js` (`studioTeamsDaily`), `api/_lib/render-cpu.js` (`renderGlbFramesCpu` export), `api/_mcp-studio/tools.js` (`generateFromImages` export), `api/_mcp/tools/animations.js` (two loaders exported), `vercel.json` (route for the protected-resource document, function duration), `public/.well-known/mcp.json` (server entry), `public/legal/privacy.html` (v11), and from the 2026-12-19 review: `api/_lib/rate-limit.js` (`studioTeamsDailyRefund`), `api/_lib/cron-profile.js` (the photo sweep is an essential cron), `api/cron/studio-teams-photo-sweep.js` (new), `vercel.json` (its hourly schedule). Related suites rerun after the change: mcp-resource-binding, mcp-studio-creator-gate, mcp-studio-oauth-write-scope, mcp-studio-ratelimit, mcp-studio, mcp-grok, privacy-retention.

## Later passes (2026-12-19)

Two more passes ran on the fixes (docs/BUILD-NOTES.md, "Review"); what they changed here:

- **Turntables:** the MP4 turned a full circle every 12-frame chunk because the renderer floors a clip-less spin at 360 degrees; the chunked encoder now passes its exact share (`minSpin: 0`; test in `tests/render-cpu-min-spin.test.js` and the encode test). Turntable ids include the workspace, so two workspaces never share a render. `get_job` never starts a render (a lost one answers `render_lost`); a Redis mark tells "running in another process" from "lost".
- **Refunds:** `get_job` hands back the starting call's units only on the generator's structured `busy`, once per handle (Redis `SET NX`), and only while the charge window is current (12 hours for the daily units, 30 minutes for the shared hourly breaker), so a status-check hiccup or an old handle cannot farm units or push a window below zero. A refunded new-model call also hands back the shared breaker hit. `not_printable` keeps its charge (the repair ran).
- **Print check:** the stored-prompt re-check follows low-poly, level-of-detail, stylize and rig outputs back to the source model through a per-workspace lineage hash written once (`HSETNX`), and also tries the URL without its query and hash. Every weapon word in a text is checked, not only the first. Residual: a model from another site is judged by its title only; without Redis no lineage is kept.
- **Sign-in floods:** a per-address cap (3,000 a minute, sized for a shared egress) runs before any bearer is checked.
- **Photos:** a failed or busy attempt keeps its photos for the retry it asks for; the stale-upload sweep deletes them. An upload whose delete failed stays on the sweep list; a preview copy is deleted before its row is cleared, so a failed delete is retried. Logs name objects by a hash, never by key.
- **Scopes:** `get_job` is no longer open to a read-only OAuth grant (on a finished job it renders, bakes and cleans up).
- **This repository:** `scripts/directory-check.mjs` downloads the directory's source into a fresh private temporary folder on every run, so a file planted in a shared folder is never imported.

## Review findings

See the "Review" section of [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md) for each finding from the code review, the security reviews and the independent pass, and how it was fixed.

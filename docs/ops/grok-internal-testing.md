# Grok internal test log

Live checks of every Grok feature in three.ws, run by the team on the internal
xAI key before any user gets Grok on the platform key.

## The rule for these runs (owner decision 2026-12-19)

- The platform xAI key is for internal testing only. It does not go on
  production, staging, a tunnel, or any server someone outside the team can
  reach, until every feature below has passed here.
- Users run Grok on their own key (BYOK, saved under Provider keys) only. The
  code path that decides which key serves a caller is `xaiKeyFor` in
  `api/_lib/xai-access.js`.
- **Two keys, two names, never the same variable for both.** The internal
  test key is `XAI_INTERNAL_KEY`. `GROK_API_KEY` and `XAI_API_KEY` are
  reserved for a key users may one day spend, and until the owner opens Grok
  to users the API server ignores them: it strips them at boot and logs
  `[xai] GROK_API_KEY is set, and this server ignores it`. So an env line an
  agent adds by accident, on any server, turns nothing on.
- The API server opens `XAI_INTERNAL_KEY` only inside a request an admin made
  on that same machine (`requestFromThisMachine` in `api/_lib/xai-access.js`:
  a loopback connection, only loopback forwarded hops, no Cloudflare headers),
  and never to its own timers. Through Cloudflare, a proxy or the network it
  stays closed, so on production or staging the key does nothing even if it
  is set there. Code: `api/_lib/xai-key-gate.js`, tests:
  `tests/xai-key-gate.test.js`.
- The key lives in `~/.config/xai/env` on the devbox and in Cloud Shell. It is
  never printed, committed, or written anywhere else. Load it into a single
  process environment:

  ```bash
  ( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" <command> )
  ```

  Scripts (no API server) read `XAI_INTERNAL_KEY` first and still accept the
  older names. A local API server reads only `XAI_INTERNAL_KEY`.

- Any local server started with the key binds to `127.0.0.1` (Vite listens on
  every interface by default, so pass `--host 127.0.0.1`).

## Status (as of 2026-12-19)

| # | Feature | Status | Proof and result |
|---|---|---|---|
| 1 | Grok TTS with exact lip sync (`POST /api/tts/grok`, `/lipsync`, `<agent-3d voice-provider="grok">`) | Pass | `synthesizeXaiSpeech` returned 4.79 s of audio with 59 timed characters for $0.000885 in 1.1 s. The viseme timeline held the mouth closed through `[pause]`. Local route answered 200 with exact timing; `/lipsync` in a browser showed "Speaking on Grok" with the mouth following the audio. Command and details: [voice-grok.md](../voice-grok.md#prove-it-live-with-a-key-internal-runs-only). |
| 2 | Grok realtime voice (`/voice/grok`) | Pass after fix | `VOICE_SESSION_COOKIE=<admin session> node scripts/verify-voice-grok.mjs --base http://localhost:3276` against a local API (throwaway database, admin session, `XAI_INTERNAL_KEY`, loopback only) and Vite on 127.0.0.1. The page chose the Grok engine; 3 push-to-talk turns, each answered correctly ("Mount Everest..."), median 395 ms from end of speech to the first reply audio and 225 ms from that audio to the first mouth movement (A/V offset 80 to 370 ms). A blocked microphone shows "The microphone is blocked for this site" with the fix. Fixed in the script (1c26790205): it had no way to sign in, and its blocked-mic step used a CDP permission name Chromium dropped and set it on the wrong browser context, so the error case never ran. The repeated question in turn 1's transcript is Chromium's fake capture file replaying in a burst after a software-WebGL stall, not the client: frames are dropped unless the talk button is held (`src/voice/grok-realtime.js` `_onMicFrame`). |
| 3 | Voice roster (`/api/tts/catalog?provider=grok`) | Pass after fix | xAI reports 28 voices (19 male, 9 female). The gender was being dropped; fixed in 07e9a98d71 with a test against the live response shape. |
| 4 | Platform LLM chain with an owner's own key | Pass after fix | With no model named, a BYOK Grok key defaulted to grok-4.7, which took about 93 s and $0.03 for a five-word answer, ran past the 30 s rung budget, and billed the owner for a reply that was thrown away. Fixed in bd5048583d: the BYOK rung now uses the budget lane (grok-4.3, `reasoning_effort: none`) unless a model is named. Live answer: 730 ms. |
| 5 | Grok Imagine image lane | Pass | Text to image on grok-imagine-image-2.0: 10.5 s, $0.04. Image edit (`editXaiImage`) passes: a 1280x720 render of a dining chair recoloured to green velvet with the shape, legs and background kept, 11.9 s, $0.07. The Workflows Edit step through the real route (`POST /api/forge-image`, op `edit`, as an admin on a local server whose object storage was a local S3 server on 127.0.0.1): 200 in 11.6 s, a 1024x1024 JPEG stored with the AI mark, the cube recoloured gold with its text and framing kept; `GET /api/forge-image?access=1` answered `key: platform` for the admin. Nothing reached production storage (the same key on the production CDN is 404). |
| 6 | xAI video clip (`POST /api/v1/models/hero-clip`, `api/_lib/xai-video.js`) | Pass | Through the real route on a local server as an internal account: a 6 s `lite` turntable of a forge GLB, first frame sent as a data URI (so xAI never needs to reach the server), done at xAI in under a minute, 736x400 H.264, $0.13 by xAI's own cost; a frame at 3 s shows the model turning. An ordinary account got `503 clips_unavailable` with the turntable fallback and no xAI call. The final copy into object storage was not exercised (no storage on the devbox). The script lane (`scripts/hero-clip-e2e.mjs`) also made a clip (6.04 s, 736x400, $0.12, the chair turning at 3 s) but then dropped it because storage is not configured on the devbox; fixed in d837917b40: it decides where the clip goes before it pays, saves to `--out` when storage is missing (495 KB MP4 saved live), and refuses before creating a job when there is neither. |
| 7 | Model critique (`critique_model`, `POST /api/3d/critique`) | Pass after fix | Six-view review of a generated screwdriver: grok-4.7 answered `fixable` with 4 specific issues (handle spur and melted butt via `refine_model`, brown smears via `retexture_region` with a box), $0.037 to $0.05 a call. Full reasoning took 75 to 150 s, past the old 90 s client timeout, so the review had fallen through to the free lane. Fixed in a9c0f1c19f: full reasoning only with 180 s left, low effort (12.9 s, $0.010) otherwise, and 90 s for a request through Cloudflare. Table and command: [3d-critique.md](../3d-critique.md#how-long-grok-takes). |
| 7b | Anatomy narration, material graph, wallet intents | Pass (narration, material graph); pass after fix (wallet intents) | Anatomy narration: `grokNarration` on step 2 of the methalox engine design, grok-4.3, 1.4 s, four sentences, no invented numbers (`inventedNumbers` empty). Wallet intents (`compileIntentFromText`): on grok-4.3 with reasoning off, "Every Friday at 3pm, buy 0.05 SOL of $THREE." put the amount in `amount_usdc` in up to 7 of 10 runs, so a clear rule failed with `needs_amount`, and a run with nothing to ask returned the question "null". Field descriptions alone did not fix it (8 of 10, then 3 of 10), nor did renamed fields (0 of 8); grok-4.7 got 5 of 5. Fixed in ab11a40cc1: the compile runs on grok-4.7 with a 30 s timeout, each amount and threshold field says which actions own it, the prompt has a buy example, and a placeholder question is dropped. Measured after: buy rule 8 of 10 (one asked a question, one timed out; never a wrong amount), credits top-up 4 of 5, tip back half and balance freeze correct, and "Buy $20 of $THREE every day at noon" asks "Buys spend SOL, not dollars. How much SOL of $THREE should I buy every day at noon?" p50 4.6 s. The conversational parser (`api/agents/solana-intent.js`, talk-to-trade) was then run live (session bb056570, `scripts/solana-intent-eval.mjs`: 24 owner utterances, each run twice, the handler's own prompt, forced tool call and `normalizeWalletIntent`, synthetic addresses). On grok-4.3 with reasoning off, as shipped: 35 of 48, median 1.4 s. It returned "withdraw 0.3 sol" and "withdraw 2 SOL to my Phantom" as withdraws with no address, "tip the creator a tenth of a sol" as a tip with no recipient, "buy three" as a buy with no amount, and "sell half my SOL" as a sale of SOL; the normaliser passed each through as an action. grok-4.3 at low effort: 46 of 48 (dropped the amount twice), median 5.2 s. grok-4.7 at low effort: 48 of 48, median 3.0 s, slowest 10 s, about $0.003 a parse. grok-4.20-0309-non-reasoning refuses the `reasoning_effort` parameter. Fixed test-first: `normalizeWalletIntent` turns any money action missing its destination, amount or token (or a "sale" of SOL) into a clarifying question, keeping "everything" executable; the Grok rung moved to grok-4.7 at low effort with a 30 s timeout. About $0.31 logged. A re-run after the fix could not be made: at about 22:55Z xAI began answering this key with "Incorrect API key provided" on every endpoint, including the free `GET /v1/models`. Material graph (`buildMaterialGraph`, behind the internal-only rule since 96618a98ca): "rusty iron with orange flakes", "polished walnut wood with a satin finish" and "frosted blue glass with tiny bubbles" each came back from grok-4.3 as a checked graph on the first answer (10 to 12 nodes, no repair, 11.5 to 14.1 s); the iron graph wires world position into noise that mixes the iron and rust colours and roughness values.Then a deep quality eval (session bb056570): 24 prompts on six Grok lanes and the free chain, every graph rendered side by side with the Nodes tab compiler in headless Chromium (`scripts/material-graph-eval.mjs`, `scripts/material-graph-render.mjs`). grok-4.3 was valid but flat (blobs for marble veins, no brick mortar, a pulsing lava that rendered black); with reasoning off it failed 3 of 24; grok-4.20-0309-non-reasoning was 3 s but unstable; grok-4.7 at default effort took 110 s median and one call over 300 s. Shipped in 23a779bed1: grok-4.7 at low effort plus pattern recipes in the system prompt, under a 90 s request budget (Cloudflare drops a response at 100 s). Through `buildMaterialGraph` after the change: 24 of 24 valid on the first answer, median 24 s, slowest 68 s, $0.019 a graph; 8 of 8 edits of preset graphs did what was asked (median 8 s). Wood grain is still the weakest result. Full table and commands: [docs/scene-studio.md](../scene-studio.md#materials-by-prompt-quality-evaluation). $5.52 logged (one grok-4.7 call that timed out reported no cost). Live through `server/index.mjs` on 127.0.0.1 with `scripts/material-graph-live-check.mjs`: route build and edit on grok-4.7, the internal-only gate held for a plain account and for the admin behind a Cloudflare hop (no Grok call booked), library round trip, and `build_material_graph` over `/api/mcp-3d` on grok-4.7, all pass; the Agent tab turn was not run (its tool-calling chain has no provider key on the devbox). About $0.10 logged. |
| 8 | Grok driving three.ws over MCP | Pass | `npm run e2e:xai-mcp`: grok-4.7 called `search_catalog` and returned a working link, on `/api/mcp-grok` and on `/api/mcp-studio` (production servers). `node scripts/xai-mcp-e2e.mjs --server mcp-studio-teams` (added in e4ba87c990): xAI loaded all 12 teams tools with no schema error and `list_my_models` answered with the server's own sign-in URL, which is the account-only design. These runs are the live proof of the order 454 tool-schema gate. |
| 9 | Grok examples (`examples/grok-*`, `litellm-grok-gateway`, `metagpt-3d-studio`) | Pass after fix | All 9 pass (`npm run grok:examples-smoke -- --all` with the key loaded). The two Python MCP examples were refused by Cloudflare with Error 1010 because urllib's default user agent is blocked; fixed in 5ee0d6ca30 by sending a named user agent. |
| 10 | Model catalog sync | Pass | `npm run check:xai-models`: 7 models, in sync. |
| 11 | Usage ledger (`api/_lib/xai-usage.js`, `npm run grok:usage`) | Pass after fix | `node scripts/xai-usage-live-check.mjs` passes on a throwaway database. Then live, on a local server with PGlite: TTS, material graph, images, critique and narration each wrote a row with xAI's own cost. Found: a streamed Grok chat turn wrote 0 tokens and \$0 and debited no credits, because xAI sends no usage on a stream unless asked; fixed in 85665df778 (the same turn then recorded 1,752 input and 190 reasoning tokens, and the credit balance moved). |
| 12 | BYOK precedence | Pass | A caller's own key leads the chain and the platform key is not used for them. |
| 13 | Grok chat surface, model by model (`npm run grok:chat-live-check`) | Pass after fix | All 7 catalogued models answer on the API each is catalogued for (grok-4.20-multi-agent-0309 on Responses only, as `chatCompletions: false` says; chat completions refuses it with 400). Streaming on grok-4.7 returns 17 chunks plus a usage chunk; tool calls on grok-4.7 and grok-4.3 return well formed `get_weather({city})`. Our price table (`api/_lib/xai-pricing.js`) matched xAI's `cost_in_usd_ticks` to the micro-dollar on all 10 priced calls. Found: a single-rung chain was cut at the 12 s per-provider cap even with a 60 s budget; fixed in 3342c93627. grok-4.6 refuses "reply with exactly X" prompts (normal questions are fine), so the check uses ordinary questions. Run cost about $0.03. |
| 14 | X search on xAI (`api/_lib/x-search.js`, the Sentiment Scout's second rung) | Pass | With no X bearer the rung failed over to xAI's `x_search` on grok-4.7. A coin address that is posted about returned real posts in about 24 s, each quoting the address and cited by the tool; an address nobody has posted returned 0 posts and invented none. In the live response the search record carries only the query and the tool output is encrypted, so the only citations are `url_citation` annotations in the `x.com/i/status/<id>` form; a test built from that shape now pins the guard that drops any post the tool did not return. Cost: $0.015 to $0.03 a call, so the default daily cap of 200 (`XAI_X_SEARCH_DAILY_CAP`) is up to about $6 a day on the platform key. |
| 19 | 3D Toolkit in Grok Build (`@three-ws/3d-toolkit` plugin and `3d-toolkit.three.ws/mcp`) | Pass after fix | 2026-12-19, plugin from GitHub starting npm 0.1.0: the three demo prompts (why-blank, optimize, see) passed in 98 s, 100 s and 53 s, and the hosted server answered a fourth prompt in 17 s. Found and fixed with tests in the toolkit repo (efe7df1): `screenshot_scene` took PMREM's cube camera for the page camera, and reported a meshopt model loaded without its decoder only as `empty_scene` (now `missing_decoder`, with the exact line). On an empty npm cache Grok's 30 s MCP start limit can run out; a plugin cannot raise it, so the README says to run `install-browser` first. 2026-12-20 rerun on main 21a1915 (the 0.1.1 candidate): optimize passed and improved (Grok added `MeshoptDecoder` on the first try from the new note, 47 s instead of 100 s); see passed; why-blank passed 1 of 3 (one run claimed a fix it never wrote, one ran out of turns) and 1 of 1 on npm 0.1.0 as a control, which looks like model variance. The hosted server was redeployed with current code on 2026-12-20. Then 31 fresh runs of why-blank to make it reliable: toolkit 14d566f adds a note when the page is unchanged since the last check (agents wrote the fix only into their reply), complete environment-map code in `no_lights` (one run spent all its turns looking for `PMREMGenerator`), and a demo project that has the `serve.mjs` it names. Final pass rate: grok-4.3 9 of 9; grok-4.20-0309-non-reasoning, Grok Build's default, 6 of 10, every failure the model ending its turn while claiming an edit it never wrote. A plugin cannot pick the model in `grok -p`, so the toolkit README tells Grok users to use grok-4.3. About $4.60 for both days. 0.1.1 with these fixes is on npm and passed again on 2026-12-20 from an empty npm cache in a fresh Grok home (plugin from GitHub, `grok mcp doctor` 10 tools, a real render, clean exit when the session ends). The hosted server was redeployed at 0.1.1 the same day (`fb24e68`) and passed a real inspect and render from its public URL. Details: [BUILD-NOTES](../../integrations/grok/three-ws-3d-toolkit/docs/BUILD-NOTES.md#blank-page-reliability-on-the-011-candidate-2026-12-20). |
| 15 | Saved Forge workflows run by Grok (`list_workflows`, `run_workflow`, `workflow_run_status`) | Pass | `scripts/grok-workflow-local-e2e.mjs` gives Grok the three tools as functions and runs each call through the real `/api/mcp-grok` dispatcher on a throwaway database. grok-4.7 listed the workflows, called `run_workflow` once, the Load 3D, Preview and Export run finished in that call, and the answer repeated the server's link (https://three.ws/avatars/fox.glb). Three turns, $0.0083. The remote MCP form (`npm run e2e:xai-mcp -- --workflow`) needs the tools deployed, so it was not run. Details: [forge-workflows.md](../forge-workflows.md#run-from-mcp). |
| 15 | LLM eval, Grok lanes (`npm run grok:eval-llm -- --lanes grok,grok_budget`) | Running | The saved Grok rows were from 2026-11-27, so both lanes are being rerun in full (250 rows each) with `--force`. The judge pairs need a judge key (NVIDIA, Groq or OpenRouter), which the devbox does not have; they wait in the results file. |
| 16 | Reference-image eval, Grok column (`npm run grok:eval-ref-image -- --providers xai`) | Blocked | Never run. Each row runs the self-hosted TRELLIS image-to-3D worker after the reference image, and TRELLIS has had no host since the Google Cloud account closed on 2026-12-10, so the script stops with `MODEL_TRELLIS_URL and GCP_RECONSTRUCTION_KEY are unset`. The Grok reference lane itself is covered by row 5 and by the eval harness passing an internal operator grant. |
| 17 | Grok voiceover CLI (`scripts/grok-voiceover.mjs`: vision script, TTS fit, captions, post) | Pass after fixes | A 38.92 s screen recording of /voice/grok and /voice/grok/world, narrated end to end: grok-4.7 at low effort watched 20 frames and wrote six lines in 62 s, six TTS lines, ducked music, captions and a post draft for $0.069. Grok speech to text on the finished MP4 heard every word as written, and every caption cue started within 0.03 s of its first heard word; the mix measured -15.5 LUFS. grok-4.3 on the same draft: 11 s, $0.035. Found while building, all fixed before commit: grok-4.7 at its default high effort took over 4 minutes on 39 frames and outlasted Node fetch's 300 s header wait (calls now stream, default effort low); xAI's TTS `replace` rejects keys with punctuation such as `three.ws` with a 400 (those are now swapped locally and restored in captions); xAI pads each TTS clip and stretches the final punctuation's timestamp over the padding (fitting now uses the last letter or digit). Total spend for this feature about $0.46. Details: [grok-voiceover.md](../grok-voiceover.md#a-measured-run). |
| 18 | Grok voice world builder (`/voice/grok/world`) and Grok Voice on a user's own key | Pass after fix | `scripts/grok-world-local-server.mjs` (real server, throwaway PGlite database, 127.0.0.1 only, the CC0 catalog read from production's public manifests) plus Vite on 127.0.0.1, then `VOICE_SESSION_COOKIE=<session> node scripts/verify-voice-grok-world.mjs --base http://localhost:3392 --live`. Session status and mint, per caller: the admin got `configured: true, key: platform` and a session; an account whose own key was saved through `PATCH /api/user/provider-keys` got `key: own` and a session; a signed-in account with no key and a signed-out visitor got `configured: false, byok: true` and `503 grok_voice_not_configured`. Admin run: 8 of 8 lines and the share link pass. Five finds placed real Poly Haven models (painted wooden table, desk lamp, armchair, potted plant, sofa), median 465 ms from Grok's tool call to the model on stage; night light and the dance ran; the link rebuilt all five props under night light for a visitor without Grok. Own-key run: the same, except Grok spent the "make it night" turn on the dragon failure that had just arrived and set the night light one turn later. `make_object` cleared the account check and answered "temporarily unavailable" (the local server has no generation engines); Grok said so and offered a ready-made model. Found: a line typed in the half second while the session was still connecting was dropped with no reply (the page enables typing and the starter chips at once); fixed in 7c2a60725c. Local-only, not bugs: `make_object` needs `CRON_SECRET` set (as in production) for the studio to vouch for the account to `/api/gpt-forge`, and the world session's studio token needs `PUBLIC_APP_ORIGIN` to match the origin the dev proxy presents; the script sets both. About 20 realtime session-minutes, $1.60 at most. |

## One command for the platform-key lanes

`( set -a; . ~/.config/xai/env; set +a; npm run grok:internal-check )` holds
the key the way the API server does, then proves on a throwaway database that a
request from an account outside the team reaches xAI zero times (narration,
wallet rule compiler, materials by prompt, image edit and the Workflows Edit
step), that an internal request gets a real answer from each, and that every
platform-key call lands in `xai_usage` under the internal account (narration,
an anonymous endpoint, has none). 10 checks, about $0.09 a run; all passed on
2026-12-19 after the fixes above.

## Fixes from these runs

| Commit | What it fixed |
|---|---|
| 07e9a98d71 | Voice roster keeps the gender xAI reports for each voice. |
| 2b204556d0 | `/lipsync` intro described OpenAI as the only timed lane; it now describes the Grok exact-timing lane (and the 84 other locales drop the stale strings). |
| 0e172763e9 | `voice-grok.md` records the keyed proof and the internal-only key decision. |
| bd5048583d | BYOK Grok on the LLM chain runs on the fast budget lane when no model is named. |
| 5ee0d6ca30 | Python Grok examples send a named user agent so Cloudflare stops refusing them. |
| 85665df778 | Streamed Grok chat asks xAI for usage, so each turn is metered in `xai_usage` and charged against credits; failover rungs say whether a host key pays. |
| 99685b14ad | Grok speech (`/api/tts/grok`, the Grok lane of `/api/tts/synthesize`) works on a caller's own xAI key; the catalog offers the Grok lane only to a caller who can use it; an `x-eleven-key` header no longer makes every lane free. |
| 3342c93627 | The last rung of an LLM chain gets the whole remaining budget instead of the 12 s per-provider cap, as the code's own comment promised; a Grok-only chain no longer throws away a slow reasoning answer. |
| three-ws-3d-toolkit efe7df1 | `screenshot_scene` ignores renders into render targets (PMREM) and adds a `missing_decoder` finding; `optimize_model` names the decoder line a page needs. |
| 151e586c0b, ae47bd6a3b | Order 454 recheck: the tool-schema sweep and the census cover `/api/mcp-studio/teams`, and the connector probe passes that account-only server on its sign-in answer instead of failing it. |
| e4ba87c990 | `xai-mcp-e2e.mjs --server mcp-studio-teams` proves the teams tools over xAI remote MCP. |
| d837917b40 | `hero-clip-e2e.mjs` no longer pays for a clip it cannot keep. |
| ab11a40cc1 | Wallet intent compile on grok-4.7, owned amount and threshold fields, no "null" question. |
| 4a59bb5400 | Grok Imagine and materials-by-prompt ledger rows carry the account that asked. |
| 4ed66f714f | Anatomy narration runs on grok-4.3 with reasoning off; grok-4.7 with reasoning never answered inside the 25 s budget, so every step fell back to authored text (live after: 1.2 to 1.6 s). |
| 6e99a182a8 | Platform-key Grok calls through `llmComplete` and both intent parsers land in the ledger; the chain's check read a `key` field no provider carried. |
| 9a609aa566 | The wallet compile tool requires `trigger_config` and `action_config`: on grok-4.7 "tip back half of what they sent" dropped `action_config` in 4 of 6 runs. Live after: 12 of 12 (tip back 6/6, Friday buy 4/4 with `amount_sol`, freeze 2/2). |
| 1c26790205 | `verify-voice-grok.mjs` signs in with a cookie scoped to the local origin and denies the microphone in the page's own browser context. |
| 7c2a60725c | A line typed (or a starter chip tapped) while a Grok Voice session is still connecting or reconnecting is queued and sent once the socket opens, instead of vanishing; `verify-voice-grok-world.mjs` signs in with `VOICE_SESSION_COOKIE`; `scripts/grok-world-local-server.mjs` runs the world builder locally for internal runs. |

## Which code paths may spend the platform key

`npm run check:xai-gate` lists every server file that can spend `GROK_API_KEY`
(it reads the key, or calls `generateXaiImage`, `editXaiImage`,
`createVideoJob` or `synthesizeXaiSpeech`) and whether it decides the caller
first through `xaiKeyFor`, `hostXaiAllowed` or a helper built on them. Pass
`--strict` to fail while any file is ungated. The key is not ready for a
server users can reach until that list is empty.

Gated on 2026-12-19, each with tests that a non-internal account never reaches
xAI on the platform key and that a saved key is sent as the caller's own:

| Commit | Path |
|---|---|
| f7b7566e30 | Forge Edit a part (`api/_lib/region-edit-job.js`) |
| 4780c7ff60 | `xaiKeyFor` and `xaiCallKey`; Grok image edit (`api/forge-image-edit.js`) |
| 23e2857364 | Workflows image steps (`api/forge-image.js`, `api/_lib/forge-image-steps.js`); a refused saved key answers `422 xai_key_refused` |
| f10297d512 | Grok Imagine reference lane for prompt-to-avatar (`api/_lib/forge-reference-image.js`) |
| 5bfa54ee25 | Turnaround views on the Forge main path (`api/_mcp3d/text-to-image.js`) |
| c14ba63bf9 | Workflows palette, preflight and headless runs judge Grok for the caller (`GET /api/forge-image?access=1`) |

Still ungated on 2026-12-19 (13 files): the chat and LLM provider chains
(`api/chat.js`, `api/brain/chat.js`, `api/llm/anthropic.js`,
`api/_lib/llm.js`, `api/_lib/llm-tool-chain.js`, `api/widgets/[id]/[action].js`),
speech (`api/tts/grok.js`, `api/_lib/voice-providers.js`), anatomy narration,
X search, wallet intents, Solana intents and the marketplace. The script prints
the current list with line numbers.

## Found, outside the Grok scope

About 17 other Python integrations (Blender, ComfyUI, Modly, Poe, Hugging Face
and others) call three.ws with urllib's default user agent and will likely hit
the same Cloudflare Error 1010. Fix per integration (send a named
`User-Agent`) or with one Cloudflare rule for `/api/*`. Not changed here.

# Anatomy

Describe a machine in one line and get an interactive isometric wireframe cutaway of it. Try it at [three.ws/anatomy](https://three.ws/anatomy):

> explain how a big airliner turbofan engine like the A380's makes thrust, interactive

The page writes the machine as a spec, draws it while it is being written, and saves it to a permalink (`/anatomy/<id>`). Claude writes it on the server by default, or [Grok writes it in your browser on your own xAI key](#grok-on-your-own-key). Every machine has:

- **Real 3D motion.** Individual parts spin, rock, pulse or run on true slider-crank travel. Children inherit their parent's motion, so blades turn with their shaft. A part can also travel a path (a stage flying back into the tower arms, an arm swinging open and shut); the opening shot frames the whole trip, then eases in on the machine once everything has arrived.
- **Shader effects.** WebGL shaders draw flame, exhaust plumes with shock diamonds, plasma, water, smoke, steam, sparks, electric arcs and glow.
- **Flows.** Particles stream along the real passages (air, fuel, coolant, current), with direction arrows.
- **A guided tour.** Each step frames the parts it explains and fades the rest. A step can also place parts (`moves`): hold a vehicle at the start of its approach, replay it, or ease it into position, so one step shows the approach and the next shows the catch.
- **Inspection tools.** Rotate, zoom, explode, section cut on any axis, x-ray, isometric/front/side/top views, a parts list grouped by system, click-to-read part descriptions, playback speed, a PNG export, fullscreen, keyboard control and light and dark themes.

## Using it

| Key | Action |
| --- | --- |
| Left / Right | Previous / next tour step |
| Esc | Leave the tour, or clear the selected part |
| E | Explode or collapse |
| X | X-ray |
| L | Labels on or off |
| R | Reset the view |
| F | Fullscreen |
| Space | Pause motion |
| N | Narration on or off during the tour (when the page offers it) |
| Drag, scroll | Rotate, zoom |

On a phone the parts panel and tour sit under the stage.

### Tour video

The film button in the toolbar (or **Save as a video** under How it works) records the guided tour as one video file with its narration, in the browser, and downloads it. It plays the tour once in real time: an intro card with the title, each step with its card, subtitles timed to the narration and a progress line, then a closing card with the machine's link. Part labels and a `three.ws/anatomy` mark are drawn into the picture. Cancel or Esc stops it and saves nothing.

- **Format**: H.264 MP4 where the browser records it (Chrome, Edge, Safari), preferring `avc3` (parameter sets in-band) because Chrome's `avc1` writer corrupts the file when its encoder renews them mid-recording; WebM elsewhere (Firefox). 1920x1080, or 1280x720 on touch screens; `mountAnatomy(el, spec, { video: { width, height } })` overrides it and `video: false` hides the button.
- **Sync**: every narration clip is fetched and decoded first, then the whole soundtrack is scheduled on one AudioContext clock and the tour follows that clock, so main-thread jank cannot open gaps. A silent source plays for the whole recording, because Chrome stops the sound track when nothing is playing and cuts a tour without clips short. The 3D view renders at the video size while recording and each frame is copied onto a 2D canvas that is redrawn on a steady 30 fps clock, because Chrome's MP4 writer breaks or drops video when frames stall. Hiding the tab pauses the recorder and the audio clock together.
- **Narration**: a step whose clip fails is held silent for a reading pace with its text on screen, and the closing message names it. If no step has audio (the voice lane is down, or only text came back), the whole tour is recorded that way, with subtitles and no voice, and the closing message says so. Without a `narrate` option (embeds, the standalone runtime) the tour is recorded silent at a reading pace.

Code: [src/anatomy/recorder.js](../src/anatomy/recorder.js), the `video` and `link` options of `mountAnatomy`, and `beginCapture` / `labelAnchors` in [src/anatomy/viewer.js](../src/anatomy/viewer.js). Tests: `tests/anatomy-recorder.test.js`.

## Agent skill

Anatomy ships as an open agent skill: [`.agents/skills/anatomy`](../.agents/skills/anatomy/SKILL.md). Any Claude surface that loads Agent Skills can answer "/anatomy how does a steam locomotive work" with a permalink. The skill's [reference.md](../.agents/skills/anatomy/reference.md) is generated from the same guide the server sends to its writer model (`node scripts/build-anatomy-skill.mjs`), and `tests/anatomy.test.js` fails if the two drift.

The skill has two paths:

1. **The agent writes the spec** following reference.md, then saves it with `POST /api/anatomy { action: "publish", spec, prompt }`.
2. **The server writes it** with `POST /api/anatomy { action: "generate", prompt }`.

Two complete specs ship with the skill as models of good density: a [three-shaft turbofan](../.agents/skills/anatomy/example-turbofan.spec.json) (84 parts) and a [watch movement](../.agents/skills/anatomy/example-watch-movement.spec.json) (69 parts).

## Density

Machines used to come out sparse. In 46 machines written by models and saved up to 2026-12-25, the median had 23 parts, and 28 of them had at least one part that touched nothing else. Three things now push the other way:

- **The guide** ([guide.js](../api/_lib/anatomy/guide.js)) has a Density section: four passes (structure, working parts, joints, hardware), contact and trimming rules, a parts list for each common kind of machine, and a line budget. The request itself asks for at least 40 parts, or 30 for a simple object. The server writer, Grok in the browser and the agent skill all read the same text.
- **Joinery** ([joinery.js](../src/anatomy/joinery.js)) is the backstop for thin output. It runs once on a spec a model has just written, inside `parseSpecText`, and only when the machine has fewer than 30 parts. Where a still part hangs a small way off the machine, it adds a thin support from a structural part (a frame, plate, casing) or from the part's own parent. It adds at most 8, never moves or edits a part, and says in the support's own description that three.ws added it. It leaves moving parts, repeated copies, ghost parts and things that are rightly apart (wheels, hooks, vehicles) alone.
- **Publish advice.** `action: "publish"` saves the spec exactly as written, and its `warnings` name the parts that touch nothing and say when the part count reads as sparse.

Saved machines and featured designs never pass through any of this, so they render as they always did.

## API

| Request | Response |
| --- | --- |
| `POST /api/anatomy { action: "generate", prompt, stream? }` | `{ design, warnings }`. With `stream: true`, Server-Sent Events: `stage`, `delta { text }`, `reset`, then `done { design, warnings }` or `error`. |
| `POST /api/anatomy { action: "publish", spec, prompt?, writer? }` | `{ design, warnings }`. No model call. `writer` is the Grok model id that wrote the spec in the browser; the design is then saved with `source: "grok"` and `model: "xai:<id>"`. Anything that is not a Grok model id is ignored. |
| `GET /api/anatomy?id=<uuid>` | `{ design }` including the full spec. |
| `POST /api/anatomy { action: "narrate", id, step }` | `{ narration: { text, source, model, audioUrl, audio, cached } }`. `source` is `grok` or `authored`. `audioUrl` is a CDN mp3 when object storage is configured; otherwise `audio` carries `{ base64, contentType }`. See [Grok narration](#grok-narration). |
| `GET /api/anatomy?list=recent[&q=][&limit=]` | `{ designs, featured, storage }`, newest first, without specs. `featured` lists the hand-written featured cutaways that match `q`. |

Errors are JSON `{ error, message, detail? }`:

| Code | Status | Meaning |
| --- | --- | --- |
| `prompt_required` | 400 | The prompt is missing or shorter than 3 characters. |
| `invalid_spec` | 400 | The spec has no renderable parts. |
| `spec_too_large` | 413 | The spec is over 400 KB. (`generate` answers 422 when the writer's output is too large to save.) |
| `rate_limited` | 429 | Too many requests from this client. |
| `writer_unavailable` | 503 | No model answered. |
| `storage_unavailable` | 503 | The database is not available. |
| `invalid_step` | 400 | `narrate` was sent a step outside the design's tour. |
| `narration_audio_failed` | 502 | The voice lane did not answer. The step text stays on screen. |

Generation is rate limited per IP and globally (`limits.anatomyIp`, `limits.anatomyGlobal`), publishing per IP (`limits.anatomyPublishIp`), and narration per IP on a cache miss only (`limits.anatomyNarrateIp`).

## Featured rocket cutaways

Two hand-written designs sit at the top of the gallery under "Featured cutaways":

| Design | Permalink | Spec |
| --- | --- | --- |
| Full-flow staged-combustion methalox rocket engine | [/anatomy/85160213-4c15-4b00-ba96-5990b9385249](https://three.ws/anatomy/85160213-4c15-4b00-ba96-5990b9385249) | [ffsc-engine.js](../api/_lib/anatomy/featured/ffsc-engine.js) |
| Fully reusable two-stage super-heavy launch system | [/anatomy/d72da3e9-8aae-47cd-a96c-45ccd33bf1a0](https://three.ws/anatomy/d72da3e9-8aae-47cd-a96c-45ccd33bf1a0) | [launch-stack.js](../api/_lib/anatomy/featured/launch-stack.js) |

They are served from the registry in [api/_lib/anatomy/featured/index.js](../api/_lib/anatomy/featured/index.js), not from the database, so they work with no storage configured and cannot be overwritten by a publish.

**Spotlight picks.** The row can also lead with saved designs the owner picks, listed by id in [api/_lib/anatomy/featured/spotlight.js](../api/_lib/anatomy/featured/spotlight.js). They load from the database at their own permalink and keep their own text, so they are not checked against a sources document. Their card is labelled "Featured" instead of "Sourced cutaway", uses the rendered `/api/anatomy-og?id=` card as its thumbnail, and their tours are read from the authored text, never narrated by Grok as verified facts. A pick that fails to load drops out of the row. The first pick (2026-12-20) is the Flight 16 two-stage catch tour, [/anatomy/d5d73d46-341f-4586-b2ec-2ec254936a35](https://three.ws/anatomy/d5d73d46-341f-4586-b2ec-2ec254936a35).

- **The engine** shows both preburners, both turbopump shafts (each spinning its turbine, inducer and impeller), the injector, the chamber and the regeneratively cooled nozzle. Six flows are coloured by species, and the plume carries shock diamonds. It opens with a section cut and has a 10 step tour that follows the propellants through the cycle.
- **The launch stack** keeps the reference vehicle's outer proportions. Its 10 step tour runs from liftoff through hot staging and boostback to the tower catch, with moving catch arm carriages and flaps.

**Sourcing.** Every figure a visitor can read is listed, with its source and the date of the statement, in [anatomy/rocket-engines-sources.md](anatomy/rocket-engines-sources.md). The line-by-line audit of every label, with a confidence level for each, is in [anatomy/rocket-engines-review.md](anatomy/rocket-engines-review.md). `tests/anatomy-featured.test.js` fails when a spec shows a number that is not in its design's table, carries a manufacturer or vehicle trade name, or uses a dash character. Titles are generic. Real vehicles are named only as nominative references, and the models carry no logos or trade dress. A featured design shows a **Sources** button beside Copy spec.

**Share cards.** Each featured design has a 1200x630 card rendered from the real cutaway at `/anatomy/og/<slug>.png`. The page head points `og:image` at it, and `/api/anatomy-og?id=<featured id>` answers 302 to it, so every share path gets the real render. Share to X opens with the design's own share text, which carries no promotional language. Regenerate the cards with `node scripts/anatomy-featured-shots.mjs --base http://localhost:3000 --og-only`.

## Grok narration

During a tour, **Listen** (or N) speaks the current step.

- **Featured designs, key set:** (the anatomy key `ANATOMY_XAI_KEY`, else the internal key where the gate opens it) the step's facts (its title, its body and the descriptions of the parts it focuses on) go to Grok on the budget lane (`GROK_BUDGET_MODEL`, grok-4.3 with reasoning off) through `llmComplete`. Rewording verified facts needs no reasoning, and grok-4.7 with reasoning on did not answer inside the 25 s budget when run live on 2026-12-19. The system prompt forbids adding any fact, and a numeral guard discards any answer that contains a number the facts do not. The caption then reads "Narrated by Grok from this step's verified facts" and shows the transcript.
- **No key, xAI errors, or any other design:** the authored step text is read instead, and the page never credits Grok. A missing key, a 401 `unauthenticated:no-credentials` and a 400 `invalid-argument` (bad key) all take this path.
- **Audio** is Grok's own text to speech (`api/_lib/xai-tts.js`) in the `leo` voice (`GUIDE_VOICE`, the same voice as the live guide below) when `ANATOMY_XAI_KEY` is set; the caption then says the step is read in Grok's voice. Without that key, or when xAI TTS fails, the Gemini TTS lane reads it with the `Charon` voice (`NARRATION_VOICE`); a fallback clip is answered inline and never cached under the Grok voice. Each narration is cached in object storage per design, step, source, model, voice and fact hash, so a step is written and synthesized once. Gemini clips keep their old cache keys.
- **Usage** is recorded under client_id `xai-anatomy` (tool `anatomy_narrate`) and in the xAI usage ledger.

Code: [api/_lib/anatomy/narrate.js](../api/_lib/anatomy/narrate.js), the `narrate` action in [api/anatomy.js](../api/anatomy.js), `requestNarration` in [src/anatomy/api.js](../src/anatomy/api.js), and the `narrate` option of `mountAnatomy` in [src/anatomy/runtime.js](../src/anatomy/runtime.js). Tests: `tests/anatomy-narrate.test.js`.

## Talk to Grok: the Grok Voice tour guide

In the tour pane, **Talk to Grok** starts a live Grok Voice session (speech to speech, `grok-voice-latest`). Grok narrates each step in its own words from the tour text, moves the tour when the visitor says "next" or "go back to the turbopumps", frames the parts it talks about, and answers questions out loud. The visitor can interrupt at any moment, mute the mic, or type a question instead. Clicking Next or Prev also works: the page tells Grok which step the visitor moved to and it narrates that one.

- **Tools.** `go_to_step`, `show_parts` and `end_tour` run in the browser (`runTool` in [voice-guide.js](../src/anatomy/voice-guide.js)). The instructions and tool schemas live in [voice-guide-session.js](../src/anatomy/voice-guide-session.js), shared by both lanes below. Grok gets only the tour text and part descriptions the page already shows and is told never to add numbers, dates or history of its own.
- **Which key pays.** The visitor's own xAI key comes first (the same `twx_xai_byok` key the Grok writer and Ask Grok use): the browser mints the session's short-lived client secret at `api.x.ai/v1/realtime/client_secrets` itself, so the key never reaches three.ws. A visitor without a key can pick **Use the free guide**: `POST /api/anatomy { action:'voice', id }` mints on `ANATOMY_XAI_KEY`, the anatomy tour's own key (owner decision 2026-12-20; held by [xai-key-gate.js](../api/_lib/xai-key-gate.js) apart from the internal key and read only by `api/_lib/anatomy/`). The free guide works on saved machines, ends after 10 minutes (`GUIDE_MAX_MINUTES`), and is limited to 4 sessions per IP per hour and `ANATOMY_VOICE_DAILY_SESSIONS` (default 250) per day across the site. Each mint is recorded in usage_events as client_id `xai-anatomy-voice`. Without the key, `GET /api/anatomy?voice=status` says `platform: false` and the page offers only the own-key path.
- **Cost.** Grok Voice is about $0.08 a minute. On the visitor's key the panel shows a running estimate; on the free guide it shows the minutes left.
- **Microphone.** `/anatomy` and `/anatomy/<id>` send `microphone=(self)` in their Permissions-Policy (vercel.json), the same as `/voice/grok`. Every other page keeps the microphone off.

Measured live on 2026-12-20 against the featured methalox engine (`scripts/verify-anatomy-voice-browser.mjs`, fake microphone): the session opened in about 4.6 s, Grok spoke step 1 about 4 s later, and a spoken "can we go to the next step?" moved the tour to step 2 through `go_to_step` within about a second of the question ending. Both lanes passed; each run cost about $0.12.

## Grok on your own key

Pick **Grok** under the prompt (or open `/anatomy?writer=grok`), paste an xAI API key and build. Two things run on that key:

- **Grok writes the machine.** The browser sends the same system prompt the server's writer uses (`systemPrompt()` and `machineRequest()` in [guide.js](../api/_lib/anatomy/guide.js)) straight to `api.x.ai`, streams the answer into the same progressive drawing, parses it with the same salvage rules (`parseSpecText` in [stream.js](../src/anatomy/stream.js)), runs one repair round if the JSON is unusable, and publishes the finished spec with `writer` set, so the permalink reads **Built by Grok** with the model and what the build cost on the key. If saving fails, the machine stays on screen with Copy spec.
- **Ask Grok** (button beside Share, on every machine, featured ones included). Grok gets the machine as text: every part, effect and flow with its id, name, group, parent and description, plus the tour. It answers in a few sentences and ends with a `SHOW:` line naming the ids its answer is about. The page strips that line, frames and highlights those parts in the explorer (`viewer.setFocus`), fades the rest and lists them as chips; a chip frames one part, **Whole machine** resets. Follow-up questions keep the last four exchanges.

**The key.** It is kept for the tab by default (`sessionStorage`), on the device only when **Remember on this device** is ticked, under `twx_xai_byok`, the same name `/video-to-motion` uses. Every xAI call goes from the browser to `api.x.ai` (which allows any origin), so three.ws never receives the key and the platform's xAI key is never used. A key xAI rejects is forgotten and the visitor is asked for it again; an empty balance, a rate limit and an unreachable xAI each get their own message.

**Model.** Both calls use `grok-4.20-0309-non-reasoning` (`WRITER_MODEL`, `ASK_MODEL` in [grok.js](../src/anatomy/grok.js)). Measured 2026-12-20 on "A V8 engine" with `scripts/anatomy-grok-bakeoff.mjs`:

| Model | First token | Total | Parts | Cost |
| --- | --- | --- | --- | --- |
| grok-4.20-0309-non-reasoning | 1.8 s | 41 s | 40 | $0.027 |
| grok-4.3, reasoning off | 1.4 s | 46 s | 21 | $0.015 |
| grok-4.7, low effort | 205 s | 327 s | 86 | $0.151 |
| grok-4.7, default effort | 1352 s | 1492 s | 78, cut off at 16k tokens, no tour | $0.634 |

grok-4.7 writes the most detailed machine but reasons for over three minutes before the first part appears, so the stage would sit empty. In the browser run a turbocharger took 23 s and a V8 38 s, with the first part on stage at about 4 s; Ask Grok answers in 2 to 3 s for under a cent.

## How it is built

| Piece | File |
| --- | --- |
| Spec contract, normalizer, limits | [src/anatomy/spec.js](../src/anatomy/spec.js) |
| Joins up loose parts in a newly written spec; publish advice | [src/anatomy/joinery.js](../src/anatomy/joinery.js) |
| Partial-JSON scanner used for progressive drawing | [src/anatomy/stream.js](../src/anatomy/stream.js) |
| Shape builders: fill mesh plus technical line drawing | [src/anatomy/shapes.js](../src/anatomy/shapes.js) |
| Effect and flow shaders | [src/anatomy/effects.js](../src/anatomy/effects.js) |
| Renderer, camera, picking, explode, section, focus | [src/anatomy/viewer.js](../src/anatomy/viewer.js) |
| Toolbar, parts panel, tour and keyboard UI (`mountAnatomy`) | [src/anatomy/runtime.js](../src/anatomy/runtime.js), [src/anatomy/anatomy.css](../src/anatomy/anatomy.css) |
| Page: prompt, gallery, permalinks, Ask Grok panel | [pages/anatomy.html](../pages/anatomy.html), [src/anatomy/page.js](../src/anatomy/page.js) |
| Grok on the visitor's key: writer, Ask Grok, key storage | [src/anatomy/grok.js](../src/anatomy/grok.js) |
| Grok Voice tour guide: panel, lanes, tools; shared session config | [src/anatomy/voice-guide.js](../src/anatomy/voice-guide.js), [src/anatomy/voice-guide-session.js](../src/anatomy/voice-guide-session.js), [api/_lib/anatomy/voice.js](../api/_lib/anatomy/voice.js) |
| Endpoint | [api/anatomy.js](../api/anatomy.js) |
| Service, writer ladder, store, spec guide | [api/_lib/anatomy/](../api/_lib/anatomy) |

**The spec is the whole artifact.** A design is one row in `anatomy_designs`: the normalized spec plus metadata. There are no files. The normalizer is forgiving. A bad part becomes a warning, every number is clamped and every string capped, so a stored spec can never make the viewer allocate unbounded geometry.

**Progressive drawing.** The writer streams JSON in a fixed key order with parents before children. The page rescans the text as it arrives and adds each part the moment its closing brace lands. If the model stops early, the server salvages every complete part once at least 12 have arrived.

**The writer ladder** is in quality order: Claude on Vertex AI (when entitled), then Claude on the Anthropic API, then Claude through OpenRouter, then Kimi K3 and Nemotron Ultra and Super on NVIDIA NIM, then the platform's general chain. A rung that fails before writing anything is skipped. One that fails partway sends `reset` so the page clears the half-drawn machine. Two guards move the ladder on early: no output within 45 seconds, and degenerate sampling (one token repeated).

**Frame rate.** Edges are fat screen-space lines. Rotor stages draw each blade as an outline rather than as its triangle mesh, so a 64-blade compressor stage costs about 500 segments. The viewer measures frame time while parts move and lowers the render resolution (down to 0.5x) when frames run long. It raises it again when there is headroom.

**Opening view.** Every machine is framed by projecting its bounds, effects included, into the camera. A `view.section` request across a machine's long axis is read as "open it lengthwise", so a turbofan shows every stage from fan to nozzle rather than a single slice.

## Verifying

- `npx vitest run tests/anatomy.test.js` covers the normalizer, the streaming scanner, salvage, the writer's stream readers, the opening cutaway, the rotor line budget and skill drift.
- `npx vitest run tests/anatomy-density.test.js` covers the joinery pass, the publish advice, and that both example specs stay valid, dense, joined up and inside the share card's line cap.
- `node scripts/verify-anatomy-browser.mjs --base http://localhost:3000 --id <design uuid>` drives the gallery, a machine, the tour, explode, section, x-ray, a part click, the light theme, a phone viewport and the not-found state in a real browser. It fails on any console error.
- `npx vitest run tests/anatomy-grok.test.js` covers the key storage, the streamed xAI reader and its error mapping, the writer prompt parity with the server, the machine context and `SHOW:` parsing, and the Grok credit on publish.
- `node scripts/verify-anatomy-grok-browser.mjs --base http://127.0.0.1:3017 --out <dir>` builds a machine with Grok and asks it two questions in a real browser, failing on console errors, a leaked `SHOW:` line, or the key appearing in any request to three.ws. `--id <uuid>` asks about a saved or featured machine instead, `--bad-key` checks the rejected-key path for free, and `--no-webgl` uses the still drawing when software GL is too slow. It needs `XAI_API_KEY` in the environment (internal key, localhost only). Run Vite with `DEV_API_PROXY` pointing at a local `node server/index.mjs`, because the default proxy sends `/api` to production and the publish would land in the live gallery.
- `npx vitest run tests/anatomy-voice.test.js` covers the guide's instructions and tools, the anatomy key held apart at boot, the free-guide mint and its errors, the browser mint on the visitor's key, and the Listen tour in Grok's voice with the Gemini fallback.
- `node scripts/verify-anatomy-voice-browser.mjs --base http://127.0.0.1:3027 --lane own|platform --mic <wav> --out <dir>` runs the voice guide in Chromium with a fake microphone playing the WAV (48 kHz mono; silence, a spoken "go to the next step" about 40 s in, then silence). It fails unless Grok speaks on step 1 and the spoken question moves the tour to step 2. `--lane own` needs `XAI_API_KEY`; `--lane platform` needs the local API server started with `ANATOMY_XAI_KEY`. Internal key, localhost only, about $0.12 a run.
- `npx vitest run tests/anatomy-recorder.test.js` covers the tour video's format choice, subtitle cards and their timing, the reading-pace hold and the timeline.
- `npx vitest run tests/anatomy-featured.test.js tests/anatomy-narrate.test.js` covers the featured specs, their sourcing, the share cards and narration (facts, guard, Grok request, `xai-anatomy` attribution, and the no-key, 401 and 400 fallbacks).
- `node scripts/anatomy-featured-shots.mjs --base http://localhost:3000 --out <dir> [--og] [--tti]` captures every state of both featured designs (open, tour, exploded, section, x-ray, share panel, Sources, phone), checks the share text and phone overflow, and with `--tti` measures time to interactive on a throttled mid-range phone profile. It writes `results.json` and exits 1 on any problem.

# Forge: AI 3D Model Generator

Forge is three.ws's AI 3D model generator, built on a free-first engine grid. Type a prompt, drop in one to six photos of an object, or sketch a shape and name it, and Forge returns a downloadable, textured GLB you can orbit, view in AR, and take anywhere. It runs on a grid of real generation engines with live health status, and it is free-first by design: text prompts and photos both default to our own zero-cost GPU reconstruction workers, free hosted lanes stand behind them, and the paid engines stay explicitly selectable for when you want a specific vendor.

Page: [/forge](https://three.ws/forge) and the feature landing [/features/forge](https://three.ws/features/forge) · API: `/api/forge`

## Why it exists

Every other text-to-3D tool makes you choose a vendor, buy credits, and hope the one model they wired up is the right one for your prompt. Forge inverts that. It treats generation as a routing problem over many engines, picks the best free lane for the input you gave it, degrades gracefully when an upstream is down, and only ever charges for higher quality, never to recover a vendor bill. The result is a single surface where a first-time visitor can make a real 3D model in seconds with a free account, no key, and no cost, while a power user can pin a specific engine, bring their own key, or push a High-tier generation through multi-view fusion.

Forge is the public twin of the 3D Studio MCP server (`api/mcp-3d.js`), so anything the page can do, an agent can do over MCP or a plain HTTP call. Making a model needs a free three.ws account; polling a job needs none.

## How it works

A generation request is described by two orthogonal axes, resolved in `api/_lib/forge-tiers.js`, the single source of truth shared by the endpoint, the catalog the UI renders, and every provider param builder.

**The path** is how geometry is produced:

- `image` (image-intermediate, the fast default): text is painted into a reference view (FLUX/Imagen) and reconstructed to a mesh, or your own photo is reconstructed directly.
- `geometry` (geometry-first): a native 3D model emits mesh directly from the prompt or a single photo, so detail isn't capped by what one image implies. This is the Meshy and Tripo text-to-3D path.
- `sketch` (sketch-conditioned): a drawing plus a prompt naming what it depicts drives TripoSG-scribble straight to geometry, no photo and no intermediate view.

**The tier** is how much geometric budget to spend:

| Tier | Poly target | Textures | Price (direct USDC) | Notes |
| --- | --- | --- | --- | --- |
| Draft | 12,000 | none | $0.05 | Fast, low-poly. Blockout and iteration. |
| Standard | 30,000 | 2K | $0.15 | Balanced, multi-angle reference fusion. The default. |
| High | 200,000 | PBR + HD | $0.50 | Maximum detail, deepest sampler budget, multi-view fusion. |

### The engine grid

Each backend declares which paths it serves, whether it needs a bring-your-own-key (BYOK) credential, and its per-(path, tier) cost and latency estimates so the UI can show the trade-off before you commit. The live registry (`BACKENDS` in `api/_lib/forge-tiers.js`):

- **TRELLIS (free)** on NVIDIA NIM (Microsoft TRELLIS). Zero vendor cost, and the last free lane in the chain: it serves a text prompt when every self-host worker and Space is cold or down. Text-only, so it rejects user photos and photo submissions route elsewhere.
- **Hunyuan3D / TRELLIS (free)** on Hugging Face Spaces. The free photo-to-3D lane and a High-tier engine, with automatic failover across Hunyuan3D 2, Hunyuan3D 2 mini Turbo and TripoSR. The Hunyuan3D Spaces return an untextured mesh. Forge then colours it from the picture it was built from, on its own CPU: the side the picture shows matches it, the far side is filled in as a best guess, and a shape that does not line up with its picture stays plain. The Spaces share one daily allowance of GPU time; when it is used up the answer says so and gives the real wait. Closed to the EU, the UK, South Korea and an unconfirmed location, because of the model licence.
- **TRELLIS (self-host)** and **Hunyuan3D (self-host)**, our own scale-to-zero Cloud Run GPU workers, which are our own GPU lanes. In code the named default at every tier is TRELLIS.2 (`trellis2`), then self-host TRELLIS v1 (`trellis_selfhost`), then Hunyuan3D (`FREE_DEFAULT_FOR_TIERS`, `FREE_FALLBACK_FOR_PATH` in `api/_lib/forge-tiers.js`). A lane whose worker URL is not set on the deployment is skipped, and on 2026-11-27 `trellis2` was unconfigured in production, so `trellis_selfhost` is the lane that actually served image-path jobs. Zero vendor cost, so free-first routing prefers them first. Self-host TRELLIS is a native single-hop image-to-3D lane; Hunyuan3D leads on people and organic subjects, is an explicit lane and a fallback, and is never offered to the EU, the UK, South Korea or an unconfirmed location (see the territory call in the API section).
- **TripoSG (self-host)**, the sketch-only scribble worker. Untextured geometry from a drawing. It also serves photos as the last automatic failover rung: when every textured photo lane has failed mid-job, the job continues on TripoSG's photo pipeline and returns the shape without textures rather than failing. When this worker is down or not set up, a sketch sent to the API is built as a picture instead: our own image workers first, then the free Spaces, then the paid lane, with `failover_note` in the response saying so.
- **Pixal3D (self-host)**, the fidelity lane, labeled **"Match my photo"** in the UI. Built on [TencentARC Pixal3D](https://github.com/TencentARC/Pixal3D) (MIT), pixel-aligned image-to-3D on [Microsoft TRELLIS.2](https://github.com/microsoft/TRELLIS.2)'s backbone. Where the other photo lanes read one view and generate a plausible result, Pixal3D fuses every photo you give it (1 to 4), so the result matches your photos rather than guessing. Never a named default or a failover target (a down Pixal3D must not silently drop the 2nd/3rd photo on a lane that only reads the first view) and only selectable explicitly. When the lane cannot take a submit, the answer says which kind of trouble it is: a passing busy spell is `503 lane_unavailable` (`retryable: true`, `retry_after: 30`), and a worker Google's front end refuses outright (internal-only ingress, or the service removed) is `503 lane_offline` (`retryable: false`, no `retry_after`), because no retry can reach it. Both carry `retry_backends`. An offline lane is paused for 30 minutes, so `GET /api/forge?health=1` reads it down and the engine picker stops offering it, and the Forge page offers one-click engine switches instead of a countdown. With exactly one photo, the optional `fill_other_sides` flag first synthesizes the other three angles with [MV-Adapter](https://github.com/huanngzh/MV-Adapter) (Apache-2.0) before reconstructing. **Honesty guard** (`api/_lib/forge-pixal3d-guard.js`): a job still pending after 420 seconds continues on the standard photo lane from the original photo (the poll answers `running` with `failover_from: "pixal3d"`), and when the last 7 days show fewer than half of finished jobs succeeding (worker faults only, unfetchable reference URLs excluded, minimum 5 jobs) a new submit goes straight to the standard lane and the response carries `lane_fallback`. `GET /api/forge?catalog` adds `health` (`gated`, `success_pct`, `typical_seconds`, `allowance_seconds`) to the `pixal3d` entry.
- **AniGen (self-host)**, the rig-on-generation lane, labeled **"Rig on generate"** in the UI. Built on [VAST-AI-Research/AniGen](https://github.com/VAST-AI-Research/AniGen) (MIT). Every other image lane hands back a bare mesh; AniGen predicts the mesh, its joint skeleton and its per-vertex skin weights together, so the GLB it returns is already animatable, no separate rerig call. Single reference image; never a named default or a failover target, only selectable explicitly. The catalog's `rigged:true` flag and the poll response's `rigged`/`joint_count` fields mark the result as pre-rigged.
- **PartCrafter (self-host)**, the editable-parts lane, labeled **"Editable parts"** in the UI. Built on [PartCrafter](https://github.com/wgsxm/PartCrafter) (MIT). Every other image lane hands back one undivided mesh; PartCrafter decodes a reference photo straight into N individually named part meshes in a single diffusion-transformer pass, so the result opens directly in Restyle Studio's part picker: select a part, recolor, swap or regenerate it, and reassemble into one model without touching the rest. Single reference image; never a named default or a failover target, only selectable explicitly. The poll response's `parts`/`part_count`/`parts_manifest_url` fields carry the per-part manifest. The photo's background is removed first with [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (MIT) on the same GPU (a PNG that already has a transparent background keeps its own cut-out), and a photo with no detectable subject fails fast with a clear error instead of producing a mesh of the backdrop.
- **TRELLIS** on Replicate, a paid platform lane. Selectable explicitly, and the last resort for a request that named no engine when every free lane has failed or none is configured. When the account behind it has refused for lack of credit, it is skipped for 5 minutes instead of being asked again (`api/_lib/forge-capacity.js`).
- **Pollinations (free)**, a hosted photo-to-3D lane nobody can pick. It only takes over a photo job that every lane above it failed or refused, because its free limit is about one model a minute, and it is off until `POLLINATIONS_API_KEY` is set (`api/_providers/pollinations.js`). A build takes about two minutes.
- **This browser (your own GPU)**: builds a model from one photo inside the page, on your own graphics card, at Draft, Standard or High quality, all free, with no queue and no sign-in. The photo and the model stay on your computer unless you ask for a copy on three.ws. It is a client-side engine: `/api/forge` never sees the job, and it is never a default or a failover target. The same generator has its own page at [three.ws/forge-local](https://three.ws/forge-local). See [Photo to 3D on your own computer](./forge-local.md#in-forge).
- **Meshy** (latest standard model), **Tripo v3.1**, **Rodin (Hyper3D)**, BYOK geometry-first engines with a real poly target. You supply your own key.
- **Stable Fast 3D** (Stability, BYOK) and **Replicate (your account)** (BYOK), single-image reconstruction lanes.

### The Tripo house lane

Tripo v3.1 runs two ways. Paste your own key and it is a BYOK engine like Meshy or Rodin,
billed to nothing of ours. Set `TRIPO_API_KEY` on the deployment and the same lane becomes
a High-tier default and an explicit "Tripo" engine choice, billed to $THREE credits like
the other house lanes; leave the variable unset and routing and the engine list are exactly
what they were before it existed. The provider speaks Tripo's v3 REST API
(`openapi.tripo3d.com/v3`): dedicated endpoints per capability, a unified `input` field, and
the unified `{code, message, suggestion, request_id}` error envelope.

A finished job can complete two ways. The client polls `GET /api/forge?job=<id>` the same
as any other async lane, or Tripo's own signed webhook (`api/forge/webhook/tripo.js`)
delivers the result first; the receiver verifies `Tripo-Webhook-Signature`, claims
`Tripo-Webhook-Delivery` so a retried delivery cannot double-complete a job, and finishes
it the same way a poll would. Polling always still works, so a missing or misconfigured
webhook degrades to the slower path, never a stuck job.

Every Tripo result, BYOK or house key, names the exact model version it ran on
(`TRIPO_MODEL_VERSION`, or the provider's current default) in the submit, poll, and gallery
responses, and in the exported GLB's own `asset.extras.engine`/`engineVersion` metadata, so
a model you download still says which engine and version made it after the gallery entry is
gone. `npm run forge:tripo` reports the house lane's own health, completion rate and median
latency by day, scoped to `backend = 'tripo'`, separately from `npm run forge:funnel`'s
all-backend numbers.

See [the Tripo partner note](./partners/tripo.md) for the partnership context and what is
and is not wired yet (low-poly/quad game-ready preset and Smart Segmentation are built on
self-hosted GCP workers instead; no live Tripo splat endpoint exists to wire).

### Free-first routing with live health

Routing (`resolveBackendIdWithHealth`) walks an ordered list of every free lane that could serve the request on this deployment, most preferred first: the tier's named free engine, then the per-path fallback chain (our own GPU workers, then the free external Spaces, then the free NVIDIA lane as the final health-gated safety net). Every image tier names the TRELLIS.2 worker; Hunyuan3D follows as a fallback outside the licence's excluded regions. The free NVIDIA NIM lane is never a named default: reconstructing straight from a truncated prompt with no photoreal reference is the realism hole this ordering closes, so it trails as the final health-gated fallthrough (and stays explicitly selectable). A subject classifier reorders the two self-host PBR lanes for hard-surface versus organic prompts. Every entry is env-gated, so the list degrades cleanly on partial deployments.

Health is real. The UI fetches `/api/forge?health=1` after load and disables any lane whose upstream is down, with the actual reason, instead of failing after you have typed a prompt and clicked Generate. A short circuit-breaker cooldown sidelines a degraded lane (for example the free NIM lane after a gateway timeout) so subsequent requests skip it and go straight to a working engine; the cooldown expires on its own so a recovered lane is retried promptly. Each platform lane in the health payload carries `rotation` (`in_rotation`, `cooling` or `disabled`) and `rotation_reason`. A failed job is handed to the next lane at poll time, and a successor lane that refuses the submit is cooled and skipped in favor of the one after it, each lane at most once per job. A cooling lane also says why (`cooling_reason`) and until when (`cooling_until`), and the payload's `handover` block shows each lane's mid-job handover budget and this hour's counts; every failure mode and its outcome is listed in [the pipeline guide](./forge-pipeline.md#5-job-lifecycle). There are no mock paths: if a selected backend isn't configured the endpoint returns a clean `backend_unconfigured` error, never a fake result.

### Free generation status

One short line on [/forge](https://three.ws/forge), [/forge-studio](https://three.ws/forge-studio), the homepage generator, [Daily Forge](https://three.ws/daily) and the [Workbench](./workbench.md) says whether free generation works right now and the one thing to do about it. It refreshes every two minutes while the tab is in view. The same answer is open to bots, with no key:

```bash
curl 'https://three.ws/api/forge?status=1'
```

```json
{
  "state": "degraded",
  "code": "busy",
  "headline": "Free generation is busy.",
  "advice": "You can still generate. Expect a wait.",
  "next_step": { "action": "generate", "url": "https://three.ws/forge" },
  "accepts": { "text": true, "photo": true },
  "lanes": { "ready": ["huggingface", "nvidia"], "starting": [], "busy": [], "out": [] },
  "checked_at": "2026-12-25T22:09:01.802Z"
}
```

Branch on `state` (three values, stable) and show `headline` and `advice` as they are. `code` says why:

| `state` | `code` | When | `next_step.action` |
|---|---|---|---|
| `healthy` | `ready` | Free engines answer for both prompts and photos | `generate` |
| `degraded` | `starting` | The only free engines for a prompt or a photo are cold or loading | `generate` |
| `degraded` | `busy` | Engines are throttled, or at least half of the last hour's requests waited in line | `generate` |
| `degraded` | `failing` | At least a quarter of the last hour's requests failed at the engines | `generate` |
| `degraded` | `photos_only` | Nothing can draw the reference picture a prompt needs | `use_photo` |
| `degraded` | `text_only` | No free engine that reads photos is available | `use_text` |
| `unavailable` | `down` | No free engine can take a job, or nothing succeeded in the last hour | `run_local` ([/forge-local](./forge-local.md)) |

The last-hour rules need at least 5 requests. The status covers the free engines Forge routes to by itself, not sketches, your own API keys, or the engines your region excludes (`?territory`). It is derived from the health report described above ([api/_lib/forge-free-status.js](../api/_lib/forge-free-status.js)), which also carries it as `free`, and it changes nothing about routing. The report's own `status` is stricter: it also covers the editing tools and paid services, so it can read `degraded` while free generation is `healthy`.

When no free engine can take the job, the main button is **Generate on your computer instead (free, uses your GPU)** ([src/forge-local-offer.js](../src/forge-local-offer.js)):

- **In the status line**, when the code is `down` or `text_only`.
- **In the error panel**, when the answer itself says no free engine is available (`generation_unavailable`, `free_lane_unavailable`, `provider_busy` with no other free engine named, `no_engine_in_region`, `unconfigured`), when our storage is down (`storage_unavailable`; a model built on your computer does not need it), or when any other generation failure happens while the status says no free engine takes that input. Try again, the engine switches and API keys stay available as secondary actions.

On /forge the button starts the [This browser](./forge-local.md#in-forge) engine: it builds the first photo in the composer, or opens the photos tab when there is none. On Studio, on the homepage, and on a computer that cannot run that engine, it opens [/forge-local](https://three.ws/forge-local). On a device that can never build, such as a phone, Try again stays the primary button.

In every other error panel on /forge and /forge-studio, the main button is the one step that can work ([src/forge-recovery.js](../src/forge-recovery.js)), read from the error's `retry` and `action` in [src/forge-errors.js](../src/forge-errors.js):

| The error | Main button |
|---|---|
| The same request can succeed, or the job is still running | **Try again** (a running job is picked back up, also after a reload) |
| The prompt, photo or drawing was refused | **Edit the prompt**, **Change the photo** or **Change the drawing** |
| Another free engine can take the job | **Try on ... (free)** |
| The engine is offline or not available in your region, or the credits ran out | **Choose another engine** |
| The page is out of date | **Reload the page** (the prompt and settings come back; photos have to be added again) |
| Your own limit is used up | **Sign in** or **Choose a free engine** while the countdown runs, then **Try again** |
| There is nothing to send again, such as a dead share link | **Back to the prompt** |

The browser tab shows the panel's heading, so the reason is readable from another tab.

### Background generation and resume

Generation is a job. `POST /api/forge` returns a `job_id`; the client polls `GET /api/forge?job=<id>` until the status is `done` or `failed`. The lanes that complete inline within one request (free NVIDIA NIM, HuggingFace Spaces, BYOK-sync) can instead answer the POST directly with `status:'done'`, the `glb_url`, and a null `job_id`, and they retry once automatically on a failed result. Because the in-flight job id is written to `localStorage`, closing the tab or navigating away does not lose the generation: returning to Forge within a 30-minute window resumes polling the same job. Finished models for your browser are surfaced from a gallery on load, and a share link always wins over a resume.

### How the page loads

The landing state is a prompt box, an engine picker and a feed, so the first load carries only the code for those. Everything else arrives when it is needed:

- **The model tools** (Refine, Rig, Materials, Iterate, Edit a part, Stylize, Optimize, Segment, Game-ready, Hero clip, Export, Reel, More like this, Improve this model) load as one chunk when the browser is idle after the page loads, or at once when a model appears first (a `?share=` link). `src/forge-tools-loader.js` keeps the latest `forge:model-ready` and any "Refine locally" press, and replays them once the tools are in, so no tool misses the model on screen. A failed download is retried with the next model, and the visitor is told if it happened while they were looking at one.
- **three.js** loads when someone first reaches for a Refine preset (`src/shared/refine-engine.js`). model-viewer was already loaded on demand (`src/shared/model-viewer-loader.js`).
- **The wallet** (`src/wallet.js` and the Solana SDK) loads on a Connect press, which is not lost: it opens the wallet when the code arrives (`src/forge-wallet-lazy.js`). It loads early, when the browser is idle, only for a visitor with a wallet to restore (an injected Solana wallet, or Solana Mobile on Android), so a visitor without one never downloads the SDK.
- **The $THREE pay modal** loads when someone pays for a High generation or to keep a file (`src/forge-keep.js`). If that load fails, the visitor is told to check their connection and press again; nothing is charged or released.
- **The cost line's quote** is asked for once per choice. The line under Generate is redrawn several times while the page loads (catalog, lane timings, access, locale), and those redraws now share one `GET /api/forge-quote` per query for the 30 seconds the endpoint lets it be cached, instead of sending four identical requests (`src/forge-keep.js`). A failed request is forgotten at once, so the next redraw asks again, and only the newest choice is drawn.
- **The finished model never blocks the page.** The materialize reveal compiles its shaders with parallel shader compile before its first frame where the browser has it (`src/forge-reveal.js`), and the creation's poster is read and encoded with the asynchronous blob paths, never `toDataURL` (`src/forge-poster-frame.js`). Together they took about 1.2 s of blocked main thread off every generation in a measured five generation session.

`npm run check:forge-perf` (`scripts/forge-perf-budget.mjs`) measures the gzipped script the built page loads before any dynamic import, and `npm run check:dist` fails a build that pushes it past the budget written at the top of that script (240 KB; the page measured 213 KB across 48 scripts on 2026-12-07, down from 598 KB). A change that trips it has put something heavy back on the first load: make it a dynamic import, or raise the budget in the same commit and say why. `--url https://three.ws` measures a live deployment the same way. `tests/forge-first-load.test.js` pins the module graph: no entry statically reaches three.js, a wallet SDK, model-viewer or the model tools.

### On a phone

The page is built for a finger on a 360px screen as much as for a mouse. `tests/e2e/forge-mobile.spec.js` drives it as a 360x740 touch phone and pins each of these:

- **Generate stays reachable.** The stacked rail puts Generate several screens below the prompt box, so under 720px it is pinned to the bottom of the screen while the composer is in view. `src/forge-mobile.js` publishes the on-screen keyboard's height (from `visualViewport`) as `--forge-kb-inset`, and the button rides above the keyboard and the home indicator. It pins once composing starts (focus in the form, a prompt typed, or the photo or sketch tab chosen), not on first paint, where it would cover all but a sliver of the engine buttons. At that width the page also reserves its height as `scroll-padding-bottom`, so a control reached with Tab is scrolled clear of the pinned button instead of sitting behind it.
- **A restored job is on screen.** A generation resumed after a reload or a trip to another app scrolls its progress panel into view, the same way a fresh Generate tap does.
- **Polling sleeps with the tab.** Status polls pause after a minute hidden and fire the moment the tab is shown again (`visibilitychange`, `pageshow`, `online`).
- **The viewer owns the gesture.** One finger orbits and a pinch zooms without scrolling the page under it. Render resolution drops on a throttled GPU, and a lost WebGL context or a browser without WebGL shows the preview image and the download instead of a blank box.
- **A preview shows while the model downloads.** A creation that has a preview image paints it as the viewer's poster, under a light loading veil, instead of an opaque skeleton.
- **Cinema mode has a way out.** Touch has no hover and no Esc key, so in cinema the exit is always shown as one 44px button and the rest of the bar, the viewer buttons and the key hint stay out of the shot.
- **Share opens the phone's share sheet.** On a touch screen with `navigator.share`, the Share button opens the platform sheet with the permalink. The in-page share panel opens only when the sheet cannot (unsupported, blocked or failed), never after the visitor cancels it.
- **Floors at every width, landscape included.** On a coarse pointer every rail field is at least 16px (so iOS does not zoom on focus), chips, the header links and the viewer buttons are at least 44px tall, and engine and tier badges are at least 11px.

### Several photos and generated views

Image-to-3D takes up to four photos of one object (the page's slots: front,
back, left, right; the API accepts up to six). What each engine does with them:

- **Reads every view:** the self-host TRELLIS lane (`trellis_selfhost`, up to
  six) and Match my photo (`pixal3d`, up to four, with optional `view_labels`).
  The hosted Replicate TRELLIS chain fuses as many as its model takes.
- **Reads one view:** `trellis2`, `hunyuan3d`, `modly`, `modly_hunyuan`,
  `anigen`, `partcrafter` and the free Hugging Face chain. They are sent one
  image, the one labelled `front` (otherwise the first), and the response says
  so in `views_note`. The page shows that note and the generating timeline
  counts the views the engine used, not the photos supplied.
- **Paints extra views:** only `trellis_selfhost`, at Standard and High, when it
  was given a single image (a photo, or the reference image a text prompt
  produced). The Vertex Gemini edit lane rotates it into side and back views. Where
  Vertex is not configured, Grok paints them, only for an account with its own
  saved xAI key (or an internal account on the platform key); every other job
  keeps the single view.
  Draft, a set of two or more photos, and every other lane never paint.

Both the painting step and the photo checks are optional improvements on a job
that already works from one image, so they fail open and are bounded:

- The painter is given `FORGE_VIEWS_BUDGET_MS` (default 30000, minimum 1000).
  If it throws, is throttled, returns nothing or does not answer in time, the
  job continues at once with the image it has. A late answer is discarded.
- A painted view is fused only if it is a real picture of the same subject:
  not blank (flat, or under 1.5% foreground), at least 128 px on a side, the
  same canvas shape as the primary (aspect drift at most 1.6), and a foreground
  palette that overlaps the primary's (histogram intersection at least 0.15).
  A view that cannot be read back is dropped too.
- The same palette check runs on a set of your photos (unless
  `skip_validation` is true). A photo that is plainly a different object or an
  empty frame is left out, the job runs from the others, and the response names
  it: `views_dropped: [{ "position": 3, "reason": "different_subject" }]` and
  `views_note: "Left out of the set: photo 3 did not look like the same object
  as the first view. Building from the other 2 photos."`. The first photo is
  never dropped by the palette check, and a photo that cannot be read is kept
  (only positive evidence removes one). Photos the vision check flags are left
  out the same way, with reason `unusable`.
- An uploaded file that is not a PNG, JPEG or WebP, is too large or has too
  many pixels is refused before any engine is reached. With more than one
  photo the message names it: `Photo 2 of 3: That file is not a PNG, JPEG or
  WebP image...`.

The submit response always reports `views_requested` (photos supplied),
`views_used` (views the engine reads) and `multiview`. In the page, drag a photo
to reorder it, or focus it and press Alt with an arrow key; Delete removes it.
The first place is the front view a one-image engine reads.

### Writing the prompt: Surprise me, Enhance, Undo and the art director

The text composer carries three helpers, all optional:

- **Surprise me** (`src/forge-prompt-gen.js`) and the starter chips pick a
  subject the serving lane rebuilds well. TRELLIS, which serves text jobs,
  reconstructs one reference image into a solid mesh, so they stick to single,
  solid, opaque objects and leave out glass, steam, glow, sparkle, mid-motion
  poses and fine trailing foliage (`tests/forge-prompt-gen.test.js` sweeps every
  family against that list).
- **Enhance** (`POST /api/forge-enhance`, Ctrl or Cmd+E) rewrites what you typed
  into a sharper single-subject prompt and puts it in the box, where you read and
  edit it before Generate. It always answers within about 6 s. When no model
  gives a usable rewrite in that time, the built-in rules
  (`api/_lib/forge-prompt-builtin.js`) tighten the prompt instead, and the note
  under the box says the built-in helper wrote it. A long model rewrite is
  shortened at its last whole clause, never mid-phrase.
- **Undo** brings back your own words. It survives hand edits to the rewrite and
  a second Enhance, and retires only when the box is cleared or already holds
  your original prompt.
- **Art director** is a switch beside Enhance (`src/forge-director-pref.js`,
  remembered per browser, on by default). On, `POST /api/forge` rewrites the
  prompt into a brief before the reference image is painted and the page shows
  that brief after the run. Off, the job is sent with `director: false` and the
  reference painter gets your exact words. Forge and Forge Studio both honor it.

How the enhance budget, the chain and the built-in fallback fit together is in
[Forge direction](ops/llm-lanes.md#forge-direction-the-chain-its-cooldowns-and-failing-open).

### Watching a generation happen

`POST /api/forge` is one long request, and most of the wait lives inside it: the
art-director pass rewrites your prompt, a text-to-image model paints the
photoreal reference view the mesh is reconstructed from, and the fusing lane
paints turnaround views around it. All of that finishes before the response can
carry a job id, so a page with nothing but the response to go on could only say
"art-directing your prompt" for the whole window and then reveal the reference
image at the very end, when it had in fact existed for half a minute.

So the generation records a crumb the instant each of those milestones genuinely
finishes, and the page reads them while its own POST is still open:

```bash
# 1. Mint any url-safe id, 16 to 64 characters, and send it with the request.
TRACE=$(uuidgen | tr -d '-')
curl -sS -X POST https://three.ws/api/forge \
  -H 'content-type: application/json' \
  -d "{\"prompt\":\"a brass sundial on a stone base\",\"progress_id\":\"$TRACE\"}" &

# 2. While that runs, read what the pipeline has already finished.
curl -sS "https://three.ws/api/forge?progress=$TRACE"
# → {"progress":[
#      {"stage":"directed","at":1757345001000,"directed_prompt":"a brass sundial on a weathered limestone base, aged patina, studio softbox lighting, plain seamless backdrop"},
#      {"stage":"reference","at":1757345013000,"preview_image_url":"https://…/ref.jpg","text_to_image_model":"vertex-gemini-2.5-flash-image"},
#      {"stage":"views","at":1757345024000,"view_count":3},
#      {"stage":"submitting","at":1757345027000}
#    ]}
```

The four stages are `directed` (the art-director pass is over; `directed_prompt`
holds the brief, and `direction` says whether it was `directed`, `skipped` with
a reason, or `off`, see
[Forge direction](ops/llm-lanes.md#forge-direction-the-chain-its-cooldowns-and-failing-open)), `reference` (the view
the mesh is reconstructed from now exists), `views` (the turnaround views the
fusing lane adds, only when the lane painted any), and `submitting` (every image
is stored and the job is going to a GPU). Nothing here is predicted: a crumb is
written after the work it names returned, never on a timer.

The channel is optional in every direction. Omit `progress_id` and the request
behaves exactly as it always has. Poll a trace with no crumbs yet and you get an
empty list, which is indistinguishable from "not there yet" on purpose. Crumbs
expire after five minutes, and they only ever hold what the response itself
carries moments later, so a trace id grants no access to anything.

### When the model will not show

The result viewer is watched by `src/forge-viewer/viewer-guard.js`, so it never
leaves a blank canvas or a skeleton that runs forever. When the lighter
delivery file fails, it silently tries the full-resolution original once. When
that fails too, it probes the file and says what actually went wrong: the file
is not there, it is not a 3D model, it is corrupt or cut short, a decoder could
not run, the WebGL context was lost, or the device has no WebGL. Each message
offers a retry and the GLB download where they can help, with the preview
still behind it. Retry really refetches: model-viewer caches a failed load under
its URL, so the guard drops that cached failure (and the scene's remembered URL)
before putting the same `src` back, and the `src` attribute the Forge panels
watch stays the plain URL. If a later model-viewer hides those internals, the
retry goes out under a `#viewer-retry=<n>` fragment instead, which fetch never
sends, so servers and signed URLs see the same request.

The finished-model moments wait for the same answer. `whenModelShown(viewer)`
resolves true only once the model has loaded and passed the truncation check,
and Forge sends `tws:feature-done` only then. That event drives the
first-creation confetti and card (`public/forge-celebrate.js`) and the "what
now?" card (`public/feature-discovery.js`), so a model that fails to load gets
the failure message, never a celebration over it.

### Keyboard and screen readers on the result

The finished model can be inspected without a mouse. Logic:
`src/forge-a11y.js`, end-to-end checks: `tests/e2e/forge-a11y.spec.js`.

Every word in this section's controls and the screen-reader description goes
through the Forge i18n bridge (`forge.ui.viewer_*` keys), the proportions are
formatted with `Intl.NumberFormat` for the active locale, and both are rewritten
when the reader changes language.

- **Keys.** A line under the viewer names them: select the model (Tab to it,
  just before the control row), then the arrow keys orbit, **+** and **-**
  zoom, and **0** (or Home) puts the camera back where it started.
- **Reset view** frames the model again and moves keyboard focus onto it, so
  the next arrow key turns the model at once. What takes focus inside a
  `<model-viewer>` is its own inner element (`div.userInput` in its shadow
  root); the host element ignores `focus()`, so the button focuses that
  element.
- **Auto-rotate** is a toggle button that says whether it is on
  (`aria-pressed`). It starts off when your system asks for reduced motion.
- **What a screen reader hears.** The viewer is named by the prompt and
  carries a description built from the page and the loaded model: the
  prompt, the engine and options it was made with, the quality check, and its
  measured proportions, followed by the key hint. The description is linked
  to the viewer with `aria-describedby` and also set as `aria-description` on
  the inner element focus lands on, because a description on the host never
  reaches it. Wait progress, the finished model and errors are announced
  through the page's polite and assertive live regions, once per change.
- **Cinema mode** makes everything behind the fullscreen viewer inert, so Tab
  stays inside it, and returns focus to the **Cinema** button when it closes.
  On a touch screen its exit stays visible as a 44px button (see *On a phone*).
  Dialogs (share, embed, compare) keep focus inside while open, close on
  Escape and return focus to the control that opened them.
- **[/forged](https://three.ws/forged)** cards have one named link per
  turntable ("category: preview prompt in 3D"). The turntable itself is inert,
  so it adds no extra Tab stop and a click on it still opens the link.
  Pressing **/** on the page jumps to the gallery search; inside a text field
  (or with Ctrl, Cmd or Alt) it is just the character you typed.
- **The format menu** (the caret beside Download GLB) opens with focus on its
  first format. The arrow keys move through it, and Escape closes it and returns
  focus to the caret. Tabbing to anything that is not the caret or a menu item
  closes it, including Download GLB, which shares the split button.
- **Checked by axe.** The e2e suite runs axe on the finished-model state, which
  only a signed-in browser reaches, and fails on any serious or critical
  finding. Two such findings were fixed there: the rigging timer's contrast, and
  the 24px minimum target for the walk companion's name and Claim links.

### Saying what a model is for

Under a finished model, a "Making this for" row offers Game, Web, Avatar,
Simulation, Print, AR and Just playing. It is optional and one tap. The answer is
remembered in your browser and attached to your later generations, so you are
asked once, not every time. It tells us which kinds of work Forge serves well and
which it does not, broken out by use instead of one blended number.

API callers can send the same thing as `destination`. An unrecognised value is
ignored, never an error:

```bash
curl -sS -X POST https://three.ws/api/forge \
  -H 'content-type: application/json' \
  -d '{"prompt":"a low-poly wooden barrel","destination":"game"}'
```

### Comparing two engines on one prompt

The engine grid is only useful if you can see what choosing an engine actually
changes. Once your gallery holds two models, a **Compare** control appears above
it. Turn it on, pick any two creations, and they open side by side.

- **Same light, same camera.** Both panes use the main Forge viewer's lighting
  (the gallery environment, exposure 1.5, ACES tone mapping, the same shadow),
  so neither side looks better for reasons of its own. Dragging, scrolling or
  using the arrow keys on one pane moves the other on the same frame. The angle
  is copied exactly; zoom is copied as a share of each pane's own framing, so
  zooming in on one model zooms the other by the same amount instead of copying
  a distance that would fly into a smaller model. Pan is off, so both stay
  centred. Untick **Sync cameras** to turn one model on its own; ticking it
  again brings the other pane back to the one you moved last. **Reset view**
  returns both to the starting angle.
- **Scale is normalised, on purpose.** Generators emit arbitrary units, so a
  true-scale view would often show one model as a speck. Each model is framed
  to fill its pane, the dialog says so, and the **Bounds** fact gives each
  model's real dimensions.
- **The facts behind a difference.** Each pane lists engine and tier (a
  creation saved before engines were recorded says **Unknown engine** rather
  than "the engine"), options
  (input path, number of views), generation time (submit to finish), triangle
  and vertex counts, file size and bounds. Triangles and vertices are read from
  the original GLB's header and JSON chunk with two small range requests, never
  the whole file; time and size come from `/api/forge-creation`. A fact that is
  not recorded is left out rather than guessed. Generation seeds are not stored,
  so no seed is shown.
- **Pick the winner.** **Use this one** opens that model as the current model
  in the main viewer and leaves compare mode. Nothing is deleted: the other
  model stays in your gallery.
- **Phone.** Below 720px wide the dialog takes the whole screen and the two
  viewers stack, each at a usable height, rather than shrinking side by side.
  Both start loading the moment the dialog opens, so the lower one is ready by
  the time you scroll to it.
- **Keyboard and screen readers.** Every control is reachable with Tab, focus
  stays inside the dialog while it is open, Escape closes it, and focus returns
  to the control you opened it from. After **Use this one** it lands inside
  the main viewer, on the part that takes arrow keys, so you can turn the
  winner straight away (model-viewer's host element ignores `focus()` without
  a tabindex, so the dialog focuses its inner input instead). Each pane is a
  labelled region, loading shows a skeleton with the real download progress,
  a failed model gets its own message and **Retry**, and a status line
  announces when both models are ready. While the dialog is open
  the floating corner widgets and the walk companion step aside, so nothing
  sits on top of either pane's controls.
- **Resources.** All panes share model-viewer's single WebGL renderer. The
  dialog builds its two viewers once and reuses them for the life of the page:
  closing it aborts outstanding requests, drops every listener the open added,
  unloads both models and detaches the viewers; the next open loads the new
  pair into the same elements. Building fresh viewers per open leaked, because
  Chromium's style cache keeps a reference to model-viewer's shadow SVG and so
  kept every closed viewer alive (measured with heap snapshots over ten
  open/close cycles, the old code ended with 19 detached viewers, 772 detached
  DOM nodes and a heap that grew from 66.6 to 69.3 MB; now cycle 10 matches
  cycle 1 at 3 detached viewers, 125 detached nodes and 67.6 MB).

When your gallery contains the same prompt run on two *different* engines, a
hint above the grid points it out, because that is the comparison worth making.
Two runs of one prompt on one engine is a re-roll, not an engine comparison, and
the hint deliberately stays quiet for it (`findComparablePrompts` in
[src/forge-compare.js](../src/forge-compare.js)). Tests:
[tests/forge-compare.test.js](../tests/forge-compare.test.js) (the hint rule and
the GLB facts reader),
[tests/forge-compare-sync.test.js](../tests/forge-compare-sync.test.js) (camera
linking against model-viewer's camera contract) and
[tests/forge-compare-dialog.test.js](../tests/forge-compare-dialog.test.js) (the
dialog clearing the corner widgets, two viewers reused across ten opens with
stale listeners dropped, focus landing inside the chosen model's viewer, and
the Unknown engine label).

### Reel: video and stills, rendered in your browser

A GLB is the wrong thing to send someone who just wants to see what you made.
The **Reel** button on the result bar (or the `R` key) renders a cinematic pass
over the finished model and hands back three real files:

| File | What it is | Where it goes |
| --- | --- | --- |
| `<name>-<shot>-<aspect>.mp4` | The video, 30fps, H.264 in a fast-start MP4 wherever the browser can encode it (see below) | Slides, posts, a landing page `<video>` |
| `<name>-<shot>-hero-<aspect>.png` | The shot's hero frame on the reel backdrop | Thumbnails, link previews |
| `<name>-<shot>-cutout-<aspect>.png` | The same frame with a transparent background | Dropping the model onto any design |

`<aspect>` is `16x9`, `1x1` or `9x16`, so rendering one shot in all three
aspects gives three files instead of `name (1).mp4` and `name (2).mp4`.

Four shots ship. **Turntable** is one clean revolution that stops one frame short
of its first, so it loops without a jump or a repeated frame. **Hero push** opens wide and
dollies into a three-quarter hero angle. **Spec sheet** shows the mesh and its
measured numbers (see [Spec sheet](#spec-sheet-the-model-and-its-real-numbers)).
**Low reveal** rises from below the horizon. Aspect is 16:9, 1:1 or 9:16, and
length is 4, 8 or 12 seconds (Spec sheet needs 8 or more, so a 4-second pick
renders at 8).

Everything runs client side. Nothing is uploaded, no job is queued, and no
server renders anything, so a reel costs nothing and works while you are signed
out.

Two implementation choices are worth knowing because they are what make the
output trustworthy:

- **Reel renders its own pass rather than recording the page's viewer.**
  `<model-viewer>` runs a single shared WebGL canvas across every viewer on a
  page and moves it between shadow roots as visibility changes, so a canvas
  stream taken from it can carry zero frames while still reporting a clean
  recording. Owning the canvas also means the output is exactly the resolution
  you picked instead of your window size times your display's pixel ratio. The
  lighting is not a reimplementation: tone mapping, the HDRI environment and the
  ground contact shadow all come from
  [src/shared/cinematic-render.js](../src/shared/cinematic-render.js), the same
  module behind [/irl](https://three.ws/irl) and the avatar viewers.
- **Every frame gets an exact timestamp.** Reel asks the browser which codecs
  its WebCodecs encoder accepts at the chosen size and picks the most widely
  playable one: H.264 in MP4, then VP9 in MP4 (Firefox builds without an H.264
  encoder), then HEVC or AV1 in MP4, then VP8 in WebM. Frames are encoded one
  at a time with frame-exact timestamps through
  [mediabunny](https://github.com/Vanilagy/mediabunny), so a slow laptop
  produces the same 4-second, 120-frame reel as a fast desktop, it just takes
  longer. The page is handed back between frames, the progress bar counts real
  frames, and Cancel stops at the next frame.
- **Older browsers record in real time.** A browser without WebCodecs (Safari
  before 16.4, Firefox before 130) records the canvas with `MediaRecorder`
  instead, MP4 where it can and WebM otherwise, at a bitrate sized to the frame
  so a 12-second 720p take stays under 12 MB. That recorder stamps frames by
  wall clock, so the loop draws whichever frame is due and skips frames on a
  slow device rather than stretching the video. The dialog says which path it
  will take before you start, and if the exact encoder fails mid-render Reel
  falls back to the recorder and says so on the result.

Camera tracks are expressed in multiples of the model's own framed distance, so
a ring and a cathedral get the same shot rather than the same numbers, and the
framing distance accounts for the aspect: a 9:16 frame is limited by its
horizontal field of view, and ignoring that is exactly how a vertical reel crops
the subject's head off. The whole move is then scaled once so that, at its
widest angle, the model's real on-screen box fills 78% of the frame, which keeps
a long or flat model from rendering small (`framingScale`; the spec sheet frames
its own keyframes). The sampler, the framing maths, the codec preference and
the filenames live in [src/forge-reel.js](../src/forge-reel.js) and are covered
by [tests/forge-reel.test.js](../tests/forge-reel.test.js); the format choice
per browser, the pacing, the loop and the file names are covered by
[tests/forge-reel-format.test.js](../tests/forge-reel-format.test.js).

If a browser has no video encoder at all, the dialog says so before you start,
Reel still produces both stills, and the result tells you to open Forge in a
current Chrome, Edge, Safari or Firefox for the video. It never reports a
recording that did not happen.

#### Spec sheet: the model and its real numbers

The Spec sheet shot is a technical breakdown. It opens on the hidden-line
wireframe, a scan line then sweeps the textured surface in across the frame,
and the camera finishes on a three-quarter hero angle. A HUD over the shot
carries:

- `THREE.WS FORGE // <engine>` and the file's **face and vertex counts**;
- the **texture resolution** (its largest map) **and PBR maps**, for example `PBR 2K  COLOR / ORM / NORMAL`;
- the **image the model was rebuilt from**: the photo you uploaded, or the
  reference image Forge painted from your prompt on the image path;
- a strip of the actual **texture channels**, read from the GLB's own images;
- a caption per phase (wireframe, surface, then "one image in, one model out"
  when the source image is known).

Every number is measured from the loaded GLB by `inspect()` in
[src/shared/model-stage.js](../src/shared/model-stage.js) (triangles from the
index buffers, textures deduped by image and labelled by material slot). None of
it is typed in, so the HUD can never claim more than the file holds. Multi-view
jobs and native text-to-3D lanes have no single source image, so the inset and
the "one image in" caption are left out for them. Drawing lives in
[src/shared/spec-sheet.js](../src/shared/spec-sheet.js), covered by
[tests/spec-sheet.test.js](../tests/spec-sheet.test.js).

**Rendering it for a post.** A browser recording on a machine without a GPU
stutters, so the same shot also renders frame by frame from the command line.
Each frame is drawn by the same `renderSpecFrame`, read back as a PNG and encoded
with ffmpeg (H.264, CRF 18, faststart), so playback is a smooth 30 fps however
long a frame took:

```bash
node scripts/forge-spec-reel.mjs \
  --glb https://three.ws/cdn/forge/<owner>/<creation>.glb \
  --source <reference image url or path> --source-kind reference \
  --engine "TRELLIS (self-host)" --seconds 12 \
  --out public/x-media/forge-spec-sheet/<name>.mp4
```

It writes `<name>.mp4`, `<name>-hero.png` and `<name>.json` (the measured
stats). `--preview` writes three PNGs (wire, sweep, surface) instead of a video,
which is the fast way to check framing. `--size` (default `1920x1080`) and
`--fps` (default 30) set the output. On this CPU-only devbox SwiftShader draws a
1080p frame in about 3 to 8 seconds, so a 12-second reel takes 20 to 45 minutes.

The example in
[public/x-media/forge-spec-sheet/](../public/x-media/forge-spec-sheet/) is a
space fighter forged on production from one prompt on the image path: Forge
painted the reference image, then self-hosted TRELLIS rebuilt it in 137 seconds
on the free standard tier. The file measures 16,842 faces and 11,412 vertices,
with 2K color and normal maps and a 1K ORM map. The HUD prints those counts and
`PBR 2K`, the resolution of its largest map.

## Walkthrough

1. Open [/forge](https://three.ws/forge). Making a model needs a free account (no wallet, no key, no card): each model is saved to its owner, unlisted, so it can be found, downloaded or deleted later. A note under **Generate** says so before you start, and if you follow a sign-in or registration link from the page your prompt and settings (input mode, quality, engine, aspect) come back with you, ready for one click. Photos are not carried over: they stay on your device, and the page asks you to add them again. If your session ends mid-visit, Forge says so in plain words instead of failing silently, and a job already running keeps going and is picked up again when you return.
2. Pick an input mode: **Describe it** (text), **From photos**, or **From a sketch** (the sketch tab appears only when the TripoSG worker is configured).
3. For text, type a prompt like `a weathered brass diving helmet`. For photos, add one to four images of the same object from different angles (front, back, left, right); each uploads straight to object storage via a presigned URL. Engines that fuse several views use all of them; engines that read one use the front view and say so (see [Several photos and generated views](#several-photos-and-generated-views)).
4. Optionally open the quality controls and pick a tier (Draft, Standard, High) and an engine. The default engine carries a **FREE** pill. Down lanes are disabled with the reason shown.
5. Click Generate. The wait line shows the real elapsed time and what the engine that is serving your job usually takes (see [The wait](#states-and-limits) under States and limits).
6. When the model lands, orbit it in the viewer, view it in AR, download it in any of seven formats (see [Download formats](#download-formats)), or run the post-generation tools (stylize, optimize with in-browser repair, smoothing and decimation (see [Mesh tools](#mesh-tools-repair-smooth-decimate)), Game-Ready retopology, split). Send it to a 3D printer from the format menu's slicer rows (see [Open in a slicer](#open-in-a-3d-printing-slicer)). Press `R` (or click **Reel**) to render a shareable video and stills of it without leaving the page.
7. Keep going on the same result: **Rig for animation** adds a skeleton (POST `/api/forge?action=rig`) and hands off to Pose Studio or IRL placement. It reads what the model was made as from the head noun of its prompt, so a person holding props goes to the human rigger, an animal or an animal figurine to the creature rigger, and an object (a trumpet, a pair of headphones) is refused with `422 rig_not_riggable` before any worker runs, naming the object and what to do instead. A rig worker Google's front end refuses outright answers `503 rig_offline` (`retryable: false`), pauses the rig lane for 30 minutes and gives the allowance back, and a deployment with no rig worker at all (no `GCP_UNIRIG_URL` and no Replicate rigger) answers `501 rig_unconfigured` (`retryable: false`) before any download, while the page reads `tools.rig.available` from the catalog and does not offer the button; **Restyle materials** re-skins the surface and never the shape: 15 preset looks in two groups (finish: glossy, satin, matte, lacquer, metallic paint, velvet; material: clay, glazed ceramic, chrome, gold, copper, brushed steel, glass, neon, holographic) apply instantly in the browser by rewriting only the glTF material JSON, so geometry, UVs and textures stay byte-identical. Every look is a history step you can return to, **Back to original** restores the source, and both the page download and **Download this look** save the look on screen, built from the full-resolution `.glb` when the viewer is showing the phone-sized delivery copy. A free-text instruction (3 to 300 characters) runs AI restyle via `/api/material-studio` with a live elapsed time and Cancel; a request that would change the shape ("make it voxel", "bigger ears") points you at Stylize, Iterate, Refine or Optimize instead, and a down provider says so plainly and offers the presets; **Iterate** takes a plain-language change via `/api/forge-iterate` (the same conversational core the `refine_model` MCP tool uses): a colour or material change ("make it red") restyles the surface and keeps the exact shape, a new part or proportion ("add a backpack") rebuilds the shape, **More like this** makes another take on the same subject, and every result lands as a version you can return to, branch from or compare (see [Iterate](#iterate-versions-not-a-lottery)); **Place IRL** opens `/irl?avatar=<glb_url>` to anchor the model in AR at a real-world location.

## Download formats

The Download button always hands back the source GLB immediately. The caret
beside it opens a format menu with seven targets:

| Format | Converted | Use it for |
|---|---|---|
| GLB | nothing to convert | The source. Textures embedded, works anywhere glTF does. |
| OBJ | in your browser | Geometry, UVs and materials for Blender, Maya, C4D. A textured model downloads as `<name>-obj.zip` holding the OBJ, its MTL and the texture maps as PNG; an untextured one is a plain `.obj`. |
| STL | in your browser | Solid geometry for 3D printing and CAD. Binary. |
| PLY | in your browser | Vertex-level data for scanning and point-cloud tools. Binary. |
| USDZ | in your browser | Textured AR asset. Opens directly on iPhone and Vision Pro. |
| FBX | on the server | Rigged interchange for Unity, Unreal and Maya. Keeps the skeleton, skin weights and blendshapes. |
| 3MF | on the server | Manufacturing package for slicers and print services. |

The first five are converted in the browser: no upload, no queue. OBJ, STL and
PLY run in a Web Worker (`src/forge-export-worker.js`), so a dense model never
freezes the page; the menu shows each real phase (download percentage, reading,
the triangle count being converted) and running out of memory ends in a message
that names the model's size and what to download instead. USDZ needs a canvas
for its textures, so it runs on the page and caches the parsed scene.

Every file opens with no special decoders. The GLB download re-encodes WebP
textures as PNG; smaller meshopt and Draco copies come from Optimize, offered
beside the default and labeled with the extensions a reader needs. OBJ writes
Y-up meters with its V coordinate flipped to the OBJ convention. STL writes
Z-up millimeters, centred and resting on the bed, which is what slicers expect.
PLY is binary little-endian with normals and UVs. USDZ always carries unit
normals, computed when the source has none. File names come from the prompt,
sanitized for every operating system. To check all of it against real models
with independent parsers, run `node scripts/forge/validate-exports.mjs [url ...]`.

FBX and 3MF have no browser exporter, so they are authored by the remesh worker
from the source GLB. A server STL or 3MF (from Optimize, or the 3MF row) gets
the same print placement as the browser STL: Z-up millimeters, centred, on the
bed, at its real size when that is between 10 and 250 mm and otherwise 100 mm
on its longest edge. A server conversion is a real job: it shows
progress while it runs, names the reason if it fails, and leaves a
"download again" link for a minute in case the browser missed the download.

Both server formats are the same conversion the API exposes directly, so an
agent can ask for one without going through the page:

```bash
# Convert an existing GLB to FBX (geometry untouched, rig preserved).
curl -sX POST https://three.ws/api/forge-remesh \
  -H 'content-type: application/json' \
  -d '{"mesh_url":"https://.../model.glb","operation":"convert","output_format":"fbx"}'
# → 202 { "job_id": "...", "status": "queued" }

# Poll it. Terminal states are "done" (with result_url) and "failed" (with error).
curl -s 'https://three.ws/api/forge-remesh?job=<job_id>'
```

`output_format` accepts `glb`, `obj`, `stl`, `ply`, `usdz`, `3mf` and `fbx`.
`operation: "convert"` re-containers the mesh without touching its geometry;
drop it to remesh and convert in one pass (see
[3d-asset-pipeline.md](3d-asset-pipeline.md)).

`mesh_url` can point at a GLB, GLTF, OBJ, STL, PLY, OFF, DAE or binary FBX
(7.1 or later). That makes remesh the way in for an FBX: stylize and segment do
not read FBX (`/api/forge-stylize` and `/api/forge-segment` answer
`400 unsupported_mesh_format`), so convert it to GLB first and stylize or
segment the result.

```bash
# FBX in, GLB out, ready for /api/forge-stylize or /api/forge-segment.
curl -sX POST https://three.ws/api/forge-remesh \
  -H 'content-type: application/json' \
  -d '{"mesh_url":"https://.../character.fbx","operation":"convert","output_format":"glb"}'
```

A job that fails because of the file itself (an ASCII FBX, a corrupt one)
reports `status: "failed"` with an `error` that says what to re-export.

## Editable parts: swap, recolor or complete one part

A model with named part nodes (from the `partcrafter` backend above, or from
`/api/forge-segment`) opens in Restyle Studio with a **Parts** panel listing
every part. Selecting one scopes every material tool (presets, AI restyle,
manual sliders) to that part alone, and two actions replace its geometry
outright while keeping the rest of the model and the part's node name
untouched:

- **Swap part**: upload a replacement GLB/GLTF from your machine.
- **Regenerate part**: send the part's current geometry to
  `/api/forge-holopart`, which completes whatever geometry is hidden or was
  cut off at the segmentation seam, and swaps the result back in.

```bash
curl -sX POST https://three.ws/api/forge-holopart \
  -H 'content-type: application/json' \
  -d '{"mesh_url":"https://.../part_02.glb"}'
# → 202 { "job_id": "...", "status": "queued", "eta_seconds": ... }

curl -s 'https://three.ws/api/forge-holopart?job=<job_id>'
# → { "job_id": "...", "status": "done", "result_url": "https://.../part_02-complete.glb", ... }
```

`mesh_url` must already carry at least two named part geometries (the shape
`/api/forge-segment` and the `partcrafter` backend both produce); FBX is
rejected the same way stylize and segment reject it.

### Image to splat (TripoSplat)

`/api/forge-splat` turns one reference image into a 3D Gaussian splat with
[TripoSplat](https://github.com/VAST-AI-Research/TripoSplat) (MIT code and
weights), served by `workers/model-triposplat`. The result is a `.splat` plus a
`.ply`, and opens straight in the Splat Viewer.

```bash
curl -sX POST https://three.ws/api/forge-splat \
  -H 'content-type: application/json' \
  -d '{"image_url":"https://.../house.webp","num_gaussians":131072}'
# → 202 { "job_id": "...", "status": "queued", "eta_seconds": 45, "cold_start": false }

curl -s 'https://three.ws/api/forge-splat?job=<job_id>'
# → { "status": "done", "splat_url": "https://.../t.splat", "ply_url": "https://.../t.ply",
#     "num_gaussians": 131072, "splat_bytes": 4194304, "viewer_url": "/splat?src=..." }
```

The wait is honest. Before queuing, the API asks the worker whether its model is
loaded: a cold GPU answers `cold_start: true` and `eta_seconds: 300` (it stages
about 4 GB of weights first), a warm one 45 seconds, and `cold_start: null` means
the probe could not tell. A worker that does not answer at all gets
`503 { "error": "splat_worker_unavailable", "retry_after_seconds": 60 }` with a
`Retry-After` header, and the attempt is handed back from the hourly allowance.
A finished job is only reported `done` after the `.splat` URL checks out
(`api/_lib/splat-result.js`): https on a public host, reachable, and a whole
number of 32-byte splats. A missing or malformed file fails the job and refunds
it; a transient storage error keeps it `running` for the next poll.

`num_gaussians` is 32768 to 262144 (default 131072; TripoSplat's pipeline
asserts that floor): fewer is lighter to render, more is sharper. Returns 503
`unconfigured` until `MODEL_TRIPOSPLAT_URL` and `GCP_RECONSTRUCTION_KEY` point
at the deployed worker. The Splat Viewer's "Generate from a photo" card
([docs/splat.md](./splat.md)) is the browser front end for this endpoint.

**Regenerate part keeps the rig.** Before the regenerated part is swapped
into the live model, Restyle Studio diffs the whole-model bytes HoloPart
received against the whole-model bytes it returned with
`@three-ws/glb-diff` (`api/_lib/preserve-contract.js`, declaring
`['skeleton', 'clips']`), and refuses the swap if the armature or any
animation clip changed. A successful regenerate is also minted as a new
durable version in the real lineage automatically (no separate "Save
version" click needed), and the lineage strip's "Diff" link opens
[Model Diff](./model-diff.md) pre-loaded with exactly that before/after
pair.

## Improve this model: the tools under a finished result

When a model lands, an **Improve this model** section appears right under it, so
a result that came out close can be fixed instead of generated again. It shows
for every finished model, whether it came from a prompt, photos, a sketch, the
gallery or an engine on your own computer. The cards run from least effort to
most:

| Card | Opens | Where it runs |
|---|---|---|
| **Restyle materials** | The [preset looks and AI restyle](#stylize-and-restyle-materials-which-tool-changes-what) | Presets on your device |
| **Repair, smooth, decimate** | The [mesh tools](#mesh-tools-repair-smooth-decimate) | On your device |
| **Stylize** | The voxel, brick, lattice and low-poly filters | Server |
| **Edit a part** | [Edit a part](forge-region-edit.md) | Server, usually 2 to 4 minutes |
| **Rig for animation** | The auto-rigger, which starts at once. For a person, a character or an animal | Server, usually 1 to 4 minutes |
| **Game-Ready** | [Game-Ready export](forge-gameready.md) | Server, free for $THREE holders or paid per export |

The section (`src/forge-improve.js`) adds no tool of its own. A card presses the
tool's existing button and moves to its panel, so a model that exists only in
your browser tab still gets the usual question before anything is uploaded.
**Stylize**, **Rig for animation** and **Game-Ready** are left out while the
catalog (`GET /api/forge?catalog=1`, `tools.stylize`, `tools.rig` and
`tools.remesh`) reports that their worker is not available.

## Stylize and Restyle materials: which tool changes what

Forge has two restyle tools, and they split along one line: whether the shape
changes.

- **Restyle materials** runs on your device. Its 15 preset looks rewrite only
  the glTF material JSON and copy the geometry chunk byte for byte, so the mesh,
  UVs and textures never change. Colors are converted from sRGB to the linear
  values glTF expects, metal and roughness stay between 0 and 1, and a cutout or
  see-through material keeps its alpha. The panel sits under a finished model on
  `/forge` and in Forge Studio at `/forge-studio`.
- **Stylize** rebuilds the mesh on the server (`workers/stylize`, called through
  `/api/forge-stylize`), so it is the tool for a shape change. There are four
  filters: voxel (density 8 to 96, default 32), brick (8 to 64, default 24),
  Voronoi shatter (12 to 120, default 48) and low-poly (8 to 120, default 40).
  The output is a new mesh that carries its color as per-vertex color
  (`COLOR_0`) rather than a texture, and a Restyle materials look still applies
  on top of it. A run counts against the shared `tool_hourly` editing budget
  (see [Limits](#limits)); on 2026-12-07 a voxel and a low-poly run on a
  33k-triangle go-kart each finished in about 16 seconds.

Both panels keep a history of the looks you made for the model on screen. Click
any step, or **Original**, to go back to it with no new server call, and picking
a filter and density you already ran shows that result again instead of
running it twice. The page's main **Download** always saves the look on screen,
and returning to the original restores the source file.

A creation reopened from the gallery or a share link shows its phone-sized
delivery copy (`.web.glb`: quantized positions, meshopt, WebP textures), while
**Download** hands out the full-resolution `.glb`. A Restyle materials look on
such a model is built twice: from the copy on screen, so it appears at once, and
from the full file in the background, so both downloads save the look at full
quality. A Download click that lands before that second build finishes waits
for it; if the full file cannot be loaded, the download falls back to the look
on screen. AI restyle is sent the full file for the same reason.

When Stylize cannot finish, the panel says so in plain words, confirms the model
on screen is unchanged, and offers **Try Restyle materials instead**, which opens
the presets. That covers a site where Stylize is switched off (no
`GCP_STYLIZE_URL`), a failed job, and a worker that stops answering: after 4
status checks in a row fail, the run ends with an error instead of polling until
the three-minute limit. A status check that is rate limited waits the time the
server states (2 to 30 seconds) before asking again.

## Iterate: versions, not a lottery

The **Iterate** panel appears under every finished model on `/forge` and in
Forge Studio at `/forge-studio`. Both pages run the same rules
(`src/shared/iterate-plan.js` decides the kind, `src/shared/iterate-versions.js`
names, stores and recovers versions) and share one history per model in this
browser, so a chain started on one page is there on the other.

What a change does depends on what it asks for, and the hint under the box says
which before you press Apply:

- **Surface change** ("make it red", "matte black", "gold"): restyles the
  materials and keeps the exact geometry. No new generation, usually under 30 s.
  **Rebuild the shape instead** sends the same words as a shape change.
- **Shape change** ("add a weathervane", "longer legs"): rebuilds the model from
  the current version's prompt plus your change, with a recorded seed. The
  current mesh is not an input, so details beyond your change can differ, and
  the hint says so before you apply. Usually 2 to 3 minutes. **Change the
  surface only** sends it as a surface change.
- **More like this**: the same subject prompt with a new seed, no instruction.
  It needs the prompt that made the model, so it is disabled, with the reason,
  on a model that came from a photo or an upload.

Every result is a new version with its parent recorded; nothing is overwritten.
The version strip shows the original and every change. Pick any version to view
it, then keep changing it to start a branch beside the later versions. The chain
line shows the path from the original, and the inputs line records the seed,
engine and prompt that made the selected version. **Try again** reruns that
version's own change from its own parent with a new seed, so the result is a
sibling. **Compare versions** puts two versions side by side; drag either and
both turn together. **Download this version** saves what is on screen.

Guards, each with the action that fixes it:

- An empty instruction sends nothing and says what to type.
- The same instruction twice in a row (409 `same_instruction`) offers **Try vN
  again** instead of a duplicate.
- An instruction that describes a different object (422 `different_object`)
  offers **Generate "..."** as a new model, or **Iterate anyway**.
- A surface change the restyler cannot do (503 `look_unavailable`) offers
  **Rebuild the shape instead**.
- Any other failure leaves the last good version on screen, says it is
  unchanged, and offers **Retry this step**, which resends the identical request.

The request is a plain POST with an API key from
[/dashboard/api-keys](https://three.ws/dashboard/api-keys) (or the browser's
session cookie):

```bash
curl -sS -X POST https://three.ws/api/forge-iterate \
  -H 'content-type: application/json' -H "Authorization: Bearer $KEY" \
  -d '{"glb_url":"https://three.ws/cdn/forge/nvidia/329d94a8-e7d7-41d6-939c-e19290c1caf4.glb",
       "parent_prompt":"a windmill with cloth sails, low-poly game-ready, soft pastel palette, 3D prop",
       "instruction":"make it gold"}'
```

The answer carries `kind` (`look`, `shape` or `variation`), the new `glbUrl`,
`seed`, and the whole `lineage`; send that lineage back as `parent_lineage`, with
`parent_index` to branch from an earlier version and `"mode":"variation"` for
More like this. Tests: `tests/forge-iterate-labels.test.js` (server),
`tests/forge-iterate-history.test.js` (/forge panel),
`tests/forge-studio-iterate.test.js` (Studio panel) and
`tests/iterate-versions.test.js` (shared rules).

## Edit a part: rebuild one region, keep the rest

**Edit a part** in the result toolbar opens an editor on the model: brush over
a region (or pick a whole part, which also works from the keyboard and, on a
phone, by tapping), say what it should become, and only that region is
rebuilt. Every other triangle keeps its exact bytes, and the result lands in
the Iterate strip as a new version with its parent recorded, so Undo, branching
and Compare work as they do for Iterate. The panel shows the server's real
stages (drawing the part, building it in 3D, fitting it in), a before and after
toggle when it is done, and, on failure, which stage stopped and that the model
is unchanged. API (`/api/forge-region-edit`), the MCP tool `regenerate_region`,
how the fit works and every error code: [forge-region-edit.md](forge-region-edit.md).

## Mesh tools: repair, smooth, decimate

The **Optimize** panel under a finished model, and the **Edit mesh** section
on every model page at `/m/<id>`, edit the mesh in your browser. Nothing is
uploaded: the GLB is read with glTF-Transform and the work runs in a Web
Worker, so the page stays responsive on a 500k-triangle model.

| Operation | What it does | Controls |
|---|---|---|
| Repair | Welds coincident vertices, removes collapsed, zero-area and duplicate faces, makes winding consistent across each shell, flips shells that face inward, and rebuilds normals with hard edges split at the crease angle. | Crease angle (0 to 180 degrees, default 60) |
| Smooth | Taubin (volume-preserving, the default) or plain Laplacian smoothing. Vertices that share a position move together, so UV seams never tear, and UVs, textures and materials are untouched. Open borders can be pinned. | Method, iterations (1 to 50), strength lambda (0.05 to 1), keep open borders fixed |
| Decimate | meshoptimizer simplification to a target, preserving UV seams first and relaxing them only if the budget cannot otherwise be reached. | Keep percentage or an exact target triangle count, with a live "before to after" preview |

Every edit reports what it did in numbers (vertices welded, faces re-wound,
points moved, shape error) and the before and after triangle count. Edits
stack: each one starts from the previous result, the breadcrumb shows the
chain, **Undo** (or Ctrl+Z inside the panel) steps back one edit, and
**Reset to original** returns to the stored model. The viewer and the
Download button follow the edited mesh, and **Download GLB** in the panel
saves it with the edit chain in the filename.

Browser formats (GLB, OBJ, STL, PLY, USDZ) export the edited mesh. Server
work (quad remesh, low-poly, FBX and 3MF conversion, and the slicer files
below) starts from the saved model, because the edit only exists in your
browser; the format menu says so instead of silently converting the original.

## Optimize on the server: smaller, never worse

Below the mesh tools, **Optimize on the server** makes a lighter copy of the
saved model. It has three modes:

- **Triangle** (the default) reduces triangles toward the target and caps
  every texture at the chosen edge. It keeps the UVs, the materials, the
  texture and any rig, skin or animation, so the result looks like the
  original. A GLB answers in a few seconds, with no queue.
- **Quad retopo** rebuilds the surface as clean quads for animation work.
- **Low-poly** rebuilds a stylized low-poly surface and bakes the texture
  back onto it.

The result never replaces the original on its own. The panel shows size,
triangles, textures and rig before and after, and **Original / Optimized**
switches the viewer between the two. Only **Use optimized** points the
Download button and later edits at the new file, and **Back to original**
undoes that.

The default download is a plain GLB that opens in every viewer and engine. Its
textures are JPEG for colour, and PNG for normal maps and anything that needs
alpha. **Compatibility** can add a smaller copy beside it: meshopt (with WebP
textures) for the web, or Draco. Each compressed link names the glTF extensions
a reader needs, so you know which one to ship where.

The guards are there so a run can only help:

- **Already light.** A model that would not get at least 5% smaller is kept as
  it is. The panel says why, and nothing is charged against your limit.
- **Too large.** A GLB over 64 MB or 3,000,000 triangles is refused, and the
  message states the limit.
- **Target out of range.** A target is clamped to between 1,000 and 500,000
  faces, with a note. Quad retopo never asks for more than half the model's
  triangles, so it cannot inflate a light model.
- **Rigged models.** Quad retopo and Low-poly rebuild the surface and would
  drop the skeleton, so they refuse a rigged model and point to Triangle.

The same route serves agents. A triangle GLB optimize answers `200` with the
finished result straight away, while quad, low-poly and non-GLB outputs answer
`202` with a job to poll:

```bash
curl -sX POST https://three.ws/api/forge-remesh \
  -H 'content-type: application/json' \
  -d '{"mesh_url":"https://.../model.glb","remesh_mode":"triangle","target_faces":20000,"texture_size":1024,"compression":"meshopt"}'
# → 200 { "job_id": "opt_...", "status": "done", "noop": false,
#         "result_url": ".../universal.glb", "compressed_url": ".../meshopt.glb",
#         "requires": ["EXT_meshopt_compression", "EXT_texture_webp", "KHR_mesh_quantization"],
#         "before": { "bytes": 2503112, "triangles": 56246, ... },
#         "after":  { "bytes": 738584,  "triangles": 19998, ... }, "notes": [] }
```

`compression` accepts `none` (the default), `meshopt` and `draco`. A result that
is already light comes back with `noop: true`, a `reason`, and `result_url`
pointing at the original. `GET /api/forge-remesh?job=opt_...` returns the same
record again.

## Open in a 3D-printing slicer

The **Send to printer** row in the format menu,
and the **3D print** action on a model page, send a saved model straight to a
slicer. The slicer downloads a print-ready file from
`/api/slicer/<id>/model.stl` (or `/<N>mm/model.3mf`): Z-up, in millimetres,
resting on the bed and centred on the plate. A model whose real size is 10 to
250 mm keeps it; anything else arrives with a 100 mm longest edge. The
panel's **Print size** field asks for an exact longest side, typed in
millimetres or inches (the unit is remembered per browser; presets are offered
in either). Sizes run from 5 to 500 mm, kept to a tenth of a millimetre so an
inch size arrives exact (2 in is `50.8mm` in the URL). Outside that range the
field says which range works and the slicer buttons and downloads stay
inactive until the size is fixed. The full
route contract is in [api-reference.md](api-reference.md#slicer-file-get-apisliceridmodelstl).

| Slicer | How it opens | Notes |
|---|---|---|
| OrcaSlicer | `orcaslicer://open?file=<url>` | Opens the file directly. |
| Bambu Studio | `bambustudio://open?file=<url>`, on a Mac `bambustudioopen://<url>` | Always gets a 3MF: it refuses an STL from a link. Asks whether to open a file from an untrusted site. |
| UltiMaker Cura | `cura://open?file=<url>` | |
| Creality Print | `crealityprintlink://open?file=<url>` | |
| Elegoo Slicer | `elegooslicer://open?file=<url>` | Gets a 3MF. |
| Snapmaker Orca | `snapmaker-orca://open?file=<url>` | |
| Flash Studio | `orcaflashforge://open?file=<url>` | |
| Lychee Slicer | `lycheeslicer://open/<url>` | May ask where to save the file; keep the `.stl` ending. |
| PreForm | `preform://open?file=<url>` | Version 3.66 or newer, Windows and Mac. |
| PrusaSlicer | Download STL, then File > Import | Its `prusaslicer://` handler only accepts Printables and Thingiverse links, so there is no direct button. |

If nothing happens after a click (the slicer is not installed, or the browser
blocked the handler), the panel says so and offers the install page plus
**Download STL** and **Download 3MF** links, which work with every slicer.
The slicer rows appear once the model is saved, and they always send the
saved model: mesh tool edits are local, so after an edit the row reports
"Sent the saved model to OrcaSlicer, without your unsaved edits.". To print an edit, download it as STL
from the format menu and import it into the slicer by hand.

```bash
# The same file the slicer receives, at a 120 mm longest edge.
curl -sLo model.stl https://three.ws/api/slicer/<id>/120mm/model.stl
```

### Multi-color prints (AMS, MMU, tool changers)

The **3D print** panel on a model page has a **Colors** picker:

- **Single color** sends a plain STL or 3MF, as above.
- **N filaments (auto colors)** (2 to 8) clusters the model's own material and
  texture colors into that many filaments.
- **Match my spools** takes the hex colors of the spools actually loaded, in
  slot order, and snaps every surface to the nearest one. Unused spools stay in
  the file so slot numbers match the printer.

The panel shows each slot's color and its share of the surface before you
send, and says so when the model has fewer distinct colors than you asked for.
The OrcaSlicer and Bambu Studio buttons then send a 3MF in which every triangle
is painted with its filament (the `paint_color` attribute both slicers use for
their own color painting), so the slicer opens it with the filaments assigned
and slices it straight into tool changes. Checked end to end with the
OrcaSlicer 2.5.3 command line: a three-color model sliced into three tools and
37 filament changes.

The split runs on the server in about two seconds: texture colors are sampled
per triangle, binned in CIELAB, clustered with k-means, smoothed, and specks
smaller than 2 mm² are merged into their neighbours so the printer does not
swap filament for a single dot. Close colors cost purge: a dark model split
four ways can mean hundreds of filament changes, so pick fewer filaments or
spools that actually contrast.

```bash
# 4 auto filaments at 80 mm, and the same model snapped onto two loaded spools.
curl -sLo robot-4color.3mf https://three.ws/api/slicer/<id>/80mm/4color/model.3mf
curl -sLo robot-spools.3mf https://three.ws/api/slicer/<id>/1b2a6b-c0392b/model.3mf
```

Agents get the same file from the `prepare_color_print` MCP tool on
`/api/mcp-3d` (see [mcp-tools.md](mcp-tools.md#paid-3d-studio--apimcp-3d)):
a creation id or any public GLB in, the 3MF URL, OrcaSlicer and Bambu Studio
links and the slot palette out. The `print-in-color` prompt on the same server
chains generation into that tool, so one sentence becomes a painted 3MF.

Callers that speak plain HTTP instead of MCP use `POST /api/print/color`, the
same split behind a REST endpoint. It is free and needs an account (a session
cookie or a `Bearer` API key); anonymous calls answer `401 sign_in_required`.

```bash
curl -s https://three.ws/api/print/color \
  -H "authorization: Bearer $THREEWS_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"creation_id":"<id>","filaments":4,"size_mm":80}'
```

The body takes exactly one of `creation_id` (a finished public creation) or
`glb_url` (any public https GLB), then either `filaments` (2 to 8, default 4)
or `palette` (2 to 8 hex spool colors), and an optional `size_mm` for the
longest side. Unknown fields are refused by name rather than ignored. A
creation answers with its stable `/api/slicer/...` URL; a `glb_url` is
converted once and stored. The response carries `file_url`, `filaments`
(slot, hex, share of the surface), `size_mm`, `triangles` and
`slicer_links` for OrcaSlicer and Bambu Studio. Errors use
`{error, error_description}`: `400 validation_error` or `invalid_filaments`,
`404 creation_not_found`, `413 too_large`, `422 no_color` for a model with
no color to split, `429 rate_limited` with `Retry-After`, and
`502 fetch_failed` when a `glb_url` cannot be downloaded.

To prove a file really slices into tool changes, run it through the OrcaSlicer
command line with one filament profile per slot:

```bash
npm run prove:filament-3mf -- --creation <id> --filaments 4 --size 80
# Undeployed slicer code against a real creation, or any 3MF / GLB:
npm run prove:filament-3mf -- --creation <id> --local --palette 1b2a6b,c0392b
npm run prove:filament-3mf -- --3mf ./model.3mf
```

It checks that every triangle is painted with a declared filament, slices the
file, and passes only when each painted slot is printed by its own tool. The
report (tool counts, filament changes, filament used per slot) is written to
`report.json`. The install lines for OrcaSlicer are at the top of
[scripts/filament-3mf-proof.mjs](../scripts/filament-3mf-proof.mjs).

## Get it printed: live prices from Craftcloud

The format menu's **🖨 Get it printed** row, and the **Get it printed** action
on a model page, are a different flow from Materialize (three.ws's own print
pipeline, documented in [materialize.md](materialize.md)). Here, the model is
uploaded straight to [Craftcloud](https://craftcloud3d.com) (All3DP), priced
live across whichever of its roughly 186 print shops can run the job, and the
buyer pays Craftcloud directly on Craftcloud's own site. three.ws never takes
payment or touches the order.

`POST /api/print/craftcloud-quote` with `{ "creationId": "<uuid>" }` or
`{ "glbUrl": "<url>" }` converts the model to STL, uploads it to Craftcloud,
polls its pricing engine, and returns one row per shop and material finish,
ranked by delivered price (price plus that shop's cheapest shipping), with
shops that cannot ship to the country last. Craftcloud prices every color of
every material separately (a 2 in mug drew 9781 quotes on 2026-12-08), so each
row is priced at its cheapest color and carries `colorCount` and `colors`
(`{ name, code }`, cheapest first); the panel shows them as swatches under the
material name. `vendorCount` and `quoteCount` count shops and material finishes
across the whole result, not just the 60 rows returned. Craftcloud's public v5 API has
no endpoint that hands a server-created cart back to a browser for checkout,
so the response carries `checkoutUrl: null` and an `uploadPageUrl` instead:
the honest next step is Craftcloud's own upload page, where pasting the same
file reproduces these prices in an authenticated session that can actually
check out. The adapter behind this lives at
`api/_lib/print/adapters/craftcloud.js`.

The panel asks for the same **Print size** field as the slicer panel and a
**Ship to** country (defaulting to the browser's region, then remembered).
Optional request fields:

- `sizeMm`: the longest side in millimetres, 5 to 500 (to a tenth). Omit it
  for the automatic size. The response's `sizeMm`, `sizeMode` (`requested`,
  `real` or `auto`) and `dimensionsMm` say what was priced, and the STL name
  carries the size.
- `country`: an ISO 3166 two-letter code, default `US`. The accepted codes,
  and the panel's **Ship to** list, are the 249 assigned ISO 3166-1 countries
  plus Kosovo (`XK`), in `src/print-regions.js`. Anything else, including
  withdrawn codes such as `DD` or `SU`, answers `422 unsupported_region` (`UK`
  is told to use `GB`); it is never swapped for another country.
- `currency`: an ISO 4217 code, default `USD`. A malformed value answers
  `400 unsupported_currency`.

Every response has `estimate: true` and names its `currency` and
`countryName`; the panel labels each price as an estimate in that currency,
since Craftcloud sets the final price, VAT and shipping at its own checkout.
`shipsToRegion: false` means shops priced the model but none ships to that
country, and the panel says so instead of listing the rows.

Errors, each with a sentence written for the buyer:

- `422 unsupported_size`: the size is outside 5 to 500 mm (`limitsMm` gives
  the range). Nothing is uploaded.
- `422 unsupported_region` and `400 unsupported_currency`, as above.
- `504 craftcloud_timeout`: Craftcloud did not finish pricing in time.
- `502 craftcloud_unavailable`: Craftcloud failed or returned nothing usable.

Both upstream errors carry `retryable: true`, and their raw cause goes to the
server log, not the page. On any failure the panel offers **Try again** plus a
download of the sized STL from the slicer route, with a link to Craftcloud's
upload page and the option of a local shop.

```bash
curl -s https://three.ws/api/print/craftcloud-quote -H 'content-type: application/json' \
  -d '{ "creationId": "<uuid>", "sizeMm": 50.8, "country": "DE", "currency": "EUR" }'
```

## Examples

Forge's read and generate surface is plain HTTP. Reading (catalog, health, territory, polling a job) is open. Every `POST` that makes something needs an account: a browser session cookie, or an API key or OAuth bearer sent as `Authorization: Bearer <key>`. Make a key at [/dashboard/api-keys](https://three.ws/dashboard/api-keys). Without one the answer is `401 sign_in_required`, whose body names the sign-in URL and the key page. The only account-free way to pay for a model is the wallet-signed x402 twin, `POST /api/x402/forge`. Set `KEY` in the examples below to your key.

```bash
# Read the tier/backend/cost matrix the UI renders.
curl 'https://three.ws/api/forge?catalog=1'

# Is free generation up, and what should I do? Small and stable, for bots.
curl 'https://three.ws/api/forge?status=1'

# Probe live backend health (which lanes are up right now).
curl 'https://three.ws/api/forge?health=1'

# Which engines this caller's region excludes. Some model licences (the
# Hunyuan3D community licences) exclude the EU, the UK and South Korea; an
# unresolved country is treated as excluded. Per request, never edge-cached.
# Picking an excluded engine explicitly answers 403 region_restricted with
# retry_backends naming engines that serve the same request.
curl 'https://three.ws/api/forge?territory=1'
# {"country_resolved":false,"restricted_backends":["hunyuan3d","huggingface","modly_hunyuan"]}

# Start a free text-to-3D generation. A lane that finishes inside the request
# (and any cache hit) answers with status "done", a glb_url, and a null job_id;
# slower lanes answer with a job_id to poll instead.
RESP=$(curl -s -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"prompt":"a weathered brass diving helmet","tier":"draft"}')
echo "$RESP" | python3 -c 'import sys,json;j=json.load(sys.stdin);print(j.get("glb_url") or j["job_id"])'

# If you got a job_id, poll it until the status is "done" or "failed".
curl "https://three.ws/api/forge?job=<JOB_ID>"
```

Image-to-3D over the API sends public image URLs instead of a prompt:

```bash
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"image_urls":["https://…/front.jpg","https://…/side.jpg"],"tier":"standard"}'
```

Pin the Pixal3D fidelity lane (1 to 4 photos, pixel-aligned to every one of
them) with `backend`, and optionally label each photo's angle with
`view_labels` (`"front"`, `"back"`, `"left"`, `"right"`, same order as
`image_urls`) so the worker doesn't have to guess:

```bash
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{
    "image_urls": ["https://…/front.jpg","https://…/back.jpg","https://…/left.jpg"],
    "view_labels": ["front","back","left"],
    "backend": "pixal3d",
    "tier": "standard"
  }'
```

With exactly one photo, add `"fill_other_sides": true` to synthesize the
other three angles with MV-Adapter before reconstructing, instead of
reconstructing from the single view alone:

```bash
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"image_urls":["https://…/front.jpg"],"fill_other_sides":true,"backend":"pixal3d","tier":"standard"}'
```

Pin the AniGen rig-on-generation lane with `backend`; the done response
carries `rigged: true` and `joint_count` alongside `glb_url`, so the result
needs no separate `/api/forge-rig` call:

```bash
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"image_urls":["https://…/front.jpg"],"backend":"anigen","tier":"standard"}'
```

Pin the PartCrafter editable-parts lane with `backend`; the done response
carries `parts`, `part_count` and `parts_manifest_url` alongside `glb_url`,
and Restyle Studio's part picker reads that manifest directly:

```bash
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{"image_urls":["https://…/front.jpg"],"backend":"partcrafter","tier":"standard"}'
```

A minimal poll-until-done loop in JavaScript:

```javascript
const start = await fetch('https://three.ws/api/forge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt: 'a low-poly campfire', tier: 'draft' }),
}).then((r) => r.json());

let job = start;
while (job.status !== 'done' && job.status !== 'failed') {
  await new Promise((r) => setTimeout(r, 4000));
  job = await fetch(`https://three.ws/api/forge?job=${start.job_id}`).then((r) => r.json());
}
console.log(job.glb_url); // downloadable, textured GLB
```

## Generation controls

`POST /api/forge` and `POST /api/x402/forge` accept a handful of optional,
additive controls beyond `prompt`/`image_urls`/`tier`/`backend`. Every one is
off by default: a request that omits all of them behaves exactly as it did
before these existed.

| Field | Type | What it does |
|---|---|---|
| `target_polycount` (alias `target_faces`) | integer | Explicit geometry budget on poly-aware backends. Only honored by backends with `polyControl: true` in the engine catalog (`GET /api/forge?catalog=1`); others ignore it and the response says so. |
| `bbox` | `[x, y, z]` meters | The delivered mesh is uniformly rescaled to fit inside this box (aspect ratio preserved), centered on X/Z and floored at Y=0. Lane-agnostic: applied as a post-generation fit to the final GLB, so every backend honors it. |
| `pose` | `"t"` \| `"a"` | Requested rest pose for a humanoid/character subject. Only backends without a caller-supplied reference image can honor this (`poseControl: true`); a photo-conditioned lane reports `pose_applied: false` rather than silently ignoring the field. |
| `output_format` | `"glb"` \| `"glb-meshopt"` \| `"glb-draco"` | Compress the delivered GLB. |
| `texture_size` | integer (px) | Bake textures at a specific resolution instead of the tier default. |
| `seed` | integer 0 to 4294967295, or a string of digits | Reproducibility: the same seed, prompt and params reproduce the same mesh on backends that support it. See [Seeds](#seeds) below. |

```bash
# Target a 20k-triangle mesh, fit it into a 1.8m-tall box, and request a T-pose.
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{
    "prompt": "a low-poly adventurer",
    "tier": "standard",
    "target_faces": 20000,
    "bbox": [1.0, 1.8, 0.6],
    "pose": "t"
  }'
```

The done response's `options` object echoes what was actually requested
and, for `pose`, whether the chosen backend could honor it:

```json
{ "status": "done", "glb_url": "https://…/model.glb",
  "options": {
    "target_polycount": 20000, "target_faces": 20000,
    "bbox": [1.0, 1.8, 0.6], "pose": "t", "pose_applied": true
  } }
```

An invalid value (e.g. `pose: "sitting"`, or a non-positive `bbox` entry)
answers `400` naming the field rather than silently dropping it.

### Seeds

A seed is an unsigned 32-bit integer: a JSON number or a string of decimal
digits from `0` to `4294967295`. Anything else that is present (a negative, a
fraction, `4294967296`, letters) answers `400 invalid_options` with
`seed must be a whole number from 0 to 4294967295.` Values are never clamped,
because clamping turned different seeds into the same model and the same cache
entry. Leave `seed` out for a random generation.

The seed you send is the seed recorded and cached. An engine with a narrower
range receives a fixed fold of it (`seed mod (max + 1)`), so replaying a seed
always reproduces: the keyless Pollinations image rung takes `0` to
`2147483647`, and the Hunyuan3D Hugging Face Space takes `0` to `10000000` (sent
with its randomize switch off). The NVIDIA TRELLIS NIM reads `0` as "random", so
a seed of `0` is sent to it as `4294967295`. Every other lane takes the full
range unchanged. The per-engine ranges, with their sources, are listed in
`api/_lib/forge-seed.js`. Two seeds that fold to the same engine value still
get separate cache entries.

On the Forge page the **Seed** field (under Engine) does the same check before
anything is sent. Empty means a fresh random seed for every Generate. A typed or
pasted seed (grouping such as `1,234,567` is accepted) locks every run to it and
is remembered in this browser. After a run starts, the note under the field
shows the seed that run used, with **Use this seed** to lock it.

### Which engine honors which control

Not every engine can use every control. The record of which engine applies,
ignores or refuses each pre-generation control lives in one place,
`LANE_CONTROLS` in `api/_lib/forge-controls.js`, and three things read it: the
API, the Forge pages, and a test that captures the request each engine is
actually sent (`tests/forge-controls-matrix.test.js`), so the record cannot
claim a control the wire does not carry.

- **Tier** (Draft, Standard, High): the Hugging Face Space, the platform and
  bring-your-own Replicate lanes, AniGen and PartCrafter build the same model at
  every tier. Sending them Draft or High answers `400 invalid_options` naming
  `tier`, and the pages lock Draft and High for them with that reason.
- **Seed**: Meshy and Stability have no seed input; a seed sent to them answers
  `400` naming `seed`, and the seed field is disabled with the reason.
- **Aspect ratio** only shapes the reference image painted from a text prompt.
  It is hidden for photos, sketches and the engines that build straight from
  text (NVIDIA TRELLIS, TripoSG, Meshy, Tripo, Rodin, Stability).
- **Words beside a photo** reach only TripoSG, Meshy and Rodin. Every other
  engine builds from the photo alone, and the guidance box says so for the
  selected engine.
- **Fill the other sides** works only on Match my photo (Pixal3D), with one
  photo; anywhere else it answers `400` naming `fill_other_sides`.

A request that names none of these gets what the pages start on: Standard,
1:1, and no engine named, so the API's own default lane serves it. The pages
read those defaults from `src/forge-control-state.js`, which takes the aspect
default from the same record the API uses, and
`tests/forge-defaults-parity.test.js` keeps /forge, Forge Studio and the home
widget on them.

### Cached results

A text prompt that someone already generated with the same settings is
answered from the result cache at once: status `done`, a `glb_url`, `cached:
true` and a null `job_id`. Every setting that changes the model is part of
the cache key. Letter case and extra spaces in the prompt are ignored, but
punctuation is not. A model that was not made public is only served back to
the account that made it. Failed, partial and rejected models are never cached,
and a deleted or taken-down model stops being served at once. Send
`force_regenerate: true` to skip the cache. Every Forge cache, its key, its
lifetime and what clears it is listed in
[Forge caches](./ops/forge-caches.md).

## Batch generation

**`POST /api/forge-batch`** queues up to 8 `/api/forge` generations as one
group, for a set of variations or a small asset pack without a client-side
submit loop. Each item is a full `/api/forge` body (any mix of prompts,
images, tiers, engines or the generation controls above) and goes through
`/api/forge` unchanged, with your own credential, so every gate, lane rule,
allowance charge and cache applies per item. The batch adds only the queue
around it, and the queue is built so one person's batch never crowds anyone
else off the shared GPU:

- **One at a time.** The next item is submitted only when the previous one
  has finished. A $THREE holder tier or comp raises how many batches you may
  start per hour, never how many of your jobs sit on the GPU at once.
- **One open batch per account.** Starting a second while one is running
  answers `409 batch_in_progress` with the running batch's id.
- **Your allowance, never past it.** Each item is charged like a single
  generation. When `/api/forge` says the allowance is used up, or that the
  next one would cost money, that item and every item not yet started are
  marked `allowance_reached` and never submitted. A batch never pays.
- **Stated waits are honored.** When the image step states a wait (the
  reference line, a busy provider, a full Forge), the item is marked
  `waiting` with a `retry_at` and tried again then; the items behind it wait
  too. An item refused without a place in line gives up after 5 tries; one
  holding a real place in the reference line keeps it for up to 40 turns.
- **Items are independent.** A failed item never cancels the others, and
  each keeps its own status, message and retry.
- **Checked before anything starts.** Every line is checked for empty,
  shorter than 3 or longer than 1000 characters, a duplicate of another line
  (case and spacing ignored) and the text content check. Any issue answers
  `400 invalid_items` with one row per item and nothing is started.

```bash
curl -X POST 'https://three.ws/api/forge-batch' \
  -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' \
  -d '{
    "items": [
      { "prompt": "a wooden crate", "tier": "draft" },
      { "prompt": "a steel crate, battle-damaged", "tier": "draft" },
      { "prompt": "a crystal crate, glowing", "tier": "draft" }
    ]
  }'
# → 200 { "batch_id": "...", "status": "running", "max_active": 1,
#         "summary": { "total": 3, "done": 0, "failed": 0, "cancelled": 0, "pending": 2, "waiting": 0, "active": 1 },
#         "items": [{ "index": 0, "label": "a wooden crate", "status": "queued", "job_id": "..." },
#                   { "index": 1, "status": "pending" }, { "index": 2, "status": "pending" }] }
```

Every call answers the same batch view. Poll it with the batch id; **the
queue advances when the batch is polled**, so the item on the GPU finishes
and is kept even if you go away, and the rest wait for you to come back:

```bash
curl -H "authorization: Bearer $KEY" 'https://three.ws/api/forge-batch?batch=<BATCH_ID>'
```

Item `status` is one of `pending` (not started), `waiting` (a stated wait;
`retry_at` says when), `queued` or `running` (on the GPU), `done` (with its
own `glb_url`), `failed` (`error`, `message`, `retryable`) or `cancelled`.
Batch `status` is `queued`, `running`, `waiting`, `done` (every item made),
`partial` (some made, some not), `failed` or `cancelled`.

The rest of the API:

- `GET /api/forge-batch?latest=1` is the resume check: your most recent
  batch from the last 24 hours as a batch view, or
  `200 { "batch_id": null, "signed_in": true|false }` when there is nothing
  to pick up.
- `POST /api/forge-batch?batch=<id>&action=cancel` cancels every item that
  has not started; add `&item=<n>` to cancel one. An item already on the GPU
  cannot be cancelled (`409 not_cancellable`) and finishes normally.
- `POST /api/forge-batch?batch=<id>&action=retry&item=<n>` runs one failed
  item again (`409 not_retryable` when its failure is final, such as a
  refused prompt).

A batch is kept for 24 hours and is visible only to the account that made
it; anyone else, and an expired id, gets `404 batch_not_found`. Job ids
already returned can still be polled one by one at `/api/forge?job=`.
Batches need the queue store: when it is unreachable the endpoint answers
`503 batch_unavailable` rather than firing every item at once, and single
generations keep working.

The [Workbench](https://three.ws/workbench) shows this as the **Batch**
drawer (toolbar icon, or press `B`); see [Workbench](./workbench.md#batch-queue).

## States and limits

- **Loading (the wait)**: everything on the wait line comes from something measured. **Elapsed** counts from your click and only moves forward; the tab title shows the same clock (`Forging 1:23`), then `Model ready` or `Forge stopped`. Until the engine has accepted the job, the line says the build starts after the first steps (art direction, the reference image). From then on it quotes the serving engine's measured range from [`/api/nvidia/stats`](https://three.ws/api/nvidia/stats) (the typical run and the slow mark, p50 and p95 of the last 7 days, or 30 days when the week has fewer than 5 finished jobs), judged against the time the job has been on that engine, not the time since the click. It says so when a run passes the typical time and again past the slow mark ("nothing is lost"). With too little history it falls back to the catalog estimate and words it as an estimate. A cold self-host GPU worker gets its own line with the boot allowance the server states (`cold_start_seconds`), says plainly if the boot runs past it, and the build after a boot is judged on its own. A failover restarts the engine clock for the new engine without touching Elapsed. The bar is indeterminate because no worker reports a percentage; it fills only when the model exists. Phase changes and the finished model are announced politely to screen readers. Logic: `src/forge-wait-clock.js` (the two clocks) and `src/forge-eta.js` (the wording).
- **Down lane**: disabled engine button with the real upstream reason; routing skips it via the circuit-breaker cooldown.
- **No engine left**: when nothing else can run and the free GPU time is used up, the 503 carries the real `retry_after` (hours if it is hours) and says when the time comes back. When the only working engine is closed to your region, the answer is `403 no_engine_in_region` with `retryable: false`, because waiting would not help.
- **Storage outage**: when object storage rejects us, no engine can finish a generation (every lane has to park a reference image or a finished mesh), so switching engines is not offered. The page says plainly that the fault is ours, that nothing was charged, and points at what still works: every model you already forged is served from the public CDN and still opens, downloads and refines. Retry re-enables itself on a live countdown, because a repaired credential recovers without a redeploy.
- **Unconfigured backend**: a clean `backend_unconfigured` error, never a mock.
- **Resume**: an interrupted job is pollable again for 30 minutes from the same browser.
- **Every result** reports the path, tier, and backend that produced it, so you always know which engine ran.
- **The High tier is $THREE hold-or-pay gated** in the handler regardless of which free engine serves it: we charge for quality, not to recover vendor cost. A verified $THREE tier pass also lifts the free-lane quota.
- **BYOK engines** (Meshy, Tripo, Rodin, Stability, Replicate) require your own key; they are never billed to a platform account.
- **Photo input** accepts up to six views of one object (front, back, left, right, top, three-quarter); text-only engines are filtered out of the photo modes automatically.
- **Sign-in**: every generate, rig and upload call needs an account and answers `401 sign_in_required` otherwise (see [Examples](#examples)). Polling and the catalog stay open.
- **What is serving right now** changes with provider credits and health. Do not read it from this page: `GET /api/forge?health=1` gives each lane's live status, and `GET /api/nvidia/stats` gives per-lane success counts over 7 days. On 2026-11-26 and 2026-11-27 the self-hosted TRELLIS lane served about 72% of jobs at about 93-95% success; `trellis2`, NVIDIA NIM and Hunyuan3D saw no jobs, and the `triposg` sketch lane and the `pixal3d` photo-match lane succeeded well under half the time.
- Rate limits are per account on the shared 3D generation buckets. See [Limits](#limits) for every bucket, what it answers and when it hands an allowance back.
- **Waits are told apart, never all called "the limit"**: both Forge pages classify every 429 and busy 503 with one shared module (`src/forge-throttle.js`). A **busy provider** (our own image-step pacing, a busy 3D engine, the free engines at capacity, a transient 503) says it is not a limit on your account, counts down the server's own `retry_after`, keeps your prompt and settings, and retries once by itself when the countdown ends (you can cancel it; a refused retry falls back to a manual countdown and never loops). The **account limit** (`ratelimit-*` headers) says when it resets, at your local time, and that nothing was charged. The **paid daily cap** (`daily_limit_reached`) says paid engines reset at midnight UTC and offers a free engine, since free engines stay open. A screen reader hears the state once at the start and once at the end, not every second.

## Limits

Every generation, rig and tool call is counted against the signed-in account (`user:<id>`), never the `x-forge-client` header or a forwarded address the caller can write. Only status checks are counted per address, and that address is read from behind the Google load balancer (`clientIp` in `api/_lib/rate-limit.js` skips the hops the balancer appends, so a client-supplied `X-Forwarded-For` prefix is ignored). Platform jobs carrying the cron seed token skip the per-account buckets.

What each limit counts, and its machine code (`limit` in the 429 body):

- **Paid engines, per account**: 30 per sliding hour (`mcp3d:generate`). Code `generation_hourly`.
- **Free engines, per account**: 60 per sliding hour, 240 when `FORGE_SELFHOST_PRIMARY` is on (`FORGE_FREE_HOURLY_SELFHOST`), raised by a verified $THREE tier multiplier (`mcp3d:generate:free`). Code `generation_hourly`.
- **Paid engines, platform-wide**: 600 per hour across every account (`FORGE_PAID_GLOBAL_HOURLY`). Code `paid_capacity`. Free engines stay open.
- **Paid engines, per account per day**: 60 platform-keyed paid generations per UTC day (`FORGE_PAID_DAILY_CAP`). Error `daily_limit_reached`, code `generation_daily`, with `reset_at` (the next UTC midnight) in the body. Free and bring-your-own-key engines are never counted.
- **Paid engines, dollar budget**: on top of the counts above, every call that would bill a platform Replicate or OpenRouter key is checked against a daily dollar budget (whole platform, per hour, per person; `SPEND_*` in `.env.example`, code in `api/_lib/spend-guard.js`). Over budget, the request moves to a free engine. When none can take it, the answer is `429 rate_limited` with `reason: "spend_limited"`, code `capacity`, `retry_after` until that budget resets, and `reset_at`. One person's budget never pauses the engine for anyone else. Bring-your-own-key calls are never counted.
- **Rigging** draws on the paid per-account, platform-wide and daily buckets above.
- **Editing tools** (splat, stylize, holopart, scene objects, segment, background removal, motion, scene capture, remesh, garments, panorama scenes, reality capture) share the paid per-account bucket. Code `tool_hourly`.
- **Forge in a world**: one generation per player per 20 seconds (`world_player_cooldown`) and 4 admissions per world per 90 seconds (`world_capacity`). The body also carries `scope` (`player` or `world`).
- **Batches**: 10 batch calls per account per hour, raised by the tier multiplier; every item still counts as a generation.
- **Status checks**: 240 per minute per address, counted on each server instance. Scene capture names it `status_poll`.
- **A busy provider** is not a limit on the account: code `provider_busy` (the image step is paced, an engine or the rigger asked us to wait), or `forge_queued` when the request was given a place in the waiting line.

Every 429 carries `retry_after` in seconds in the body, a matching `Retry-After` header, and the standard `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` headers. A 429 from a bucket with no name of its own carries the bucket name as its code, so none is anonymous.

**An allowance is only spent on work.** Any answer of 400 or above after the charge hands every hit back (`refundUnlessServed`): our own validation failing, the image provider refusing, every lane down, a busy provider, a full world. The platform-wide breaker is handed back only for a 4xx, because a 5xx may come from a lane that already spent. A job a lane accepted and then failed is refunded once, on the poll that first reports the failure (`api/_lib/forge-charge-ledger.js` records each charge under the job id for 6 hours). A job refused because its input image was unusable keeps its charge. A limiter denial took no hit, so it hands nothing back.

**A store outage neither takes Forge down nor lifts the limits.** When Redis errors or is not configured, the paid buckets and the free bucket move to the durable Postgres counter (the free bucket falls back to a per-instance count if Postgres is down too, so a free generation is never refused because of our outage). The daily cap counts on each instance and the body says `degraded`. Status checks are always per instance. Each fallback can only be looser across instances, never absent.

## Who can see, change or spend a creation

A creation belongs to whoever made it, proven by one of three credentials: the hashed browser id (`x-forge-client`, never the shared anonymous bucket), the signed-in account, or the per-creation manage token (`x-forge-manage-token`). Every read of a private model, and every change, delete, keep, vote or comment, checks one of them against the row. A caller who is not the owner gets the same answer as for an id that does not exist, so nothing confirms that a private model is there.

- **Private** models are invisible to everyone but the owner on `/api/forge-creation`, `/api/forge-keep`, `/api/forge-vote`, `/api/forge-comments`, `/api/forge-og` and `/api/forge-share`.
- **Job handles** (`f1.` tokens) are HMAC-signed with `JWT_SECRET` and expire seven days after they are minted. Handles minted before expiry existed stay valid, so a deploy never strands a running job. The expiry is signed, so it cannot be extended.
- **Manage tokens** (`fm1.`) are signed per creation and do not expire, by design: they are the only credential an anonymous browser has to delete or hide its own model later.
- **Your own provider key** (`x-forge-provider-key` or `provider_key`, or one saved encrypted on the account) is covered in full under [Bring your own provider key](#bring-your-own-provider-key).
- **Provider callbacks** (`/api/forge/webhook/tripo`) are verified by HMAC with a five minute replay window and a one-time delivery claim, keyed on both the delivery id and the signature itself, so a captured callback cannot be replayed under a fresh delivery id. A callback can act only on a job whose backend is Tripo, and the file it names must be a public https address (no userinfo, no internal host, no DNS answer that is an internal address).
- **Cookie-authenticated writes** that change shared content (comments) require a CSRF token tied to the account.

The two-account tests that pin all of this are in `tests/api/forge-ownership-security.test.js`, and `tests/forge-creation-ownership-db.test.js` runs the same refusals, the rename and the full delete chain (row, every stored file, every listing, CDN purge, removed share page) against the real schema.

### Managing your models on /mine

`/mine` lists every finished model the account made, on any device and at every visibility, newest first, 48 at a time with "Load older models" (`GET /api/forge/mine?include=unfinished`), plus failed and running generations as their own cards (failed ones offer Try again and Remove). Each model card can be renamed in place (`PATCH /api/forge-creation { title }`, undo from the bar it leaves), switched between Public, Link only and Only me (undo from the bar), downloaded as GLB, opened, forged again from its prompt, its link copied, and deleted behind a hold-to-confirm dialog, which cannot be undone. A rename heads the library card, the model page, its link preview and `/forge/share/<id>`; public galleries and search keep showing the prompt.

**What is not claimed.** There is no claim flow. A model made in a browser before its maker signed in stays keyed to that browser's id: it appears on `/mine` (through `GET /api/forge-gallery`) and stays manageable only in the browser that made it, or anywhere its manage token is stored. It is not moved to the account, so another device signed in to the same account does not see it.

## Bring your own provider key

Meshy, Tripo, Rodin, Stability and Replicate run on the caller's own account. The key is a credential that costs its owner money, so it is handled narrowly (`api/_lib/forge-byok-guard.js`, `api/_lib/forge-provider-key.js`, `api/_providers/byok-registry.js`).

- **Where the key comes from**, in order: the `x-forge-provider-key` header (or body `provider_key`) for this request, then the key saved on the account (`PATCH /api/user/provider-keys`, AES-256-GCM at rest, removed with the same endpoint or the Remove button on Account), then, for Tripo only, the platform house key. A key that is present but unusable is never skipped past: a malformed or unreadable key is a `401 invalid_key`, not a quiet switch to a house or free lane.
- **Shape check before any billed call.** A key with a space or line break, control characters, more than 512 characters, the wrong vendor prefix (`tsk_` Tripo, `msy_` Meshy, `sk-` Stability, `r8_` Replicate) or under 12 characters is refused locally with a message that never repeats it. This also stops a header-injection attempt from reaching an HTTP client. `PATCH /api/user/provider-keys` applies the same rule before encrypting.
- **Where it goes.** Each adapter targets one hard-coded HTTPS host (api.meshy.ai, api.tripo3d.ai, hyperhuman.deemos.com, api.stability.ai) and sends the key only as a bearer header. No request parameter, body field or saved setting can change the host.
- **Where it never appears.** Every provider adapter is wrapped so a thrown error or a returned `error` string has the key (and its URL-encoded, base64 and `Bearer ...` forms) replaced with `[redacted]` before it can reach a log line, analytics event, job row, idempotency record or response. The page holds the key in memory only and sends it per request; it never writes it to browser storage, and the field has a Clear button.
- **Failures are told apart, and none falls to a platform-paid lane.** `401 invalid_key` (the provider rejected it, or revoked it mid-job), `402 insufficient_credits` (the user's provider account is empty), `429 rate_limited` with `Retry-After` (the provider is throttling the key), `503 provider_unavailable` (the provider is down or unreachable, nothing was started, the key is fine) and `422 content_refused` (the provider declined the prompt or image). A BYOK job that fails after it started reports the same classes through `error_code` on the poll (`invalid_key`, `insufficient_credits`, `content_refused`, `task_failed`) with copy that names the provider and the fix. A provider error that fits none of these classes is never relayed: the body carries fixed copy and a `ref` the user can quote to support, and the raw provider text goes only to the server log under that ref.
- **Same rules everywhere.** `POST /api/forge`, `POST /api/gpt-forge` and the 3D Studio MCP tools all resolve keys and classify failures through the same helpers.

## Cost preview and pay-to-keep

`GET /api/forge-quote` is a public, no-spend preview of what a generation costs before you press Generate. Query: `path` (`image`, `geometry`, `sketch`; default `image`), `tier` (`draft`, `standard`, `high`), optional `backend`, `images`, `own_key`, `gameready`, or `table=1` for every tier at once. Every figure comes from the same tier and catalog code the generator charges from ([api/_lib/forge-tiers.js](../api/_lib/forge-tiers.js), [api/_lib/pricing/catalog.js](../api/_lib/pricing/catalog.js)), so the preview cannot drift from the bill. The `/forge` page shows it as a line under the estimate and refreshes it as you change tier, engine or options.

The response splits the cost into `generation` (free lane, your own key, or the High tier hold-or-pay gate), `keep` (the pay-to-keep step), the optional `gameready` export, and `total_usd`. Payments settle in $THREE on Solana.

**Pay-to-keep** is off by default, and while it is off nothing changes: every download is free exactly as before. When the owner turns it on, a Draft or Standard result is generated free and previewed, and every Download of the original file (the Forge result button and the Download GLB action on the creation page `/m/:id`) first calls `POST /api/forge-keep` for that creation. $THREE holders keep for free, High results are already paid or held at generation time, and everyone else pays the `forge.keep.<tier>` price through the existing single-use consumption ledger (a payment can release one creation, once). `GET /api/forge-keep?creation_id=<creation>` reports whether a creation is already kept. The keep step fails open on server faults so an outage never blocks a download, and the holder-pass check it runs first is capped at 4 seconds so a slow wallet or network cannot freeze the button. In this release the flag gates the Forge download flow, not the secrecy of the stored GLB URL on the CDN.

Enable or disable it with one command (it only updates the one env var, never the rest of the service env):

```
npm run forge:pay-to-keep -- status
npm run forge:pay-to-keep -- on
npm run forge:pay-to-keep -- off
```

Price points are derived from the tier prices (`forge.keep.draft` follows the Draft tier price, `forge.keep.standard` the Standard tier price) and are changed in the pricing catalog, not hardcoded in the UI.

## Paying in $THREE: never for nothing, never twice

Every paid Forge step (a High generation, keeping a model, a Game-Ready export) settles a $THREE payment first and redeems it in a second request. These rules keep the two halves honest, and each one has a test:

- **The confirm step names the recipient.** Before the wallet opens, the pay sheet shows the price, the token, and who is paid: the consumption split from `/api/token/config` (three.ws treasury and holder rewards pool, each with its share and address). These are the legs the signed quote carries and settle checks. When the rail cannot route, the sheet says nothing was charged and shows no Pay button ([src/shared/forge-pay-recipients.js](../src/shared/forge-pay-recipients.js), `tests/forge-pay-recipient.test.js`).
- **A sent payment is never re-sent.** If the transfer left the wallet but the settle call failed or never answered, the sheet shows "Payment sent, not verified yet" and re-checks the same transaction, never a new quote ([src/token-pay.js](../src/token-pay.js) `settleTokenPayment`).
- **A late or retried settle is recorded.** `POST /api/token/settle` accepts an expired quote when the transaction's block time proves it was paid inside the quote window (30 s skew), and a settle retried after the first one recorded the payment returns that payment (`replay: true`) for the same user and transaction instead of a 409 ([api/_lib/token/payments.js](../api/_lib/token/payments.js), `tests/token-settle-recovery.test.js`). A transfer made after expiry is still refused.
- **An unspent proof survives a reload.** The sheet remembers each settled proof for 23 hours in `localStorage` (`forge:settled-proofs:v1`) and reuses it for the same action and price instead of charging again. Callers forget it once the server redeemed or refused it; a refused reused proof is replaced by exactly one fresh payment ([src/shared/forge-paid-proofs.js](../src/shared/forge-paid-proofs.js)). A proof is single-use on the server, so a stale entry can only be refused, never spent twice.
- **A failed paid job gives the payment back.** A High proof whose job failed is released for reuse after a 45 s grace window (`409 payment_settling` with `retry_after` until then), and the `/api/cron/forge-paid-make-whole` cron (every 5 minutes) refunds credit spends for paid generations that never delivered ([api/_lib/forge-paid-generation.js](../api/_lib/forge-paid-generation.js)).

## Measuring realism

Any change that could affect output quality (a tier's sampler budget, a new
lane, a prompt-enhancement change) should be checked against the realism
benchmark before and after: `node scripts/quality-bench.mjs` runs a fixed
23-prompt set through this real `/api/forge` path and scores the result with
Vertex Gemini vision; `node scripts/quality-bench.mjs --compare=latest,previous`
exits nonzero on a >1.0 mean-score drop. See
[data/quality-bench/README.md](../data/quality-bench/README.md) and the
dashboard at [/quality-bench](https://three.ws/quality-bench) (internal).

## Testing Forge

One command runs every Forge unit test (about 370 files, every test file whose
path contains `forge`, including `gpt-forge` and the Garment and Agent Forge
suites):

```bash
npx vitest run forge
```

It takes about two and a half minutes on a busy 8-core machine, makes no
network call, and should come back green three times in a row with the same
results. The protected-lane pins are the part to run on their own after any
Forge routing change:

```bash
npx vitest run tests/api/forge-protected-lanes.test.js tests/api/forge-trellis-selfhost.test.js tests/api/forge-lane-routing.test.js tests/api/forge-tiers.test.js tests/api/forge-free-first.test.js
```

The rules every Forge test follows (audited 2026-12-08 with a harness that
refuses every non-loopback socket and DNS lookup):

- **No real host.** Stub at the boundary, never deeper. A handler test that
  reaches the art director mocks `llmComplete` in `api/_lib/llm.js` to throw
  (the director is fail-soft, so the job goes on without it). A test that can
  reach the reference-image step mocks `textToImage` in
  `api/_mcp3d/text-to-image.js`. Worker health probes and outbound calls are
  stubbed on `fetch` by URL, and anything unexpected throws instead of going
  out. Image addresses in fixtures use reserved names (`cdn.example`,
  `cdn.test`), and the SSRF guard's lookups go through
  [tests/_helpers/reserved-dns.js](../tests/_helpers/reserved-dns.js), which
  answers reserved names NXDOMAIN and throws on a real name. A test must
  not pass only because a fake host failed to resolve.
- **No waiting on the clock.** Use `vi.useFakeTimers()` or an injected clock
  (`vi.spyOn(Date, 'now')`). A test never depends on two calls landing in
  different milliseconds, and a stub never returns a status the code retries
  after a real sleep (NIM FLUX retries 502, 503 and 504 after 1.2 s, so a
  failing stub answers 500). Set `FORGE_QUALITY_GATE=off` in a handler test
  that finishes jobs but is not about the vision QA gate, which otherwise
  launches Chromium to render each model.
- **No timer outlives its test.** A deadline raced against a call is cleared
  once the race settles. One left pending in a jsdom file fires after the
  environment is torn down, throws on `document`, and Vitest exits 1 with every
  test green. The JSON reporter does not print that error, so judge a run by
  its exit code and read it with a text reporter (`--reporter=dot`). A jsdom
  file that boots a real page module (which starts rotations, countdowns, poll
  loops and load deadlines of its own) calls `trackTimers()` and `stopTimers()`
  from `tests/helpers/timer-hygiene.js` in its `beforeEach` and `afterEach`,
  and ends with `guardTimers('<name>')`, a test that fails while the file
  leaves any timer running.
- **No retries, no longer timeouts.** A flaky test gets its cause fixed.
- **Every test asserts.** No empty, `.only` or `.todo` test. `skipIf` only for
  a real environment guard (Python missing, a database URL already set in the
  repo env), and the cases that do not need the guard live outside it.
- **Expensive setup is shared.** A suite that needs a database boots one PGlite
  in `beforeAll` and truncates between cases instead of booting one per test.
- **Protected lanes stay pinned.** [tests/api/forge-protected-lanes.test.js](../tests/api/forge-protected-lanes.test.js)
  pins what [forge-protected-lanes.md](./ops/forge-protected-lanes.md) forbids
  changing. A red pin means a protected lane moved: undo the change, never the
  pin.

## Related

- [The Forge pipeline](./forge-pipeline.md) is the architecture deep dive: the engine grid, routing, failover, job lifecycle, workers, and payments, end to end. [How the Forge works](./how-forge-works.md) is the same story in plain language.
- [Forge caches](./ops/forge-caches.md) lists every cache Forge keeps, its key and lifetime, and the rules that stop it serving a wrong, failed, private or removed model.
- [Forge input security](./forge-input-security.md) lists every address, upload and model file a stranger can send to Forge, the guard in front of each, and what is still open.
- [Image to 3D](./image-to-3d.md) is the photo lane opened directly at [/image-to-3d](https://three.ws/image-to-3d).
- [/forge-max](https://three.ws/forge-max) is the maximum-quality lane opened directly: the same Forge with the High tier pinned on arrival and its own heading. What High changes on every lane is a vision check on the finished model with one possible remake if it falls short, and a fresh run that is never served from the result cache. Face budgets and texture sizes reach only the engines that accept them (the hosted TRELLIS lane takes none), so the page promises no polygon count or texture resolution (`tests/forge-max-claims.test.js` holds that copy to the server code). `?tier=draft|standard|high` presets the quality selector on any Forge URL the same way. The High tier's $THREE hold-or-pay gate applies unchanged; BYOK engines (your own Meshy, Tripo, or Rodin key) are exempt as always. For DamagedHelmet-class artist benchmarks, remember the ceiling is the current state of generative 3D, not the routing: this lane maxes every budget the engines expose, and [Measuring realism](#measuring-realism) is how we track that ceiling moving.
- [Diorama](./diorama.md) forges a whole scene of Forge objects into one explorable world.
- The 3D generation architecture: [3D pipeline](./3d-pipeline.md), [3D asset pipeline](./3d-asset-pipeline.md), [3D API](./3d-api.md).
- Pages: [/create](https://three.ws/create) (the avatar creator), [/scene](https://three.ws/scene) (Scene Studio), [/restyle](https://three.ws/restyle) (re-skin a GLB), [/gallery](https://three.ws/gallery).

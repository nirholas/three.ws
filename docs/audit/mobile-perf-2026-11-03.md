# Mobile performance re-measure (2026-11-03 order, measured 2026-11-04)

Method: `node scripts/mobile-perf.mjs` (Playwright PerformanceObserver metrics, not Lighthouse), Pixel 5, slow 4G (1.6 Mbps / 150 ms RTT), 4x CPU, 1 run, 6 s settle. TBT* is a long-task blocking-time proxy.

## Budget (enforced by `--budget`)

LCP at most 4000 ms, CLS at most 0.1, TBT* at most 600 ms, on `/`, `/play`, `/marketplace`, `/forge`, the $THREE coin page and one agent profile. The gate lives in `scripts/lib/mobile-perf-budget.mjs` (tests: `tests/mobile-perf-budget.test.js`). Run `node scripts/mobile-perf.mjs --budget --base https://three.ws`; it exits 1 and prints one OVER line per breach.

## Before (production, https://three.ws)

| page | LCP ms | CLS | TBT* ms |
|---|---|---|---|
| /marketplace | 25596 | 0.237 | 10103 |
| /play | 18484 | 0.230 | 15345 |
| /agents/d94d2a50-... | 16884 | 0.217 | 2442 |
| / | 7356 | 0.099 | 2324 |
| /forge | 3348 | 0.177 | 2065 |
| /coin/FeMb...pump | 2936 | 0.481 | 1313 |

## Fix shipped: coin page chart layout shift

The coin chart section rendered empty, then a 300 px loading state, then a 440/520 px provider embed, shifting everything below it (largest shift 0.44 on `section#cv-chart`). The static HTML now carries the chart skeleton, and the skeleton, the loading state and the embed wrapper share one height (440 px, 520 px from 768 px wide).

After, measured against the local Vite dev server (unbundled, so LCP and TBT are not comparable to production): coin CLS 0.530 to 0.257. A second shift source remains on that page and has not been isolated.

## Remaining work (owner or next pass)

1. Deploy, then run `--budget` against production to get the real after numbers for the coin fix.
2. Coin page: isolate the remaining 0.26 CLS (use the layout-shift sources the harness prints).
3. /marketplace, /play, /agents/<id>: LCP 17-26 s and TBT 2-15 s are dominated by the 3D/world bundle and 130-166 requests; they need code-splitting and deferral of WebGL until interaction. `section#market-hero` (0.107), `/play` `section` (0.23) and `main#av-shell` are the CLS sources.

## Re-measured 2026-11-13 (production, before this pass)

Same harness and profile (Pixel 5, slow 4G, 4x CPU, 1 run), against https://three.ws at revision `0d4c38210`. The measuring host was heavily loaded (load average 114 to 198 on 32 cores while other sessions built and tested), so TBT* is inflated here and should be read as relative, not absolute. LCP elements and layout-shift sources are the trustworthy signals.

| page | LCP ms | CLS | TBT* ms | transfer | requests | LCP element / largest shifts |
|---|---|---|---|---|---|---|
| /marketplace | 22916 | 0.167 | 32591 | 3214 KB | 149 | `/cdn/thumb/...png` (300 KB); `section#market-hero` 0.106, `div#tws-corner-stack` 0.060 |
| /agents/d94d2a50-... | 17072 | 0.133 | 34890 | 3943 KB | 156 | `div#av-stage-loading`; `main#av-shell` 0.067, corner stack 0.060; 653 KB `three-addons` preloaded |
| /coin/FeMb...pump | 6192 | 0.360 | 2771 | 612 KB | 98 | `span.cv-price`; `section#cv-chart` 0.126 and 0.116, corner stack 0.059 twice |
| /forge | 4872 | 0.128 | 12028 | 1655 KB | 117 | corner stack 0.060 twice |
| / | 1084 | 0.101 | 3387 | 1499 KB | 45 | `ul` 0.041, `body` 0.030, `div#os` 0.030 |
| /play | probe failed | | | 4240 KB | 142 | main thread blocked for over 30 s; Rapier (1.55 MB) is the largest download |

Every page breaks the budget (15 OVER lines). Several of the CLS sources were already fixed locally by other passes the same day and were waiting on a deploy: the corner stack (`541124072`), the coin header (`921a32abd`), the marketplace theme strip, the avatar-page action bar (`5695b5950`) and the forge starter chips.

## Fix: the agent profile no longer downloads three.js on first load

`/agents/<id>` shows its avatar in `<model-viewer>`, but [src/avatar-page.js](../../src/avatar-page.js) statically imported three click-only features that each build their own three.js scene: the Talk overlay, the Pose stage and the client-side GLB/OBJ/USDZ export. So every visit modulepreloaded the site's three.js stack (`three-addons`, `talk-scene`, `usdz-pipeline` and their dependencies), the largest script on the page. They now load through cached dynamic imports that retry after a failed load. Talk starts fetching on hover, focus or touch, shows a busy state, and toasts if the chunk cannot load. [tests/avatar-page-first-load.test.js](../../tests/avatar-page-first-load.test.js) walks the static import graph with es-module-lexer ([scripts/lib/static-import-graph.mjs](../../scripts/lib/static-import-graph.mjs)) and fails if anything reachable from the page entry pulls in three.js.

Built output, same page: modulepreloads 67 to 44, first-load JavaScript 896 KB to 137 KB gzip.

## After (local production builds, 2026-11-13)

Measured with [scripts/perf-preview-server.mjs](../../scripts/perf-preview-server.mjs) (see [scripts/README.md](../../scripts/README.md)): the built bundle served through the production route table, with `/api`, `/cdn` and bucket assets streamed live from https://three.ws. "Before" is a build of `d71c512e3`, "after" a build of `9728d0dab`. Both builds already contain the other passes' undeployed CLS fixes, which is why CLS is under budget in both columns; the agent-profile delta between them is this pass alone (no other commit in that range touches the page or its imports). Host load average was about 200 on 32 cores, so TBT* is inflated and noisy.

Agent profile, three interleaved runs per build (median, range):

| build | LCP ms | CLS | TBT* ms | transfer | requests |
|---|---|---|---|---|---|
| before | 21900 (15676 to 22892) | 0.006 | 34611 | 4026 KB | 156 |
| after | 13680 (10296 to 16656) | 0.006 | 27822 | 3269 KB | 132 |

Full `--budget` pass, one run per page, before then after:

| page | LCP ms | CLS | TBT* ms | transfer |
|---|---|---|---|---|
| /marketplace | 28568 / 18664 | 0.000 / 0.000 | 26680 / 13715 | 3217 KB / 783 KB |
| /agents/d94d2a50-... | 16356 / 18408 | 0.007 / 0.000 | 52117 / 27411 | 4024 KB / 3315 KB |
| /coin/FeMb...pump | 12908 / 13924 | 0.000 / 0.000 | 5868 / 5411 | 604 KB / 656 KB |
| /forge | 3592 / 4484 | 0.009 / 0.009 | 18878 / 20141 | 1703 KB / 1778 KB |
| / | 2068 / 1512 | 0.052 / 0.052 | 5236 / 2947 | 996 KB / 953 KB |
| /play | probe failed / probe failed | | | 3085 KB / 3085 KB |

The single-run agent LCP in this table (16356 to 18408) sits inside the run-to-run spread the interleaved runs show, which is why the A/B above uses three. The marketplace drop between builds (3217 KB to 783 KB, no WebGL context created) comes from another pass in the range, the shared marketplace hero rework (`9af7292d1`, `ab4412953`), not from this one.

Verified in a Pixel 5 emulated browser against the after build: no 3D chunk on first load; Talk opens its overlay (fetching talk-mode, talk-scene and three-addons on demand); the Pose tab mounts its canvas and, for this unrigged avatar, shows the designed "needs a rigged humanoid skeleton" message; the VRM export loads the exporter and reports its own skeleton error. The only other console error was a 404 from production's `/api/actions/agent-hire?probe=1`, already fixed locally in `86647347d` and waiting on the same deploy.

## Remaining work (2026-11-13)

1. Deploy (`git push threews main`, then `npm run deploy:gcp:full`), then run `node scripts/mobile-perf.mjs --budget --base https://three.ws` on a quiet machine. CLS should then clear on every page; LCP and TBT* will not.
2. Agent profile: the avatar GLB itself (1.46 MB for this agent) is now the largest download and `<model-viewer>` evaluation follows it. Serve a decimated mobile tier of the GLB, or show the avatar's still thumbnail until the viewer is in view and idle.
3. `/play`: the probe cannot even read metrics because the main thread is blocked for over 30 s. Rapier (1.55 MB) and the world bundle need to load after first paint, behind an explicit "enter world" step on mobile.
4. `/marketplace` and `/coin`: LCP is bound to API data (the hero thumbnail, the live price), so it moves with API latency more than with bundle size.
5. TBT* at 4x CPU is over 600 ms on every page, including home. Reaching that bar needs per-page main-thread budgets, not one more lazy import.

## Re-measure and fixes (2026-11-15)

### Production, before this pass

`node scripts/mobile-perf.mjs --budget --base https://three.ws` on 2026-11-15 (production build `518f61469`), Pixel 5, slow 4G, 4x CPU, one run per page, host load average about 70:

| page | LCP ms | CLS | TBT* ms | transfer | LCP element |
|---|---|---|---|---|---|
| /play | 50252 | 0.001 | 65333 | 3882 KB | `p.pi-body` |
| /marketplace | 15228 | 0.000 | 7709 | 1010 KB | `img.market-hero-poster` |
| /agents/d94d2a50-... | 7436 | 0.000 | 22144 | 3457 KB | `#av-stage-loading` |
| /forge | 4904 | 0.006 | 9227 | 1722 KB | |
| /coin/FeMb...pump | 2656 | 0.001 | 1316 | 1188 KB | |
| / | 2464 | 0.094 | 3004 | 1012 KB | |

CLS now clears on every page (the 2026-11-03 to 2026-11-13 fixes are live). Ten budget lines are over: LCP on /play, /marketplace, /agents and /forge, and TBT* on all six.

### Root cause 1: one 2.4 MB "three-addons" chunk on every 3D surface

The request initiator trace showed /, /coin, /forge and /play each downloading `three-addons-*.js` at 638 KB transfer, even on pages that only render the walk companion or footer bot. Its source map (built with `build.sourcemap`) explained it: the `manualChunks` rule sent every module under `three/examples` to one group, and rolldown packed that group into a single 2.4 MB chunk (664 KB gzip) that held three's WebGPU and TSL builds (about 700 KB, only used by the cinematic TSL path), chevrotain (148 KB, VRML only), and the FBX, USD, Collada, LDraw and 3DM loaders next to GLTFLoader. Every lazy `import('three/addons/loaders/FBXLoader.js')` compiled to a facade that imported the whole chunk.

Fix: the vendor rules moved to [scripts/vite/vendor-chunks.mjs](../../scripts/vite/vendor-chunks.mjs) (unit-tested in [tests/vite-vendor-chunks.test.js](../../tests/vite-vendor-chunks.test.js)). Only three's WebGL build (`three.core.js`, `three.module.js`) stays a shared `three-core` vendor chunk (183 KB transfer); addons and the WebGPU/TSL builds follow the import graph, so a lazy loader stays lazy.

Static import closure (everything a page must download before the entry runs), gzip, same commit before and after the rule change:

| entry | before | after |
|---|---|---|
| walk companion (site-wide) | 741 KB | 280 KB |
| footer bot | 667 KB | 206 KB |
| feature tour | 732 KB | 270 KB |
| /play | 1145 KB | 700 KB |
| /forge | 1165 KB | 741 KB |

### Root cause 2: the agent profile's stats row raced the avatar download

`fetchGlbStats` in [src/lib/glb-stats.js](../../src/lib/glb-stats.js) sent a HEAD request and then a 256 KB range request to read the GLB's JSON chunk, which is 1,324 bytes for this agent. On a 1.6 Mbps link that 256 KB shared bandwidth with `<model-viewer>`'s own download of the same 1.46 MB file. It now reads a 16 KB first window, takes the file size from the GLB header, and fetches only the missing bytes when the JSON chunk is larger. A server that ignores Range still works. Pinned by [tests/glb-stats.test.js](../../tests/glb-stats.test.js).

### Local before and after

Both builds served by [scripts/perf-preview-server.mjs](../../scripts/perf-preview-server.mjs) with `/api` and `/cdn` proxied to production. "Before" is the session's starting HEAD, "after" adds the two fixes. One run each, measured concurrently, host load average about 200 on 32 cores, so LCP and TBT* swing by seconds between runs and only transfer is a reliable comparison:

| page | transfer before / after | LCP ms before / after | TBT* ms before / after |
|---|---|---|---|
| / | 1412 KB / 965 KB | 984 / 5112 | 3689 / 4316 |
| /forge | 1767 KB / 1364 KB | 3244 / 3168 | 8963 / 7448 |
| /play | 3074 KB / 2616 KB | probe failed / probe failed | |
| /coin/FeMb...pump | 650 KB / 850 KB | 3984 / 4912 | 2418 / 3599 |
| /agents/d94d2a50-... | 3259 KB / 3275 KB | 7812 / 6088 | 22460 / 23054 |
| /marketplace | 1054 KB / 1237 KB | 23492 / 30412 | 11272 / 12455 |

The coin "after" run includes the walk companion's first-visit auto-summon (it fires when the page goes quiet, which the "before" run missed inside its settle window); that summon now costs 280 KB instead of 741 KB. The marketplace difference is its live API data, not the bundle: no file it loads changed. The agent profile saving does not show through the proxy, which does not honour Range the way the bucket does.

Verified in a Pixel 5 emulated browser (SwiftShader WebGL) against the after build with the companion enabled: /, /coin, /forge, /agents, /walk, /app and /play load with no page errors and no failed asset requests; the companion, footer bot, agent stage, viewer and /play canvases render; /play reaches its lobby. The only console error was a 429 from the production API behind the proxy.

### Remaining work (2026-11-15)

1. Deploy (`git push threews main`, then `npm run deploy:gcp:full`) and re-run `node scripts/mobile-perf.mjs --budget --runs 3 --base https://three.ws` on a quiet machine to record the production after column.
2. `/play` is still far over: the world's own bundle (700 KB gzip static closure) plus Rapier load before the first frame. A mobile "enter world" step that defers both is the next lever.
3. `/marketplace` and `/coin` LCP track API latency (hero thumbnail, live price), not bundle size.
4. TBT* under 600 ms at 4x CPU is not reachable on these pages with lazy loading alone; it needs per-page main-thread budgets.

## Re-measure and fixes (2026-12-08)

### Before (production, https://three.ws, 2026-12-08T11:22:54Z)

`node scripts/mobile-perf.mjs --budget --runs 3 --base https://three.ws` against production at `0759dcbb3`, Pixel 5, slow 4G, 4x CPU, median of 3. Host load average about 185 on 32 cores, so TBT* is inflated (the 4x CPU throttle sits on top of a saturated host) and LCP swings by seconds between runs.

| page | LCP ms | CLS | TBT* ms | transfer | LCP element |
|---|---|---|---|---|---|
| /play | 52024 | 0.000 | 88245 | 2810 KB | `p#tw-consent-desc` |
| / | 18408 | 0.000 | 14216 | 1467 KB | `h1.hero-h` |
| /marketplace | 18356 | 0.001 | 10733 | 763 KB | `img.market-hero-poster` |
| /forge | 7208 | 0.005 | 6063 | 1166 KB | `p#tw-consent-desc` |
| /agents/d94d2a50-... | 4660 | 0.002 | 13085 | 3239 KB | `p#tw-consent-desc` |
| /coin/FeMb...pump | 3132 | 0.001 | 3819 | 848 KB | `p#tw-consent-desc` |

CLS clears on every page. `--budget` reported 11 breaches: LCP on five pages (all but coin) and TBT* on all six. The LCP element column was the lead: on four of six pages the largest paint was the cookie banner's paragraph, and on the other two it was content that was already on screen being repainted or that sat at the end of a request chain.

### Root cause 1: the cookie banner waited for every module script

[src/shared/cookie-consent.js](../../src/shared/cookie-consent.js) opened the banner on `DOMContentLoaded`. Module scripts hold that event back until they have downloaded and run, so the banner opened when the page's heaviest bundle finished: 52 s into /play (DCL 46.7 s), 7.2 s into /forge, 4.7 s into an agent profile. Its 44,730 px² paragraph was then the page's largest paint, and a visitor could use the page for most of a minute before being asked for consent. The banner needs only `<body>`; `whenBodyReady` now opens it as soon as the body exists. Pinned by [tests/cookie-consent.test.js](../../tests/cookie-consent.test.js) ("the banner does not wait for the page scripts"). On the dev server, the banner on /play now opens about when the intro card does (3.5 s, with the world still loading) instead of after the world.

### Root cause 2: the i18n pass rebuilt the home heading over a whitespace difference

The identical-write guard in [src/i18n.js](../../src/i18n.js) (added 2026-09-08 for the same symptom) compared `innerHTML` byte for byte. `h1.hero-h` in `pages/home.html` is written across indented lines and `en.json` holds it on one line, so the guard said "different" and the catalog pass rebuilt the heading, which Chrome scores as a fresh LCP candidate when the catalog lands. Verified with a MutationObserver in a Pixel 5 browser: production replaces the heading's child nodes at 4.2 s (6 nodes added), and the fixed build leaves the original node in place. Runs of whitespace now compare collapsed, except in `pre`, `textarea` and `white-space: pre*` elements, for both `data-i18n` and `data-i18n-html`. Pinned by [tests/i18n-idempotent-writes.test.js](../../tests/i18n-idempotent-writes.test.js). The guard is site-wide, so every page with an indented translated element benefits.

### Root cause 3: the marketplace hero sat at the end of a three-step waterfall

The hero poster's slide list (`/api/explore?source=avatar&quality=high&limit=12`) waited for the page script, then for `/api/marketplace/agents` to finish, and only then requested the poster. An inline fetch in the `<head>` of `pages/marketplace.html` now starts it with the page, `loadFeatured` in [src/marketplace.js](../../src/marketplace.js) takes that promise (asking again only if it failed), and the hero no longer waits on the agents list. A `<link rel="preload" as="fetch">` was tried first and dropped: CDP showed Chrome sending the request a second time because it did not reuse the preload for this uncached response. Pinned by [tests/marketplace-hero-early-fetch.test.js](../../tests/marketplace-hero-early-fetch.test.js). Dev server, Pixel 5, no throttling: one hero-list request at 209 ms (done at 770 ms, before the agents list starts), poster painted at 1,992 ms against 5,380 ms before.

### Root cause 4: /play mounted its intro card after building the world

The first-visit intro card was mounted at the end of the world's constructor, behind the page's single entry chunk (three.js, Rapier and the world, about 700 KB gzip). `pages/play.html` now loads [src/game/play-entry.js](../../src/game/play-entry.js), which shows the card at once above the loader and dynamically imports [src/game/play-world.js](../../src/game/play-world.js) (the original module list, in order). A "Drop in now" pressed before the world is ready is queued until the world reports `cc:app-ready`; a boot failure dismisses the card without marking it seen. Pinned by [tests/play-intro-early.test.js](../../tests/play-intro-early.test.js) (10 tests, all failing before the change). Dev server, Pixel 5 with SwiftShader WebGL: the card was visible at 1.1 to 3.5 s with the loader still up, the primary button focused with a visible ring (`0 0 0 2px #060607, 0 0 0 4px #fff`), and Drop in entered the $THREE world (`?coin=FeMb...pump`) and closed the card.

### After

A production build cannot be made on this shared host (the `prebuild` chain rewrites tracked files in a tree other sessions are editing, and `build` needs a 6 GB heap at load 190), and the fixes are not deployed yet, so the production after column waits on the deploy. Measured evidence so far, Pixel 5 profile:

| page | change | before | after |
|---|---|---|---|
| /play, /forge, agent profile, coin | consent banner opens | at DOMContentLoaded (46.7 s on /play in production) | as soon as `<body>` exists (about 0.8 to 3.5 s on the dev server, before DCL on /play) |
| / | `h1.hero-h` rebuilt by i18n | yes, at 4.2 s (production) | no, original node kept (dev server) |
| /marketplace | hero poster paint (dev, unthrottled) | 5,380 ms | 1,992 ms |
| /marketplace | hero list request start (dev) | after the agents list | 209 ms, beside the page |
| /play | intro card visible | after the world builds | 1.1 to 3.5 s, above the loader (dev) |

Expected production effect: LCP on /forge, the agent profile and coin falls to whichever content paints first (the banner no longer arrives late), / stops re-dating to the catalog fetch, and /marketplace loses one API round trip plus the agents-list wait. TBT* is unchanged by these fixes and stays over 600 ms on every page.

### Remaining work (2026-12-08)

1. Deploy (`git push threews main`, then `npm run deploy:gcp:full`) and run `node scripts/mobile-perf.mjs --budget --runs 3 --base https://three.ws` on a quiet host to record the production after column.
2. TBT* under 600 ms at 4x CPU is not met on any page (3.8 to 88 s measured on a saturated host). /play needs the world's 700 KB bundle and Rapier split behind the intro; the home and agent pages need their `agent-3d` and `skin-detail` chunks (about 500 KB of script) deferred until the stage scrolls into view or is touched.
3. /play LCP may stay over 4 s on a phone until the world bundle is smaller: the intro card and the banner now paint early, but they stay the LCP only while nothing larger paints after them.

## Main-thread pass (2026-12-08, second attempt)

### Why there are no new timing numbers

Production still serves `0759dcbb3` (`/api/version`, checked 12:25 UTC), so none of the 2026-12-08 fixes above are live and a production re-measure would repeat the before table. The host sat at load average 187 on 8 CPUs: a one-run probe of two pages (`node scripts/mobile-perf.mjs --pages /agents/d94d2a50-...,/ --runs 1`) did not finish inside ten minutes. Under the 4x CPU throttle on a host that saturated, TBT* measures the host, not the page, so this pass worked from the static import graph (deterministic) and a browser check instead.

### Corrections to the remaining-work list

Two leads in "Remaining work (2026-12-08)" were checked against the code and are not where the blocking time is:

- **Rapier is already on demand.** [src/physics/physics-world.js](../../src/physics/physics-world.js) loads `@dimforge/rapier3d-compat` with a dynamic `import()`. It is not in the /play world's static graph.
- **The skin-detail chunk is WebGPU-only.** [src/viewer.js](../../src/viewer.js) imports `skin-detail-tsl.js` inside `Viewer.prepareRenderer`, which returns early unless WebGPU is requested (`?renderer=webgpu`). The default mobile path is WebGL2 and never fetches it.

### What the /play world chunk holds

`src/game/play-world.js` (the chunk `play-entry.js` imports behind the intro card) has a static closure of about 2.23 MB minified (esbuild, splitting on, dynamic imports excluded). Largest inputs: three.js 705 KB, `@pixiv/three-vrm` 152 KB, `coincommunities.js` 111 KB, `coincommunities-ui.js` 98 KB, `yuka` 78 KB (the ambient crowd, which runs at boot), `@colyseus/schema` 61 KB, `marked` 56 KB, `@three.ez/instanced-mesh` 46 KB, `dompurify` 33 KB.

### Fix: the Markdown renderer leaves the world chunk

`marked` and DOMPurify (about 89 KB minified together) were in the world for one NPC's scan report, which only appears after a visitor opens that NPC's panel and a paid scan finishes. The chain was `play-world.js -> coincommunities.js -> npc/world-life.js -> npc/npc-catalog.js -> shared/markdown.js` (through the scan NPC's own module, which the catalog imports). The renderer is now a dynamic import that starts when a scan starts, minutes before a report can land. A report shown before it arrives reads as plain text until it does, and stays plain text if the renderer cannot load. Pinned by [tests/play-world-markdown-lazy.test.js](../../tests/play-world-markdown-lazy.test.js): no static chain from the world to `marked` or `dompurify`, and the dynamic loader is still there. Both tests failed before the change.

Browser check (dev server on port 4733, Pixel 5 profile): importing the NPC module requested no Markdown files. Opening its panel showed the live state (the scan endpoint answers 410 Gone, so the panel says the scanner is closed and nothing was charged), fetched no Markdown files, put Tab focus on the close button with a visible outline, and closed on Escape. The only console line was that real 410. In the first version, which warmed the renderer when the panel opened, `shared/markdown.js`, `marked` and `dompurify` were requested 12 to 280 ms after opening. That proved the dynamic import resolves, and is why the warm-up moved to the start of the scan.

### Remaining work (2026-12-08, second attempt)

1. Owner: `git push threews main`, then `npm run deploy:gcp:full`. Then, on a host that is not saturated, `node scripts/mobile-perf.mjs --budget --runs 3 --base https://three.ws` to record the production after column.
2. TBT* under 600 ms at 4x CPU on /play and the home page means not running their 3D work during load. That is the world itself on /play (about 2.2 MB of minified script before it can boot) and the live hero avatar on the home page. Both are what those pages are for, so whether to keep them on the load path (with per-surface budgets for 3D pages) or wait for the visitor's first interaction is the owner's product call. It should be made from the post-deploy numbers, not from numbers taken on this host.
3. Smaller cuts still on the table, each worth measuring after the deploy: `coincommunities-ui.js` (98 KB) holds panels that open on demand, and `@pixiv/three-vrm` (152 KB) is only needed when a VRM avatar is in the scene.

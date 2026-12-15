# Screen capture of the live three.ws product

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

Checked 2026-12-15. Stars, push dates, archive flags, licences and releases come from the GitHub API that day.
Labels: **[P]** = read at a primary source. **[V]** = vendor's own claim or benchmark, not independently tested. **[3]** = third party only. **[I]** = my inference.
Nothing was installed or benchmarked by us: these notes were written before our own capture test, whose results are in the [main page](../README.md#what-we-tested-ourselves). **Every speed below is someone else's number.**

## Ranked shortlist

| # | Pick | Use it for | Why |
|---|---|---|---|
| 1 | **Clock-stepped capture with our own Playwright + `timeweb`** (or copy the approach of `@browserless/capture` frames mode) | Unattended capture of the 1,189 pages, no GPU | Page time waits for the renderer, so slow software WebGL still gives every frame. Published test on a GPU-less pod: 150 of 150 distinct frames against 35-81 in real time |
| 2 | **Chrome's `Page.startScreenRecording`** through Playwright 1.66 `.mp4`, Puppeteer `page.record()` or `chrome-capture` | Real-time takes: interaction, network-driven pages, hero shots on a Mac | New in Chrome 153. Straight from compositor to AV1, no JPEG step. Scriptable on a Mac GPU up to 4K60 headless [V] |
| 3 | **Rented NVIDIA pod + headless Chrome on ANGLE Vulkan** | The few pages too heavy for our CPU | About $0.27/h (RTX A5000). Same scripts as 1 and 2 |
| 4 | **OpenScreen, continued** (`getopenscreen/openscreen`) | Human hero shots, plus polish of existing clips | MIT, commercial use fine, no watermark, CLI and MCP. The original 40k-star repo is archived |
| 5 | **Screen Studio 4.2** | Best-supported paid Mac option | MCP server since 4.2, 4K60, ProRes since 4.1. $29 for one month. Mac only |
| 6 | **Cap** | Cross-platform recorder an agent can fully drive | JSON CLI, MCP and skill; $58 once for commercial use |
| 7 | **scrcpy 5.1** (Android) and **wired iPhone + QuickTime** | Phone and AR shots | Records the composited screen, AR content included [I for AR] |
| 8 | **Our own cursor/zoom layer from an event log** | Cursor, clicks, zooms | The film already renders pages in three.js. Baking a cursor into captures would fight the runner |

**Bottom line for the plan:** keep real captures, keep 24 fps, and make frame-stepping the default and real-time recording the exception. No hosted "URL to demo video" service beats this for this film.

## 1. Programmatic capture

### Takeaway
There are two families. Real-time capture loses frames when the page renders slowly. Stepped capture never loses frames, but breaks anything that does not live on the fake clock. With no GPU, use stepped for 3D pages.

### Comparison

| Method | Licence, latest | Real frame rate and quality | WebGL without GPU | Agent access | Biggest catch |
|---|---|---|---|---|---|
| **Playwright `page.screencast` `.webm`** | Apache-2.0, 1.66.0 (2026-12-10) | `fps` default 25, settable since 1.64. VP9, realtime preset, ~5.8 Mbps at 1080p25, ~13.8 at 1080p60 | Works, drops or repeats frames if the page is slow | Library, CLI, MCP | **Output defaults to fitting 800x800: always set `size`.** Frames pass through JPEG |
| **Playwright `.mp4`** (new in 1.66) | same | AV1 from Chrome's encoder. `quality` ignored | same | same | Chromium only. Lossy, no bitrate control. Also defaults to 800x800 max |
| **Puppeteer `page.record()`** | Apache-2.0 | Wraps the same Chrome API; from 25.10, experimental [V] | same | Library | Older `page.screencast()` defaults to 30 fps, CRF 30 WebM, and needs ffmpeg |
| **`chrome-capture`** | Apache-2.0, 594 stars, pushed 2026-11-17, no GitHub release | Mac headless: 2160p60, 60 unique fps. GPU-less Linux: 1080p60 on a simple shader, 4K web UI only ~22 unique fps [V] | See note below | CLI, library | The bitrate follows size x fps: ~9 Mbps at 1080p60, 72 at 2160p120 |
| **Raw CDP `Page.startScreencast`** | protocol | JPEG or PNG frames, ack needed. PNG is lossless but suits ~10-15 fps [V] | Pixels are captured correctly | CDP | Delivers changed frames, not a fixed rate |
| **`HeadlessExperimental.beginFrame`** | protocol | Caller decides when each frame is composed. PNG, JPEG or WebP | Not documented for WebGL; test first | CDP | Only `chrome-headless-shell`; not macOS; marked experimental |
| **`puppeteer-capture`** | MIT, 22 stars, 1.70.0 (2026-11-14) | Default 60 fps, frame-exact, uses beginFrame | Not documented | Library | Linux/Windows only. Needs `--headless=shell`. Viewport changes can freeze it |
| **`timeweb`** | BSD-3, 32 stars, 0.3.2 (2023-05-01) | Whatever you step | Yes, shown in browserless tests | Library to inject | Unmaintained since 2023, though browserless adopted it in Nov 2026 |
| **`@browserless/capture` frames mode** | MIT, 1,847 stars, v16.1.1 (2026-12-15) | One JPEG per step, exact frame slots | **Yes: 150/150 distinct frames, identical over 3 runs, on a GPU-less pod** | Library | JPEG frames. ~49 ms/frame for a three.js sample, 150 ms for microlink.io, 450 ms for raycast.com |
| **CCapture.js 2.0** | MIT, 3,786 stars, 2.0.0 (2026-07-27) | WebCodecs MP4/WebM, motion blur, steps video and audio | Yes, canvas only | Library inside the page | Records a canvas, not the HTML around it. `hookDate` breaks real date maths |
| **HyperFrames engine** | Apache-2.0, 106k stars, 0.10.46 (2026-12-15) | Deterministic seek rendering | SwiftShader supported | CLI, skills | Made for composed pages: forbids fetching mid-render. Wrong tool for live pages |
| **Xvfb + ffmpeg `x11grab`** | open source | Real time; capped by how fast the CPU draws | Works, choppy | CLI | Records missed frames. No advantage over the Chrome recorder [I] |
| **gpu-screen-recorder** | GPL-3.0, Flathub 7.0.1 (2026-12-11) [3] | Very fast on a GPU. `-encoder cpu` exists, H.264 only | Built for AMD/Intel/NVIDIA desktops | CLI | Pointless on this server |

Sources: [Playwright release notes](https://playwright.dev/docs/release-notes), [Screencast API](https://playwright.dev/docs/api/class-screencast), [videoRecorder.ts at 1.66.0](https://github.com/microsoft/playwright/blob/v1.66.0/packages/playwright-core/src/server/videoRecorder.ts), [crVideoRecorder.ts at 1.66.0](https://github.com/microsoft/playwright/blob/v1.66.0/packages/playwright-core/src/server/chromium/crVideoRecorder.ts), [Puppeteer screencast options](https://pptr.dev/api/puppeteer.screencastoptions), [chrome-capture](https://github.com/paulirish/chrome-capture), [its benchmarks](https://github.com/paulirish/chrome-capture/blob/main/benchmarks/README.md), [CDP definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json), [puppeteer-capture](https://github.com/alexey-pelykh/puppeteer-capture), [its known issues](https://github.com/alexey-pelykh/puppeteer-capture/blob/main/KNOWN_ISSUES.md), [timeweb](https://github.com/tungs/timeweb), [browserless PR 1052](https://github.com/microlinkhq/browserless/pull/1052), [CCapture.js](https://github.com/spite/ccapture.js), [HyperFrames determinism](https://github.com/heygen-com/hyperframes/blob/main/docs/concepts/determinism.mdx), [gpu-screen-recorder man page](https://git.dec05eba.com/gpu-screen-recorder/plain/gpu-screen-recorder.1), [Flathub](https://flathub.org/en/apps/com.dec05eba.gpu_screen_recorder).

### Cited findings
- [P] Chromium's `Page.startScreenRecording` takes only `audio`, `maxWidth`, `maxHeight`, `frameRate`, `captureArea`. It has no bitrate or quality option and is experimental. - [CDP definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json)
- [V] "1080p60 on headless Linux with no GPU" is real but narrow: an unnamed "workstation", a barcode-style shader demo and a "typical web UI". It is **not** evidence for a heavy three.js page on 4 cores. The heavy three.js demos (364k vertices, up to 4K120) ran on an M4 Max. - [benchmarks](https://github.com/paulirish/chrome-capture/blob/main/benchmarks/README.md)
- [V] On one UI replay, the new recorder measured 34 dB PSNR against 32 dB for the old JPEG route: better, not lossless. - [chrome-capture](https://github.com/paulirish/chrome-capture)
- [P] `chrome-capture` describes Playwright as hardcoded to 25 fps and VP8. That is out of date: 1.64 added `fps` and VP9, 1.66 added MP4. - [release notes](https://playwright.dev/docs/release-notes)

### Inferences
- For a film master, save **PNG** from stepped capture and encode ourselves. Every real-time route above is lossy before it reaches the edit.
- Capture at 24 fps, or at 96 fps and average 4 frames for real motion blur. Stepping makes both the same quality, only slower.
- Capture hero pages at device scale factor 2 so that zooms stay sharp.
- Rough time: 1,189 pages x 2 s x 24 fps = 57,072 frames. At browserless's 150-450 ms per frame that is about 2.4 to 7.1 hours, plus loading. PNG at 1080p on our CPU could be slower. Time 20 pages before committing.

## 2. Smooth WebGL without a GPU, and what breaks

### Takeaway
Replace the page's clock, advance it by 1000/fps ms, let the page draw, take a screenshot, repeat. Load everything in real time first, then freeze.

| Thing on the page | What happens | What to do |
|---|---|---|
| `requestAnimationFrame`, `performance.now`, `Date`, timers | Covered by timeweb, CCapture and Playwright's `page.clock` | Install **before** navigation |
| CSS transitions, CSS animations, Web Animations | timeweb covers them. Playwright's clock list does not include them | Use timeweb, or beginFrame |
| `<video>` | timeweb pauses and seeks it. Replit found native playback fragile and seeking not frame-accurate. A video that never loads can stall every step | Per-frame timeout (browserless uses 5 s). Pre-extract frames for hero shots |
| iframes | Not handled by timeweb alone: 1 of 60 distinct frames until browserless injected it into each frame, then 60 of 60 | Inject into every frame. Matters here: three.ws embeds avatars |
| Web Workers, OffscreenCanvas | **No source documents coverage.** Likely keep real time [I] | Let decoders (Draco, KTX2, physics) finish first. Test any page that animates in a worker |
| Network data, WebSockets | Arrive on real time while page time crawls [I] | Wait for load, or replay recorded responses (Playwright HAR) |
| `event.timeStamp`, audio analysers | Listed timeweb limits. Analysers matter for audio-driven lip-sync | Record those avatar shots in real time on a GPU |
| Backwards seeking | timeweb only goes forward; one rAF per step | Step every frame |
| `Math.random` | Not part of the clock [I] | Seed it if two takes must match |

Sources: [timeweb limits](https://github.com/tungs/timeweb), [Playwright Clock](https://playwright.dev/docs/clock), [browserless PR](https://github.com/microlinkhq/browserless/pull/1052), [Replit engineering post](https://frontier.replit.com/browsers-dont-want-to-be-cameras/).

More detail:
- [V] On the GPU-less pod, microlink.io went from 6-20 distinct frames to 85-97 of 150. Parts of that page may simply be still.
- [P] Replit wrote its own ~1,200-line clock script, swaps `<video>` for a canvas fed by WebCodecs, and warms the compositor with skipped frames at ~30 fps before recording.
- [P] `Emulation.setVirtualTimePolicy` is Chrome's native virtual clock, also experimental. - [CDP definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json)

## 3. GPU and cloud browsers

### Takeaway
Of the hosted browsers checked, only Kernel documents GPU sessions and 60 fps replays. A plain rented GPU is far cheaper for a one-off job.

| Option | Price | Recording | GPU | Agent access | Catch |
|---|---|---|---|---|---|
| **RunPod pod** | A5000 $0.27/h, A40 $0.59/h, L4 $0.69/h, RTX 4090 $0.89/h | Our own scripts | Yes | API, SSH | You set up the driver. Chrome silently falls back to SwiftShader |
| **Kernel** | GPU $0.0008/s = **$2.88/h, plus the $200/month Start-Up plan** ($50 credit) | MP4 replays, `framerate` 1-60; **over 20 needs a GPU browser** (or macOS) | 3 or 6 GiB video memory; model not stated | API, CLI, MCP | Headful, so tabs and address bar may be in shot [3]. Codec and bitrate not stated |
| **Browserbase** | not checked | HLS, MP4 download. Variable rate, "not 60fps for the sake of it" | Not documented | API | Made for debugging, not film |
| **Hyperbrowser** | not checked | rrweb or MP4. Warns that complex WebGL may not reproduce | Not documented | API | Says so itself |
| **Steel** | Apache-2.0 self-host, v0.5.7-beta (2026-12-04) | Recording exists; format and rate not found in docs | Not found | API | Could not verify |

- [P] Google's recipe for Linux: `--headless=new --use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface`, with matching NVIDIA GL drivers. Confirm that `chrome://gpu` or `GL_RENDERER` names the GPU and not SwiftShader. - [Chrome for Developers](https://developer.chrome.com/blog/supercharge-web-ai-testing)
- [3] Puppeteer users must also drop its default SwiftShader flag; in Docker, `NVIDIA_DRIVER_CAPABILITIES` needs `graphics`. - [tigerabrodi.blog](https://tigerabrodi.blog/how-to-get-webgpu-in-headless-chrome-on-cloud-gpus), [ScreenshotNeo](https://screenshotneo.com/blog/fix-docker-headless-chrome-webgl-errors/)

Sources: [RunPod pricing](https://www.runpod.io/pricing), [Kernel pricing](https://www.kernel.sh/docs/info/pricing), [Kernel GPU](https://www.kernel.sh/docs/browsers/gpu-acceleration), [Kernel replay API](https://www.kernel.sh/docs/api-reference/browser-replays/start-a-browser-session-replay-recording), [e2e on Kernel](https://e2e.tester.army/docs/integrations/kernel), [Browserbase replay](https://docs.browserbase.com/features/session-replay), [Browserbase engineering](https://www.browserbase.com/blog/session-recordings), [Hyperbrowser](https://www.hyperbrowser.ai/docs/sessions/recordings), [Steel repo](https://github.com/steel-dev/steel-browser).

## 4. Polished recorders for a person

### Takeaway
The open-source field moved this year. OpenScreen's original repo is archived and continues elsewhere. Screen Studio, Cap and OpenScreen can all now be driven by an agent over MCP.

| Tool | Platform | Licence and price | Export | Agent access | Latest | Catch |
|---|---|---|---|---|---|---|
| **OpenScreen (continued)** | Mac, Win, Linux | MIT, free | MP4 H.264 at 24/30/60, GIF | **CLI + MCP** | 2.5.0 (2026-12-11); 9,528 stars | Bitrate not adjustable. Maintainers warn of breaking changes. Linux export needs Vulkan (lavapipe without a GPU). Recording needs a display |
| **Screen Studio** | Mac | $29/month or $108/year | 4K60; ProRes from 4.1 | **MCP since 4.2**, off by default; no CLI found | 4.2.1 (2026-12-01) | Closed source, subscription only for new buyers [3] |
| **Cap** | Mac, Win, Linux | AGPL-3.0 (camera/capture crates MIT). Free is **personal use only**; commercial $29/year or $58 once; Pro $12/month | 4K60 | **CLI (JSON), MCP, skill** | 0.7.1 (2026-12-13); 26,597 stars | Pay before using it for this film |
| **Recordly** | Mac, Win, Linux | AGPL-3.0 source. **Official downloads need a paid licence for commercial work**; self-built is free | MP4, GIF | None found in README | 2.0.0 (2026-12-12); 38,446 stars | Price does not load on the pricing page |
| **Tella** | Web, Mac | Pro $16, Premium $24/month (yearly billing) | 4K on Pro; 60 fps listed under Premium | **MCP**, including Auto Capture (beta) | hosted | Auto Capture runs in their browser; resolution, rate and GPU not stated |
| **FocuSee** | Mac, Win | $19.99/month, $49.99/year, $199.99 lifetime | 4K60 on all plans | None found | not found | Commercial terms not on the pricing page |
| **CleanShot X** | Mac | $35 once [3] | 4K [3] | URL scheme that only *opens* record mode | 5.x [3] | Not really scriptable |
| **Screenity** | Chrome extension | GPL-3.0, free; paid Pro | MP4, WebM, GIF | GUI only | 4.8.2 (2026-11-25); 19,061 stars | Extension capture, no film-grade control |
| **OBS Studio** | Mac, Win, Linux | GPL-2.0, free | Any, incl. high bitrate | obs-websocket | 33.0.3 (2026-11-22); 81,000 stars | Raw capture only, no zoom or cursor polish |

Smaller live projects: Beam (MPL-2.0, 0.6.2, 2026-11-16), Shotnix (MIT, Mac, pushed 2026-12-14), framepipe (GPL-3.0, Linux, 0.1.4, 2026-07-04), omareel (MIT, Omarchy Linux, 0.5.0, 2026-11-10), agentcut (MIT, Mac/Win, MCP, 0.1.4, 2026-12-03, 9 stars).

- [P] The OpenScreen README says the author archived the original after 1.5.0 and development moved "with his approval", same name and licence. It warns that other sites and forks using the name are not affiliated. - [getopenscreen/openscreen](https://github.com/getopenscreen/openscreen)
- [P] On Wayland, OpenScreen's portal picker blocks unattended recording; on plain X11 it works directly. - [CLI docs](https://getopenscreen.com/docs/cli/)
- [I] GPL and AGPL cover the software, not the videos you export. They matter only if we ship modified code.
- [I] For a Mac hero shot, first try `chrome-capture` or Playwright at 2160p60: it is repeatable, shows no desktop, and the cursor is ours. Use a GUI recorder when a person must improvise.

Sources: [Screen Studio changelog](https://screen.studio/changelog), [pricing](https://screen.studio/pricing), [Cap pricing](https://cap.so/pricing), [Cap licence](https://github.com/CapSoftware/Cap/blob/main/LICENSE), [Cap CLI](https://github.com/CapSoftware/Cap/blob/main/apps/cli/README.md), [Recordly](https://github.com/webadderallorg/Recordly), [Recordly pricing](https://recordly.dev/pricing), [Tella pricing](https://www.tella.com/pricing), [Tella MCP](https://www.tella.com/mcp), [FocuSee pricing](https://focusee.ai/pricing.htm), [CleanShot URL API](https://cleanshot.com/docs-api), [CleanShot price, third party](https://prequel.sh/blog/mac-screen-recorder-no-subscription), [Screenity](https://github.com/alyssaxuu/screenity), [OBS](https://github.com/obsproject/obs-studio).

## 5. AI or agent-driven demo recorders

### Takeaway
Several have a real API or MCP, but they make SaaS walkthroughs. None documents GPU rendering, so WebGL smoothness is unknown.

| Tool | Access | Price | Output | Catch |
|---|---|---|---|---|
| **supercut** (MIT, 0.1.0, 2026-10-09, 27 stars) | CLI, Claude Code skill | Free | Frames + `events.json`, then a composited MP4 | Very young. **Best event-log design found; it refuses takes with too few frames.** Drives the real app: never point it at production actions |
| **aidemo** (MIT, 0.20.6, 2026-11-06, 45 stars) | CLI, MCP, skill, GitHub Action | Free | Narrated MP4 from `storyboard.json` | Real-time capture |
| **testreel** (MIT, 0.2.0, 2026-04-07, 116 stars) | CLI, Playwright fixture | Free | WebM/MP4/GIF, cursor, window frame | No push since April |
| **HumanJS** (MIT, MCP 0.5.0, 2026-10-30, 31 stars) | Library, MCP, skill | Free | Human-like cursor paths, timeline JSON, replay | Useful only for cursor motion |
| **Ultrademo** (Apache-2.0, 39 stars, pushed 2026-11-14) | Agent skill | Free | Launch videos built on HyperFrames | Rebuilds scenes as code; telemetry on by default |
| **Screenforge Director** | REST, MCP, CLI | Free 5 min, $29, $99, $299/month [3: search summary of vendor pages] | Sample call uses 30 fps | Resolution not found |
| **Demosmith** | REST, MCP, webhooks on paid plans | $40, $99, $250/month | 1080p, 1440p, 4K by plan | Frame rate not stated |
| **Slideshot** | HTTP API (MCP and CLI [3]) | $0.90 per recording | Sample is 1440x900 | Labelled alpha |
| **demoin** (MIT, 1 star) | CLI, MCP | Free | MP4 | Too new to rely on |

Sources: [supercut](https://github.com/Co-Messi/supercut), [aidemo](https://github.com/tandryukha/aidemo), [testreel](https://github.com/greentfrapp/testreel), [HumanJS](https://github.com/totigm/humanjs), [Ultrademo](https://github.com/ultrademo-hq/ultrademo), [Director](https://screenforge.co/director), [Director pricing post](https://screenforge.co/blog/best-ai-demo-video-generators-2026/), [Demosmith pricing](https://demosmith.ai/pricing), [Slideshot](https://slideshot.ai), [Slideshot review](https://kingy.ai/news/slideshot-ai-launch-review/), [demoin](https://github.com/M1n007/demoin).

## 6. Cursor, clicks, zooms and device frames afterwards

### Takeaway
Record clean pixels with no cursor, and log every action with its time and element box. Draw the rest later.

- [P] supercut documents this contract: `events.json`, `frames-index.json` and `frames/*`, with both on one clock. Any recorder can feed its renderer. It fails if events lead footage by more than 250 ms. - [supercut](https://github.com/Co-Messi/supercut)
- [P] Playwright's `showActions({ cursor, style })` draws an eased pointer, click point and highlight in the page. Quick, but baked into the footage. `cursor: 'none'` removes it. - [Screencast API](https://playwright.dev/docs/api/class-screencast)
- [P] OpenScreen projects are JSON. Zooms are `editor.zoomRegions` with `startMs`, `endMs`, `depth` 1-6 and `focus`. An existing MP4 can be wrapped in a minimal project and exported, so it can polish our captures. Its cursor-file schema is not documented. - [CLI docs](https://getopenscreen.com/docs/cli/)
- [P] `cap project edit` accepts `zoomSegments` as JSON. - [Cap CLI](https://github.com/CapSoftware/Cap/blob/main/apps/cli/README.md)
- [I] For Run of Site, log `{t, x, y, type, box, url}` from our Playwright script and draw cursor, ripple and phone frame in three.js. The runner *is* the cursor, so no recorder's styling fits.

## 7. Phone and AR footage

### Takeaway
Real AR needs a real phone in someone's hand. Use a cable.

| Method | Quality | AR | Agent access | Catch |
|---|---|---|---|---|
| **Android: scrcpy 5.1** (Apache-2.0, 2026-12-11, 158k stars) | Encoded on the device with device timestamps; e.g. `--video-codec=h265 --max-fps=60 --record=out.mp4` | Should record the composited AR view [I] | CLI | `--max-fps` is a cap, not a promise |
| **scrcpy camera source** | `--video-source=camera`, 30 fps by default, high-speed on some phones, Android 12+ | Camera only, no AR overlay | CLI | Good for plates |
| **iPhone: USB + QuickTime "New Movie Recording"** | Native resolution, clean 9:41 status bar [3]; up to 60 fps [3] | Should show the AR view [I] | GUI | Needs a Mac. Not confirmed for AR Quick Look |
| **iPhone Mirroring** | Wireless | **No: camera is unavailable.** Also unavailable in the EU | GUI | Rejected for AR |
| **iPhone Control Center recording** | On device | Fallback | GUI | Status bar and recording indicator |
| **ARCore Recording & Playback** | Camera track 640x480 by default, plus sensors | Replays a session so the same move can be re-shot. Docs do not say virtual content is included | Android app API | Not shown to be available to web pages |
| **Second camera filming the phone** | Best for `/irl` | Yes | None | Most believable: shows hand, phone and floor [I] |

Sources: [scrcpy recording](https://github.com/Genymobile/scrcpy/blob/master/doc/recording.md), [scrcpy camera](https://github.com/Genymobile/scrcpy/blob/master/doc/camera.md), [Apple on iPhone Mirroring](https://support.apple.com/en-us/120421), [ARCore recording](https://developers.google.com/ar/develop/recording-and-playback), [iPhone USB guide, third party](https://www.screenify.studio/blog/2026-04-10-quicktime-screen-recording).

## What would change in the current plan

1. **Use two capture lanes.** Lane A: stepped PNG for every page. Lane B: real time on a GPU for lip-sync, worker animation, live sockets and `/play`.
2. **Add a capture check.** Count distinct frames per clip and refuse frozen takes, as supercut does.
3. **Budget about $5 for GPU time, not a subscription.** Ten hours of an A5000 pod is $2.70 [I, excludes storage].
4. **Spend $29 once on Screen Studio, or nothing with OpenScreen,** only if a person records hero shots.
5. **Book one session with a real Android or iPhone** for `/ar` and `/irl`.

## Rejected

| Tool | Reason |
|---|---|
| `siddharthvaddem/openscreen` | Archived 2026-10 (40,044 stars). Use the continuation |
| Kap | Not archived, but last release 2022-10-27 and last push 2024-11-12 |
| Screenize | Its description says development is paused |
| timecut, timesnap | Last releases 2022-04-03; use timeweb directly |
| canvas-capture, WebVideoCreator | Last pushes 2023-04 and 2024-01 |
| `neonwatty/demo-recorder` | Archived |
| iPhone Mirroring for AR | No camera access |
| Xvfb + x11grab as the main route | Real-time capture of a slow renderer |
| Browserbase, Hyperbrowser for film | Debug replays; no documented fixed frame rate |
| Kernel for this job | Works on paper, but $200/month before usage |
| HyperFrames for live pages | Its rules forbid mid-render fetches. Fine for composed scenes |

## Open questions

- How long does one stepped PNG frame of a heavy three.ws page take on our 4 cores? Test 20 pages, including `/city`, `/play` and an avatar talking.
- Which pages animate in a Web Worker, an iframe or OffscreenCanvas? Those decide Lane B.
- Does beginFrame capture WebGL correctly in the current `chrome-headless-shell`? No source settles it. One skill file reports "method wasn't found" errors from Chromium 147 [3]; puppeteer-capture and HyperFrames still use it.
- Does Chrome's new recorder hold 24 or 30 unique fps on a heavy WebGL page without a GPU? No published test.
- Unverified: Recordly's price; CleanShot details beyond its URL scheme; Steel's recording format; Director's and Slideshot's maximum resolution and frame rate; whether wired iPhone capture holds 60 fps in AR Quick Look.

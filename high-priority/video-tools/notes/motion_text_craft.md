# Motion graphics frameworks, on-screen text and launch-film craft

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

Checked 2026-12-15. GitHub stars, last push and licences come from the GitHub API that day; versions from the npm registry that day. Nothing was installed, rendered or benchmarked, so **every speed or quality claim here is the vendor's or my inference, and is labelled**.

Evidence labels: **[P]** primary source read directly. **[V]** vendor or maker talking about its own work, unaudited. **[3]** third party only. **[I]** my inference.

## Ranked shortlist

| # | Pick | Why, for this film | Licence / cost | Agent access | No-GPU box |
| --- | --- | --- | --- | --- | --- |
| 1 | **Keep our own three.js renderer** for the one-take world | No framework here removes work from a single 3D take. They all do the same thing: seek a frame in headless Chrome and pipe to ffmpeg [I] | Ours | Code | Yes |
| 2 | **HyperFrames** for the words layer, end card, captions, teasers and 9:16 text | Apache-2.0 with no company-size rule; seekable HTML + GSAP; transparent PNG/ProRes/WebM output to lay over our 3D frames; skills, CLI and MCP | Free | CLI, skills, MCP, GUI | Yes |
| 3 | **GSAP 3.15.1 + SplitText** | Best word/letter choreography; free including former paid plugins; paused timelines seek cleanly | Free, custom (not open source) | Library | Yes |
| 4 | **three-text 0.6.5** (hero 3D words) with **troika-three-text 0.54.0** as the safe fallback | Real extruded or per-pixel vector glyphs that live in the 3D scene and are lit and occluded by it | MIT | Library | Expected; not tested |
| 5 | **Remotion 4.0.550 + Remocn/snapcn** | Largest set of ready product-video parts; official three.js package. Use instead of #2 only if those parts are wanted | Free for up to 3 people, then $25/seat/month | CLI, skills, MCP | Yes, slow for WebGL |
| 6 | **Figma Motion** | Best human-finishing tool that an agent can also drive; two recent launch films were made in it | Beta on Full seats, Professional $16/month; 1080p30 on Starter | MCP + GUI | Browser app |
| 7 | **Cavalry 2.7+** | Serious desktop 2D motion tool, now free for individuals | Free for individuals, Canva login | GUI (scripting not verified) | Mac/Windows only |
| 8 | **After Effects** | The tool named in most maker credits below; best for a hired human finisher | US$22.99/month | GUI + scripting | No Linux version |

**Recommendation in one line [I]:** world and in-world words in our three.js renderer; flat words, captions and end card as a separate transparent layer; no framework migration.

---

## 1. Code-driven video frameworks

### Takeaway
HyperFrames has overtaken the older tools on licence and agent support, and Remotion still has the deepest component ecosystem. Neither makes a long WebGL take faster on a machine with no GPU. Motion Canvas and Theatre.js are effectively dormant.

### Cited findings

| Tool | Version, date | Stars, last push | Licence (read) | three.js inside? | 9:16 | Agent access | Biggest catch |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | 0.10.46, 2026-12-15 | 106,077; 2026-12-15 | Apache-2.0. Readme: "no per-render fees or commercial-use thresholds" | Yes, has a [three.js seek adapter](https://github.com/heygen-com/hyperframes/blob/main/packages/core/src/runtime/adapters/three.ts) | Any width/height | CLI, skills, MCP, Studio app | Pre-1.0 with very frequent releases: pin it. CLI telemetry is on unless `HYPERFRAMES_NO_TELEMETRY` or `DO_NOT_TRACK` is set |
| [Remotion](https://github.com/remotion-dev/remotion) | 4.0.550, 2026-12-14 | 79,645; 2026-12-15 | [Custom, source-available](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) | Yes, [`@remotion/three`](https://www.remotion.dev/docs/three), including a WebGPU/TSL canvas (experimental) | Any | CLI, skills, plugins, MCP | Company-size rule, below |
| [Revideo](https://github.com/midrender/revideo) | 0.11.0, 2026-07-10 | 4,279; 2026-07-15 | MIT | Not verified | Any | Library | Slow upkeep; team also sells [Midrender](https://www.ycombinator.com/companies/revideo) |
| [Motion Canvas](https://github.com/motion-canvas/motion-canvas) | 3.17.2, **2024-12-14** | 21,090; 2026-07-02 | MIT | Not a documented focus; not verified | Any | Library | No release for two years |
| [Manim Community](https://github.com/ManimCommunity/manim) | 0.22.1, 2026-10-27 | 44,157; 2026-12-13 | MIT | No (Python) | Any | CLI, Python | Maths-explainer look; cannot host our scene |
| [3b1b/manim](https://github.com/3b1b/manim) | 1.7.2, 2024-12-13 | 97,777; 2026-09-09 | MIT | No | Any | CLI, Python | Built for one author's use |
| [Editframe](https://editframe.com/pricing) | 0.61.13, 2026-12-14 | Main repo not public | Custom: free up to 3 total staff, **contractors counted by time** | Not verified | Any | CLI, skills | 4 to 10 staff $49/month; hosted rendering $99/month plus usage [3, search summary of the vendor page] |
| [Twick](https://github.com/ncounterspecialist/twick) | 0.15.31 (GitHub 2026-03-18, npm 2026-05-07) | 552; 2026-06-04 | Repo says **Sustainable Use License**; npm package field says MIT. Conflict | Not verified | Any | Library | Licence conflict; it is an editor SDK, not a film tool |
| [Theatre.js](https://github.com/theatre-js/theatre) | No GitHub release | 13,318; **2024-08-14** | Apache-2.0 | Yes, its original purpose | Any | Library + GUI | No push for 28 months |
| [Diffusion Studio core](https://github.com/diffusionstudio/core) | npm 4.0.3, 2025-11-30 | 1,254; 2025-11-18 | MPL-2.0 (changes to its files must be shared) | Not verified | Any | Library | Quiet for a year; the team's [editor](https://github.com/diffusionstudio/editor) is active (2026-10-18) |
| [OpenMotion](https://github.com/nexu-io/openmotion) | 0.2.1, 2026-11-21 | 19,960; 2026-12-15 | Apache-2.0 | HTML based | Any | Skill, hosted MCP, desktop app | Built to copy a reference film, which is the wrong aim here; default path is a hosted account |
| [html-video](https://github.com/nexu-io/html-video) | No release | 5,028; 2026-11-17 | Apache-2.0 | HTML based | Any | Agent-first | Overlaps HyperFrames with less upkeep |
| [GiveMotion](https://github.com/givemotion/givemotion) | No release | 562; 2026-12-12 | MIT | HTML based | Any | Agent-first | Small, new |
| [vork](https://github.com/voyager-so/vork) | 0.9.1, 2026-12-08 | 2,663; 2026-12-10 | [Preview licence](https://github.com/voyager-so/vork/blob/main/LICENSE): free including commercial use during the preview, not open source | No, own Rust engine | Not checked | Agent-first | Vulkan/Metal GPU engine; terms can change after the preview |
| [Beutl](https://github.com/b-editor/beutl) | 2.0.0-preview.20, 2026-12-13 | 1,257; 2026-12-15 | MIT | No | Not checked | Says humans and agents share one timeline | Preview build |
| [Etro](https://github.com/etro-js/etro) | 0.14.1, 2026-08-12 | 1,160; 2026-12-05 | **GPL-3.0** | Not checked | Any | Library | GPL affects code we publish with it |

Versions: [npm registry](https://registry.npmjs.org/). Adoption check that is harder to inflate than stars, npm downloads 2026-11-15 to 12-14: [remotion](https://api.npmjs.org/downloads/point/last-month/remotion) 17.7 M, [hyperframes](https://api.npmjs.org/downloads/point/last-month/hyperframes) 6.6 M, [@revideo/core](https://api.npmjs.org/downloads/point/last-month/@revideo/core) 0.49 M.

**Remotion licence, exactly**
- Free for "an individual", "a for-profit organization with up to 3 employees", non-profits, and evaluation. Commercial use is allowed. You may not sell or relicense a derivative of Remotion.: [LICENSE.md](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) [P]
- Company licence: $25/seat/month for creators, or $0.01 per render with a $100/month minimum for automated products. Enterprise from $500/month.: [Pricing](https://www.remotion.dev/docs/license/pricing) [P]
- AI agents do not need a seat; the people prompting them do. Contractors and collaborating agencies add to the headcount. A client who only receives the MP4 does not.: [Licence FAQ](https://www.remotion.dev/docs/license/faq), [terms](https://github.com/remotion-dev/remotion/blob/main/packages/docs/docs/terms.mdx) [P]
- The licence says terms will "slightly change" in Remotion 5.0.: [LICENSE.md](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) [P]

**Determinism**
- HyperFrames replaces `Date`, `performance.now` and `requestAnimationFrame` with film time, reseeds `Math.random` per frame, pins Chrome text flags, and tests that frames match pixel for pixel in any order **on SwiftShader**. It lists motion blur and lazily resolved random values as exceptions.: [Determinism docs](https://github.com/heygen-com/hyperframes/blob/main/docs/concepts/determinism.mdx) [V]
- Our plan already works this way: the style guide requires `frame = render(t)` with no clock and no unseeded random (project file `marketing/motion-studio/style-guide.md`).

**No-GPU speed**
- Remotion lists WebGL, shadows, gradients, blur filters and transforms as GPU-dependent and warns of "a significant slowdown in rendering time" without one. AWS Lambda has no GPU either.: [GPU docs](https://www.remotion.dev/docs/gpu) [P]
- With no GPU it recommends the `swangle` backend and says "Rendering might be slow".: [GL docs](https://www.remotion.dev/docs/gl-options) [P]
- HeyGen's one-run comparison on the same 15 s brief with Claude Code: Remotion 12 min 30 s, HyperFrames 11 min 50 s, agent time included. HeyGen itself says one run "decides nothing about quality".: [Comparison](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/hyperframes-vs-remotion.mdx) [V]

### Inferences
- The two leaders share our architecture, so moving the 3D world into either gains no speed.
- HyperFrames beats Remotion **for a public repo that others may copy**: a fork by a four-person company stays free.
- Use a framework where it pays: many small text versions, aspect ratios and captions.

### Gaps
- No independent no-GPU benchmark of these frameworks with a three.js scene was found.

---

## 2. Text animation and crisp text in a WebGL scene

### Takeaway
Render flat words outside the 3D scene, hold them completely still, and composite them after motion blur. Put words in the scene only when the runner must pass in front of or behind them, and then use real glyph geometry plus sub-frame averaging, not a velocity blur.

### Cited findings: text tools

| Tool | Version, date | Licence | Best for here | Catch |
| --- | --- | --- | --- | --- |
| [GSAP + SplitText](https://gsap.com/community/standard-license/) | 3.15.1, 2026-11-04 | "Standard no charge", owned by Webflow, effective 2025-04-30 | All word and letter moves | Not open source. Webflow may change or end the licence. Bars building no-code animation tools that compete with Webflow. Its wording covers "website, web application, or digital interface" and **never mentions video**; the FAQ says commercial use is covered and AI-written code is not a prohibited use |
| [Anime.js](https://github.com/juliangarnier/anime) | 5.0.1, 2026-12-08 | MIT | MIT substitute for GSAP. [v5](https://github.com/juliangarnier/anime/releases) adds a visual editor that writes back to code and lets you drive the engine from your own clock | Major version two weeks old |
| [Motion](https://github.com/motiondivision/motion) | 15.0.3, 2026-12-15 | MIT; `splitText` is only in [Motion+](https://motion.dev/plus), $399 once per the page's structured data | Websites more than films | Paying for what GSAP gives free |
| [Rive](https://rive.app/pricing) | Web runtime 2.60.0, 2026-12-14 | MIT runtimes. Editor: free with splash screen, $9, $32, or $120/seat for companies over $10 M revenue | A reactive cursor or mascot | [MP4 export needs a paid plan and runs in Rive's cloud; MP4 drops alpha](https://rive.app/docs/editor/exporting/exporting-for-video-and-static-design) |
| [dotlottie-web](https://github.com/LottieFiles/dotlottie-web) | 0.84.0, 2026-12-15 | MIT | Playing After Effects or Figma vector exports | Not a text tool |
| [lottie-web](https://github.com/airbnb/lottie-web) | 5.13.0, 2025-05-21 | MIT | Older Lottie files | Last push 2025-09-01 |
| [SplitType](https://registry.npmjs.org/split-type) / [Splitting](https://registry.npmjs.org/splitting) | 2023-10-22 / 2024-05-31 | ISC / MIT | Nothing SplitText does not do | Old |

### Cited findings: 3D text

| Tool | How it draws | Version, date | Licence | WebGPU/TSL | Catch |
| --- | --- | --- | --- | --- | --- |
| [three-text](https://github.com/countertype/three-text) | Extruded meshes, **or** per-pixel evaluation of the glyph curves, so it is resolution independent. Variable fonts, proper shaping | 0.6.5, 2026-07-04 | MIT | Yes, with a WebGL2 fallback | Readme says **alpha, API may break**. 128 stars, about [2,000 downloads a month](https://api.npmjs.org/downloads/point/last-month/three-text). Pin it |
| [troika-three-text](https://github.com/protectwise/troika) | Distance-field atlas made from the font file at run time | 0.54.0, 2026-11-25 | MIT | Not merged: [pull request #393](https://github.com/protectwise/troika/pull/393) is open | Small default glyph texture rounds corners; raise [`sdfGlyphSize`](https://github.com/protectwise/troika/blob/main/packages/troika-three-text/README.md). About [27 M downloads a month](https://api.npmjs.org/downloads/point/last-month/troika-three-text) |
| [three-msdf-text-utils](https://github.com/leochocolat/three-msdf-text-utils) | Multi-channel distance field from a pre-made atlas | 1.5.0, 2026-03-12 | ISC on npm, no licence file detected in the repo | Yes, `MSDFTextNodeMaterial` | Needs an atlas step, e.g. [msdf-atlas-gen](https://github.com/Chlumsky/msdf-atlas-gen) 1.4, MIT. Powers this [dissolving-text shader tutorial](https://tympanus.net/codrops/2026/01/28/webgpu-gommage-effect-dissolving-msdf-text-into-dust-and-petals-with-three-js-tsl/) |
| [pmndrs/uikit](https://github.com/pmndrs/uikit) | Layout and text inside WebGL | 1.0.78, 2026-10-27 | MIT text, two holders | Not checked | For interfaces, not hero type |
| three.js [`HTMLTexture`](https://threejs.org/docs/pages/HTMLTexture.html) | Draws a live HTML element straight into a texture | In three.js | MIT | Yes | Needs Chrome's experimental HTML-in-Canvas. [Support for the API changes in Chromium 155+ is still an open pull request](https://github.com/mrdoob/three.js/pull/34732) |

### Cited findings: motion blur and sharpness
- A velocity-buffer blur stores one motion vector per pixel, so layered translucent surfaces break it; one accurate fix is a separate pass.: [John Chapman](https://john-chapman-graphics.blogspot.com/2013/01/per-object-motion-blur.html) [3, expert]
- three.js ships that kind of blur: [`motionBlur()`](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/MotionBlur.js) smears the finished image along a velocity texture, 16 samples by default. [P]
- HyperFrames can blur only the moving elements, keeps still ones sharp, and works over a WebGL canvas. Default 240° shutter, at least 32 samples. It **does not see motion set by a three.js seek** unless `data-motion-blur-events="on"`. Its better "capture" mode is refused if any WebGL canvas is on the page.: [Motion blur docs](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/motion-blur.mdx) [P]
- Remotion now recommends `<HtmlInCanvasMotionBlur>` (8 samples default, 64 max). Its older `<CameraMotionBlur>` is documented as "destructive to colors".: [New](https://www.remotion.dev/docs/motion-blur/html-in-canvas-motion-blur), [old](https://www.remotion.dev/docs/motion-blur/camera-motion-blur) [P]
- **Normal MP4 (4:2:0) halves colour resolution in each direction, so thin coloured text goes soft whatever renderer you use.** HyperFrames measured about 16 dB better colour accuracy for coloured text in 4:4:4, at about twice the render time. Firefox and Windows Media Player cannot play 4:4:4, so it is for masters only.: [Rendering docs](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/rendering.mdx) [V]

### Inferences: the recipe
1. **Flat lines:** a transparent layer over the finished 3D frames. Animate the entrance, then no movement at all. It never passes through the 3D blur.
2. **Words in the world:** three-text mesh glyphs, rendered with our planned 180° sub-frame averaging. This averages true positions, so it handles transparency correctly and also smooths edges. Do not use the velocity blur on them.
3. **If distance-field text is used,** troika at a larger `sdfGlyphSize`.
4. **Colour:** keep letters white or near-white. Put the orange-to-violet gradient only on large, heavy words, because thin coloured strokes suffer most in 4:2:0. Keep a 4:4:4 or ProRes 4444 master.
5. Per-pixel curve text may be slow on SwiftShader. Test one frame before committing.

### Gaps
- No published test compares SDF, MSDF, mesh and curve text under motion blur. Run our own one-second comparison.
- The GSAP licence does not name rendered video. I found no statement that forbids it. Anime.js is the MIT way out if that matters.

---

## 3. GUI motion tools for a human finisher

### Takeaway
Figma Motion is the surprise: an agent can drive it and it exports MP4. After Effects remains the professional default, Cavalry is now free for individuals, and Fable is dead.

### Cited findings

| Tool | Price | Export | Agent access | Catch |
| --- | --- | --- | --- | --- |
| [Figma Motion](https://www.figma.com/blog/introducing-figma-motion/) | Beta on [Full seats](https://www.figma.com/pricing/); Professional Full seat shown at $16/month | [MP4, WebM, GIF, SVG, Lottie. Above 1080p or 30 fps needs a paid plan](https://help.figma.com/hc/en-us/articles/41307983648407-Export-animations-from-Figma) | MCP, including [`export_video` at 5 to 60 fps](https://help.figma.com/hc/en-us/articles/42495147242903-Tools-and-example-prompts) [from a search summary] | Still beta; price may change. 24 fps export exists in MCP's range, not confirmed in the app |
| [After Effects](https://www.adobe.com/products/aftereffects/plans.html) | US$22.99/month on an annual plan; teams US$37.99 | Everything | Scripting and command-line render; third-party MCP servers [3] | No Linux; manual work |
| [Cavalry](https://cavalry.studio/) | Free for individuals "with no restrictions"; owned by Canva since [February 2026](https://www.cgchannel.com/2026/04/canva-makes-motion-graphics-and-animation-app-cavalry-free/) [3] | Lottie listed on the page; video formats not stated there | Not stated | Mac and Windows; needs a Canva account; sources [disagree](https://techent.tv/2026/04/21/canva-makes-cavalrys-pro-motion-design-software-completely-free/) on what studios pay |
| [Jitter](https://jitter.video/pricing/) | Free with watermark. [Pro $15, Max $35, Ultra $59 per editor/month, annual](https://pricingsaas.com/companies/jitter) [3] | Free 720p30; Pro 1080p60 + ProRes; **transparent export needs Max** | MCP beta since October 2026, [reported by a competitor](https://www.paraplex.ai/alternatives/jitter) [3] | Template look; transparency is expensive |
| [Rive](https://rive.app/pricing) | See section 2 | See section 2 | CLI made for coding agents | For interactive pieces |
| [Fable](https://www.fable.app/) | Closed | None | None | Its own homepage gives 2024-11-15 as the last day. Some 2026 listicles still recommend it |

### Inferences
- If a person has one evening to finish this film, polish the end card and title timing in Figma Motion or Cavalry and bring them back as transparent clips. Do not rebuild the film in a GUI.

### Gaps
- Affinity has no motion tool that I confirmed. Canva's motion features and Cavalry's full export list were not checked at source.

---

## 4. Open-source components and templates

### Takeaway
Remocn (935 parts) and snapcn are the best free product-video parts, but both need Remotion and therefore its licence. HyperFrames' own catalogue is Apache-2.0 all the way down.

### Cited findings

| Pack | What you get | Licence | Last push | Catch |
| --- | --- | --- | --- | --- |
| [HyperFrames registry](https://github.com/heygen-com/hyperframes/tree/main/registry) | About 450 blocks: kinetic type, shader transitions, captions, device mock-ups | Apache-2.0 | 2026-12-15 | Common blocks will look familiar |
| [Remocn](https://github.com/Remocn/remocn) | 935 Remotion components, Claude Code plugin, MCP | MIT, on top of Remotion's licence | 2026-12-14 | Copy-in source; needs React |
| [snapcn](https://github.com/shadcn-labs/snapcn) | Text reveals, terminals, device frames, AI chat scenes | MIT, on top of Remotion's | 2026-12-15 | Same |
| [remotion-bits](https://github.com/av/remotion-bits) | Charts, transitions, text | **No licence file found: do not use** | 2026-09-15 | All rights reserved by default |
| [gl-transitions](https://github.com/gl-transitions/gl-transitions) | Shader transitions, v3.7.0 | MIT, but some files carry their own licence in the header | 2026-12-12 | Check each file. Our film has no cuts, so only teasers need these |
| [Paper Shaders](https://github.com/paper-design/shaders) | Gradients, grain, dithering | Apache-2.0 | 2026-12-02 | Style guide bans grain and particles |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) | WebGL passes, 6.39.6 | Zlib | 2026-12-14 | WebGL path only |
| [lieflat-code-video](https://github.com/larashero3-dotcom/lieflat-code-video) | Remotion launch-film examples | Unrecognised licence, not read | 2026-11-29 | Reference only until the licence is read |

### Inferences
- Parts are for teasers and the end card. Our hook is a world nobody else has; stock kinetic blocks would make it look like every 2026 AI launch video.

---

## 5. Fonts

### Takeaway
Stay with Space Grotesk and JetBrains Mono. Both are open licensed, safe for video and safe to commit to a public repo. No change is needed.

### Cited findings
- [Space Grotesk](https://github.com/floriankarsten/space-grotesk) 2.0.0 and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) 2.304 are both under the SIL Open Font License 1.1. [P]
- The licence's FAQ allows design and commercial use with no further permission, and the result keeps its own licence. Anyone shipping the font files must include the copyright notice and licence text.: [OFL FAQ](https://openfontlicense.org/ofl-faq/) [P]
- Other strong OFL options: [Geist and Geist Mono](https://github.com/vercel/geist-font) 1.10.0, 2026-12-10, made by Vercel with basement.studio; [Inter](https://github.com/rsms/inter) 4.1. [P]
- Satoshi and Clash Display use the closed-source [ITF Free Font License](https://www.fontshare.com/fonts/satoshi). Video use is reported as fine, [handing on the font files is not](https://fontalternatives.com/fonts/satoshi/). [3] **Do not commit them to a public repo.**

### Inferences
- Geist would make an AI-agent film look like a Vercel product. Space Grotesk is common too, but it is already the brand.

---

## 6. How admired films were made

### Takeaway
The evidence does not support "one secret tool". The accounts that exist describe hand-made motion, an approved storyboard before rendering, and real product screens. After Effects, Blender and Houdini appear in credits; since mid-2026, so do Figma Motion and Remotion driven by agents. **Linear, Raycast, Stripe, Arc and Apple's fast typographic film have no public making-of that I could find.**

### Cited findings: films with a credible account

| Film | Who and tools | Documented technique | Source quality |
| --- | --- | --- | --- |
| **Vercel Ship 2025 film**, basement.studio | Blender, ZBrush, Substance Painter, Photoshop, DaVinci Resolve, After Effects; rendered in EEVEE and Cycles | Moodboard, concept art, animatic, blocking, then key poses. "Every animation in this project was done entirely by hand: pose by pose". Characters move on twos (12 poses a second) while camera and world run at 24 fps. Separate light passes and object masks for grading | [Studio post](https://basement.studio/post/behind-the-ship) [P] |
| **Google Gemini launch, 1:14 (2024)**, Ordinary Folk | Ten credited animators, five designers; one animator lists After Effects and "a very tight deadline" | Brief: "an exercise in animating text in a meaningful way". The closest match to our text problem | [Studio page](https://www.ordinaryfolk.co/project/gemini), [animator page](https://gareso.com/work/google-gemini) [P] |
| **OpenAI "The Intelligence Age", 60 s (2025)**, Builders Club with Accenture Song | 2D hand animation + procedural 3D in Houdini; edit by DOMA Works; sound by Wave Studios NY | One motif, the dot, carries the whole film. Sora only for early planning | [Motionographer](https://motionographer.com/quickie/builders-club-ltd-the-intelligence-age/), [Stash](https://www.stashmedia.tv/accenture-song-gets-to-the-point-with-chatgpt-the-intelligence-age/) [trade press] |
| **Figma Config 2025 opener**, Relay with Figma; sound by Sounds Like These | Figma for storyboards and asset prep; animation software not named | Frame rate cut from 60 to 15 fps to feel "a little more tactile and handmade, and not so smooth and slick" | [Figma](https://www.figma.com/blog/how-we-shaped-the-visual-identity-for-config-2025/) [P] |
| **Figma 3D transforms launch video (Nov 2026)**, in-house, five named people | Figma Motion, components, shaders, Figma's agent | Agent did the spacing maths and a layout plug-in; people did the taste. Started in greyscale, colour last | [Figma](https://www.figma.com/blog/how-3d-transforms-and-figmas-agent-brought-a-launch-video-to-life/) [V] |
| **Harvey Artifacts launch film (Oct 2026)**, in-house | Figma Motion through MCP, agents | Storyboard is "to a film what a PRD is to code". Music drop marked first, then every scene retimed to it. Up to 50 comments a pass; useful notes became standing rules | [Harvey](https://www.harvey.ai/blog/how-harvey-is-building-a-frontier-marketing-org) [V] |
| **Lago feature films, about 20 s (2026)**, in-house | Coding agent + Figma frames at 3x + Remotion; about 30 min unattended render | Two human approvals: storyboard, then grey-box animatic. Early notes: "slow the transitions, use the real icons, make the text bigger, stop inventing screens". One motion at a time. Feedback fell from about 12 rounds to one by film six | [Lago](https://getlago.com/blog/we-killed-our-motion-design-job) [V] |
| **Remotion Agent Skills launch video (Jan 2026)** | Claude Code + Remotion | The published prompt log is dozens of small notes ("font size needs to be a lot bigger", "the -20 to 20 degree rotation is a bit much"), not one big prompt | [Prompt log](https://gist.github.com/JonnyBurger/5b801182176f1b76447901fbeb5a84ac), [post](https://x.com/Remotion/status/2013628043105890779) [P] |
| **Anthropic "Keep Thinking", 90 s (2025)**, Mother | Director Daniel Wolfe, Love Song; music: MF DOOM "All Caps" | Live action, not motion graphics. A blog's claim of 16 mm, 35 mm and Ektachrome is **unconfirmed** | [Directors' Library](https://directorslibrary.com/2025/latest/campaigns/keep-thinking-anthropic/), [Shots](https://shots.net/news/view/anthropics-positive-thinking) [trade press] |
| **Apple TV ident (2025)**, TBWA\Media Arts Lab with Optical Arts | Real glass, filmed in camera, several lighting passes | Cut in 1, 5 and 12 s versions from the start | [MacRumors](https://www.macrumors.com/2025/11/06/new-apple-tv-intro-made-with-practical-effects/), [9to5Mac](https://9to5mac.com/2025/11/06/apple-tvs-colorful-new-intro-was-created-with-real-glass-and-practical-effects/) [press] |

**Films with no making-of**
- **Linear:** Lago describes the style as "No voiceover. No stock footage. No abstract 3D shapes. The camera moves through the real product, one action at a time." That is an outside view, not Linear's account.: [Lago](https://getlago.com/blog/we-killed-our-motion-design-job)
- **Apple "Don't blink", 107 s (2016):** the nearest precedent for our pace. [Apple's post](https://x.com/Apple/status/773604633008680964/video/1) confirms the length; no credit, tool or word count found.
- **Raycast:** a well-known [Behance film](https://www.behance.net/gallery/238405775/Introduction-Raycast?locale=en_US) appears to be a personal project. Do not credit it to Raycast.
- **Arc / The Browser Company:** had in-house video staff; an interview gives no tools or schedule.: [Every transcript](https://every.to/podcast/transcript-the-browser-company-is-building-a-brand-that-drives-viral-growth)
- **Stripe:** only a portfolio page with brand-refresh credits surfaced; it could not be opened.

**What solo makers report with coding agents** (self-reported, collected by [createmotion.io](https://createmotion.io/guides/claude-code-remotion-launch-video/) [3]): a 15 s video in 40 min for $20.62 of usage; another maker spent about 10 h finding a style, then minutes per version.

---

## 7. Text duration, muted viewing and the opening

### Takeaway
Give each line at least one second per 12 characters, fully still. The current 0.9 s floor is too short for every act line in the plan. Make the product clear by second 3 and the promise clear by second 10.

### Cited findings
- Viewers kept comprehension at 12, 16 and 20 characters a second. At 12 cps they spent about 40 to 50% of the time on the text; at 20 cps, about 45 to 60%. The authors call the old six-second rule (about 12 cps) longer than modern viewers need.: [PLOS ONE 2018, 74 people in experiment 1](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0199331) [P]. A reading of the same study gives 67% at 20 cps in experiment 1, so treat the exact share as approximate.
- In a later study, last words often went unread at 28 cps.: [Warwick repository](https://wrap.warwick.ac.uk/id/eprint/188188/1/Szarkowska_final+locked.pdf) [search summary]
- Netflix subtitles last at least 5/6 s (20 frames at 24 fps) and at most 7 s: [General requirements](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements) [P]. English reading speed is up to 20 characters a second for adult programmes, 17 for children's: [English guide](https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-USA-Timed-Text-Style-Guide) [P]
- **X:** "Add captions or text overlays for sound-off viewing." "Include your branding within the first 3 seconds". "Show movement in the first few seconds". "Keep videos under 15 seconds for higher completion rates.": [X, archived 2026-11-29](http://web.archive.org/web/20261129063958/https://business.x.com/en/advertising/creative-best-practices) [P]
- **LinkedIn:** "Almost 80%" of users watch video ads with sound off; key content in the first 10 s; opening of 3 to 5 s; on-screen text "4 to 7 words maximum".: [LinkedIn guide](https://business.linkedin.com/advertise/resources/marketing-terms/video-ads) [P, study not named]. 7 to 15 s videos had up to 300% better completion (LinkedIn data, 2025).: [LinkedIn tips](https://business.linkedin.com/marketing-solutions/success/best-practices/video-ad-tips) [P]
- **YouTube:** more than two shots in the first five seconds, tight framing on the product, brand within five seconds, spoken and visible call to action. Based on 5,000+ ads; Google says the data is correlational. The PDF dates from 2019.: [Google ABCD guide](https://services.google.com/fh/files/misc/youtube_google_abcd_reference_guide_en.pdf) [P]

All of this is **ad** guidance and subtitle research. Neither studied organic posts of a fast 3D film.

### The plan's lines at 12 characters a second

| Line | Characters | Still hold needed | Frames at 24 fps |
| --- | --- | --- | --- |
| Give it moves. | 14 | 1.17 s | 28 |
| Give it a body. / Give it a mind. / Let it outside. | 15 | 1.25 s | 30 |
| Give it a shape. / Give it a world. / Read the manual. | 16 | 1.33 s | 32 |
| Give it a wallet. | 17 | 1.42 s | 34 |
| Keep the last word. | 19 | 1.58 s | 38 |
| Give your AI a body. | 20 | 1.67 s | 40 |

Every act is 5 s or longer, so this fits easily. Rounded to the 10-frame beat: **hold 4 beats (40 frames), plus the 0.55 s entrance.** [I]

### Inferences: ten rules for this film
1. Hold each act line for 4 beats, perfectly still. Use 12 cps, not the subtitle maximum of 20, because our background moves and the viewer is on a phone.
2. One line per act, four words or so. The plan already does this and it meets LinkedIn's limit.
3. Slow the world while a line is up. The style guide's "never more than two things moving" should count the camera.
4. Start moving on frame 1. Show the three.ws name or mark before second 3, and a real product result before second 5. The first act lasts 5 s, so the cursor must stand up early in it.
5. Say the film's promise within 10 s.
6. Place the music hits first, then time the shots. The plan's 10-frames-a-beat grid already allows it.
7. Approve in two gates: storyboard, then a silent grey-box version of all 90 s. Render nothing final before the second.
8. One motif carries the film: the cursor. OpenAI's dot film is the precedent.
9. Consider animating the runner on twos (12 poses a second) with the camera at 24 fps. It reads as hand-made and hides stiff motion. It conflicts with full motion blur, so test one act.
10. Make 10 to 15 s cuts as real pieces, not trims. X and LinkedIn both report better completion at that length.

### Gaps
- No platform publishes a current muted share for organic video. The LinkedIn 80% has no named study. Widely quoted "85%" and "92%" figures are not used here.
- No study found on reading time for large titles over fast camera motion.

---

## What would change the current plan
1. **Raise the 0.9 s minimum text hold** in the style guide and render checklist to characters ÷ 12.
2. **Split out a words layer** rendered as transparent frames and composited after motion blur.
3. **Add a silent grey-box approval gate** before any plate is bought.
4. **Keep a 4:4:4 or ProRes master.**
5. **Optional:** runner on twos, tested on one act.
6. `HTMLTexture` could put live pages on the tunnel walls, but not yet: the three.js fix for current Chromium is unmerged, HyperFrames warns that WebGL canvases inside such captures come out [frozen](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/motion-blur.mdx), and many of our pages are WebGL. Keep captured page video.

## Rejected
| Tool | Reason |
| --- | --- |
| Motion Canvas, Theatre.js | No release since 2024; no push since August 2024 |
| Revideo, Diffusion Studio core | Quiet for months; nothing HyperFrames lacks |
| Manim | Wrong look; cannot host three.js |
| Editframe | Same size rule as Remotion, smaller ecosystem, counts contractors |
| Twick | Conflicting licences |
| Etro | GPL-3.0 |
| OpenMotion, html-video, GiveMotion | Younger overlaps of HyperFrames |
| vork | Built for GPUs (Vulkan, Metal); no-GPU use not checked; temporary licence |
| remotion-bits | No licence |
| Fable | Shut down in 2024 |
| Jitter | Transparent export only from about $35/month |
| Motion+ | $399 for text splitting that GSAP gives free |

## Open questions
1. Does the film's owner count as 3 people or fewer, contractors included? Only matters if Remotion or Editframe is used.
2. How long does one 1080p frame of three-text take on SwiftShader with 8 sub-frames?
3. Will Figma Motion stay on current seat prices after the beta?
4. Who made Linear's and Raycast's official films? Ask them; do not guess in the public repo.

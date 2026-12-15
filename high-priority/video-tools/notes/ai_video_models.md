# AI video and image models for the three.ws film

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

Checked 2026-12-15. No model was run; nothing here is our own test.
Evidence tags: **[P]** primary (vendor doc, live API schema, licence, repo). **[3P]** third party. **[V]** vendor claim about its own quality. **[D]** our arithmetic.

## Ranked shortlist

| # | Pick | Job in this film | Why, in one line | 1080p price | Agent access |
|---|---|---|---|---|---|
| 1 | **LTX-2.5 Layout to Render** (LTX API, or open weights) | Every travelling plate driven by our blockout | Built for exactly our input: grey playblast + one styled frame. The API returns the same frame count, fps and display size as the input | $0.20/s | REST API; ComfyUI and Python for own GPU |
| 2 | **Seedance 2.5** (Runway or fal US endpoint) | Bake-off rival; plates over 16 s | Won the one blockout comparison found; up to 30 s; blockout can be a video reference | Runway $0.68/s output + $0.34/s input | API, via Runway/fal |
| 3 | **Luma Ray 3.2 video edit** | Second structural option when a plate must not drift | Separate depth, normals and trajectory controls, plus up to 64 keyframes pinned to frame numbers | $0.432/s ($2.16 per 5 s) | API; MCP |
| 4 | **Kling 4.0** (not 4.5) | Cursor stands up (keyframes); backup plates | Vendor explicitly supports white-model and depth-map reference videos; first + 8 middle + last frames | $0.235/s, or $0.282/s with equal-length reference | API, via Runway/fal/Vercel |
| 5 | **HappyWan edit** | Restyling a finished plate; replaces the Aleph pass | First on Artificial Analysis video editing (1245, vs 1014 for Aleph 2.0) | $0.40/s; $0.20/s on fal until 2027-01-14 | API, via fal/Runway/Vercel/OpenRouter |
| 6 | **Nano Banana 3** + **GPT Image 2.6 Sunburst** | Style frames: restyle the blockout's first frame | Nano Banana 3 is cheap and has mask edits; Sunburst ranks first overall | $0.0504 (2K) / about $0.21 at max quality | API |
| 7 | **fal** as main platform | One key for nearly all of the above | Widest controllable-video list found, official MCP, CLI and skills, machine-readable price per model | Per model | API, MCP, CLI, skill |
| 8 | **Wan 2.2 VACE-Fun A14B** (Apache 2.0) | Licence-safe depth-controlled fallback | No revenue cap or territory limit; depth, pose, inpaint endpoints on fal | $0.10/s at 720p max | API, ComfyUI, diffusers |

**What this changes in the plan**
1. Add LTX Layout to Render to the bake-off as the default, not as an "alternate" in finishing.md. It needs its own LTX API key: we did not find the endpoint in fal's catalogue or Runway's model list.
2. Replace "style still + blockout as loose references" with "restyle the blockout's own first frame, then pin it". LTX and Luma both accept this.
3. Drop the optional $25 Aleph pass, or test HappyWan / Gemini Omni 1.2 edit first.
4. Keep Kling at 4.0. The new 4.5 (2026-12-14) does not support video-to-video on Runway, and its documented inputs are text and first/last frames.
5. Do not self-host MiniMax H3 or anything built on it. See licence trap below.

**Cost effect [D]:** 55 s of plates at 3 drafts (720p) + 2 finals (1080p) costs about $47 on LTX, versus $162 in the current plan for Seedance. Different basis: the plan drafts at 480p.

## Which models best follow OUR blockout camera move? (critical question)

### Takeaway
Purpose-built tools now exist for this. LTX Layout to Render is the best documented fit. No source found measures camera error numerically for any model, so a bake-off with a camera solve is still required.

### Options compared

| Tool | Control input | Max length | Output | Price | Frame match | Catch |
|---|---|---|---|---|---|---|
| **LTX Layout to Render, API** | Layout video + required look image + up to 3 timed keyframes | 385 frames, about 16 s at 24 fps | Long side 1920. ProRes in gives ProRes out | $0.15/s ≤720, $0.20/s ≤1080, $0.30/s ≤1920 short side | Keeps displayed size, fps and frame count | Over 241 frames is rendered in overlapping segments: our 12 s plates (288 frames) are affected, check for a seam |
| **LTX Layout to Render, open** | Same, ComfyUI or Python | Not stated | 1920x1088 known good; sides divisible by 64 | GPU time | Trims to 8k+1 frames (72 becomes 65), so pad the blockout | Needs 32 GB+ VRAM |
| **MiniMax H3 Max 3D to Video** (fal) | Blender/previs clip + up to 8 images | 15 s | 480p, 768p, 1080p | $0.16/s at 1080p plus reference tokens; vendor example: 5 s at 768p with own images is about $1.25 | Matches input duration | Page says "exact geometry, camera paths, and motion are not guaranteed" |
| **MiniMax H3 Max Camera Controls** (fal) | One start image + one 4x4 camera-to-world matrix per frame (Blender or OpenCV axes) | 15 s | Up to 1080p | $0.16/s at 1080p | Can run up to about 0.7 s long | Needs scale calibration; no scene geometry is passed, so objects can land elsewhere |
| **Luma Ray 3.2 edit** | Source video, depth/normals/trajectory/pose toggles, strength adhere_1 to reimagine_3, up to 64 frame-pinned keyframes | Source ≤18 s; priced as 5 s or 10 s | 360p to 1080p, HDR, EXR | $2.16 per 5 s, $4.32 per 10 s at 1080p | Not stated | Signals are derived from the source video; no field found for our own depth pass |
| **Seedance 2.5 reference** | Up to 10 videos, 30 images | 4 to 30 s | Up to 4K | Runway 1080p $0.68 + $0.34/s input | Not stated | Reference is guidance by prompt, not a locked control |
| **Kling 4.0 reference** | Up to 5 videos (30 s total), 10 images, middle keyframes | 3 to 30 s | 720p, 1080p, 4K, 10-bit HDR | $0.141 per billable second with video (input + output) | Not stated | Third-party test saw added vehicles and blur |
| **Wan 2.2 VACE-Fun depth** | Depth video | 241 frames | 720p max on fal | $0.10/s, counted at 16 fps | Option to match frames and fps | Trained at 81 frames, 16 fps; 2025 quality |
| **LTX-2.5 Union Control** | Depth, canny or pose from a video | Follows reference | Two-stage upscale | GPU time | Follows reference | Reuses the LTX-2.3 adapter |

### Cited findings
- **[P]** LTX describes the adapter as "designed for camera-accurate look development" that "keeps the camera path and object placement aligned to the layout", and also says to review alignment before downstream use: [LTX guide](https://docs.ltx.io/open-source-model/vfx-post-production/layout-to-render.md)
- **[P]** The first frame must be art-directed from the layout's own first frame; the grey frame itself gives grey output. Keep "clay", "3D" and "Unreal" out of the prompt: [LTX guide](https://docs.ltx.io/open-source-model/vfx-post-production/layout-to-render.md)
- **[P]** API limits, frame preservation, ProRes passthrough: [LTX API reference](https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-video-layout-to-render.md); prices: [LTX pricing](https://docs.ltx.io/pricing.md)
- **[P]** H3 Max 3D to Video limits, price and the "not guaranteed" caveat: [fal](https://fal.ai/models/minimax/h3-max/3d-to-video/llms.txt)
- **[P]** Per-frame camera matrices for H3 Max: [fal schema](https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=minimax/h3-max/camera-controls)
- **[P]** Luma controls, 18 s source cap: [Luma editing guide](https://docs.agents.lumalabs.ai/guides/videos/editing/); endpoint fields and dollar prices: [fal](https://fal.ai/models/luma/agent/ray/v3.2/video-to-video/llms.txt)
- **[P]** Kling: "White-model and depth-map videos are also supported, giving you more precise control over motion, camera movement, and timing": [Kling release page](https://kling.ai/dev/model-release/kling-4). Prompt form: "Reference the camera path and pacing of @Video1": [Kling user guide](https://kling.ai/quickstart/kling-4-model-user-guide)
- **[P]** Kling reference limits and price: [fal](https://fal.ai/models/kling/v4/reference-to-video/llms.txt)
- **[3P]** Only like-for-like blockout test found: Tao Prompts (video dated 2026-10-25), read through a written summary. Seedance 2.5 best; Kling 4.0 followed paths "reasonably well" but added vehicles; Wan 3.0 weakest and lost the path in loops. No scores; LTX, Luma and H3 Max were not in it: [Oakgen summary](https://oakgen.ai/youtube-summaries/kling-4-0-vs-seedance-2-5-vs-wan-3-0-full-ai-video-model-comparison-9Y784B8T4to)
- **[3P]** A site covering LTX Layout to Render says "we haven't rendered with it yet" and reports no drift data: [Reel Stack](https://thereelstack.com/lab/ltx-layout-to-render-blender-blocking)
- **[P]** Gemini Omni 1.2 reference videos are capped at 3 seconds and described only for visual likeness, so it cannot take our blockout as a camera reference. Its edit mode accepts uploads up to 15 s: [Google docs](https://aistudio.google.com/docs/omni)

### Inferences
- Order of likely camera fidelity: locked structural control (LTX, Luma, depth ControlNets) above prompt-described reference (Seedance, Kling). This is reasoning from inputs, not measurement.
- LTX follows coarse shapes, so model every object that must stay put, including blank panels.
- Suggested bake-off: the 5 s foundry shot on LTX, Seedance, Luma and Kling. Put a few high-contrast marker corners in the blockout, then solve or track the same points in each plate and record pixel error at frames 1, 60 and 120. Estimated cost at 1080p: LTX $1.00, Luma $2.16, Kling $1.41, Seedance $5.10; under $10 a round **[D]**.

### Gaps
- No independent result for LTX Layout to Render, Luma controls or H3 Max 3D to Video.

### Related finishing tool
- **LTX 2.5 Compositing** refines a rough composite while preserving timing and audio: $0.40/s at 1080p, 20 s max, at most 761 frames at 1080p: [fal](https://fal.ai/models/lightricks/ltx-2.5/compositing/llms.txt). Risk for us: it regenerates the picture, so it could alter real page text. Use only on shots without readable pages, or re-lay pages after.

## What do the leaderboards rank at the top?

### Takeaway
The top changed this month. PixVerse V7 and HappyWan lead generation; HappyWan leads editing. The top two are statistically tied. None of these boards test blockout following.

### Artificial Analysis (human preference votes; live pages read 2026-12-15)

| Text to video v2.1 | Elo | $/min | Image to video v2.1 | Elo | Video editing v1.2 | Elo | $/min |
|---|---|---|---|---|---|---|---|
| 1 PixVerse V7 | 1209 ±13 | 8.45 | 1 HappyWan | 1186 ±16 | 1 HappyWan | 1245 ±14 | 24.00 |
| 2 HappyWan | 1197 ±14 | 12.00 | 2 PixVerse V7 | 1186 ±13 | 2 Wan 3.0 | 1217 ±9 | 12.00 |
| 3 Agnes Video 3.0 Preview | 1174 ±12 | 4.80 | 3 Seedance 2.5 | 1158 ±12 | 3 Bach 1.0 Pro | 1210 ±10 | 14.40 |
| 4 Utopai X (no API) | 1171 ±11 | n/a | 4 MAGI-2 | 1156 ±12 | 4 Gemini Omni Flash 1.2 | 1178 ±10 | 6.26 |
| 5 Wan 3.0 | 1169 ±11 | 12.00 | 5 Bach 1.0 Pro | 1151 ±13 | 5 FLUX 3.1 Quality | 1169 ±13 | 13.80 |
| 6 MiniMax H3 768p | 1161 ±11 | 4.80 | 6 Utopai X | 1149 ±12 | 6 Seedance 2.5 | 1168 ±9 | 40.82 |
| 8 Seedance 2.5 | 1151 ±11 | 34.12 | 9 Kling 4.0 | 1137 ±14 | 9 MiniMax H3 768p | 1152 ±9 | 9.60 |
| 12 Gemini Omni Flash 1.2 | 1148 ±11 | 6.26 | 10 MiniMax H3 768p | 1133 ±12 | 14 Runway Aleph 2.0 | 1014 ±8 | 16.80 |
| 14 Kling 4.0 | 1143 ±13 | 12.60 | 19 Wan 3.0 | 1107 ±12 | 15 Kling 3.0 Omni Pro | 1000 (anchor) | 10.91 |

Sources **[P]**: [text to video](https://artificialanalysis.ai/video/leaderboard/text-to-video), [image to video](https://artificialanalysis.ai/video/leaderboard/image-to-video), [editing](https://artificialanalysis.ai/video/leaderboard/video-editing). LTX-2.5 is not in the rows we read (top 30 text to video, top 20 image to video, all 15 editing). Kling 4.0 has no editing entry.

### Arena (LMArena)
- Image to video, page dated 2026-12-01: 1 Gemini Omni 1.2 Flash (1510), 2 Kling 4.0, 3 MiniMax H3, 4 Seedance 2.5 720p, 5 Gemini Omni 1.1: [Arena](https://arena.ai/leaderboard/video/image-to-video). Read through a search excerpt; the page refused direct access (403).
- Video edit, latest found is 2026-08-26, so stale: Wan 3.0 1414 ±26, Seedance 2.5 1410 ±26, MiniMax H3 1392 ±19, Gemini Omni Flash 1367 ±15: [Arena](https://arena.ai/leaderboard/video-edit?rankBy=labs) (same access limit)

### VBench
- Not useful for this choice. The newest VBench-2.0 copy found lists Veo 3 at 66.7% and Vidu Q1 at 62.7%, with none of today's models **[3P]**: [aiadoption.org](https://aiadoption.org/data/vbench-2-video-generation-leaderboard/). Repo: Apache 2.0, last push 2026-08-21, last release 2024-09-03 **[P]**: [VBench](https://github.com/Vchitect/VBench)

### Note on the conflict
Arena puts Gemini Omni 1.2 first for image to video. It is not in the Artificial Analysis image-to-video top 20, and ranks 12th there for text to video. Treat "best overall" as unsettled.

## Paid models in detail

### Takeaway
HappyWan, PixVerse V7, MAGI-2 and Gemini Omni 1.2 now match or beat Seedance 2.5 on preference votes at a fraction of its price. Seedance earns its cost only if it wins our blockout test.

| Model | Length | Resolution | Video input | Keyframes | Image refs | Price | Platform |
|---|---|---|---|---|---|---|---|
| **HappyWan** (Alibaba, 2026-12) | 2 to 45 s | 480p to 1080p | Reference (10 clips, 45 s total), edit, extend | First, last | 50 | $0.05 / 0.10 / 0.20 per s, input video billed too. fal 50% off to 2027-01-14 | fal, Runway, Vercel, OpenRouter |
| **PixVerse V7** (2026-12-14 on fal) | 3 to 60 s | 480p to 2K | Reference (30 s total) | Start image | Yes | With video refs $0.0355 / 0.071 / 0.142 / 0.266 per s, input billed | fal |
| **Seedance 2.5** | 4 to 30 s | 480p to 4K | Reference, edit, extend | First, last | 30 | Runway $0.20 / 0.30 / 0.68 / 1.10 per s + input at about half; fal US about $0.22 / 0.47 / 1.16 / 1.84 without video | Runway, fal US |
| **Kling 4.0** | 3 to 30 s | 720p, 1080p, 4K, HDR | Reference, edit | First, 8 middle, last | 10 | $0.157 / 0.235 / 0.549 per s; $0.094 / 0.141 / 0.329 per billable s with video | fal, Runway, Vercel |
| **Kling 4.5** (2026-12-14) | 3 to 45 s | 480p draft, 1080p | **No** video to video on Runway | First, last | n/a | $0.246/s; draft $0.066/s | Runway, fal |
| **Gemini Omni 1.2 Flash** | 3 to 15 s; extend to 30 s | 360p, 720p; 1080p and 4K are upscaled | Edit ≤15 s; reference ≤3 s | First, last (≤10 s) | 6 | Google $0.023 / 0.07 / 0.104 / 0.209 per s | Google, Runway, fal, OpenRouter |
| **MAGI-2** (Sand.ai) | 4 to 30 s | 1080p | Reference (5 clips, 30 s) | First, last | 10 | $0.10/s, references free | fal |
| **MiniMax H3 / H3 Max** | 4 to 15 s | 768p base; 1080p and 2K tiers | Reference, 3D to video, relight, reframe | First, middle, last (H3 Max) | 9 | H3 Max $0.05 / 0.08 / 0.16 per s | fal, Runway, Vercel, OpenRouter |
| **Runway Aleph 2.0** | Input ≤30 s | Includes 4K; ProRes, PNG sequence | Edit only | 5 timed guide images | via keyframes | $0.28/s, $0.56 minimum | Runway, OpenRouter |
| **Luma Ray 3.2** | 5 or 10 s | 360p to 1080p, HDR, EXR | Edit with depth/normals/trajectory | 64 pinned | keyframes | $0.432/s at 1080p edit | Luma, fal |
| **FLUX 3.1 Video** | 5 to 20 s | 720p to 4K | Reference | FLUX 3 has keyframes by frame index | 8 | From $0.06/s (Fast 720p, Vercel) | fal, Vercel, OpenRouter |
| **xAI Grok Imagine 1.5** | 1 to 15 s | 480p to 1080p | Edit/extend on the older endpoint | Start image | Yes | $0.08 / 0.14 / 0.25 per s (OpenRouter) | fal, Runway, Vercel |
| **Google Veo 3.1** | 4 to 8 s | 720p to 4K | n/a | n/a | n/a | $0.20/s silent, $0.40/s with audio | Runway, Vercel, OpenRouter |
| **LTX-2.5 Pro** | not checked | 720p to 4K | Through the task endpoints above | n/a | n/a | $0.12 / 0.17 / 0.25 / 0.39 per s | LTX, fal |

Sources **[P]**: [Runway prices](https://docs.dev.runwayml.com/guides/pricing.md), [Runway models](https://docs.dev.runwayml.com/guides/models.md), [Runway API reference](https://docs.dev.runwayml.com/api.md), [Google prices](https://ai.google.dev/gemini-api/docs/pricing.md.txt), [Google Omni docs](https://aistudio.google.com/docs/omni), [LTX prices](https://docs.ltx.io/pricing.md), [OpenRouter video models](https://openrouter.ai/api/v1/videos/models), [Vercel model list](https://ai-gateway.vercel.sh/v1/models), and fal pages for [HappyWan](https://fal.ai/models/alibaba/happy-wan/reference-to-video/llms.txt), [PixVerse V7](https://fal.ai/models/pixverse/v7/reference-to-video/llms.txt), [Seedance 2.5 US](https://fal.ai/models/bytedance/seedance-2.5/us/reference-to-video/llms.txt), [MAGI-2](https://fal.ai/models/sand-ai/magi-2/reference-to-video/llms.txt), [H3 Max](https://fal.ai/models/minimax/h3-max/reference-to-video/llms.txt).

**Frame rate:** not confirmed for most paid models. MiniMax H3 is 24 fps **[P]** ([model card](https://huggingface.co/MiniMaxAI/MiniMax-H3)). LTX Layout to Render follows the input. Check every returned file with ffprobe.

### Commercial terms, watermark, indemnity

| Vendor / route | Finding |
|---|---|
| **Runway** | Does not claim ownership of outputs and "does not restrict your commercial use", subject to its agreement. Inputs and outputs may be used to train its models **[P]**: [terms](https://runwayml.com/terms-of-use). User indemnifies Runway **[3P]**: [Archibal](https://archibal.ai/models/bytedance/seedance-2-5/via-runway) |
| **fal** | Gives no warranty that output is non-infringing; the customer indemnifies fal **[P]**: [terms](https://fal.ai/legal/terms-of-service) |
| **Seedance 2.5** | ByteDance's own platform terms state "The BytePlus Model Services are not available in the United States" **[P]**: [BytePlus terms](https://docs.byteplus.com/en/docs/legal/docs-service-specific-terms). fal sells a separate "US-hosted" endpoint **[P]**: [fal](https://fal.ai/models/bytedance/seedance-2.5/us/reference-to-video/llms.txt). Whether Runway's route covers US users is unconfirmed **[3P]**: [Archibal](https://archibal.ai/models/bytedance/seedance-2-5/via-runway) |
| **Gemini Omni** | Invisible SynthID on all video. Editing uploaded video is unavailable in the EEA, Switzerland and the UK **[P]**: [Google](https://aistudio.google.com/docs/omni) |
| **LTX API** | Invisible PixelSeal watermark in every frame; detector is open source **[P]**: [LTX](https://docs.ltx.io/api-documentation/transparency/eu-ai-act.md) |
| **Adobe Firefly** | Best known for indemnity. A blog says cover was extended to more partner models on 2026-12-02; Adobe's page was not seen **[3P]**: [Feisworld](https://www.feisworld.com/blog/adobe-firefly-partner-models-commercial-use) |

No route on the shortlist was found to give us copyright indemnity at self-serve level.

## Open-weight models

### Takeaway
LTX-2.5 is the one to use: current, controllable and free for commercial use under $10M revenue. MiniMax H3 is the strongest open release on the boards, but its licence rules it out for a worldwide film.

### The H3 licence trap (most surprising finding)
- **[P]** The MiniMax H3 licence excludes "the European Union, the United Kingdom, the Republic of Korea and the United States of America". Section V.4 bars using or **displaying** "the MiniMax H3 Works or any of their Outputs or results outside the Applicable Territory": [LICENSE](https://huggingface.co/MiniMaxAI/MiniMax-H3/raw/main/LICENSE)
- It also requires showing "MiniMax H3" on the interface of commercial products that use it, and written authorization above $20M yearly revenue **[P]** (same file).
- It is inherited by the [H3 depth ControlNet](https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0), [Pika H3 Flex](https://huggingface.co/Pika-Labs/Pika-H3-Flex) and [WorldRender](https://huggingface.co/TencentARC/WorldRender) **[P]**.
- This is the open-weight licence. Hosted H3 endpoints are sold under the host's terms, and fal labels its H3 Max endpoints commercial. We did not find a statement on how the two fit together: ask fal before using H3 Max output in a public film.

| Model | Licence and limits | GPU need | Control | Verdict |
|---|---|---|---|---|
| **LTX-2.5** 22B (2026-08-11) | LTX-2.x Community License, amended 2026-11-11. Free under $10M yearly revenue counted across affiliates. Lightricks claims no rights in outputs. Must disclose content is machine generated and keep watermark features. No competing products | 32 GB+ minimum; A100 80 GB or H100 recommended | Layout to Render, depth/canny/pose, motion tracks, in/outpaint, alpha, HDR | **Use** |
| **Wan 2.2** + VACE-Fun A14B | Apache 2.0 | 80 GB for A14B, 24 GB for the 5B model | Depth, canny, pose, MLSD, trajectory; separate camera-control model | **Fallback.** Wan 2.5 to 3.0 were never opened **[3P]** |
| **MAGI-2 Preview** (2026-08) | Apache 2.0 | 8 Hopper GPUs | Text and start image only, fixed 10 s | Too heavy; the $0.10/s API is the sensible route |
| **HunyuanVideo 1.5** | Tencent licence, void in EU, UK, South Korea; 100M monthly user cap | 14 GB with offload | Limited | Reject: territory limits, superseded |
| **MiniMax H3** (2026-08-02) | See above | Transformer about 62 GB + encoder about 62 GB; offload needed on one 80 GB card | 8-way ControlNet, inpaint | Reject for self-hosting |
| **Invoker-Render / Code World Model 2.0** | Apache 2.0 and CC BY-NC 4.0 (non-commercial) | 8 GPUs by default | 3D proxies, the closest research match to our idea | Reject: non-commercial; watch it |

Sources **[P]**: [LTX licence](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x), [LTX licence summary](https://ltx.io/model/license), [LTX requirements](https://docs.ltx.io/open-source-model/getting-started/system-requirements.md), [Wan 2.2](https://github.com/Wan-Video/Wan2.2), [VACE-Fun](https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B), [MAGI-2 Preview](https://huggingface.co/sand-ai/MAGI-2-preview), [Hunyuan licence](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5/blob/master/LICENSE), [H3 ControlNet card](https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0), [Invoker-Render](https://huggingface.co/inclusionAI/invoker-render-1.0). Wan closed-version note **[3P]**: [QuantaCloud](https://quantacloud.net/guides/open-source-video-generation-models).

### Repos (gh api, 2026-12-15)

| Repo | Stars | Last push | Latest release | Licence |
|---|---|---|---|---|
| Lightricks/LTX-2 | 10,661 | 2026-11-24 | v1.6.3, 2026-11-24 | Apache-2.0 code; weights separate |
| Lightricks/ComfyUI-LTXVideo | 4,328 | 2026-11-12 | v1.1.1, 2026-11-12 | NOASSERTION, not read |
| aigc-apps/VideoX-Fun | 2,365 | 2026-12-11 | none | Apache-2.0 |
| Wan-Video/Wan2.2 | 19,986 | 2026-09-21 | none | Apache-2.0 |
| MiniMax-AI/MiniMax-H3 | 12,720 | 2026-10-28 | none | Community licence |
| Comfy-Org/ComfyUI | 151,429 | 2026-12-15 | v0.49.0, 2026-12-15 | GPL-3.0 (tool, not output) |
| huggingface/diffusers | 35,107 | 2026-12-15 | v0.43.0, 2026-11-12 | Apache-2.0 |

None is archived.

### Cloud GPU cost
- fal Serverless list prices: RTX PRO 6000 96 GB $4.00/h, H100 $4.50/h, billed per second **[P]**: [fal pricing](https://fal.ai/pricing.md)
- RunPod Secure Cloud: RTX 5090 32 GB $1.39/h, RTX PRO 6000 $2.69/h, H100 SXM $4.39/h **[3P excerpt of RunPod's guide]**: [RunPod](https://www.runpod.io/articles/guides/ai-server-cost)
- One user reports about 100 s on an RTX 3090 for 5 s of 720p Layout to Render **[3P, single report]**: [AGI Hunt](https://agihunt.info/en/p/1a23249d2f094f6c35f592d2bef)
- **[D]** At that speed a 5 s 720p clip is about $0.04 of RTX 5090 time, versus $0.75 on the LTX API. Setup and idle time would erase most of the saving on 55 s of plates. Use the API first; self-host only for dozens of takes.

## Image models: style frames and text

### Takeaway
Use Nano Banana 3 to restyle blockout frames, and GPT Image 2.6 Sunburst for hero frames. Real on-screen words should still come from code.

| Model | Artificial Analysis Elo | Price | Notes |
|---|---|---|---|
| GPT Image 2.6 Sunburst (max) | 1264 ±13, rank 1 | $210.72 per 1,000 at max; from $0.02 each on Runway | Up to 4K, transparent background |
| GPT Image 2.6 Flare (max) | 1228 ±11, rank 2 | $210.72 per 1,000 at max | Same API rates as Sunburst |
| **Nano Banana 3** (2026-12) | 1212 ±13, rank 5 | $0.0336 1K, $0.0504 2K, $0.113 4K, $0.34 8K | Mask edit, up to 14 references, layers, editable SVG |
| MAI-Image-2.7 | 1206 ±12, rank 6 | $34.82 per 1,000 | Not needed |
| FLUX 3.1 Image Fast | 1186 ±12, rank 8 | $15 per 1,000 | Cheap drafts |
| Seedream 5.5 | 1133 ±12, rank 17 | $20 per 1,000 | |

- Sources **[P]**: [Artificial Analysis](https://artificialanalysis.ai/image/leaderboard/text-to-image), [Google prices](https://ai.google.dev/gemini-api/docs/pricing.md.txt), [OpenAI prices](https://developers.openai.com/api/docs/pricing.md), [Runway models](https://docs.dev.runwayml.com/guides/models.md)
- Text accuracy: on Arena's text-rendering category (2026-12-08 snapshot) Sunburst Medium is 2nd at 1446 and Nano Banana 3 is 7th at 1379 **[3P]**: [BeatAPI](https://beatapi.io/blog/nano-banana-3-vs-gpt-image-2-6). The first-placed model was not named, and Arena itself was not readable.
- Ideogram is no longer a clear pick: 4.0 Quality sits 45th overall at 1024 on Artificial Analysis (search excerpt): [Artificial Analysis](https://artificialanalysis.ai/image/leaderboard/text-to-image)
- **Inference:** for our pipeline, keeping the blockout's geometry during restyle matters more than rank. Test this first; Nano Banana 3 masks help protect panel areas.

## Platforms: one key, markup, MCP and CLI

### Takeaway
fal for breadth and structural tools, plus a direct LTX key for Layout to Render. Runway stays a good second: cheapest listed Seedance at 1080p and 4K, and ProRes output from Aleph.

| Platform | Choice | Price check | Agent access | Catch |
|---|---|---|---|---|
| **fal** | Its API returned 520 active video endpoints (202 video-to-video, 200 image-to-video, 118 text-to-video) | Kling 4.0 at Kling's list price. Omni 1.2 1080p $0.1229/s vs Google $0.104 (+18%) **[D]** | Official MCP at mcp.fal.ai (OAuth), [genmedia CLI](https://github.com/fal-ai-community/genmedia-cli), [skills](https://github.com/fal-ai-community/skills), `llms.txt` per model | No LTX Layout to Render endpoint found |
| **Runway Dev** | About 35 video models | Kling 4.0 at list price; Omni 1.2 1080p $0.10; HappyWan $0.20, no promo | SDKs, [MCP](https://docs.dev.runwayml.com/guides/mcp.md), [plugin and skills](https://docs.dev.runwayml.com/guides/plugin.md) | The Dev plugin "does not generate media"; a separate MCP at mcp.runwayml.com does. No PixVerse, MAGI-2, LTX or Luma video found in its price list |
| **LTX API** | LTX only | Source price | REST; docs MCP | One vendor |
| **OpenRouter** | 33 video models | HappyWan, Omni and Aleph at vendor price | API | No Kling 4, PixVerse V7 or LTX listed |
| **Vercel AI Gateway** | 42 video models | Kling 4.0 and HappyWan at vendor price | AI SDK | No Omni, Luma or LTX listed |
| **Replicate** | Not counted | Seedance 2.5 720p $0.2312/s **[3P]** | Official [MCP](https://replicate.com/docs/reference/mcp); CLI last pushed 2024-09 | CLI looks neglected |
| **WaveSpeedAI** | 1,000+ models of all types **[3P]** | Kling 4.0 at list; Seedance 720p $0.36 | [MCP](https://wavespeed.ai/docs/mcp.md), [CLI](https://wavespeed.ai/docs/wavespeed-cli.md) | Dearer on Seedance than Runway ($0.30) |
| **Higgsfield** | 38 priced video models **[3P]** | Seedance 2.5 $0.6518/s at 1080p **[3P]** | MCP, CLI, API | Figures come from a site with referral links |

Sources: fal [model API](https://api.fal.ai/v1/models?category=video-to-video&limit=100&status=active) and [llms.txt](https://fal.ai/llms.txt); [Runway prices](https://docs.dev.runwayml.com/guides/pricing.md); [OpenRouter](https://openrouter.ai/api/v1/videos/models); [Vercel](https://ai-gateway.vercel.sh/v1/models); [WaveSpeed comparison](https://wavespeed.ai/blog/ai-comparisons/seedance-2-5-vs-wan-3-0-vs-kling-4-0/); [Seedance provider comparison](https://www.aifreeapi.com/en/posts/cheapest-stable-seedance-api); [Aliteq on Higgsfield](https://aliteq.com/higgsfield-api-vs-subscription).

All hosted options run from our Linux machine with no GPU.

## Rejected, with reasons

| Tool | Reason |
|---|---|
| **Kling 4.5 for plates** | No video to video on Runway; start/end frames only. Fine for a shot with no blockout |
| **Wan 3.0 for plates** | Weakest in the one blockout test found; HappyWan is its successor |
| **Runway Aleph 2.0** | 14th of 15 in editing at $0.28/s. Keep only if ProRes or PNG output from an editor is needed |
| **Gemini Omni 1.2 for blockout plates** | Reference clips capped at 3 s. Still good for standalone live-action shots and cheap edits |
| **Self-hosted MiniMax H3 and derivatives** | Licence excludes US, EU, UK and Korea, including display of outputs |
| **Midjourney video** | No official API as of 2026-11-15; 720p maximum, 21 s **[3P]**: [Krea](https://www.krea.ai/blog/is-midjourney-free-pricing-video-and-free-alternatives-in-2026), [NHIMG](https://nhimg.org/midjourney-explained) |
| **Adobe Firefly video** | Reported as 5 s clips at 1080p and quote-only API **[3P]**: [Feisworld](https://www.feisworld.com/blog/adobe-firefly-partner-models-commercial-use) and reviews. Reconsider only if indemnity becomes a requirement |
| **Utopai X** | High rank, no API |
| **Pika H3 Flex** | H3 derivative; mid-table; inherits the licence problem if self-hosted |
| **VAST Eden Live** | Real-time restyle at $0.01/s but 832x480 at 16 fps. Useful only as an instant look preview **[P]**: [fal](https://fal.ai/models/vast/eden-live-14b-video/llms.txt) |
| **Veo 3.1** | 8 s maximum; superseded by Omni in quality rankings |
| **OpenAI Sora** | Closed in 2026, per the existing plan; not rechecked |

## Open questions

1. **Camera error is unmeasured everywhere.** Only our bake-off can settle it.
2. Does LTX show a seam past 241 frames? If so, split 12 s plates, or run the open version.
3. Can fal confirm in writing that H3 Max output may be shown worldwide?
4. Is the project owner contracting from the US? If yes, prefer fal's US Seedance endpoint and ask Runway about its route.
5. LTX's licence requires clear disclosure that generated content is machine generated. Plan an on-page or end-card note. Whether the hosted API's terms say the same was not checked.
6. Output fps for Seedance, Kling, HappyWan, PixVerse and Luma was not found in the documents read.
7. Bach 1.0 Pro, Agnes 3.0 and Hyperflow H3 rank well, but their access, terms and video controls were not researched.
8. Arena's live December scores could not be read directly.

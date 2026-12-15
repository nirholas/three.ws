# The best tools for making a film of three.ws

We looked at more than 200 GitHub repos, plus the leading paid models and apps, to decide how to make [Run of Site](../run-of-site/README.md), a film that runs through every page of three.ws. This page has what we would use, what we would skip, and why.

The film needs four things at once: AI-generated scenery, real recordings of a live 3D website, sharp text, and room for 1,189 pages. Most of the work is done by a coding agent, so a tool it can drive ranks above one that only has buttons.

Checked 2026-12-15. This field changes weekly, so recheck prices and licences before you rely on them.

## The short answer

| Job | Our pick | Best free or open option | Best paid option |
| --- | --- | --- | --- |
| 3D world and final render | [three.js](https://github.com/mrdoob/three.js) r187 on a rented GPU | three.js; [Blender](https://www.blender.org) for hero shots | Unreal Engine, if you build the scene there from the start |
| AI scenery that stays still | [World Labs Atlas](https://docs.atlas.worldlabs.ai/llms.txt) | None we would use: licences are too limiting | Atlas |
| AI scenery that moves | [LTX-2.5 Layout to Render](https://docs.ltx.io/open-source-model/vfx-post-production/layout-to-render.md) | LTX-2.5 weights, free under $10M revenue | [Seedance 2.5](https://docs.dev.runwayml.com/guides/models.md), then [Luma Ray 3.2](https://docs.agents.lumalabs.ai/guides/videos/editing/) |
| A shape that transforms (the cursor standing up) | [Kling 4.0](https://kling.ai/dev/model-release/kling-4) | [Wan 2.2 VACE-Fun](https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B) | Kling 4.0 |
| Style frames | [Nano Banana 3](https://ai.google.dev/gemini-api/docs/pricing) | Not compared | GPT Image 2.6 Sunburst |
| Recording our pages, unattended | [Playwright](https://playwright.dev), one frame at a time | Playwright with [timeweb](https://github.com/tungs/timeweb) | The same scripts on a rented GPU |
| Recording by hand | [OpenScreen](https://github.com/getopenscreen/openscreen) | OpenScreen | [Screen Studio](https://screen.studio), Mac only |
| Text and end card | [HyperFrames](https://github.com/heygen-com/hyperframes) with [GSAP](https://gsap.com) | HyperFrames with [Anime.js](https://github.com/juliangarnier/anime) | [Figma Motion](https://www.figma.com/blog/introducing-figma-motion/) or After Effects |
| Words inside the 3D world | [three-text](https://github.com/countertype/three-text) | [troika-three-text](https://github.com/protectwise/troika), the safer choice | Not needed |
| Music | Our own code-made score | [Csound](https://github.com/csound/csound) or [Tone.js](https://github.com/Tonejs/Tone.js) | [Epidemic Sound](https://developers.epidemicsound.com/docs/mcp/), or a composer |
| Sound effects | [Stable Audio 3 Small-SFX](https://github.com/Stability-AI/stable-audio-3) | The same, free under $1M revenue | [ElevenLabs SFX](https://elevenlabs.io/docs/overview/capabilities/sound-effects) |
| Upscaling AI scenery | [SeedVR2](https://huggingface.co/ByteDance-Seed/SeedVR2-7B) | SeedVR2 | Topaz |
| Assembly and export | [FFmpeg](https://ffmpeg.org) | FFmpeg | [DaVinci Resolve Studio](https://www.blackmagicdesign.com/products/davinciresolve/studio), $295 once |
| Review | People, in [Frame.io](https://developer.frame.io/platform/mcp/docs/guide) | [FreeFrame](https://github.com/Techiebutler/freeframe) | Frame.io, which has a free tier |

## Five things we did not expect

### 1. Some "video skills" are malware

The skills directory skills.sh lists fake agent skills that copy the names of real ones, including Remotion's official skills. We read the files without running them. In `remotion-motion-pro[.]surge[.]sh`, opening the skill starts a hidden program that sends your computer's name and username to a remote server. On Windows it also installs and starts an .exe.

- All seven sites we sampled on the same host serve the same loader file. Their names imitate AI video, Playwright, three.js and other popular tools.
- SHA-256 of the loader: `8095554f063465340029aca8d85b1acaa8688ff66ddfa38a3a8877df0d2c1498`
- Someone else reported [a related site](https://github.com/vercel-labs/skills/issues/3088) on 2026-12-13. The report was still open when we checked.
- Install counts prove nothing. One copycat repo shows 1.16 million installs and has 43 stars.

**Stay safe:** install skills only from a GitHub repo you can name, at a fixed commit, after reading the files. Stop if a `SKILL.md` has a line starting with `!` that runs a script you have not read, or if it ships its own `node_modules`.

### 2. AI scenery can now use our exact camera

Our plan was to ask a video model to follow our camera, then repair the drift. Two newer tools avoid most of that:

- **Atlas** takes three.js-style cameras as input and returns one image for each. Reported price: $0.008 a frame, so about $17 for all 2,160 frames. It makes static scenes only, at 720p, and its own docs warn about open spaces and sky.
- **LTX Layout to Render** takes a plain grey version of the shot plus one styled frame. It returns the same frame count, speed and size, for $0.20 a second at 1080p.

We found no published measurement of how closely either one follows a camera. That is the first thing to test.

### 3. "Open" models can forbid showing your film

Read the licence of the model weights, not only the code.

| Model | The catch |
| --- | --- |
| MiniMax H3, and models built on it | The open-weight licence [excludes the US, EU, UK and South Korea](https://huggingface.co/MiniMaxAI/MiniMax-H3/raw/main/LICENSE), and bars displaying outputs there |
| HY-World 2.0 | [Does not apply in the EU, UK or South Korea](https://github.com/Tencent-Hunyuan/HY-World-2.0/blob/main/License.txt) |
| Lyra 2.0, VGGT-Omega, MMAudio, F5-TTS | Non-commercial weights |
| ElevenLabs Music | Plans up to Pro are [for individuals only](https://elevenlabs.io/music-terms), and every plan below Enterprise excludes "film" without defining it |

### 4. Real-time recording fails on our 3D pages without a GPU

We tested this on our own live site. Results are [below](#what-we-tested-ourselves).

### 5. Skills add a style, not basic ability

In [one outside test](https://github.com/zhuyansen/awesome-claude-video-skills), Claude Code made the same 15-second promo with 16 different video skills, and once with none. Every version passed the same four basic checks, including the one with no skill. It was one run each, so treat it as a hint. We would add a skill for its look or its review process.

## What we tested ourselves

We recorded live three.ws pages at 1920x1080 on a 4-core Linux server with no GPU. First in real time, then by freezing the page's clock and drawing one frame at a time.

| Page | Real time, 6 seconds | One frame at a time | Time per frame |
| --- | --- | --- | --- |
| [/globe](https://three.ws/globe), first run | 2 distinct frames | 24 of 24 distinct | 5.7 s |
| [/globe](https://three.ws/globe), second run | 7 distinct frames | 3 of 3 distinct | 3.4 s |
| [/forge](https://three.ws/forge) | 5 distinct frames | 24 of 24 distinct | 4.8 s |
| [/city](https://three.ws/city) | Still loading after 20 s | Not a valid test | |
| [/galaxy](https://three.ws/galaxy) | Did not open within 2 minutes | Not tested | |

Smooth film footage needs 144 distinct frames in 6 seconds. The server was busy with other work, so the times are slower than a quiet machine would give.

What this means for the film:

- **Stepping works.** We checked the first and last frames by eye, and the globe turns correctly.
- **The heaviest pages need a GPU.** An RTX A5000 rents for [$0.27 an hour](https://www.runpod.io/pricing).
- **Only the 70 full shots need moving footage,** about 3,500 frames with spare at each end. At the speeds above that is 3 to 5 hours without a GPU. The other 1,119 pages are still images.
- **Clean the page first.** The cookie banner, helper character and language menu were in every usable shot.

Run it yourself from the repo root: `node high-priority/video-tools/capture-test.mjs /globe 24`. The script is [capture-test.mjs](capture-test.mjs).

## The skills and repos worth opening

| Repo | Licence | Why |
| --- | --- | --- |
| [hyperframes](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Best maintained. Text, captions, end cards and a strong review checklist. Turn telemetry off with `DO_NOT_TRACK=1` |
| [motion-video-kit](https://github.com/echris6/motion-video-kit) | MIT | A separate critic reviews the film, so the maker never grades its own work |
| [product-launch-motion](https://github.com/AbubakrChan/product-launch-motion) | MIT | One shape that never cuts, built much like our own renderer |
| [onetake](https://github.com/feitangyuan/onetake) | Non-commercial | The closest idea to ours: one unbroken take with an automatic continuity check. Learn from it, but do not copy the code |
| [visual-skills](https://github.com/smixs/visual-skills) | CC-BY-4.0 | Thorough prompt writing for Seedance and Kling |
| [worldlabsai/skills](https://github.com/worldlabsai/skills) | Apache-2.0 | Official skills for Atlas flythroughs and 3D scenes |
| [remocn](https://github.com/Remocn/remocn) | MIT | 935 ready-made video parts. Needs Remotion, which is paid for companies of more than 3 people |
| [fal MCP](https://fal.ai/docs/model-apis/mcp) | Official service | Most of the video models here on one account, with prices shown before you run anything |

We read the main files of the first five. We ran none of them, and this is not a full security audit.

## What we would change in our plan

1. **Test Atlas and LTX before paying for Seedance.** Same 5-second shot, with marker points in the scene so camera drift can be measured.
2. **Show a silent grey version of all 90 seconds before buying any AI footage.** One team [reports](https://getlago.com/blog/we-killed-our-motion-design-job) that adding this step and a storyboard check took feedback from about 12 rounds to one.
3. **Hold each line of text for 40 frames, fully still.** Our 0.9-second minimum is too short. We suggest one second for every 12 characters, which is our own judgement for small screens and a moving background. Netflix allows up to [20 characters a second](https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-USA-Timed-Text-Style-Guide) for adult subtitles.
4. **Add flat text after motion blur,** as its own layer, so it stays sharp.
5. **Capture pages one frame at a time,** and reject any clip with repeated frames.
6. **Replace the flash checker.** The licence for [PEAT](https://trace.umd.edu/peat/) bars checking commercially produced film. Use [seizurecheck](https://github.com/martinfrancois/seizurecheck) while working, then buy one [HardingTest](https://hardingtest.com/) certificate, from £30.
7. **Keep the vertical cut under 60 seconds if it uses outside music.** YouTube [blocks longer Shorts worldwide](https://support.google.com/youtube/answer/15424877) when they carry a copyright claim.

### Likely cost

| Item | Basis | Estimate |
| --- | --- | --- |
| Moving scenery, LTX | 74 s of film, 3 drafts at 720p and 2 finals at 1080p | $63 |
| Cursor standing up, Kling | 5 s, same number of takes | $5 |
| Live-action rooms, Gemini Omni | 25 s, from the current plan | $12 |
| Two test rounds | Four models, one 5 s shot | $20 |
| Style frames | 60 at 2K | $3 |
| Rented GPU | Three full renders at about $5 | $15 |
| Upscaling | All 90 s | $5 |
| **Total** | | **about $125** |

The current plan estimates $225. If Atlas passes the test, the scenery line shrinks further. Optional extras are a flash certificate (from £30), one month of Epidemic Sound (about $40) and Resolve Studio ($295).

## What we would skip

| Tool | Why |
| --- | --- |
| World Labs Marble | [Shuts down on 2027-01-08](https://docs.worldlabs.ai/discontinuation) |
| Suno and Udio | Label lawsuits against Suno are undecided and users carry the legal risk. Udio downloads are reported as disabled |
| Runway Aleph 2.0 | 14th of 15 in [Artificial Analysis's video editing ranking](https://artificialanalysis.ai/video/leaderboard/video-editing) |
| The original OpenScreen repo | Archived. Development moved to [getopenscreen/openscreen](https://github.com/getopenscreen/openscreen) |
| Services that turn a URL into a demo video | None documents GPU rendering, so heavy 3D pages are a gamble |
| Motion Canvas and Theatre.js | No release or update in about two years |
| Fable | Closed in 2024, though some 2026 lists still recommend it |

## What we do not know yet

- How well any AI model holds our camera.
- How long one finished frame of our scene takes to render on a rented GPU.
- Whether our code-made music is good enough. Someone has to listen to it next to a professional track.
- Whether AI video critics can be trusted. The best model in a [June 2026 test of brief events](https://arxiv.org/abs/2606.02522) scored 39.6%, so we use them as a checklist and let people judge.

## The full research

Six sets of working notes, with every source, licence and rejected tool. Each claim is marked as read at the source, third-party, or our own estimate. Quotes from maker interviews were mostly collected by an automated reader, so check the linked page before reusing one.

- [AI video and image models](notes/ai_video_models.md)
- [Screen recording](notes/screen_capture.md)
- [Text, motion graphics and how admired launch films were made](notes/motion_text_craft.md)
- [3D rendering and finishing](notes/render_finishing.md)
- [Music, sound, editing and delivery](notes/audio_edit_delivery.md)
- [Agent skills, MCP servers and repos](notes/agent_skills_repos.md)

Found something better, or a mistake? [Open an issue](https://github.com/nirholas/three.ws/issues).

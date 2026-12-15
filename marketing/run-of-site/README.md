# Run of Site

Plan for a 90-second 3D film that goes through every page of three.ws in one unbroken run. Written 2026-12-15. Nothing has been generated, filmed or spent yet.

**The film in one sentence:** a blinking cursor falls out of a prompt box, stands up, and sprints through all 1,189 pages of three.ws, picking up a shape, moves, a mind, a world and a wallet on the way, until the camera pulls back and the pages it ran through turn out to be its body.

The tagline is already ours: "Give your AI a body." This film takes it literally, twice. The first frame is one character on a page. The last frame is a character made of every page.

| File | Use it for |
| --- | --- |
| [shotlist.md](shotlist.md) | The ten acts: what happens, which pages, which plate, which sound |
| [film.json](film.json) | Timing and page choices as data. Edit this to change the film |
| [coverage.mjs](coverage.mjs) | Proves every registered page has a place, and prints when it is on screen |
| [prompts/claude.md](prompts/claude.md) | Capture, 3D world, page layer, sound, edit. This is where the film gets made |
| [prompts/google.md](prompts/google.md) | Gemini 4 Neon as critic, Nano Banana 3 stills, Gemini Omni live-action plates |
| [prompts/chatgpt.md](prompts/chatgpt.md) | Alternative keyframes, hooks and post copy, poster |
| [prompts/seedance.md](prompts/seedance.md) | The long travelling plates, driven by our own camera move |
| [prompts/kling.md](prompts/kling.md) | The cursor standing up, the stage, the final reveal sky |
| [prompts/finishing.md](prompts/finishing.md) | Runway Aleph, plus Luma, MiniMax and LTX as alternates |

## Two tool facts that changed the brief

Checked 2026-12-15.

- **"Google Neon" does not make video.** Gemini 4 Neon reads video and writes text. Google's video model is Gemini Omni 1.2 Flash. So Neon is the film's critic and Omni makes the shots. ([Neon](https://aistudio.google.com/docs/models/gemini-4-neon), [Omni](https://aistudio.google.com/docs/omni))
- **ChatGPT no longer makes video.** OpenAI closed the Sora app on 2026-04-26 and its API on 2026-09-24. ChatGPT still makes strong stills and short GIFs, so it gets keyframes, the poster and copy. ([OpenAI notice](https://help.openai.com/en/articles/20001152-what-to-know-about-the-sora-discontinuation))

## The rule that makes it work

**Code makes the pages, the words and the runner. AI video makes places, light and matter.**

Video models redraw a web page as plausible nonsense: wrong buttons, melted text, features that do not exist. Our style guide also bans invented product screens. So every page in the film is a real capture, placed in a three.js scene and rendered frame by frame. The AI clips ("plates") sit behind that layer and contain no interface, no text and no logos.

This also removes the main risk. The code-rendered version is a complete film by itself. If a plate fails or drifts, we drop it and that act still works.

### How a plate lines up with the pages

1. Claude builds the world in grey boxes with the final camera move, and exports each act as a short "blockout" video.
2. Seedance or Kling gets that blockout as a motion reference, plus one or two style stills.
3. The plate comes back with the same camera path and real materials.
4. We render the pages with the same camera and lay them on top.
5. If the plate's camera drifted, we solve its actual path and render the pages with that instead. If it cannot be solved, the plate only shows through as a blurred far background.

## What "every page" means

All 1,189 pages registered in [data/pages.json](../../data/pages.json), counted by script:

| Kind | Pages | On screen |
| --- | --- | --- |
| Shot | 70 | 0.4 to 2.5 seconds each, large, with the real feature moving |
| Tile | 1,119 | 17 to 48 frames each on the walls the runner passes |

```bash
node marketing/run-of-site/coverage.mjs                 # summary
node marketing/run-of-site/coverage.mjs --act=foundry   # every page in one act
node marketing/run-of-site/coverage.mjs --csv           # out/coverage.csv
```

On 2026-12-15 all 1,189 addresses were requested from the live site: 1,186 returned a page, one redirects to its documentation, and two are the MCP endpoints, which answer "402 Payment Required". That proves they respond, not that they look good on camera. The capture step checks that.

A page counts only if its tile is unblocked and at least 120 px wide for 16 frames. The renderer must log this per page, and the number on the end card comes from that log. Pages that only exist per item (one agent, one coin, one model) are not registered and are not counted.

## Look

- **Stage:** near-black `#0a0a0b`. Matte, physical materials: cast concrete, raw aluminium, unglazed clay, canvas.
- **Light:** pages are dark until the runner reaches them, then they wake. The runner carries the only coloured light, the brand gradient `#ff9a56` to `#ff5fa2` to `#8b6cff`.
- **Space:** one continuous take. Each act is a different kind of architecture, and the pages are its walls, doors and floors.
- **Type:** Space Grotesk 700 for the nine act lines, JetBrains Mono for anything typed. One line per act, never over a moving page.
- **Runner:** starts as the cursor, becomes `public/avatars/mannequin.glb`, then `public/avatars/michelle.glb` once it reaches the wardrobe. Both are real files on the site.

Base rules: [motion-studio/style-guide.md](../motion-studio/style-guide.md). No glass cards, stock particles, neon grids, lens flares or grain.

**Flashing.** Fast films can trigger seizures. The limit is three full-screen flashes per second. We get speed from camera travel, not hard cuts, and the waking light rises over at least 6 frames. Run the master through a photosensitivity checker such as PEAT before anyone outside the team sees it.

## Sound

144 bpm at 24 fps is exactly 10 frames per beat, so every shot length in `film.json` is a whole number of beats. The score is synthesized from the same file, as in the two earlier films. Footsteps are the beat. The music drops out completely for "Keep the last word", the one still moment. There is no voice-over, because nobody can narrate this speed. The film has to work muted.

## Deliverables

| Cut | Length | Notes |
| --- | --- | --- |
| Master 16:9 | 90 s | 1920x1080, 24 fps |
| Vertical 9:16 | 90 s | Own camera and layout, not a crop. Text clear of the top 190 px and bottom 300 px |
| Loop | 30 s | Acts 1, 2, 5 and 10. The last frame pushes into the home page cursor and becomes the first frame |
| Teasers | 3 x 10 s | One act each: foundry, world, outside |
| Poster | still | The figure made of pages |

## Order of work

1. **Approve** this plan and the decisions below.
2. **Capture** every page ([Claude prompt 1](prompts/claude.md#1-capture-every-page)). Pick replacements for any shot page that is not working.
3. **Grey-box film.** The whole 90 seconds with real pages, plain materials and sound. Judge speed and story here, while changes cost nothing.
4. **Bake-off.** The same 5-second foundry shot on Seedance, Kling and Omni, scored on the sheet in [finishing.md](prompts/finishing.md#bake-off-scorecard). The winner gets the long plates.
5. **Plates,** cheap drafts first, then finals.
6. **Composite,** then critique rounds with Gemini 4 Neon and a human watching at full speed with sound.
7. **Vertical, loop and teasers,** then posting, which is an owner action.

## Cost

Runway's API serves Seedance 2.5, Kling 4.0, Omni 1.2 and Aleph 2.0 on one key at $0.01 per credit, so one account covers every video model here. Going direct to each vendor also works.

| Item | Basis | Estimate |
| --- | --- | --- |
| Seedance plates | 55 s of film, 3 drafts at 480p and 2 finals at 1080p, with blockout input | $162 |
| Kling plates | 24 s, 3 drafts at 720p and 2 finals at 1080p, with blockout input on P3 and P10 | $26 |
| Omni plates | 25 s, 4 drafts at 720p and 2 finals at 1080p | $12 |
| Aleph finishing pass | 90 s, optional | $25 |
| **Total** | | **about $225** |

Set a hard cap of $300 to cover the bake-off, stills, critique calls and retakes. Rates are from [Runway's price list](https://docs.dev.runwayml.com/guides/pricing/) on 2026-12-15. Kling is priced without its launch discount, which ended in November. Recheck before paying.

## What could spoil it

| Risk | Plan |
| --- | --- |
| **Production is degraded.** On 2026-12-15 `/api/health` reported wallet and worker down, and the [Oracle runbook](../../docs/ops/oracle-production.md#open-items) says no scheduled jobs run there yet. The pages respond (see below), but live boards may be stale or empty | Capture acts 1 to 5 first. Film the live boards in acts 6 to 8 after those services return. Never fill an empty board with made-up data |
| **A line on screen is not true.** "Give it a wallet" and "Keep the last word" depend on the wallet service | Test both flows on the day of the final render. Cut the line if the flow fails |
| **Other projects and partner brands on screen.** Some pages name other crypto projects or carry partner marks | Those pages appear only as tiles, never as a shot, in a plate or in copy. `/play`, `/x402` and the live boards can show them too, so frame those shots on our own content |
| **Private data in captures** | Use the QA account. Check every signed-in shot for emails, keys and balances |
| **Wrong sign language** | The signing shot uses only our real avatar renderer. Never ask a video model to sign. Have a fluent signer check it |
| **AI labels** | Omni output carries a SynthID watermark. Turn on the AI-content label where a platform asks for it |
| **Cloud Shell** | It reboots often and its home disk is full. Render somewhere with a persistent disk. Every frame stands alone, so a stopped render resumes |

## Decisions for the owner

| Decision | Recommendation |
| --- | --- |
| Concept and title | Approve "Run of Site" |
| Paid account | One Runway API account with a $300 cap. Repo rules require approval before adding a paid API |
| Live-data pages | Wait for wallets and scheduled jobs, rather than film stale boards |
| The runner | Mannequin, then Michelle, for continuity with the two earlier films |
| Other crypto projects | Tiles only, as above |

## Sources for model limits

[Gemini Omni](https://aistudio.google.com/docs/omni), [Gemini API prices](https://aistudio.google.com/docs/pricing), [Kling 4.0](https://kling.ai/feature/kling-4-ai-video-generation), [Seedance 2.5 prompting (fal)](https://fal.ai/learn/devs/seedance-2-5-prompting-guide), [Runway API changelog](https://docs.dev.runwayml.com/api-details/api_changelog/). Luma, MiniMax and LTX figures come from third-party pages and are marked that way in [finishing.md](prompts/finishing.md).

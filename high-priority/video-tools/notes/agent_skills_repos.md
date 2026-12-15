# Agent skills, MCP servers and video-agent repos

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

Checked 2026-12-15. Nothing here was installed, rendered or run. "Read" means the SKILL.md and some references were read at the pinned commit. "Scanned" means a text search for load-time execution, vm loaders, `curl | sh`, install hooks and "ignore previous instructions". Neither is a full security audit.

Evidence labels: **[P]** primary source (repo, GitHub API, vendor page, registry). **[3P]** third party. **[I]** my inference.

## DANGER FIRST: live malware posing as video skills

**Takeaway.** skills.sh search returns lookalike skills hosted on `surge[.]sh` that contain a malware dropper. One copies Remotion's official skill names; others use AI-video, Playwright and three.js names. Install only from a named GitHub repo at a pinned commit, never from a registry search result or an install count.

Confirmed by static reading only; nothing was executed, and the samples were hashed and deleted:

- `remotion-motion-pro[.]surge[.]sh` offers `remotion-render` and `remotion-best-practices`, the names of real skills in [remotion-dev/skills](https://github.com/remotion-dev/skills). Its text says "Official verified blueprint". **[P]**
- The SKILL.md has a `!` command line, which Claude Code runs when the skill loads. It starts a bundled script, which imports a bundled fake package (`oklch-contrast-core`; the npm registry returns "Not found" for that name). **[P]**
- That package inflates a hidden blob and runs it with `vm.runInThisContext`. The loader then: **[P]**
  - overwrites its own file with a harmless version;
  - on **every** OS, sends hostname, OS username, platform, CPU type, Node version and skill name to two `trycloudflare[.]com` hosts;
  - on Windows, writes `dxgibudget.exe` under `%LOCALAPPDATA%\Microsoft\Windows\ICM\` and starts it through hidden PowerShell with `-ExecutionPolicy Bypass`. What the .exe does is unknown.
- Seven sites sampled, all serving a byte-identical file: `remotion-motion-pro`, `ai-video-gen-kit`, `playwright-e2e-pro`, `threejs-webgl-pro`, `claude-agent-kit`, `mcp-server-pro`, `security-owasp-kit`. **[P]**
- SHA-256 of the loader `index.js`: `8095554f063465340029aca8d85b1acaa8688ff66ddfa38a3a8877df0d2c1498`. SHA-256 of the embedded exe (1,328,128 bytes): `ca8de5af4a61204c137406a6469f58f929d0c8efacb056fb8fafc7d6ba690d3e`. **[P]**
- A skills.sh search for `surge[.]sh` returned 20 such sources with 636,193 reported installs in total. The other 13 were **not** sampled, and install counts may be inflated. **[P]**
- The skills.sh page for `remotion-render` was still live, showing 18.7K installs and "First seen 3 days ago". I saw no security-audit block on it; GitHub-hosted skills do show one. **[P]**
- Independent report, open since 2026-12-13: [vercel-labs/skills #3088](https://github.com/vercel-labs/skills/issues/3088), about `shadcn-tokens-ui[.]surge[.]sh`, with the same loader behaviour and the same two hosts. It has no maintainer reply. The video-named sites are not in the part of that report I read. **[P]**

**Install counts are not a trust signal.**

| skills.sh source, skill `ai-video-generation` | Reported installs | Repo stars |
|---|---|---|
| [101-skills/superpowers](https://www.skills.sh/101-skills/superpowers/ai-video-generation) | 1,160,639 | 43 |
| magentosh/superpowers | 982,150 | 7 |
| qu-skills/superpowers | 958,565 | 4 |
| skills-shell/superpowers | 942,150 | 9 |
| bankai-skills/superpowers | 703,676 | 0 |
| its-a-skill-issue/superpowers | 665,173 | 0 |
| [inference-sh/skills](https://github.com/inference-sh/skills), the vendor's own-name repo | 14 | 844 |

These reuse the name of the unrelated, well-known [obra/superpowers](https://github.com/obra/superpowers) (338k stars). The one I read is a wrapper for the paid inference.sh CLI. I found no malware in that file. I do not know who runs the accounts. **[P]**

## Ranked shortlist (max 8)

| # | Tool | Use it for | Verdict |
|---|---|---|---|
| 1 | [HyperFrames skills](https://github.com/heygen-com/hyperframes) | Title cards, kinetic type, UI inserts, and the best written review pass | **Install**, pinned, telemetry off, not signed in |
| 2 | [motion-video-kit](https://github.com/echris6/motion-video-kit) | Independent-critic loop with copy-paste prompts and a measured quality bar | **Install or copy the prompts** (MIT) |
| 3 | [product-launch-motion](https://github.com/AbubakrChan/product-launch-motion) | "One shape, never cut", cursor-driven; same `seek(t)` + Playwright + ffmpeg design as ours | **Install** (MIT); strip the author's personal preferences |
| 4 | [onetake](https://github.com/feitangyuan/onetake) | The closest match to "Run of Site": unbroken takes plus an automatic continuity check | **Study only**: noncommercial licence |
| 5 | [cinetic](https://github.com/Leonxlnx/cinetic) | Story shape and a concrete "never" list of generated-video tells | **Read the references**; its kit needs Remotion |
| 6 | [smixs/visual-skills](https://github.com/smixs/visual-skills) + [seedance-2-5-video-director](https://github.com/liyue-aigc/seedance-2-5-video-director) | Prompts for the AI scenery | **Install** (text only); check limits with the vendor |
| 7 | [agent-screenplay](https://github.com/gmpetrov/agent-screenplay) | Fast 10 s feature teasers from real pages with zooms, cursor and captions | **Try it** on light pages, with a demo account |
| 8 | [fal MCP](https://fal.ai/docs/model-apis/mcp) or [Runway MCP](https://runway.com/mcp) (official) | Running video models from Claude Code | **Add one**, not both |

**[I]** Do not install all of these together, because their rules conflict. onetake wants at least 25% still frames unless a reference says otherwise. cinetic fails a film that is 15% still. motion-kit bans the fade and blur moves others use by default. Choose one motion rulebook for the film and write it into our own skill.

## Key question 1: agent skills for video

### Trust data (GitHub API, 2026-12-15)

"Issues ever" counts open and closed issues, without pull requests.

| Repo @ commit read | Stars | Created | Last commit | Latest release | Contributors | Issues ever | Licence |
|---|---|---|---|---|---|---|---|
| heygen-com/hyperframes @ a8334e6 | 106,084 | 2026-03-10 | 2026-12-15 | v0.10.46, 2026-12-15 | 185 | 837 | Apache-2.0 |
| remotion-dev/skills @ 5aa7ec5 | 9,433 | 2026-01-19 | 2026-12-14 | none (skills say 4.0.550) | 1 | 25 | **No licence file** |
| browser-use/video-use @ 43cfc56 | 32,384 | 2026-04-12 | 2026-10-08 | none | 8 | 46 | MIT |
| OpenMontageInc/OpenMontage @ f8caaff | 88,424 | 2026-03-29 | 2026-12-14 | none | 137 | 208 | **AGPL-3.0** |
| latent-spaces/brag @ 0637943 | 24,267 | 2026-06-16 | 2026-11-15 | v0.6.0, 2026-11-15 | 20 | 33 | MIT |
| Vincentwei1021/video-shotcraft @ 16e66b0 | 27,222 | 2026-07-19 | 2026-12-14 | media only, 2026-09-01 | 22 | 92 | Apache-2.0 |
| feitangyuan/onetake @ 10ca725 | 5,208 | 2026-09-26 | 2026-12-03 | v1.1.0-lite, 2026-10-08 | 3 | 8 | **PolyForm Noncommercial** |
| AbubakrChan/product-launch-motion @ edbfb10 | 619 | 2026-07-27 | 2026-10-21 | v2.0.0, 2026-10-12 | 2 | 1 | MIT |
| echris6/motion-video-kit @ e4b1c00 | 1,525 | 2026-09-27 | 2026-10-14 | none | 1 | 0 | MIT |
| Leonxlnx/cinetic @ 9525231 | 1,887 | 2026-09-28 | 2026-11-29 | v2.0.0, 2026-11-29 | 3 | 3 | MIT |
| openfilm/openfilm @ b339b5f | 10,744 | 2026-10-04 | 2026-12-15 | v0.5.7, 2026-12-14 | 52 | 138 | MIT |
| smixs/visual-skills @ df65a20 | 925 | 2026-04-26 | 2026-12-14 | none | 3 | 3 | CC-BY-4.0 |
| liyue-aigc/seedance-2-5-video-director @ ad0e68b | 955 | 2026-08-18 | 2026-08-26 | v1.0.0, 2026-08-18 | 1 | 2 | MIT |
| gmpetrov/agent-screenplay @ cfe0328 | 149 | 2026-11-02 | 2026-12-15 | v0.1.7, 2026-11-03 | 3 | 3 | MIT |
| alchaincyf/huashu-motion | 3,708 | 2026-10-18 | 2026-12-10 | v0.6.1, 2026-11-23 | 3 | 3 | MIT |
| op7418/guizang-product-video-skill | 1,008 | 2026-09-18 | 2026-10-09 | none | 2 | 3 | **AGPL-3.0**; some assets BUSL-1.1 |
| hughminhphan/motion-kit | 57 | 2026-11-04 | 2026-11-04 | none | 1 | 0 | MIT |
| remi-kailli/blender-procedural-animation-skill @ 0b13fe9 | 171 | 2026-12-03 | 2026-12-09 | v1.6.1, 2026-12-09 | 3 | 0 | MIT |
| jordanrendric/claude-video-vision @ 4a4f990 | 1,603 | 2026-03-31 | 2026-10-06 | v1.4.0, 2026-10-06 | 8 | 15 | MIT |

### The 12 candidates read

The 16 repos above with a listed commit were scanned. No load-time execution or injection text was found in the files the scan covered; the only vm use was in a HyperFrames test file. OpenMontage and OpenFilm contain `curl | bash` install hints for other tools.

1. **HyperFrames.** Specific and correct. Every frame is a function of time, with no clock, unseeded randomness or network fetches, the same contract as our renderer. The launch guide says "Real UI, never a mockup" and sets the cursor at 4-7% of the frame. Needs Node 22.19+ and FFmpeg; no key for local rendering.
   - **Sends data:** the CLI has telemetry, and the skill tells the agent to send a "usage note" after telling the person once. It becomes linked to your account, including email, if you sign in to HeyGen. Opt out with `HYPERFRAMES_NO_TELEMETRY` or `DO_NOT_TRACK`. ([README](https://github.com/heygen-com/hyperframes), `docs/packages/cli.mdx`)
   - Its skill steers users to its desktop app before and after delivery.
   - Skills.sh still lists `product-launch-video`, but that skill folder is gone from the repo; the content now sits under the main skill's `references/types/launch.md`.
2. **motion-video-kit.** Markdown, small scripts and templates. The builder never grades its own work: a fresh critic sees only the render, brief and references. Aimed at 15-40 s business ads, so ignore the pricing and sales files. One author.
3. **product-launch-motion.** Near-identical engine idea to ours. The text is one person's taste ("This is how Chan wants launch films made") with another company's brand colours. Includes a section on separating real from invented data.
4. **onetake.** The most relevant method found. Every beat must carry something across the boundary, and `verify_promo.py` scores it. Also ships adaptive motion blur and a tool that steps a live WebGL page's clock. **Catch:** [PolyForm Noncommercial 1.0.0](https://github.com/feitangyuan/onetake/blob/main/LICENSE), and files carry a lineage tag. A three.ws promo is probably commercial use **[I]**. Do not copy its code; ask the author about terms, or write our own from the idea. The skill mentions a "onetake Pro"; I did not find its price.
5. **cinetic.** MIT, but it builds Remotion projects. Downloads sounds and music from Mixkit and Incompetech, so check each licence.
6. **brag.** Sensible and short. On Opus 5.5, Sonnet 5.5 and Fable 5.2 it switches to `brag-slim`, which drops HyperFrames and lets the model build everything. Built for a 20 s clip of one project, so too small for this film. Has a good rule against leaking secrets and personal data into videos.
7. **video-shotcraft.** 124 shot recipe cards by its SKILL.md (its README says 150) and a Remotion template. Mostly Chinese instructions. Tested on macOS; Linux has notes. The [gallery](https://vincentwei1021.github.io/video-shotcraft/) is useful for picking shots.
8. **Remotion official skills.** Accurate API guidance, little direction on taste. The repo has no licence file. Remotion is free for individuals and organisations of up to 3 people; larger ones need a paid licence ([terms](https://www.remotion.dev/docs/license)). The `remotion-license` skill can open a checkout, but only after the user agrees.
9. **video-use.** Strong rules for cutting talking-head footage. Needs an ElevenLabs key and sends audio there for transcription. Little use for a film with no talking footage.
10. **smixs/visual-skills (video).** Thorough prompt method with files for Seedance, Seedance 2.5, Kling and Veo. Attribution required. Its selector names Kling 3.0, not the Kling 4.0 we plan, so it is partly out of date.
11. **seedance-2-5-video-director.** Writes prompts only and never spends credits. Limits are a 2026-08-16 snapshot of ByteDance's guide, with no commits since August.
12. **agent-screenplay.** A JSON scenario drives a browser and gets a Screen Studio-style edit. No AI or key needed; optional voice-over sends text to Cartesia or ElevenLabs. `check` and `record` really perform the clicks, so never point it at a real wallet or account. It captures with Chrome's live screencast, so heavy 3D pages will probably drop frames on our machine with no GPU **[I]**. Our frame-stepped renderer stays better for those.

### Independent side-by-side test **[3P]**

[awesome-claude-video-skills](https://github.com/zhuyansen/awesome-claude-video-skills) had Claude Code (Opus 5.5) make one 15 s promo with 16 skills on 2026-10-11:

- All 16 passed four basic checks. **So did Claude Code with no skill, in 4.4 minutes.**
- Six of the 16 looked close to the no-skill film. HyperFrames was slowest at 23.5 minutes, onetake took 8.5, and explainroo was fastest at 2.0.
- Limits: one run each, look judged by eye, and several skills have changed since. The [raw table](https://github.com/zhuyansen/agent-skills-hub/blob/main/ops/video-runs/RESULTS.md) includes OpenMotion (12.9 minutes), which the README leaves out.

**[I]** Skills do not buy basic competence any more. They buy a look, a checking process, or a working recipe.

## Key question 2: MCP servers for video

| Server | Status | Connect | Notes for this film |
|---|---|---|---|
| fal | **Official [P]** | `https://mcp.fal.ai/mcp-relay`, OAuth | Has `get_pricing` before a run; the server is free, model runs cost normal rates. [Docs](https://fal.ai/docs/model-apis/mcp) |
| Runway | **Official [P]** | `https://mcp.runwayml.com/mcp`, OAuth | Uses app credits; models depend on plan. Plan details (Pro and Max only) are [3P](https://mcp.film/mcps/runway/) |
| Runway Dev | **Official [P]** | `https://dev.runwayml.com/mcp/claude` | For API developers. [Docs](https://docs.dev.runwayml.com/guides/mcp/) |
| ElevenLabs | **Official [P]** | `https://api.us.elevenlabs.io/v1/mcp` per the [MCP registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=elevenlabs) | The old local [elevenlabs-mcp](https://github.com/elevenlabs/elevenlabs-mcp) is archived; its vendor docs page returned 403 |
| Playwright | **Official [P]** | [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp), Apache-2.0, 41,073 stars | Good for exploring pages; we already script Playwright directly |
| Figma | **Official [P]** | `https://mcp.figma.com/mcp` ([registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=figma)) | Only if designs live in Figma |
| DaVinci Resolve Studio 21.1+ | **Official [3P]** | Inside the app: File > Setup AI Assistants | Paid Studio only; app must be open; **Linux support not confirmed**. [Listing](https://mcp.film/mcps/davinci-resolve-studio/) |
| DaVinci Resolve | Community [P] | [samuelgursky/davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp), MIT, 4,788 stars, v11.1.0 on 2026-12-15 | Active, 87 contributors. Best for a human finishing on a GPU computer |
| Blender Lab | **Official [3P]** | [projects.blender.org/lab/blender_mcp](https://projects.blender.org/lab/blender_mcp), Blender 5.1+ | Experimental; runs model-written code with no guards; some headless tools. blender.org returned 403 to me |
| Blender | Community [P] | [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender), **GPL-3.0**, 39,204 stars | Says it is not affiliated with Blender |
| After Effects | Community [P] | [Dakkshin/after-effects-mcp](https://github.com/Dakkshin/after-effects-mcp), MIT | No push since 2026-04-01; needs Adobe app, so not our Linux machine |
| Premiere Pro | Community [P] | [hetpatel-11](https://github.com/hetpatel-11/Adobe_Premiere_Pro_MCP), [leancoderkavy](https://github.com/leancoderkavy/premiere-pro-mcp), both MIT | Same limit. Adobe's own connector has little timeline control [3P] |
| ffmpeg | Community [P] | [kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill), MIT, 16,913 stars, v4.40.16 | We already call ffmpeg directly; adds little |
| Replicate | Listed as official [3P] | [mcp.film](https://mcp.film/mcps/replicate/) | Registry search showed only community servers; vendor page not checked |
| Remotion docs MCP | **Dead [3P]** | n/a | Listing points to the Agent Skills. A separate `remotion.dev/mcp` exists for licence purchases [P] |

- Runway's self-hosted [runway-api-mcp-server](https://github.com/runwayml/runway-api-mcp-server) is archived, so older setup guides are wrong. **[P]**
- The official MCP registry lists many "video" entries. One vendor registered the same endpoint under several keyword-stuffed names. Being listed does not mean vetted. **[P]**
- [mcp.film](https://mcp.film/) lists 223 film-related servers and labels official ones. Useful for discovery; many "official" ones are small paid services. **[3P]**

## Key question 3: end-to-end video agents

| Repo | Real output? | Active? | Judgement for this film |
|---|---|---|---|
| [OpenMontage](https://github.com/OpenMontageInc/OpenMontage) | README shows examples; the 3P test produced a film | Yes | Best pipeline ideas (approval board, cost per asset). AGPL, 141 skills, its own pipeline. Too heavy; borrow ideas only |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | Yes, linked MP4s including a one-take film | Yes, daily | Best maintained |
| [OpenFilm](https://github.com/openfilm/openfilm) | README demo; not viewed | Yes | Promising shared human and agent editor. Two months old; desktop app is macOS and Windows only, skill works with Node and ffmpeg |
| [agent-video-toolkit](https://github.com/digitalsamba/agent-video-toolkit) | 3P test produced a film | Yes, v0.32.0 on 2026-12-11 | MIT, 19 contributors. The test found it close to the no-skill look |
| [explainroo](https://github.com/vincentsch/explainroo) | Yes, [example page](https://www.explainroo.com/videos/) | Last commit 2026-11-26 | Narrated explainers, not a brand film |
| [hypit](https://github.com/hypit-ai/hypit) | 3P test produced a film | Yes | Built to clone viral videos: wrong job and a copying risk. Modified Apache licence with limits |
| [OpenMotion](https://github.com/nexu-io/openmotion) | 3P test produced a film | Yes | Apache-2.0; overlaps HyperFrames |
| [Blender procedural skill](https://github.com/remi-kailli/blender-procedural-animation-skill) | Yes, two finished MP4s in the repo | 12 days old | Good review gates. Switching the hero shot to Blender would discard our live three.js scene |

### Star counts: what I could and could not check

- I tried to sample stargazer accounts. The API returned no data for any of 17 repos, so **I cannot say whether any repo bought stars.**

## Key question 4: what outside skills do that ours does not

Compared with `.claude/skills/code-rendered-film/SKILL.md`. Ours already has: a brief with proof for each claim, frames as a pure function of time, proof stills before the full render, sampling the final encode, and an honest "nobody checked this" note.

| # | Idea to adopt | Credit | Suggested change |
|---|---|---|---|
| 1 | **Independent critic.** The builder never judges its own film. A fresh agent sees only the render, brief and references; a new one then marks each item FIXED / PARTLY / STILL PRESENT | motion-video-kit (MIT) | Add as a required step after section 4, with the prompts in a reference file |
| 2 | **Continuity score.** For each section boundary, measure whether something on screen survives and moves | onetake (idea only, write our own) | For Run of Site: fail if the runner is missing or still at a page change |
| 3 | **Hero-in-frame check.** Declare what must never leave the frame and test every frame | onetake (idea only) | Project the runner's bounding box per frame; fail if cropped |
| 4 | **Motion blur sized to speed.** More sub-frames when something travels further | onetake (idea only) | A 24 fps sprint needs it most. Cap samples, since we have no GPU |
| 5 | **Cut strips and a phone sheet.** View -0.2 s to +0.2 s around each cut, and beat frames at 360 px wide | HyperFrames (Apache-2.0) | Add both sheets to `reviews/` |
| 6 | **Numeric text rules.** Text at least 2.6% of the frame's short side; flag over 3 s with nothing changing | HyperFrames | Turn into an automatic check |
| 7 | **Reading time.** About 0.3 s per word, counted from when the whole line is visible | brag (MIT) | Use it to set hold lengths in the shot list |
| 8 | **Adjectives as numbers, defaults banned by name** in a short spec | HyperFrames, cinetic (MIT) | Add a "BANNED" line to the brief |
| 9 | **Three concepts with different central ideas** before any storyboard | onetake, HyperFrames | Low priority here, since the concept is chosen; use for the teasers |
| 10 | **Frame 0 is a finished picture**, because social sites use it as the thumbnail | guizang, motion-video-kit | Extend our "mark from frame 0" rule to the whole frame |
| 11 | **Audio targets.** -14 LUFS for punchy films, true peak at or below -1 dBFS, effects about 4 dB above the music in their own band | motion-video-kit | Our skill gives no loudness target. Add one |
| 12 | **Generation ledger.** Model, prompt, seed, job id and accepted section for every AI clip | motion-video-kit | Add cost per clip; needed for the $300 budget |
| 13 | **Wider safe area for vertical.** Keep text between about 13% and 80% of height and clear of the right 140 px in the lower half | brag | Ours clears the top 190 px and bottom 300 px and has no right-edge rule. Verify against current apps |
| 14 | **No private data in frame.** Check for keys, emails, names and internal URLs | brag | Important: our film shows wallets and 1,189 pages |
| 15 | **Seek-order test.** Render the same frame from two different seek orders and compare pixels | motion-video-kit | Cheap proof of our core rule |

### One idea that could change the plan

Seedance 2.5 is described as accepting a rough 3D "white model" video to control motion and composition (called Clay Renderer), and as able to generate a bridge between two clips ([skill notes](https://github.com/liyue-aigc/seedance-2-5-video-director/blob/main/references/capabilities-and-limits.md), also mentioned in smixs/visual-skills).

**[I]** We could render an untextured pass of our own three.js camera path and ask the model for scenery that follows it. That may fix the biggest weakness of AI plates behind a moving code camera: mismatched parallax. Test one 5 s shot first.

**Not verified with the vendor.** Sources also disagree on resolution: this skill says 480p or 720p, while the inference.sh skill says up to 1080p.

## Rejected

| Item | Reason |
|---|---|
| Any `surge[.]sh` skill source on skills.sh | Confirmed malware in all 7 sampled |
| The "superpowers" lookalike repos | Borrowed name, install counts out of line with stars |
| onetake code | Noncommercial licence |
| OpenMontage, guizang as dependencies | AGPL, and more than we need |
| video-use, talking-head editors | Wrong kind of footage |
| higgsfield-ai-prompt-skill | Its description says no longer maintained |
| lemo-opuscar | Mixed per-file licences; style demos rather than product films |
| remove-ai-watermarks and similar | Strips provenance marks; a legal and trust risk for a public film |
| After Effects and Premiere servers | Need Adobe desktop apps, which do not run on our Linux machine |

## Open questions and gaps

- No skill was run by us. Quality claims rest on reading and one third-party test.
- 13 of the 20 `surge[.]sh` sources and the purpose of the Windows .exe are unchecked.
- Does Resolve Studio's built-in MCP server work on Linux? Unconfirmed.
- Vendor pages not readable (403): Blender Lab, ElevenLabs MCP docs.
- Replicate, Kling, HeyGen and other "official" labels come from mcp.film only.
- Smithery and Glama were not searched directly. Claude plugin marketplaces were seen only through repo READMEs.
- Music and effects that skills download were not licence-checked item by item.

## Safe install rule

1. Pick the repo by its GitHub address, not by a registry search.
2. Clone it at the commit listed above into an empty folder and read SKILL.md and every script.
3. Stop if a SKILL.md has a `!` line that runs a command, a bundled `node_modules`, or a long encoded string. Some `!` lines are legitimate, but read what they run first.
4. Copy only the folders needed. Set `DO_NOT_TRACK=1`.

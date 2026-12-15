# Music, sound, voice, captions, editing, review and delivery for the three.ws film

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

Checked 2026-12-15. Labels: **[P]** = read today on a primary source (vendor page, terms, repo, LICENSE, model card, GitHub/HF API). **[3P]** = third party, search excerpt or vendor marketing about others. **[I]** = my inference. **[U]** = not verified. Nothing was installed, run or listened to, so every remark about sound quality comes from a source, never from a test. Not legal advice.

Plan facts used: 144 bpm at 24 fps = exactly 10 frames per beat; 90 s; no voice-over; score synthesized in code; footsteps are the beat; music drops out once (run-of-site/README.md, shotlist.md).

## Ranked shortlist

| # | Pick | Job in this film | Cost | Agent access | Runs on our box (no GPU) | Biggest catch |
|---|---|---|---|---|---|---|
| 1 | **Keep the code-made score**, with better instruments (Csound 7 or SuperCollider, or Tone.js, mixed through Pedalboard) | Only option here that is frame-exact by construction, fully owned, with stems and no AI label | $0 | CLI / library | Yes | It must sound good. Nobody has judged that yet. Test it against #2 at grey-box |
| 2 | **Epidemic Sound Pro + its MCP server** | Human-made 144 bpm alternative: BPM search, stems, cut to exact length, **pin a section to a set time**, 250,000+ SFX | $39.99/mo, or $16.99/mo billed yearly [3P price; yearly figure also in Epidemic search excerpts] | Official MCP; Claude Code uses an API key | Yes (hosted) | Not exclusive. Online ads yes, cinema/TV no. MCP is beta |
| 3 | **Stable Audio 3 Small-SFX (local CPU) + ElevenLabs SFX v3** | Custom footsteps, clay, cloth, cape, coin, whooshes | $0 under $1M revenue / $0.12 per minute | Python / REST | Yes / hosted | Stability needs free commercial registration. Pin ElevenLabs v3, v2 dies 2027-03-01 |
| 4 | **FFmpeg 9.1 + ffmpeg-normalize + OpenTimelineIO** | Assemble, two-pass loudness, all exports, hand-off timeline | $0 | CLI / library | Yes | OTIO carries cuts, not effects |
| 5 | **Frame.io V4 + official MCP** | Agent uploads a cut, humans pin notes to timecode, agent reads them back | Free tier: 2 GB, 2 projects; Pro $15/member/mo | Official MCP, REST | Yes (hosted) | Needs an Adobe ID |
| 6 | **Gemini 4 Neon with custom fps (up to 24)** | Second pair of eyes with MM:SS notes | about $0.09 a pass at 1 fps, about $1.70 at 24 fps [I] | API | Yes (hosted) | Weak on brief events. Use as a checklist, never as the judge |
| 7 | **DaVinci Resolve Studio 21.2.x** | Human finishing pass, which Claude Code can drive through Blackmagic's own MCP server | $295 once | Official MCP + scripting, Studio only | No, use a human's desktop [I] | Free edition lost Python scripting in 21.1 |
| 8 | **c2patool + per-platform AI flags** | Sign the master, set the disclosure fields | $0 | CLI / API fields | Yes | C2PA data on a YouTube upload triggers a label that cannot be removed |

**Is an AI track safe to publish on YouTube and X today?** Permitted, yes; risk-free, no. Neither platform bans it. For an ad, the cleaner order is: own code score, then licensed human catalogue or a composer, then a model with a licensed-data claim (Stable Audio 3, ElevenLabs on the right plan), then Lyria, then Suno. Details below.

---

## 1. Music

### Takeaway
Nothing found beats the code score on sync, ownership or claims risk. The real challenger is not an AI generator but Epidemic Sound's MCP server, because it can pin a section of a human-made track to a timestamp. Among AI generators, ElevenLabs has the best timing control and Stable Audio 3 the cleanest data story. ElevenLabs' cheap plans are **individual use only**.

### AI generators

| Tool | Current model | Tempo / structure control | Stems | API | Price | Rights for an online ad | Main risk |
|---|---|---|---|---|---|---|---|
| **ElevenLabs Music** | v2.5 (about 2026-09-11) | Composition plan with a duration per chunk; durations always enforced on v2/v2.5; tempo only in text | Separate stem-separation endpoint | Yes, paid plans | $0.15/min; plans $6 / $22 / $99 / $299 / $990 | Commercial online use OK; **"film, TV, radio" excluded below Enterprise Music**; Starter to Pro "Individual Use Only" | Plan eligibility; "film" is undefined |
| **Stable Audio 3** | 3.0 (2026-05-20). Small runs on CPU, Medium needs CUDA, Large is API only | BPM in prompt, exact duration, inpaint by seconds | None seen | Yes + open weights | API $0.08 per generation; weights free under $1M revenue | You own outputs; commercial OK after registering | Small-Music quality untested; indemnity only with Enterprise |
| **Google Lyria 3.5** | `lyria-3.5`, plus `lyria-3-clip-preview` (30 s) | BPM in prompt, section tags, `[0:00 - 0:10]` timestamps | None in docs | Yes | $0.08 song / $0.04 clip | Google "won't claim ownership"; no indemnity found in the API terms | SynthID in every file; training-data suit [3P] |
| **Suno** | v6 / v6.1 | Section edits, duration slider [3P] | 2 to 3 types by plan | None on the pricing page; an MCP beta is reported [3P] | Pro $10, Premier $30, Platinum $120 a month | Only tracks taken through a permitted monthly download | Live suits by UMG and Sony; lost to GEMA in Munich (not final) [3P]; you indemnify Suno |
| **Udio** | No new model | n/a | Off | n/a | n/a | **Downloads disabled, unusable** [3P] | Relaunch may slip to 2027 [3P] |
| **MiniMax Music 3** | Open weights, Aug 2026 | BPM and key as metadata | No | Own paid API closed to new users [3P] | Free | Commercial OK; separate authorisation above $20M revenue; must display the name in a commercial product's UI | 24 GB GPU (8 GB with slow offload); training data not stated |
| **ACE-Step 1.5 / XL** | XL 2026-04-02; repo release 2026-05-18 | **Real BPM, key and time-signature fields**, repaint, duration 10 s to 10 min | Yes | Local REST server | Free | MIT code and weights | GPU recommended; README itself warns of unintentional similarity |
| **ACE Music V1 Flash** | v0.2.1, 2026-12-15 | Prompt plus score | [U] | Local service | Free | Commercial OK under $500k revenue | Custom licence for weights; CPU is listed as supported, speed unknown |
| **YuE 2** | yue2-v0.1.6, 2026-09-09 | [U] | [U] | Local | Free | Repo Apache-2.0; weights licence [U] | Song-focused |

### Cited findings
- [P] ElevenLabs Music Terms, updated 2026-10-09: every self-serve plan is "All online and offline commercial use permitted, except film, TV, radio, and Studio Games". Free, Starter, Creator and Pro are "For Individual Use Only". Scale is for entities with fewer than 10 employees, Business for fewer than 50. Lossless or 192 kbps downloads start at Pro. You keep rights in Output. "Film" is not defined, and Content ID is not mentioned.: [Music Terms](https://elevenlabs.io/music-terms)
- [P] Conflict on ElevenLabs' own site: the docs say the model is cleared for nearly all commercial uses including film, TV, social and advertising, and point to the terms. The pricing pages say "commercial license" from Starter. The terms are stricter, so follow them.: [Docs](https://elevenlabs.io/docs/overview/capabilities/music), [Plans](https://elevenlabs.io/pricing), [API pricing](https://elevenlabs.io/pricing/api)
- [P] On `music_v2` and `music_v2_5`, composition-plan section durations are always enforced. Length is 3 s to 10 min by API schema (the docs page and price page say 5 min). Optional `sign_with_c2pa`, MP3 only. The default `model_id` is still `music_v1`, which is removed 2027-01-31, so set it explicitly.: [Compose API](https://elevenlabs.io/docs/api-reference/music/compose)
- [P] No BPM field. The official example asks for "130-150 bpm" in prose. Artist names and copyrighted lyrics are rejected.: [Music cookbook](https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music)
- [3P] ElevenLabs signed Universal on 2026-09-10, but told Music Business Worldwide that "no UMG artist music was used to train" v2.5. It cites licensed stems and music without a breakdown.: [MBW](https://www.musicbusinessworldwide.com/elevenlabs-launched-music-v2-5-shortly-after-announcing-its-umg-licensing-deal/)
- [P] Stability says all Stable Audio 3.0 models are "trained on fully licensed data"; users own outputs; indemnification comes only with the Enterprise licence. This is the vendor's claim.: [Stability AI](https://stability.ai/news-updates/meet-stable-audio-3-the-model-family-built-for-artistic-experimentation-with-open-weight-models)
- [P] Small-Music and Small-SFX: 433M parameters, up to 120 s, hardware listed as CPU. 30 s of audio took 1.72 s on a Mac CPU (CoreML + TFLite). No Linux CPU figure is given. Medium: 1.4B, 380 s, CUDA.: [Repo](https://github.com/Stability-AI/stable-audio-3)
- [P] Community License: free below $1M annual revenue; commercial users "must register"; licence ends above that.: [Licence](https://stability.ai/community-license-agreement). API: 8 credits at $0.01.: [Pricing](https://platform.stability.ai/pricing). Weights are gated on Hugging Face (accept terms first).: [Model](https://huggingface.co/stabilityai/stable-audio-3-small-sfx)
- [P] Lyria: prompt-based BPM, section tags, timestamp ranges; WAV available on 3.5; always SynthID-watermarked; single-turn, not deterministic. **Lyria RealTime shuts down today, 2026-12-15.**: [Docs](https://aistudio.google.com/docs/music-generation). Prices: [Pricing](https://aistudio.google.com/docs/pricing). API terms effective 2026-03-23 do not address indemnity or music: [Terms](https://aistudio.google.com/docs/terms)
- [3P] Lyria is reported as absent from Google Cloud's indemnified-services list. Google's page did not load in full for me.: [themusic.tech](https://themusic.tech/company/google-lyria)
- [P] Suno terms, effective 2026-09-03: paid users are assigned Suno's rights; commercial use only for output obtained through a permitted Download; those rights are perpetual; remixes never commercial; no promise that copyright exists; the user indemnifies Suno.: [Terms](https://suno.com/terms). Plans and caps (20 / 60 / 120 downloads a month): [Pricing](https://suno.com/pricing). The help page allows use in YouTube and TikTok content: [Help](https://help.suno.com/en/articles/2410177)
- [3P] UMG and Sony v. Suno is undecided. The labels' November memo treats the first case as still pending, and a tracker lists 2027-01-08 for summary judgment. A second suit covers about 60,000 recordings.: [Memo](https://www.musicbusinessworldwide.com/files/2026/11/UMG-v-Suno-memorandum.pdf), [Tracker](https://chatgptiseatingtheworld.com/2026/03/10/summary-judgment-in-umg-recordings-v-suno-pushed-back-to-jan-8-2027/). Vendor status roundup incl. Udio, GEMA and MiniMax API: [themusic.tech](https://themusic.tech/news/state-of-ai-music-generation-december-2026)
- [P] ACE-Step 1.5: MIT, BPM/key/time-signature control, GPU "recommended". Org has moved to ACE-Music.: [Repo](https://github.com/ACE-Music/ACE-Step-1.5). Flash weights licence: commercial use allowed, $500k revenue threshold: [Licence](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)
- [P] MiniMax Music 3 licence and card: [HF](https://huggingface.co/MiniMaxAI/MiniMax-Music3). MusicGen weights are CC-BY-NC: [HF](https://huggingface.co/facebook/musicgen-large)

### Content ID and labels
- [P] YouTube says creators must disclose GenAI content that "creates music that's the main focus of the video", and lists "AI generated music" among its examples. For a score under a product film the rule is ambiguous; disclosing is the safe reading [I]. Disclosure alone does not limit audience or earnings.: [YouTube Help](https://support.google.com/youtube/answer/14328491)
- [P] **A vertical or square upload of 1 to 3 minutes is a Short, and a Short over one minute with any active Content ID claim is blocked worldwide.** This hits the 9:16 cut if it runs past 60 s.: [YouTube Help](https://support.google.com/youtube/answer/15424877)
- [P] Content ID references require exclusive rights, so non-exclusively licensed or generator output should not be registered by us. Others can still trigger false matches.: [YouTube Help](https://support.google.com/youtube/answer/2605065)

### Licensed libraries

| Library | Plan for a paid online ad | Price | Agent access | Notes |
|---|---|---|---|---|
| **Epidemic Sound** | Pro or Business | Pro $39.99/mo or $16.99/mo yearly; Business $75/mo or $30/mo yearly [3P / search excerpts; the official page showed no prices to my fetch] | **Official MCP (beta)** + separate API | [P] Pro covers businesses up to $10M revenue; excludes cinema, TV shows and TV ads; "All videos published during an active subscription will be cleared forever": [Pro plan](https://www.epidemicsound.com/our-plans/pro-plan/) |
| **Artlist** | Music & SFX Pro, or Max | about $24.92/mo yearly; Max $39.99/mo [3P] | MCP exists; needs a plan with AI credits [3P] | Pro limited to 50-person companies; Social plan excludes ads [3P]: [cchound](https://www.cchound.com/artlist/artlist-subscription-plans-and-pricing/), [Artlist MCP](https://artlist.io/blog/artlist-mcp-vs-competitors/) |
| **Musicbed** | Business or client-work plan, or single song | from $99.99/mo; songs about $60 to $350; $25,000 ad-spend cap per video [3P, sources conflict] | None found | Premium catalogue; confirm directly: [Photutorial](https://photutorial.com/artlist-vs-musicbed/) |

- [P] Epidemic MCP tools: `SearchRecordings` (BPM, key, mood), `EditRecording` (target length to 5 min, `requiredRegionsAtOffsets` pins a section at a set time), stem downloads, style adaptation, `SearchSoundEffects`, `DownloadSoundEffect`. Endpoint `https://mcp.epidemicsound.com/mcp-service/mcp`. Claude Code must use a key, not OAuth. Free accounts search only. Edited versions come as a full mix without stems.: [MCP docs](https://developers.epidemicsound.com/docs/mcp/), [product page](https://www.epidemicsound.com/tools/mcp/)
- [I] "Adapt" and "compose" use AI, so a plain catalogue track or plain cut is the simplest route to a human-made claim.

### Composer
- [3P] No rate survey found. Vendor and agency posts put 60 to 90 s of custom music between about $600 and $16,500; non-exclusive perpetual $2,000 to $6,000, full buyout $5,000 to $10,000+ for 60 s.: [retrowave](https://retrowave.com/custom-soundtrack-pricing-budget-ranges-for-games-films-and-campaigns/), [dailygrind](https://dailygrindmediapro.com/blog/what-a-brand-reel-should-cost-and-what-you-re-actually-paying-for), [With Feeling](https://withfeeling.com/original-music-composition/)
- [I] Best paid upgrade: give a composer the code score's stems, the 144 bpm map and the drop points, and buy a full buyout. It exceeds the $300 video budget.

### Inferences
- [I] Any outside track must be checked for drift: 1 bpm of error at 144 is about 0.6 s over 90 s. Run Beat This!, then time-stretch or re-cut.
- [I] ElevenLabs looks like the cheap answer ($0.23 for 90 s) but a company reading its terms literally needs Scale ($299/mo) and must accept that "film" is excluded and undefined. Get written confirmation or skip it.

### Gaps
- No listening test. Suno MCP terms, Artlist and Musicbed primary prices not confirmed. No court has ruled on fair use in the Suno case that I could find.

---

## 2. Sound effects

### Takeaway
Code-synthesized hits for anything on the beat, Stable Audio 3 Small-SFX and ElevenLabs v3 for organic textures, and Sonniss plus Freesound CC0 for real recordings. Skip the popular open video-to-audio models: key weights are non-commercial or region-limited.

| Source | Price | Commercial ad use | Access | Catch |
|---|---|---|---|---|
| **Stable Audio 3 Small-SFX** | Free < $1M revenue | Yes, after registration | Python, CPU | Gated download; Linux CPU speed unmeasured |
| **ElevenLabs SFX v3** | $0.12/min | Called royalty-free | API | 0.5 to 30 s; WAV 48 kHz for non-looping; set `eleven_text_to_sound_v3` |
| **Epidemic SFX** | In Pro | Yes, online ads | MCP | Subscription must be active at publish |
| **Sonniss GDC 2026 bundle** | Free, about 7.5 GB, 347+ WAVs [3P] | Personal and commercial projects, no credit; sync to projects allowed | Download | Licence v2.0 (2026-08-27) bans AI training and raw redistribution, so **do not commit the WAVs to a public repo** |
| **Freesound** | Free | Filter to **CC0**; BY needs credit; BY-NC and Sampling+ are out for ads | Web + API [U] | Licence differs per file, keep a log |
| **BBC Sound Effects** | Free archive | Not confirmed; site refused my fetch. Treat as no | Web | Commercial licences sold separately [U] |
| **Mirelo SFX 2.0** (video-to-audio) | Creator $20/mo; API about $0.0215/s [3P] | Yes on paid plans or bought credits | API, MCP | Free exports are watermarked and non-commercial |
| **MMAudio** | Free | **No**: weights CC-BY-NC-4.0 | GPU | A host's "commercial" tag does not change that |
| **HunyuanVideo-Foley** | Free | Licence **does not apply in the EU, UK or South Korea** | GPU | Reject for a global product |
| **ThinkSound** | Free | Unclear: HF card says Apache-2.0, repo has no licence, one developer issue treats it as non-commercial | GPU | Reject until clarified |

### Cited findings
- [P] ElevenLabs SFX: 30 s maximum, looping, v2 deprecated and removed 2027-03-01, v3 follows multi-part prompts better.: [Docs](https://elevenlabs.io/docs/overview/capabilities/sound-effects); price: [API pricing](https://elevenlabs.io/pricing/api)
- [P] Sonniss licence text. It names games, films, TV and interactive projects "not limited to"; advertising is not named.: [Licence](https://sonniss.com/gdc-bundle-license/); contents [3P]: [Bedroom Producers Blog](https://bedroomproducersblog.com/2026/03/16/sonniss-gdc-2026-bundle/)
- [P] Freesound licence rules, including no advertising with Sampling+.: [FAQ](https://freesound.org/help/faq/)
- [P] Mirelo plans and rights.: [Pricing](https://mirelo.ai/pricing). API rate [3P]: [FramesField](https://framesfield.com/)
- [P] MMAudio weights: [HF](https://huggingface.co/hkchengrex/MMAudio); Hunyuan licence: [LICENSE](https://github.com/Tencent-Hunyuan/HunyuanVideo-Foley/blob/main/LICENSE); ThinkSound: [HF](https://huggingface.co/FunAudioLLM/ThinkSound), [repo](https://github.com/QwenAudio/ThinkSound), [issue](https://github.com/reeleehq/foley/issues/74)

### Inferences
- [I] Video-to-audio solves a problem we do not have. Our renderer already knows the frame of every footstep and door, so it can place samples exactly. Try Mirelo only on AI plates with unpredictable motion.

---

## 3. Voice (teaser version only)

### Takeaway
Keep the hero film without voice-over. For a teaser, use ElevenLabs v4 (top tier, already needed for SFX) or Gemini 3.8 Flash TTS (cheapest good API). Open picks on CPU: Pocket TTS and Kokoro.

| Model | Licence / price | Our box | Note |
|---|---|---|---|
| **Eleven v4 / v4 Turbo** | $0.08 per 1K characters (v4) [P] | API | 1341 / 1346 Elo [3P] |
| **Qwen-Audio-3.1-TTS-Plus** | API | API | 1355 Elo, top of provider-voice arena [3P] |
| **Fish Audio S3 Pro** | $15 per 1M chars [3P] | API | 1339 ±19, tied with the top four [3P] |
| **Gemini 3.8 Flash TTS** | $0.50 in / $9 out per 1M tokens, doubles 2027-01-01 [P] | API | About $0.00225 per 10 s until then |
| **Kyutai Pocket TTS** | Code MIT, weights CC-BY-4.0 (credit needed), v4.0.1 2026-10-21 [P] | **CPU** | Best local default |
| **Kokoro-82M** | Apache-2.0 [P] | CPU | Simple and clean; model last changed 2025-04 |
| **Chatterbox** | MIT [P] | GPU preferred [U] | Expressive, cloning |
| **Qwen3-TTS** | Apache-2.0 [P] | GPU preferred [U] | Voice design |
| **Fish Drama 3** | Free commercial use below $500k revenue [P] | GPU | Best-scoring open weights, 1281 [3P] |
| **VibeVoice** | MIT [P] | GPU | Long dialogue |
| **IndexTTS 2.5** | bilibili licence; separate permission above 100M MAU or RMB 1bn revenue [P] | GPU | |
| **Breeze TTS 2** | **Weights and outputs non-commercial** [P] | no | Reject |
| **F5-TTS** | Code MIT, **weights CC-BY-NC** [P] | no | Reject |

Sources: [Artificial Analysis arena](https://artificialanalysis.ai/text-to-speech/leaderboard/provider-voice), [ElevenLabs API pricing](https://elevenlabs.io/pricing/api), [Gemini pricing](https://aistudio.google.com/docs/pricing), [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) and [weights](https://huggingface.co/kyutai/pocket-tts), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [Chatterbox](https://github.com/resemble-ai/chatterbox), [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), [Fish licence](https://github.com/fishaudio/fish-speech/blob/main/LICENSE), [VibeVoice](https://github.com/microsoft/VibeVoice), [IndexTTS licence](https://github.com/index-tts/index-tts/blob/main/LICENSE), [Breeze](https://huggingface.co/BreezeBlue/Breeze-TTS-2), [F5 weights](https://huggingface.co/SWivid/F5-TTS)

### Gaps
- Elo scores come from search excerpts of the arena page; the page was not read in full. Artificial Analysis found no meaningful gap among the top four on Dec 2 [3P].

---

## 4. Audio code

### Takeaway
Synthesize offline from `film.json`, mix in Python, verify beats by machine, then normalise in two passes.

| Tool | Licence | Latest | Use here | Catch |
|---|---|---|---|---|
| [Csound](https://github.com/csound/csound) | LGPL-2.1 | 7.0.0, 2026-10-21 | Best sound design per line of code; plain-text score renders to WAV by CLI | Old-style syntax |
| [SuperCollider](https://github.com/supercollider/supercollider) | GPL-3.0 | 3.14.1, 2025-11-24 | Offline (NRT) rendering, rich synthesis | GPL affects shipped code, not your audio [I] |
| [Tone.js](https://github.com/Tonejs/Tone.js) | MIT | 15.1.22, 2026-07-12 | Offline render, stays in JS beside our renderer | Needs a browser or Web Audio shim |
| Strudel ([Codeberg](https://codeberg.org/uzu/strudel)) | AGPL-3.0 | active 2026-12-15 | Fast pattern sketching at 144 bpm | GitHub copy is archived; live tool first |
| [Pedalboard](https://github.com/spotify/pedalboard) | GPL-3.0 | 0.9.26, 2026-10-07 | EQ, compression, reverb, limiter; hosts VST3 | Keep as a separate tool if repo is permissive |
| [Surge XT](https://github.com/surge-synthesizer/surge) / [sfizz](https://github.com/sfztools/sfizz) / [FluidSynth](https://github.com/FluidSynth/fluidsynth) | GPL-3.0 / BSD-2 / LGPL-2.1 | active / 1.2.3 (2024-01) / 2.6.4 (2026-12-13) | Better synths and sampled instruments | Each sample library has its own licence |
| [ffmpeg-normalize](https://github.com/slhck/ffmpeg-normalize) | MIT | 1.46.4, 2026-12-15 | Two-pass `loudnorm` | |
| [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm) / [libebur128](https://github.com/jiixyj/libebur128) | MIT | 0.2.0 / 1.2.6 | Loudness gate in CI | |
| [Beat This!](https://github.com/CPJKU/beat_this) | MIT code | 1.1.0, 2026-04-14 | Best maintained beat/downbeat check of those surveyed | Neural model, CPU speed untested |
| [librosa](https://github.com/librosa/librosa) | ISC | 1.1.0, 2026-12-14 | Onsets vs frame map | Less accurate on downbeats [I] |
| [madmom](https://github.com/CPJKU/madmom) | Mixed: source and model files licensed separately | 0.16.1, 2018 | Skip | Stale release; check model terms |
| [Essentia](https://github.com/MTG/essentia) / [aubio](https://github.com/aubio/aubio) | AGPL-3.0 / GPL-3.0 | old releases | Skip | Copyleft |
| [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) | MIT code | 0.49.1, 2026-12-01 | Stems from a finished track | Each model has its own licence |
| [Demucs fork](https://github.com/adefossez/demucs) | MIT | pushed 2026-10-26 | Same | The facebookresearch repo is archived |
| [Matchering](https://github.com/sergree/matchering) | GPL-3.0 | 2.0.6, 2022 | Reference mastering | Old release |

Versions, licences and activity from the GitHub API today [P]. FFmpeg 9.1 released 2026-11-20: [ffmpeg.org](https://ffmpeg.org/download.html) [P].

### Loudness
- [3P] YouTube publishes no loudness target that I could find. Outside measurement puts the reference at -14 LUFS, turned down but never up.: [Mark Studios](https://www.markstudios.com/tools/lufs-meter), [Beamtracer](https://beamtracer.com/blog/streaming-loudness-targets)
- [I] Deliver at -14 LUFS integrated, -1 dBTP, 48 kHz stereo. Keep the silent act truly quiet; single-pass `loudnorm` can pump it up, so use two-pass linear mode. Also check the mix in mono on a phone.

---

## 5. Captions and accessibility

### Takeaway
There is no speech to transcribe. Generate an SRT from the same `film.json` that drives the on-screen words, plus sound cues and a described text version. Speech models matter only for the voiced teaser.

| Tool | Licence | Latest | Verdict |
|---|---|---|---|
| **SRT/VTT from film.json** | ours | n/a | **Use.** Exact by construction |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | MIT | 1.9.6, 2026-11-23 | Use for the teaser, CPU |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | MIT | 1.2.1, 2025-10-31 | Python alternative |
| [WhisperX](https://github.com/m-bain/whisperX) | BSD-2 | 3.8.6, 2026-05-25 | Word timing; heavier |
| [Qwen3-ForcedAligner-0.6B](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B) | Apache-2.0 | 2026-01 | **Better fit for a scripted teaser**: aligns known text |
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | CC-BY-4.0 | updated 2026-08-05 | Strong newer option; credit NVIDIA |
| [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) | Apache-2.0 | pushed 2026-06-26 | Newer option |
| [stable-ts](https://github.com/jianfch/stable-ts) | MIT | **archived** | Do not start with it |
| [libass](https://github.com/libass/libass) | ISC | 0.17.5, 2026-06-24 | Animated ASS burn-in through FFmpeg |

- [P] X accepts SRT subtitles only, 1 MB: [X docs](https://docs.x.com/x-api/media/quickstart/best-practices). LinkedIn's Videos API takes a captions file: [LinkedIn](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api); LinkedIn ads need plain SRT: [LinkedIn ads](https://www.linkedin.com/help/lms/answer/a424737). Instagram's API has no `alt_text` for Reels: [Meta docs](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media), so put a description in the post text [I].
- [I] Example cues: `[footsteps, 144 bpm]`, `[music stops]`, `[pen on paper]`. Also publish an audio-described version or transcript on the film page, and check the fast word flashes against photosensitivity guidance.

---

## 6. Editors an agent can drive

### Takeaway
The film is rendered as one take, so it needs an assembler, not an editor: FFmpeg. Export OTIO so a person can finish in Resolve Studio, which now ships an official MCP server.

| Tool | Access | Licence / price | Latest | Our box | Verdict |
|---|---|---|---|---|---|
| **FFmpeg** | CLI | LGPL/GPL by build | 9.1, 2026-11-20 | Yes | **Core** |
| **[OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO)** | Python/C++ | Apache-2.0 | 0.18.1, 2025-11-09 | Yes | **Use** as the interchange timeline |
| **[MLT](https://github.com/mltframework/mlt)** (`melt`) | CLI, XML | LGPL-2.1 | 7.42.0, 2026-10-03 | Yes | Best open scriptable multitrack engine; opens in Kdenlive/Shotcut |
| [Kdenlive](https://github.com/KDE/kdenlive) / [Shotcut](https://github.com/mltframework/shotcut) | GUI over MLT files | GPL-3.0 | active / 26.11.15 | Yes | Free human finishing |
| **DaVinci Resolve Studio** | **Official MCP**, Python/Lua | $295 once | 21.2.1 [3P] | No [I] | **Best finisher** |
| [davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp) | Community MCP | MIT | 11.1.0, 2026-12-15 | Needs Resolve | Use only if the official server falls short |
| Adobe Premiere | Official local MCP only previewed, private beta early 2027 [3P]; community [hetpatel-11](https://github.com/hetpatel-11/Adobe_Premiere_Pro_MCP), [leancoderkavy](https://github.com/leancoderkavy/premiere-pro-mcp) (both MIT) | Subscription | v1.2.11 / v1.33.0 | No | Not worth starting here |
| Descript | Official MCP + API | Paid credits | beta API [3P] | Hosted | Speech-led; file export goes through publishing [3P]. Poor fit |
| CapCut | No official editing API or MCP found; [VectCutAPI](https://github.com/sun-guannan/VectCutAPI) (Apache-2.0) writes drafts | Free/paid | 1.5.0, 2025-09-23 | Drafts only | Skip |
| [auto-editor](https://github.com/WyattBlue/auto-editor) | CLI | Unlicense | 31.12.0, 2026-12-07 | Yes | Cuts silence; irrelevant here |
| [MoviePy](https://github.com/Zulko/moviepy) | Python | MIT | 2.2.1, 2025-05-21 | Yes | FFmpeg directly is better |
| [video-use](https://github.com/browser-use/video-use) | Claude Code skill | MIT | pushed 2026-10-08 | Yes + ElevenLabs key | Made for raw takes; its README says the LLM "never watches the video". Borrow the idea of checking every cut boundary |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | GUI | MIT | 0.3.0, 2026-04-15 | Browser | No agent API confirmed |
| [PySceneDetect](https://github.com/Breakthrough/PySceneDetect) | CLI | BSD-3 | 0.7.4, 2026-12-05 | Yes | Useful test: an unbroken take should show **zero** detected cuts |
| Blender VSE | Python | GPL | [U] today | Yes | Only if Blender is already in the pipeline |

- [3P, quoting Blackmagic's release notes] Resolve Studio 21.1 (September 2026) added a native MCP server naming Claude, Claude Code and ChatGPT Codex. Python scripting left the free version because it "was being used to hack studio features".: [CineD](https://www.cined.com/davinci-resolve-21-1-released-ai-assistant-integration-via-mcp-individual-hdr-trims-and-python-scripting-moves-to-studio/); Blackmagic's own [feature PDF](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_Studio_21_Features.pdf) (seen as search excerpt). Later 21.2 and 21.2.1: [CineD](https://www.cined.com/davinci-resolve-21-2-1-released-ambisonic-microphone-support-2048-audio-buses-panasonic-v-log-rw2/). Price $295 [P]: [Blackmagic](https://www.blackmagicdesign.com/products/davinciresolve/whatsnew)
- [3P] Adobe status: [The Post Flow](https://thepostflow.com/post-production/software-plugins/adobe-mcp/). Descript: [chatcut](https://chatcut.io/blog/descript-mcp) (a competitor), [Descript help](https://help.descript.com/developers)

---

## 7. AI critique

### Takeaway
Gemini can now sample at up to 24 fps, which matches our frame rate exactly. But benchmarks show video models still miss brief events, and this film is made of brief events. Use Gemini for a written checklist pass; let code check sync and a human judge rhythm.

### Cited findings
- [P] Gemini API: default sampling 1 fps, custom above 0 and **up to 24 fps**; timestamps as MM:SS; about 300 tokens/s (258 per frame) at default resolution, 100 at low; audio included; fast action may lose detail at 1 fps; clip with start/end offsets; files to 20 GB paid.: [Video understanding](https://aistudio.google.com/docs/video-understanding)
- [P] Input per 1M tokens: Gemini 4 Neon $3.00, Carbon $4.00, Hydrogen $1.50, 3.8 Flash $0.75 (doubles 2027-01-01).: [Pricing](https://aistudio.google.com/docs/pricing)
- [I] Cost for 90 s at 258 tokens per frame: 1 fps = about 26k tokens, $0.08 on Neon; 24 fps = about 560k tokens, about $1.68, plus output. Send 5 to 10 s clips at 24 fps rather than the whole film.
- [P] **Moment-Video** benchmark (June 2026), 34 models on brief visual events: the best scored 39.6%. Errors persisted even when the sampled frames held the answer. Denser sampling helped only some models.: [arXiv 2606.02522](https://arxiv.org/abs/2606.02522). [3P excerpt] Gemini 3.1 Pro 36.3% and 3 Flash 37.0%. These predate Gemini 4.
- [3P] LVSum warns of plausible text attached to the wrong interval.: [arXiv 2604.10024](https://arxiv.org/html/2604.10024v2)
- [3P] TwelveLabs Pegasus 1.6 (2026-10-06): $1.75 per video hour plus $7.50 per 1M output tokens, timecoded text.: [Pricing](https://www.twelvelabs.io/pricing). Cheap second opinion; no evidence it judges editing.
- I found **no** benchmark or study comparing any model's edit or pacing notes with professional editors, and no finished product that does this well.

### Protocol [I]
1. Code first: PySceneDetect for hidden cuts, onset-to-frame error, loudness, black or frozen frames, text time on screen.
2. Gemini on short clips at 24 fps with audio. Ask for "timestamp, what you see, problem". Ask for what it sees before what it thinks.
3. Run three times, keep notes that repeat, and extract the frame at each timecode to confirm.
4. Humans watch at full speed, with and without sound, and leave notes in Frame.io.

---

## 8. Review tools

| Tool | Price | Access | Notes |
|---|---|---|---|
| **Frame.io V4** | Free (2 GB, 2 projects), Pro $15, Team $25 per member/mo [P] | Official MCP, REST | [P] MCP has `upload_media`, `read_comments` and `write_comments` with a source timecode: [Guide](https://developer.frame.io/platform/mcp/docs/guide), [Pricing](https://frame.io/pricing), [Repo](https://github.com/Frameio/mcp). Public beta since about Oct 2026 [3P] |
| **[FreeFrame](https://github.com/Techiebutler/freeframe)** | Free, MIT | Self-hosted Docker, API [U] | v1.24.1, 2026-12-13, 287 stars. Frame-pinned notes, version compare. Many lookalike forks, use this repo |
| [Clapshot](https://github.com/elonen/clapshot) | Free, GPL-2.0 | Self-hosted | v0.12.1, 2026-07-08 |
| [Kitsu](https://github.com/cgwire/kitsu) | Free, AGPL-3.0 | Self-hosted, API | v1.0.87; heavy, full studio tracker |
| [OpenRV](https://github.com/AcademySoftwareFoundation/OpenRV) / [xSTUDIO](https://github.com/AcademySoftwareFoundation/xstudio) | Free | Desktop playback | Frame-exact local review, not sharing |

---

## 9. Delivery specs (official pages)

| Platform | Container / video | Frame rate | Size / length | Bitrate | Audio |
|---|---|---|---|---|---|
| **YouTube** | MP4, fast start, H.264, closed GOP of half the frame rate; also takes ProRes and HEVC; HDR10/HLG via VP9 P2, AV1 or HEVC | Native, 24 OK | Short if vertical/square and up to 3 min | SDR 1080p24: 8 Mbps; 1440p: 16; 2160p: 35 to 45. HDR 10 / 20 / 44 to 56 | AAC-LC, Opus or Eclipsa, 48 kHz |
| **X** | H.264 High, closed GOP, progressive | Recommends 30 or 60; must be 60 or less, so 24 is allowed | 20 min / 512 MB default; 6 h / 16 GB Premium | Minimum 5,000 kbps | AAC-LC 128 kbps+, mono or stereo |
| **LinkedIn organic (API)** | MP4 | [U] | 3 s to 30 min; page states 500 MB and, elsewhere, 5 GB | [U] | [U] |
| **LinkedIn ads** | MP4, H.264 or VP8, max 1920x1080 | **Less than 30 fps** | 3 s to 30 min, 500 MB; **in-stream max 90 s** | [U] | AAC or MPEG4 |
| **TikTok (API)** | MP4 recommended; H.264 recommended, H.265/VP8/VP9 accepted | 23 to 60 | Up to 10 min by account, 4 GB, 360 to 4096 px | not stated | not stated |
| **Instagram Reels (API)** | MOV/MP4, no edit lists, moov first; H.264 or HEVC, 4:2:0, closed GOP | [U] | 3 s to 15 min, 300 MB | VBR max 25 Mbps | AAC 48 kHz max, 128 kbps |

- Sources [P]: [YouTube encoding](https://support.google.com/youtube/answer/1722171), [YouTube HDR](https://support.google.com/youtube/answer/7126552), [X](https://docs.x.com/x-api/media/quickstart/best-practices), [LinkedIn API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api), [LinkedIn ads](https://www.linkedin.com/help/lms/answer/a424737), [TikTok](https://developers.tiktok.com/doc/content-posting-api-media-requirements), [Instagram](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)
- [P] X accounts without a subscription upload at 720p and play back at 720p; subscribed users get 1080p. Post from a subscribed account.
- [P] LinkedIn's Pages help lists 5 GB, 10 min, 30 Mbps and no MOV, but says "last updated 4 years ago".: [LinkedIn Help](https://www.linkedin.com/help/linkedin/answer/a1311816)
- [P] AV1 is accepted by YouTube (recommended there for HDR). The X, TikTok and Instagram pages above do not list AV1. [I] Upload H.264 everywhere; use AV1 ([SVT-AV1 4.3.1](https://github.com/AOMediaCodec/SVT-AV1), BSD-3-Clause-Clear) for our own website.

### Export set [I]
1. Mezzanine: ProRes 422 HQ or 10-bit FFV1, 24 fps, WAV stems.
2. YouTube: upscale or render at 2160p24, H.264 High, about 45 Mbps, BT.709 tagged, 12-frame closed GOP, AAC 384 kbps 48 kHz, `+faststart`.
3. X, LinkedIn: 1080p24 H.264 High, 12 to 16 Mbps, closed GOP, AAC-LC 192 to 256 kbps.
4. TikTok, Reels, Shorts: 1080x1920 at 24 fps, under 25 Mbps and 300 MB. Keep the Short under 60 s if any third-party audio is used.
5. Site: AV1 plus H.264 fallback, WebVTT captions.
6. Stay in SDR. Browser UI is SDR and HDR adds tone-mapping risk for small text. Check with [VMAF](https://github.com/Netflix/vmaf) 3.2.1 and by eye on text edges.

---

## 10. AI disclosure and C2PA

### Takeaway
Our film is obviously stylized (clay cursor, 3D world), so most rules do not force a label. Disclose anyway if any AI music, voice or realistic AI plate is used. All four main platforms can be flagged by API or in the upload form.

| Platform | Rule | How to set it | Evidence |
|---|---|---|---|
| **YouTube** | Must disclose realistic AI content and AI-generated music (as main focus). Unrealistic or minor edits exempt | "AI use" in Studio, Attributes | [P] [Help](https://support.google.com/youtube/answer/14328491) |
| **X** | A disclosure field exists. I found no official page making it compulsory for product posts | API: `made_with_ai: true`; also `paid_partnership` | [P] [Create Post](https://docs.x.com/x-api/posts/create-post). Some blogs wrongly claim no toggle exists |
| **Instagram / Facebook** | Photorealistic image or video, or realistic-sounding audio. Animation and digital art exempt. Reads C2PA and IPTC | API: `is_ai_generated` | [P] [Meta, 2026-12-02](https://transparency.meta.com/enforcement/taking-action/transparency-for-ai-generated-media/), [API](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media). Unlabelled posts may lose reach [3P excerpt of Meta newsroom] |
| **TikTok** | Realistic AI content needs a label [3P; the official page did not render] | API: `is_aigc` | Field [P] [Direct Post](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post); rule [3P] [pixelpig](https://www.pixelpig.app/guides/tiktok-ai-content-rules) |
| **LinkedIn** | Shows C2PA credentials with an icon visible to all viewers; rolling out gradually | Automatic from the file | [P] [Help](https://www.linkedin.com/help/linkedin/answer/a6282984) |
| **EU AI Act Art. 50** | Deepfake disclosure duty on deployers applies since 2026-08-02 | Visible notice | [3P] [confir.eu](https://confir.eu/eu-ai-act/deepfake-labelling), [Technology.org](https://www.technology.org/2026/10/13/eu-ai-act-deadlines-after-the-digital-omnibus-what-applies-from-december-2026-to-august-2028/) |

- [P] YouTube auto-labels files carrying C2PA metadata, and that label **cannot be changed** by the creator.: [Help](https://support.google.com/youtube/answer/14328491)
- [P] [c2patool](https://github.com/contentauth/c2patool) 0.29.1 (2026-12-11), Apache-2.0; library [c2pa-rs](https://github.com/contentauth/c2pa-rs), MIT or Apache-2.0.
- [I] AI plates may arrive with C2PA or SynthID. FFmpeg re-encoding normally drops C2PA but not SynthID, so a platform can still detect AI. Never strip marks to avoid a label. Suno's terms forbid removing its watermarks or metadata [P]. Sign the final master with an honest list of AI ingredients. A trusted signature needs a real certificate; which issuers platforms trust was not checked [U].

---

## Rejected

| Tool | Reason |
|---|---|
| Suno | Live major-label suits, download-gated rights, user indemnifies vendor |
| Udio | Downloads disabled |
| Lyria RealTime | Shut down 2026-12-15 |
| MusicGen, MMAudio, F5-TTS weights, Breeze TTS 2 | Non-commercial weights |
| HunyuanVideo-Foley | Licence excludes EU, UK, South Korea |
| ThinkSound | Licence unclear |
| stable-ts, facebookresearch/demucs, rhasspy/piper, GitHub Strudel mirror | Archived (maintained successors exist for the last three) |
| madmom, Essentia, aubio | Stale releases or copyleft, and better MIT/ISC options exist |
| CapCut, Descript, Premiere, auto-editor | No official automation, wrong job, or not shipped |
| BBC Sound Effects | Commercial terms not confirmed |

## What would change the current plan
1. **Add a blind music test at grey-box:** current code score vs upgraded code score vs a 144 bpm Epidemic track pinned to the drops. Decide by ear before rendering finals.
2. **Render exact event times** (footstep, door, coin, signature) from the renderer as JSON, and place samples from it. No video-to-audio model needed.
3. **Keep the 9:16 cut under 60 s** unless all audio is ours, because of the Shorts block on claimed audio.
4. **Master at 2160p** if render time allows, and keep 24 fps: it passes LinkedIn's under-30 ad rule and TikTok's 23 fps floor.
5. **Gemini reviews at 24 fps on short clips,** not 1 fps on the whole film.
6. **Use Frame.io's free tier** as the human review loop.

## Open questions
- Does the current Node score sound good enough? Only listening can answer it.
- Is a 90 s product film a "film" under ElevenLabs' terms? Ask them in writing.
- What is three.ws's revenue and headcount? It decides Stability ($1M), Fish and ACE Flash ($500k), ElevenLabs (10 / 50 staff) and Epidemic Pro ($10M).
- How fast is Stable Audio 3 Small on 4 Linux cores?
- Exact prices on Epidemic, Artlist and Musicbed checkout pages.
- TikTok's official label wording, BBC licence text, Google's indemnity list, and X's ad-specific AI rules did not load or were not found.
- How reliable is Gemini 4 at 24 fps? No published test found. Build a small one: 20 planted errors in a grey-box cut, count hits and false alarms.

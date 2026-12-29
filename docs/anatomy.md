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

- **Format**: H.264 MP4 where the browser records it (Chrome, Edge, Safari), preferring `avc3` (parameter sets in-band) because Chrome's `avc1` writer corrupts the file when its encoder renews them mid-recording; WebM elsewhere (Firefox). 1920x1080, or 1280x720 on touch screens.
- **Sync**: every narration clip is fetched and decoded first, then the whole soundtrack is scheduled on one AudioContext clock and the tour follows that clock, so main-thread jank cannot open gaps. A silent source plays for the whole recording, because Chrome stops the sound track when nothing is playing and cuts a tour without clips short. The 3D view renders at the video size while recording and each frame is copied onto a 2D canvas that is redrawn on a steady 30 fps clock, because Chrome's MP4 writer breaks or drops video when frames stall. Hiding the tab pauses the recorder and the audio clock together.
- **Narration**: a step whose clip fails is held silent for a reading pace with its text on screen, and the closing message names it. If no step has audio (the voice lane is down, or only text came back), the whole tour is recorded that way, with subtitles and no voice, and the closing message says so. In an embed the tour is recorded silent at a reading pace.

## Agent skill

Anatomy ships as an open agent skill: [`.agents/skills/anatomy`](../.agents/skills/anatomy/SKILL.md). Any Claude surface that loads Agent Skills can answer "/anatomy how does a steam locomotive work" with a permalink. The skill's [reference.md](../.agents/skills/anatomy/reference.md) is generated from the same guide the server sends to its writer model.

The skill has two paths:

1. **The agent writes the spec** following reference.md, then saves it with `POST /api/anatomy { action: "publish", spec, prompt }`.
2. **The server writes it** with `POST /api/anatomy { action: "generate", prompt }`.

Two complete specs ship with the skill as models of good density: a [three-shaft turbofan](../.agents/skills/anatomy/example-turbofan.spec.json) (84 parts) and a [watch movement](../.agents/skills/anatomy/example-watch-movement.spec.json) (69 parts).

## Density

Three things keep machines from coming out sparse:

- **The guide** ([reference.md](../.agents/skills/anatomy/reference.md)) has a Density section: four passes (structure, working parts, joints, hardware), contact and trimming rules, a parts list for each common kind of machine, and a line budget. The request itself asks for at least 40 parts, or 30 for a simple object. The server writer, Grok in the browser and the agent skill all read the same text.
- **Joinery** is the backstop for thin output. It runs once on a spec a model has just written, and only when the machine has fewer than 30 parts. Where a still part hangs a small way off the machine, it adds a thin support from a structural part (a frame, plate, casing) or from the part's own parent. It adds at most 8, never moves or edits a part, and says in the support's own description that three.ws added it. It leaves moving parts, repeated copies, ghost parts and things that are rightly apart (wheels, hooks, vehicles) alone.
- **Publish advice.** `action: "publish"` saves the spec exactly as written, and its `warnings` name the parts that touch nothing and say when the part count reads as sparse.

Saved machines and featured designs never pass through any of this.

## API

| Request | Response |
| --- | --- |
| `POST /api/anatomy { action: "generate", prompt, stream? }` | `{ design, warnings }`. With `stream: true`, Server-Sent Events: `stage`, `delta { text }`, `reset`, then `done { design, warnings }` or `error`. |
| `POST /api/anatomy { action: "publish", spec, prompt?, writer? }` | `{ design, warnings }`. No model call. `writer` is the Grok model id that wrote the spec in the browser; the design is then saved with `source: "grok"` and `model: "xai:<id>"`. Anything that is not a Grok model id is ignored. |
| `GET /api/anatomy?id=<uuid>` | `{ design }` including the full spec. |
| `POST /api/anatomy { action: "narrate", id, step }` | `{ narration: { text, source, model, audioUrl, audio, cached } }`. `source` is `grok` or `authored`. `audioUrl` is a CDN mp3 when there is one; otherwise `audio` carries `{ base64, contentType }`. When no voice answers, both are `null`, `audioError` is set and the step text still comes back. See [Grok narration](#grok-narration). |
| `GET /api/anatomy?list=recent[&q=][&limit=]` | `{ designs, featured, storage }`, newest first, without specs. `featured` lists picked saved designs and the hand-written cutaways that match `q`. |

Errors are JSON `{ error, message, detail? }`:

| Code | Status | Meaning |
| --- | --- | --- |
| `prompt_required` | 400 | The prompt is missing or shorter than 3 characters. |
| `invalid_spec` | 400 | The spec has no renderable parts. |
| `spec_too_large` | 413 | The spec is over 400 KB. (`generate` answers 422 when the writer's output is too large to save.) |
| `rate_limited` | 429 | Too many requests from this client. |
| `writer_unavailable` | 503 | No model answered. |
| `spec_failed` | 502 | The model could not produce a working machine. Rephrase the prompt, or name a specific machine. |
| `storage_unavailable` | 503 | The database is not available. |
| `invalid_step` | 400 | `narrate` was sent a step outside the design's tour. |

Generation is rate limited per IP (12 per 10 minutes) and globally, publishing per IP (60 per 10 minutes), and narration per IP on a cache miss only (40 per 10 minutes).

## Featured rocket cutaways

Two hand-written designs are listed under "Featured cutaways":

| Design | Permalink |
| --- | --- |
| Full-flow staged-combustion methalox rocket engine | [/anatomy/85160213-4c15-4b00-ba96-5990b9385249](https://three.ws/anatomy/85160213-4c15-4b00-ba96-5990b9385249) |
| Fully reusable two-stage super-heavy launch system | [/anatomy/d72da3e9-8aae-47cd-a96c-45ccd33bf1a0](https://three.ws/anatomy/d72da3e9-8aae-47cd-a96c-45ccd33bf1a0) |

- **The engine** shows both preburners, both turbopump shafts (each spinning its turbine, inducer and impeller), the injector, the chamber and the regeneratively cooled nozzle. Six flows are coloured by species, and the plume carries shock diamonds. It opens with a section cut and has a 10 step tour that follows the propellants through the cycle.
- **The launch stack** has a 10 step tour that runs from liftoff through hot staging and boostback to the tower catch, with moving catch arm carriages and flaps.

**Sourcing.** A hand-written design shows a **Sources** button beside Copy spec.

## Grok narration

During a tour, **Listen** (or N) speaks the current step.

- **Hand-written featured designs:** the step's facts (its title, its body and the descriptions of the parts it focuses on) go to Grok. The system prompt forbids adding any fact, and a numeral guard discards any answer that contains a number the facts do not. The caption then reads "Narrated by Grok from this step's verified facts" and shows the transcript.
- **Any other design, or when Grok does not answer:** the authored step text is read instead, and the page never credits Grok.
- **Audio** is Grok's own text to speech in the `leo` voice (the same voice as the live guide below); the caption then says the step is read in Grok's voice. When Grok's voice does not answer, another voice reads it. Each narration is cached, so a step is written and synthesized once.

## Talk to Grok: the Grok Voice tour guide

In the tour pane, **Talk to Grok** starts a live Grok Voice session (speech to speech, `grok-voice-latest`). Grok narrates each step in its own words from the tour text, moves the tour when the visitor says "next" or "go back to the turbopumps", frames the parts it talks about, and answers questions out loud. The visitor can interrupt at any moment, mute the mic, or type a question instead. Clicking Next or Prev also works: the page tells Grok which step the visitor moved to and it narrates that one.

- **Tools.** `go_to_step`, `show_parts` and `end_tour` run in the browser. Grok gets only the tour text and part descriptions the page already shows and is told never to add numbers, dates or history of its own.
- **Which key pays.** The visitor's own xAI key comes first (the same `twx_xai_byok` key the Grok writer and Ask Grok use): the browser mints the session's short-lived client secret at `api.x.ai/v1/realtime/client_secrets` itself, so the key never reaches three.ws. A visitor without a key can pick **Use the free guide**: `POST /api/anatomy { action:'voice', id }` starts the session for them. The free guide works on saved machines, ends after 10 minutes, and is limited to 4 sessions per IP per hour and a daily total across the site. When the free guide is off, `GET /api/anatomy?voice=status` says `platform: false` and the page offers only the own-key path.
- **Cost.** Grok Voice is about $0.08 a minute. On the visitor's key the panel shows a running estimate; on the free guide it shows the minutes left.

## Grok on your own key

Pick **Grok** under the prompt (or open `/anatomy?writer=grok`), paste an xAI API key and build. Two things run on that key:

- **Grok writes the machine.** The browser sends the same system prompt the server's writer uses straight to `api.x.ai`, streams the answer into the same progressive drawing, parses it with the same salvage rules, runs one repair round if the JSON is unusable, and publishes the finished spec with `writer` set, so the permalink reads **Built by Grok** with the model and what the build cost on the key. If saving fails, the machine stays on screen with Copy spec.
- **Ask Grok** (button beside Share, on every machine, featured ones included). Grok gets the machine as text: every part, effect and flow with its id, name, group, parent and description, plus the tour. It answers in a few sentences and ends with a `SHOW:` line naming the ids its answer is about. The page strips that line, frames and highlights those parts in the explorer, fades the rest and lists them as chips; a chip frames one part, **Whole machine** resets. Follow-up questions keep the last four exchanges.

**The key.** It is kept for the tab by default (`sessionStorage`), on the device only when **Remember on this device** is ticked, under `twx_xai_byok`, the same name `/video-to-motion` uses. Every xAI call goes from the browser to `api.x.ai` (which allows any origin), so three.ws never receives the key. A key xAI rejects is forgotten and the visitor is asked for it again; an empty balance, a rate limit and an unreachable xAI each get their own message.

**Model.** Both calls use `grok-4.20-0309-non-reasoning`.

## How it is built

**The spec is the whole artifact.** A design is the normalized spec plus metadata. There are no files. The normalizer is forgiving. A bad part becomes a warning, every number is clamped and every string capped, so a stored spec can never make the viewer allocate unbounded geometry.

**Progressive drawing.** The writer streams JSON in a fixed key order with parents before children. The page rescans the text as it arrives and adds each part the moment its closing brace lands. If the model stops early, the server salvages every complete part once at least 12 have arrived.

**Frame rate.** Edges are fat screen-space lines. Rotor stages draw each blade as an outline rather than as its triangle mesh, so a 64-blade compressor stage costs about 500 segments. The viewer measures frame time while parts move and lowers the render resolution (down to 0.5x) when frames run long. It raises it again when there is headroom.

**Opening view.** Every machine is framed by projecting its bounds, effects included, into the camera. A `view.section` request across a machine's long axis is read as "open it lengthwise", so a turbofan shows every stage from fan to nozzle rather than a single slice.

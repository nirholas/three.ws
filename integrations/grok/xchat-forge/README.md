# Forge 3D for X Chat: Photo to 3D Model Bot (GLB, Turntable Video, Printable STL)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.10+](https://img.shields.io/badge/python-%3E%3D3.10-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![Docker Compose](https://img.shields.io/badge/deploy-Docker%20Compose-2496ED?logo=docker&logoColor=white)](docs/DEPLOY.md)
[![No GPU needed](https://img.shields.io/badge/GPU-not%20required-555)](#what-you-need)

**DM a photo or a description of anything to the bot in X Chat (X's end-to-end encrypted messaging) and get back
a real 3D model:** a GLB file, a turntable video rendered from the actual mesh, and on request a watertight STL
ready for 3D printing. It's an open-source Python image-to-3D and text-to-3D chat bot for people who want to
run their own X Chat bot, or who want a worked example of the X Chat API, chatxdk end-to-end encryption, Grok
Imagine and a self-hosted TripoSR worker in one place.

The bot runs on one Linux VM with Docker Compose and needs no GPU. Its tests run the real bot against a local
X Chat simulator with real chatxdk crypto on both ends, so they need no API keys and cost nothing.

**Status: this repository is the software only.** The maintainers don't run a public instance, so there is no
Forge 3D account to DM. To try it, [chat with it locally](#quick-start-chat-with-it-locally): the bot runs on
your machine against the X Chat simulator, with no X account and no keys. Live Grok and a real 3D worker are
optional steps in [`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md).

## Contents

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [What's in here](#whats-in-here)
- [Quick start: chat with it locally](#quick-start-chat-with-it-locally)
- [What you need](#what-you-need)
- [Run the tests](#run-the-tests)
- [Try it locally with live Grok](#try-it-locally-with-live-grok)
- [Deploy](#deploy)
- [Image-to-3D backends](#image-to-3d-backends)
- [Cost per model](#cost-per-model)
- [Measured results](#measured-results)
- [Privacy and safety](#privacy-and-safety)
- [FAQ](#faq)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License and credits](#license-and-credits)

## What it does

DM the bot in X Chat and you get:

- a still of the model and a **turntable video** rendered from the actual mesh (it can't warp,
  and it loops seamlessly), sized for posting on X;
- the **GLB** file, which opens in 3D apps and AR viewers;
- on request, a **printable STL**: watertight, on a base, scaled to 80 mm;
- optional styles (realistic, toy, clay, low-poly, statue, plush), an **animate** button
  (Grok Imagine video), and **another style** without re-sending the photo;
- plain-language follow-ups ("make it dance", "print it 12 cm tall", "make it clay"), parsed
  locally (`forge_bot/intent`, scored on 251 labelled messages) so a request is never mistaken for
  a description and sent to a paid generation;
- a link to a public X post with a photo works like sending the photo;
- optional expiring 3D/AR viewer links (`<model-viewer>`) when the deployment has a public HTTPS address.

It is an independent bot built on public APIs: the X API (X Chat, chat media, activity stream,
Bots API), xAI (Grok vision for safety, Grok Imagine for the reference image) and a pluggable
image-to-3D backend. X and xAI don't run or endorse it.

Commands in the chat: `/help`, `/privacy`, `/delete`, `/about` and `stop`. After a model: `print`, `animate`,
another style, and `name <text>`. The admin account (`ADMIN_USER_ID`) also has `/stats`, `/pause` and `/resume`.

## How it works

```
photo / text ──► safety triage (local filter + Grok vision/text, fails closed)
             ──► style (quick-reply buttons) ──► consent check if a person is in the photo
             ──► Grok Imagine reference image ──► image-to-3D (TripoSR | fal TRELLIS | Meshy | three.ws) ──► GLB
             ──► turntable MP4 + still (OSMesa, CPU) ──► encrypted reply: image + video, GLB file
             ──► print: watertight STL on a base · animate: Imagine video · another style
```

```mermaid
flowchart LR
    A["Photo, text or<br/>public post link<br/>(X Chat DM)"] --> B["Safety triage<br/>local filter +<br/>Grok vision/text<br/>(fails closed)"]
    B --> C["Style<br/>quick-reply buttons"]
    C --> D["Consent check<br/>if a person<br/>is in the photo"]
    D --> E["Reference image<br/>Grok Imagine"]
    E --> F["Image-to-3D<br/>TripoSR | fal TRELLIS |<br/>Meshy | three.ws"]
    F --> G["GLB"]
    G --> H["Turntable MP4 + still<br/>OSMesa, CPU"]
    H --> I["Encrypted reply<br/>image + video, GLB file"]
    I --> J["Follow-ups<br/>print: STL on a base<br/>animate: Imagine video<br/>another style"]
```

1. **Receive.** The X Chat transport (chatxdk 0.8.4) reads the activity stream, accepts message requests from
   new people, keys the conversation, and decrypts each message with the bot's own keys.
2. **Triage.** Text goes through a local filter and Grok text triage; photos are cleaned (EXIF stripped,
   downscaled) and checked by Grok vision. Anything the check can't decide is refused. The same check spots thin or
   see-through things (wire, rods, stems), which one picture can't rebuild well, and the bot says so before you
   pick a style.
3. **Reference image.** Grok Imagine redraws the subject in a "3D-ready" framing (one subject, three-quarter
   view, camera level with the subject, flat light, plain background) and applies the chosen style. Each style is
   described by shapes a mesh can keep (puffy sewn panels for plush, clay rolls for clay), not only by its surface.
4. **3D.** The configured backend turns the reference image into a GLB. Jobs are durable with checkpoints, so a
   restart never pays twice. Single-image models often come out leaning (a mug tipped about 25 degrees), so the
   bot stands each model on its base (`forge_bot/render/upright.py`); models that already stand well are left
   as they are, and the rotation is added as a root node, so the mesh itself is untouched. The self-hosted TripoSR
   worker also paints the reference image back onto the side of the mesh it shows (`workers/triposr/project.py`),
   because TripoSR's own colors are blurry.
5. **Render.** The turntable and still are rendered from the real mesh with pyrender on OSMesa (CPU) and encoded
   with FFmpeg. A rendered mesh can't warp, loops exactly, and matches the delivered file.
6. **Deliver.** The still and turntable go in one encrypted message; the GLB goes as a file attachment in its own
   message. `print` builds a watertight STL on a base with trimesh and manifold3d.

## What's in here

| Path | What |
|---|---|
| `forge_bot/xchat/` | X Chat transport on chatxdk 0.8.4: per-message file keys, connected-app key copies, send recovery, message requests (accept, then key), activity stream + sweeps |
| `forge_bot/conversation.py` | the state machine: welcome, commands, consent, styles, follow-ups, opt-out, admin |
| `forge_bot/intent/` | the plain-language parser, its schema and evaluator (`python -m forge_bot.intent.evaluate`); labelled sets in `tests/intent/` |
| `forge_bot/pipeline.py` | durable jobs with checkpoints (a restart never pays twice), retries with backoff, partial-failure delivery |
| `forge_bot/safety.py`, `textfilter.py` | refusals for minors, public figures, sexual content, violence, hate, weapons, trademarks; cooldown after repeated refusals |
| `forge_bot/budget.py` | per-user daily quota, global daily $ cap with reservations, alerts at 50/80/100% |
| `forge_bot/render/` | turntable renderer and printable-STL builder |
| `forge_bot/three_d/` | the `ImageTo3D` interface and backends (license review in `docs/LICENSES.md`) |
| `forge_bot/web.py` | `/healthz`, `/readyz`, optional expiring 3D/AR viewer links |
| `workers/triposr/` | self-hosted CPU image-to-3D worker (TripoSR, MIT) |
| `sim/` | X Chat API simulator with real chatxdk crypto (plus public posts), an xAI stand-in and a three.ws Forge service-lane stand-in |
| `eval/` | the style eval: licensed subjects, harness, reports |
| `scripts/chat.py` | chat with the bot yourself in the terminal, over the simulator (no keys) |
| `scripts/provision_bot.py` | creates the bot with `POST /2/bots` and registers its X Chat key |
| `docker/` | Dockerfiles for the bot and the TripoSR worker, and `compose.yaml` |

## Quick start: chat with it locally

No X account, no API keys, no cost. The real bot runs against the local X Chat simulator (real chatxdk
encryption on both ends) and you play the person DMing it:

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg        # turntable rendering (OSMesa) and encoding
PYOPENGL_PLATFORM=osmesa .venv/bin/python scripts/chat.py
```

```text
you> a mug
bot> Got it. Which style?
     buttons: [1] Realistic (real)  [2] Toy (toy)  [3] Clay (clay)  [4] Low-poly (lowpoly)  ...
you> :tap clay
bot> On it. Making your model now, this takes a few minutes.
bot> Here's your model.
     image saved: chat-out/02_image_model.jpg (46,243 bytes)
     video saved: chat-out/03_video_turntable.mp4 (10,778 bytes)
bot> The 3D model (GLB). Opens in most 3D apps and AR viewers.
     file saved: chat-out/04_file_model.glb (103,396 bytes)
you> print
bot> Printable STL, 80 mm tall with a base (50 x 50 mm). Watertight and ready to slice.
     file saved: chat-out/05_file_model.stl (275,784 bytes)
```

Type anything the bot understands (descriptions, `print`, `animate`, `/help`); `:photo PATH [caption]` sends a
photo, `:tap` presses a button, `:burst N TEXT` sends a burst, `:spend` shows the bot's ledger and `:quit` stops.
Files the bot sends are saved in `chat-out/`.

What is real and what isn't, without keys: the bot, the encryption, the simulator, rendering and the STL are
real. xAI is a local stand-in (`sim/xai_sim.py`): its safety check is **fake** (it allows ordinary photos and
text; refusals in the tests come from explicit fixtures), its "Imagine" hands back your photo or a fixture
image, and the spend it records is simulated, so nothing is charged. The 3D model is a test shape. For real
meshes add `--backend-url http://127.0.0.1:8090` with the TripoSR worker, and for real Grok add `--live`
(paid); both are in [`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md). More in [`docs/SIMULATOR.md`](docs/SIMULATOR.md).

## What you need

| | Disk | RAM |
|---|---|---|
| Bot, tests and `scripts/chat.py` (Python venv) | about 0.5 GB | about 1 GB (0.7 GB peak measured) |
| Optional TripoSR worker image (`docker/Dockerfile.triposr`) | about 3.1 GB | 3.5 GB peak measured making a model; its compose limit is 6 GB |
| Its model weights (TripoSR + u2net, downloaded on first start) | about 1.9 GB | (included above) |

Python 3.10 or later, OSMesa and FFmpeg; no GPU. With the worker, plan on about 6 GB of disk and 8 GB of RAM.
(Measured 2026-12-20 on a mug photo: an 80,712-face model, 65 s of TripoSR on a busy 8-vCPU machine.)

## Run the tests

You need Python 3.10 or later (CI uses 3.12), plus OSMesa and FFmpeg for the rendering tests.

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg        # turntable rendering (OSMesa) and encoding
PYOPENGL_PLATFORM=osmesa .venv/bin/pytest -q
.venv/bin/ruff check . && .venv/bin/mypy forge_bot sim scripts eval
```

The suite runs the real bot against the simulator: a person with their own chatxdk identity
sends photos and text, the bot decrypts, triages, generates (xAI stand-in, test 3D worker),
renders, encrypts and replies with media, and the test decrypts and checks every message.

`pyrender==0.1.45` pins `PyOpenGL==3.1.0`, whose OSMesa binding doesn't work, so every install adds
PyOpenGL 3.1.9 over it with `--no-deps` (as above, and in the Dockerfile and CI).

No test calls a live service. To score the request parser on its own:

```bash
.venv/bin/python -m forge_bot.intent.evaluate
```

## Try it locally with live Grok

[`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md) runs the real bot over the simulator with a self-hosted TripoSR
worker on `127.0.0.1` and, optionally, a live xAI key: `scripts/record_demo.py --live` for one conversation
(photo, style, model, STL, optionally `animate`) and `eval/run_eval.py --mode live --budget <usd>` for the style
eval. No X account is involved. It also lists the models, measured cost per request and known limits.

## Deploy

Running your own public bot needs an X account for it, X API access and an xAI key. Try it locally first
(above). Then see [`docs/DEPLOY.md`](docs/DEPLOY.md) (one VM, Docker Compose, no GPU). In short:

```bash
# 1. create the bot account and its X Chat key (writes a mode-600 env file outside the repo)
X_APP_BEARER='<app bearer>' .venv/bin/python scripts/provision_bot.py \
    --handle forge3dbot --name "Forge 3D" --env-file /etc/xchat-forge/bot.env
# 2. add XAI_API_KEY, FORGE_3D_BACKEND and the limits from .env.example, then check it
set -a; . /etc/xchat-forge/bot.env; set +a
.venv/bin/python -m forge_bot.main --check-config
# 3. start (add --profile local3d for the self-hosted TripoSR worker)
FORGE_ENV_FILE=/etc/xchat-forge/bot.env docker compose -f docker/compose.yaml up -d --build bot
```

Every setting is listed in [`.env.example`](.env.example). Privacy: [`PRIVACY.md`](PRIVACY.md). Decisions,
evidence, test results, reviews and the live eval: [`docs/BUILD-NOTES.md`](docs/BUILD-NOTES.md).

## Image-to-3D backends

Set with `FORGE_3D_BACKEND`. The full license review is in [`docs/LICENSES.md`](docs/LICENSES.md).

| Backend | Model | License | Where it runs |
|---|---|---|---|
| `local` | TripoSR (stabilityai/TripoSR) | MIT code + weights | the self-hosted CPU worker in `workers/triposr` |
| `fal` | TRELLIS (`fal-ai/trellis`) | MIT model; fal lists it for commercial use | fal.ai, $0.02 a model (recommended for production speed) |
| `meshy` | Meshy "latest" | paid-plan outputs are customer-owned | meshy.ai |
| `threews` | three.ws Forge (service lane) | three.ws Terms; models attributed to the X user | three.ws |
| `disabled` | none | | models are off |

Self-hosted TRELLIS is deliberately absent: it needs nvdiffrast (non-commercial license). Hunyuan3D is absent:
its license excludes the EU, UK and South Korea.

## Cost per model

xAI costs as reported by the live API on 2026-12-19; the rest are estimates from price lists (details in
[`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md#cost-per-request-xai-measured-2026-12-19) and `docs/BUILD-NOTES.md`):

| Item | Per model |
|---|---|
| Grok vision triage (`grok-4.3`) | $0.001-0.004 (measured) |
| Grok Imagine reference (`grok-imagine-image-2.0`): photo edit / description | $0.07 / $0.04 (measured) |
| 3D: local TripoSR / fal TRELLIS / Meshy | $0 / $0.02 / ~$0.60 (price lists) |
| X API reads and sends | ~$0.21 (estimate; not measured) |
| **Total, photo** | **~$0.28 (local) / ~$0.30 (fal)** |
| animate (6 s, `grok-imagine-video-1.5-lite`) | +$0.19 (measured) |

The bot records the provider's own cost whenever a response carries it, and stops new work at
`DAILY_SPEND_CAP_USD`.

## Measured results

- **First real 3D run** (CC0 puppy photo, TripoSR on 4 shared vCPUs): 64,752 faces in 273.6 s. Turntable
  720x1280, 6 s, 144 frames: 58 s with 4 render processes. STL: watertight, one body, 80.0 mm, 1.8 s. TripoSR
  takes about 4 to 9 minutes a model on that machine.
- **Request parser:** 100% intent and argument accuracy on 251 labelled messages (dev 101, holdout 60,
  blind 90). The blind set was used to fix the parser after its first run (91.1%), so it no longer measures
  unseen text.
- **Live style eval** (Grok Imagine references, local TripoSR, `grok-4.3` grading, 5 subjects x 6 styles):

  | Date | Pass | Realistic | Toy | Clay | Low-poly | Statue | Plush | xAI cost |
  |---|---|---|---|---|---|---|---|---|
  | 2026-12-19 | 23/30 | 2/5 | 4/5 | 5/5 | 5/5 | 5/5 | 2/5 | $2.23 |
  | 2026-12-21, before the fixes | 22/30 | 3/5 | 4/5 | 5/5 | 3/5 | 5/5 | 2/5 | $2.23 |
  | 2026-12-21, after | 27/30 | 3/5 | 5/5 | 5/5 | 5/5 | 5/5 | 4/5 | $1.74 (some images reused) |

  Two photos no fix was tuned on: 11/12 (realistic 1/2, every other style 2/2), $0.89.

  The model now keeps the reference image's own colors and texture on the side it shows. Still weak: the realistic
  style on open wire shapes (the bot warns first), on drawings and on objects with gaps, which get filled in. Sides
  the picture doesn't show are plainer. Causes and fixes in
  [`docs/BUILD-NOTES.md`](docs/BUILD-NOTES.md#live-style-eval-second-round-2026-12-21).

## Privacy and safety

- Photos are re-encoded as JPEG without EXIF before anything else sees them, and are kept only as long as
  [`PRIVACY.md`](PRIVACY.md) says (by default 30 minutes after delivery, for follow-ups). `/delete` removes a
  person's data at once.
- Safety triage fails closed: if a check can't run, the request is refused. Minors, public figures, sexual
  content, violence, hate, weapons (including toys and replicas) and trademarks are refused.
- Logs carry ids, counts and timings, never message text, photos or keys.
- The build had three review passes, summarized in `docs/BUILD-NOTES.md`. To report a vulnerability, see
  [`SECURITY.md`](SECURITY.md).

## FAQ

**How do I turn a photo into a 3D model in X Chat?**
DM the bot a photo of one thing (a pet, a toy, a mug, a car, a drawing), pick a style, and it replies with a
turntable video, a still and the GLB file. You can also describe the thing in words, or send a link to a public
X post with a photo.

**Can I 3D-print the model?**
Yes. Reply `print` and the bot sends a watertight STL on a base, 80 mm tall by default. Ask for a height in plain
words, such as "print it 12 cm tall".

**What file formats do I get?**
A GLB (glTF binary) for 3D apps and AR viewers, an MP4 turntable video, a still image, and an STL on request.

**Do I need a GPU to run my own?**
No. The bot renders on the CPU with OSMesa, and the self-hosted TripoSR worker runs on the CPU too. The deploy
runbook targets one 2-4 vCPU VM with 4-8 GB of RAM (8 GB or more with the TripoSR worker). fal TRELLIS is the
faster option if you'd rather not wait minutes per model.

**Which image-to-3D models does it support?**
TripoSR (self-hosted), TRELLIS through fal.ai, Meshy, and three.ws Forge. New ones plug into the `ImageTo3D`
interface in `forge_bot/three_d/base.py`.

**Can I run the tests without X or xAI API keys?**
Yes. The suite uses the X Chat simulator in `sim/` (real chatxdk crypto on both ends), an xAI stand-in and a
test 3D worker, and no test needs a key. `scripts/chat.py` lets you chat with the bot the same way. To try the real Grok steps without an X account, see
[`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md).

**How do I build an X Chat bot with end-to-end encryption in Python?**
This repo is one worked example: `forge_bot/xchat/` handles chatxdk 0.8.4 keys, message requests, encrypted
media upload and download, and the activity stream, and `scripts/provision_bot.py` creates the bot account with
X's Bots API (`POST /2/bots`). `docs/RESEARCH.md` collects the X Chat API details with sources.

**What happens to my photos?**
They are cleaned, sent to xAI for the safety check and the reference image, and to the configured 3D service.
They're deleted on the schedule in `PRIVACY.md`. Nothing is used for training, and the bot never posts to X.

**Is this made by X or xAI?**
No. It's an independent bot built on their public APIs. X and xAI don't run or endorse it.

## Documentation

- [`docs/DEPLOY.md`](docs/DEPLOY.md): deploy runbook, profile text and operations
- [`docs/BUILD-NOTES.md`](docs/BUILD-NOTES.md): decisions, evidence, costs and reviews
- [`docs/LICENSES.md`](docs/LICENSES.md): license audit of every dependency, model and vendored file
- [`docs/SIMULATOR.md`](docs/SIMULATOR.md): the X Chat simulator and its known gaps
- [`docs/LIVE-TESTING.md`](docs/LIVE-TESTING.md): run it on one machine (simulator, local TripoSR, live xAI), models, measured costs, known limits
- [`docs/RESEARCH.md`](docs/RESEARCH.md): X Chat API, xAI API and image-to-3D research with sources
- [`eval/README.md`](eval/README.md): the style eval
- [`PRIVACY.md`](PRIVACY.md): what the bot keeps and for how long

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](SECURITY.md).

## License and credits

[Apache-2.0](LICENSE), Copyright (c) 2026 nirholas ([@nirholas](https://github.com/nirholas)). Portions of
`forge_bot/xchat/` derive from `xdevplatform/xchat-agent-skeleton` and follow `xdevplatform/xchat-grokbot-helper`,
both MIT, Copyright (c) 2026 X Corp.; their MIT notice is kept in [`NOTICE`](NOTICE). The vendored
`@google/model-viewer` bundle is Apache-2.0 (`forge_bot/web/LICENSE.model-viewer`). See
[`docs/LICENSES.md`](docs/LICENSES.md) for every dependency and model.

Made by three.ws.

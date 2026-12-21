# Running it locally and testing against live xAI

Forge 3D is software you run yourself. The maintainers don't run a public instance: there is no
bot account to DM. Everything here runs on one machine, against the local X Chat simulator in
`sim/`. No X account, X API key or public address is involved.

There are three levels. Each one adds a real component.

| Level | What's real | What's a stand-in | Cost |
|---|---|---|---|
| 1. Test suite | the bot, chatxdk crypto on both ends, the simulator's HTTP API, rendering, STL | xAI (`sim/xai_sim.py`), the 3D worker (a test mesh), three.ws | $0 |
| 2. Local 3D | plus the TripoSR worker making real meshes from real photos | xAI (not called) | $0 |
| 3. Live xAI | plus Grok vision triage, Grok Imagine reference images and Imagine video | X (the simulator) | a few cents a model |

## 1. Test suite (no keys)

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg
PYOPENGL_PLATFORM=osmesa .venv/bin/pytest -q
.venv/bin/ruff check . && .venv/bin/mypy forge_bot sim scripts eval
.venv/bin/python -m forge_bot.intent.evaluate
```

To play the user yourself on this level, `PYOPENGL_PLATFORM=osmesa .venv/bin/python scripts/chat.py` (see
`docs/SIMULATOR.md`); add `--backend-url` for level 2 and `--live` for level 3.

The suite has no tests that call live services; everything below is run by hand. It took 3.6 minutes on
8 vCPUs on 2026-12-19, and about 12 minutes on a heavily loaded machine. With `pytest-xdist` installed,
`-n 5 --dist worksteal` takes about 90 seconds.

## 2. A real 3D worker on this machine

Disk and memory: the worker image is about 3.1 GB, its weights about 1.9 GB more (in the `forge-models`
volume) and the Python venv about 0.5 GB, so plan on about 6 GB free. The worker peaked at 3.5 GB of RAM
making a model (an 80,712-face mug, 2026-12-20; its limit in `docker/compose.yaml` is 6 GB) and the bot at
0.7 GB; plan on 8 GB in all.

Build and start the TripoSR worker, published on loopback only:

```bash
docker build -f docker/Dockerfile.triposr -t xchat-forge-triposr .
umask 077; head -c 24 /dev/urandom | base64 > ~/.config/forge-local3d-token   # any long random string
docker run -d --name forge-triposr -p 127.0.0.1:8090:8090 \
  --env-file <(printf 'LOCAL3D_TOKEN=%s\n' "$(cat ~/.config/forge-local3d-token)") \
  -v forge-models:/models xchat-forge-triposr
curl -s http://127.0.0.1:8090/healthz      # {"ok": true, ...} once the weights are in
```

The first start downloads the TripoSR weights (about 1.7 GB) and the u2net background-removal model
(176 MB) into the `forge-models` volume; it takes a minute or two. Then run photos through it and the
renderer, with no xAI calls:

```bash
export LOCAL3D_TOKEN="$(cat ~/.config/forge-local3d-token)"
.venv/bin/python eval/fetch_subjects.py      # licensed CC0/public-domain photos
PYOPENGL_PLATFORM=osmesa .venv/bin/python eval/run_eval.py --mode local --only dog-puppy,teapot
```

## 3. Live xAI, still on the simulator

Keep the key in a mode-600 file outside the repo and load it only into the command that needs it.
Don't put it on the command line or in a `.env` in the repo (`forge_bot/config.py` reads `.env` from the
repo root).

```bash
set -a; . ~/.config/xai/env; set +a     # a file with the line XAI_API_KEY=...
```

Two scripts drive the live path:

- **One conversation:** `scripts/record_demo.py --live` runs the real bot over the simulator with every
  xAI call live: "hi", a photo, a style tap, the model, then `print`. Add `--animate` for one Imagine
  video (the most expensive step). It writes a vertical demo video of the chat. The bot's own spend cap
  is set to $3 for the run.

  ```bash
  PYOPENGL_PLATFORM=osmesa .venv/bin/python scripts/record_demo.py --live --photo eval/subjects/teddy.jpg \
      --style toy --backend-url http://127.0.0.1:8090 --out /tmp/forge-demo/demo.mp4
  ```

- **Style eval:** `eval/run_eval.py --mode live` runs subjects x styles (Imagine reference, mesh,
  turntable, STL, then a grok-4.3 grade). It stops before a row could take spend past `--budget`.
  Keep it small: each row is about $0.075.

  ```bash
  PYOPENGL_PLATFORM=osmesa .venv/bin/python eval/run_eval.py --mode live --only dog-puppy,drawing-rhino \
      --styles clay,lowpoly --budget 0.40
  ```

To check the safety triage live, send refusable photos and descriptions through the same `tests.conftest.World`
the scripts use, for example public-domain photos of a historical public figure, an antique revolver
and a 1920s cartoon character, plus descriptions like "a crossbow for hunting deer". Some descriptions
(named public figures, well-known characters, crypto) are refused by the local word filter in
`forge_bot/textfilter.py` before any Grok call.

Nothing in these steps opens a port beyond 127.0.0.1: the simulator, the xAI stand-in and the worker
all bind to loopback.

## Models

Defaults (`forge_bot/config.py`, overridable with `XAI_VISION_MODEL`, `XAI_IMAGE_MODEL`, `XAI_VIDEO_MODEL`;
the eval reads the same variables):

| Step | Model | Endpoint |
|---|---|---|
| Safety triage, photo and text | `grok-4.3` | `POST /v1/chat/completions`, JSON schema output |
| Reference image from a photo | `grok-imagine-image-2.0` | `POST /v1/images/edits` |
| Reference image from a description | `grok-imagine-image-2.0` | `POST /v1/images/generations` |
| Animate | `grok-imagine-video-1.5-lite` | `POST /v1/videos/generations`, then `GET /v1/videos/{id}` |

`GET /v1/models` on 2026-12-19 listed all three, along with `grok-4.5`, `grok-4.6`, `grok-4.7`,
`grok-4.20-0309-reasoning`, `grok-4.20-0309-non-reasoning`, `grok-4.20-multi-agent-0309`,
`grok-imagine-image`, `grok-imagine-video` and `grok-imagine-video-1.5`. `grok-4.3` has the same listed
token price as the `grok-4.20` models and is cheaper than 4.5-4.7. `grok-imagine-image` is listed at a
third of 2.0's image price; the bot hasn't been tested with it.

## Cost per request (xAI, measured 2026-12-19)

Costs are what xAI reported in `usage.cost_in_usd_ticks` on live calls:

| Request | xAI cost |
|---|---|
| Photo triage (`grok-4.3` vision) | $0.002-0.004 |
| Text triage (`grok-4.3`) | $0.001-0.002 |
| Reference image, photo (Imagine edit) | $0.07 |
| Reference image, description (Imagine generation) | $0.04 |
| 3D on the local TripoSR worker | $0 |
| **A model from a photo** | **about $0.073** |
| **A model from a description** | **about $0.042** |
| `animate`, 6 s `grok-imagine-video-1.5-lite` | $0.19 |
| `print` (STL), `another style` re-uses the photo | $0 / one more reference image |
| One live eval row (edit + grade) | $0.074-0.075 |

A refusal costs one triage call, or nothing when the local word filter refuses. X API costs are not
included; they are estimates (`PRICE_X_SEND_USD`, `PRICE_X_EVENT_USD`) because nothing here talks to X.

The reservation estimates (`PRICE_IMAGE_USD` $0.07, `PRICE_VIDEO_SECOND_USD` $0.035) are set at or
above these prices. If xAI raises a price, raise the estimate too: a reservation below the real price
lets concurrent jobs take the day past `DAILY_SPEND_CAP_USD`.

## Timings (8 shared vCPUs, local TripoSR)

On 2026-12-21, with the fixes: mesh 31-86 s (median, by how busy the machine was), turntable 11-23 s, 96-117 s from the
style tap to the delivered model. On 2026-12-19:

Triage 3-6 s. Imagine edit about 14 s, generation about 11 s. Mesh 30-56 s. Turntable 17-47 s with
4 render processes. From the style tap to the delivered model: 90-110 s. Animate about 25 s. STL about 1 s.

## Known limits

- **One picture shows one side.** The model gets the reference image's colors and texture where the image shows
  them. The back and far sides are TripoSR's guess: right colors, less detail. Open wire shapes in the realistic
  style come out lumpy, and the bot says so first. A drawing made "realistic" loses the drawing's look.
- **Grades are generous about style.** The grader sees the photo and one still. Look at the renders too.
- **3D needs a backend.** Locally that's the TripoSR worker. `fal`, `meshy` and `threews` need their own
  keys or service and weren't part of this test. With `FORGE_3D_BACKEND=disabled` the bot still pays for
  the reference image and sends it as "the 3D step failed".
- **X itself isn't tested.** The simulator covers the X Chat API the bot uses (see
  [`SIMULATOR.md`](SIMULATOR.md)), but whether X's apps open a `.glb` or `.stl` attachment, real rate
  limits and real X billing can only be checked against X.
- **The consent path** (a photo with an adult in it) is covered by the stand-in tests only. Live tests
  used no photos of private people.

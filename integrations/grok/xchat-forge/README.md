# Forge for X Chat

DM a photo or a description of anything to the bot in **X Chat** (X's end-to-end encrypted
messaging) and get back a **real 3D model**:

- a still of the model and a **turntable video** rendered from the actual mesh (it can't warp,
  and it loops seamlessly), sized for posting on X;
- the **GLB** file, which opens in 3D apps and AR viewers;
- on request, a **printable STL**: watertight, on a base, scaled to 80 mm;
- optional styles (realistic, toy, clay, low-poly, statue, plush), an **animate** button
  (Grok Imagine video), and **another style** without re-sending the photo;
- plain-language follow-ups ("make it dance", "print it 12 cm tall", "make it clay"), parsed
  locally (`forge_bot/intent`, scored on 251 labelled messages) so a request is never mistaken for
  a description and sent to a paid generation;
- a link to a public X post with a photo works like sending the photo.

It is an independent bot built on public APIs: the X API (X Chat, chat media, activity stream,
Bots API), xAI (Grok vision for safety, Grok Imagine for the reference image) and a pluggable
image-to-3D backend. X and xAI don't run or endorse it.

```
photo / text ──► safety triage (local filter + Grok vision/text, fails closed)
             ──► style (quick-reply buttons) ──► consent check if a person is in the photo
             ──► Grok Imagine reference image ──► image-to-3D (TripoSR | fal TRELLIS | Meshy | three.ws) ──► GLB
             ──► turntable MP4 + still (OSMesa, CPU) ──► encrypted reply: image + video, GLB file
             ──► print: watertight STL on a base · animate: Imagine video · another style
```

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
| `scripts/provision_bot.py` | creates the bot with `POST /2/bots` and registers its X Chat key |

## Run the tests

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg        # turntable rendering (OSMesa) and encoding
PYOPENGL_PLATFORM=osmesa .venv/bin/pytest -q
.venv/bin/ruff check . && .venv/bin/mypy forge_bot sim scripts eval
```

The suite runs the real bot against the simulator: a person with their own chatxdk identity
sends photos and text, the bot decrypts, triages, generates (xAI stand-in, test 3D worker),
renders, encrypts and replies with media, and the test decrypts and checks every message.

## Deploy

See `docs/DEPLOY.md` (one VM, Docker Compose, no GPU). Privacy: `PRIVACY.md`. Security review:
`SECURITY-REVIEW.md`. Decisions, evidence and open items: `LEDGER.md`.

Made by three.ws.

# Embody — give your agent a 3D body in one paid call

An agent on any framework calls `POST /api/x402/embody`, pays **$1 USDC** and
gets back an embeddable, animated, voiced 3D presence: a rigged GLB, a durable persona that reloads by id in any
future session, a voice, and a copy-paste `<iframe>` embed for any website.

No account, no wallet setup beyond the x402 payment itself, no API key.

## Why this exists

Embody makes avatar creation available over x402: any autonomous agent can get a
3D body and drop the embed on its site in a single HTTP call.

## The call

```
POST https://three.ws/api/x402/embody
```

Body:

| Field | Required | Notes |
| ----- | -------- | ----- |
| `name` | yes | Display name, ≤64 chars. |
| `prompt` | one of | Text description of the body to generate, ≤600 chars. |
| `image_url` | one of | A reference image URL to reconstruct into 3D. Provide **exactly one** of `prompt` / `image_url`. |
| `personality` | no | Flavor text stored on the persona, ≤600 chars. |
| `voice` | no | A TTS voice id (see `GET /api/tts/voices`). Defaults to `nova`. |

Response (`200`):

```json
{
  "agent_id": "persona_8f2a1c9d4be6f70a1b2c",
  "glb_url": "https://three.ws/cdn/personas/persona_8f2a1c9d4be6f70a1b2c.glb",
  "viewer_url": "https://three.ws/viewer?src=…",
  "profile_url": "https://three.ws/embodiment/embed?persona=persona_8f2a1c9d4be6f70a1b2c&glb=…&name=Nova+Scout&state=idle",
  "embed_html": "<iframe src=\"https://three.ws/embodiment/embed?persona=persona_8f2a1c9d4be6f70a1b2c&glb=…&name=Nova+Scout&state=idle\" width=\"480\" height=\"640\" …></iframe>\n<p …><a href=\"https://three.ws/viewer?src=…\">Nova Scout</a>, 3D agent made on <a href=\"https://three.ws/forge\">three.ws</a></p>",
  "reload_url": "https://three.ws/api/mcp3d/persona?id=persona_8f2a1c9d4be6f70a1b2c",
  "voice": "nova",
  "rigged": true,
  "name": "Nova Scout"
}
```

- **`agent_id`** is a durable persona id. Reload the exact same body in any future
  session with `GET /api/mcp3d/persona?id=<agent_id>` (`reload_url`).
- **`embed_html`** is the real one-tag embed — drop it into any page and the body
  renders, idles, lip-syncs, and emotes (the same embodiment component the 3D
  Studio uses). A visible one-line credit linking to three.ws follows the iframe.
- **`profile_url`** is the hosted presence page the iframe frames. It carries the
  persona id plus the persisted GLB URL, the display name and `state=idle`, so the
  page renders the body without a second lookup.
- **`rigged`** is `true` when the auto-rig succeeded. A model that can't be
  skeleton-rigged (e.g. a non-humanoid prop) falls back to the un-rigged mesh and
  `rigged` is `false` — never a broken T-pose.

## Payment & failure semantics

Embody is **synchronous and settles on delivery**. The generate → rig → persona
chain runs inside the single paid request, and payment is captured only when a
finished body is returned. If generation times out or fails, the payment is
verified but **never settled** — you are not charged for a body you didn't get.
There are no orphaned paid jobs, and the returned bundle is complete on the one
call. Because the chain is real GPU work, allow up to a few minutes for the
response.

## Example

```bash
# 1. Unpaid call returns a 402 challenge with the accepts[] (Solana + Base).
curl -si https://three.ws/api/x402/embody \
  -H 'content-type: application/json' \
  -d '{"name":"Nova Scout","prompt":"a friendly explorer robot in a teal jumpsuit","voice":"nova"}'

# 2. Settle the challenge with your x402 client (see docs/x402-buyer.md), then
#    re-send with the X-PAYMENT header. On success you get the bundle above.
#
# 3. Reload the body later by id:
curl -s "https://three.ws/api/mcp3d/persona?id=persona_8f2a1c9d4be6f70a1b2c"

# 4. Drop the returned embed_html into any web page — the avatar renders and idles.
```

## Related

- [Live embodiment](./mcp-studio.md) — the 3D Studio tools that persist and drive a body in chat.
- [x402 Paid Endpoints](https://three.ws/docs/x402-endpoints) — the full paid catalog and pricing.
- [x402 Buyer Client](https://three.ws/docs/x402-buyer) — how to settle a 402 challenge from code.
- [Avatar creation](./avatar-creation.md) — generate a rigged avatar in the web UI.

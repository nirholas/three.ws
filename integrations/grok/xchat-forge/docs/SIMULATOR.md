# The X Chat simulator (`sim/`)

`xdevplatform/playground` (checked 2026-12-18) simulates X API v2 from the OpenAPI spec, but has no
X Chat semantics: no conversation keys, no encrypted events, no chat media, no message requests.
`sim/server.py` implements the endpoints this bot uses, with real chatxdk on both ends.

## Chat with the bot yourself

`scripts/chat.py` puts you in the user's seat: it starts the simulator, the xAI stand-in and the bot (the
same world the tests build in `tests/conftest.py`), reads lines from stdin and prints the bot's replies. Every
image, video, GLB and STL the bot sends is decrypted and saved under `--out` (default `chat-out/`).

```bash
PYOPENGL_PLATFORM=osmesa .venv/bin/python scripts/chat.py
```

| You type | What happens |
|---|---|
| any text, `/help`, `print`, `make it dance` | sent to the bot as a DM |
| `:photo PATH [caption]` | sends the photo (with a caption) |
| `:tap ID`, `:tap LABEL` or `:tap N` | taps a button on the bot's last message with buttons |
| `:burst N TEXT` | sends TEXT N times at once (rate limit, busy replies); `{i}` in TEXT counts 1..N |
| `:spend` | the bot's spend ledger for today (simulated unless `--live`) |
| `:quit` or Ctrl-D | stops and cleans up |

It reads stdin, so a script works too: `printf 'a mug\n:tap clay\nprint\n' | python scripts/chat.py`
(input lines are echoed when stdin isn't a terminal). Options: `--backend-url http://127.0.0.1:8090` uses a
real TripoSR worker (token from `LOCAL3D_TOKEN`, full-size turntable), `--live` sends the xAI steps to the
real API with `XAI_API_KEY` from the environment under a `--budget` cap (paid; see `LIVE-TESTING.md`), and
`--env KEY=VALUE` overrides any bot setting from `.env.example` (for example `--env RATE_LIMIT_PER_MIN=0`).

Without `--live` the safety check is the stand-in's fake one (below): don't read anything about safety
into a keyless chat.

## What it does like the real API

| Area | Behavior |
|---|---|
| Events | stored in the server envelope (sequence id, message id, sender, conversation, created_at, detail, signature; `sim/thrift.py`), returned newest first with `meta.conversation_key_events`, paged with `meta.next_token` / `pagination_token` |
| Keys | `POST /2/chat/conversations/{id}/keys` (id = recipient or the pair) checks every member and every connected-app owner has a copy (`invalid-participant-key-list` otherwise) and stores a signed KeyChange event |
| Send | `POST .../messages` needs all four fields; refuses a thread with no key (`encryption-required`) and a send under a stale key version (`conversation-key-out-of-date`, read from the create event's field 101) |
| Message requests | a stranger's first message is plain text, is left out of `GET /2/chat/conversations` (`meta.has_message_requests`), and arrives on the stream with `is_message_request: true`; keys can't be added until `POST /2/chat/message_requests/{id}/accept` |
| Media | initialize (colon id, `total_bytes` up to 100 MB) / append (base64, segment 0-999) / finalize (`num_parts` string, size must match) / download returns the stored ciphertext |
| Activity | `POST /2/activity/subscriptions`, `GET /2/activity/stream` (app bearer only) as chunked newline-delimited JSON with keep-alives |
| Bots | `POST /2/bots` (app bearer; idempotent on handle; rotates the token), `PUT /2/bots/{id}` |
| Faults | `state.fail_next(method, path_regex, status, body, headers, count)` for 429s with `retry-after`, 5xx, problem types |
| Posts | `state.add_post(id, author, text, photos, protected)`; `GET /2/tweets/{id}` with `expansions=attachments.media_keys` returns the photo keys and URLs, a private or missing post answers the documented not-found error object; `GET /sim/media/{key}` serves the photos without a token, like X's public media host (ported from nirholas/forge-xchat) |
| three.ws | `sim/threews_sim.py` is a separate stand-in for the three.ws Forge service lane: service key and `x-three-acting-for` checks, per-person allowance (`429 subject_quota_exceeded`), presigned uploads, queued jobs, per-person listing and scoped delete |

## Known gaps versus the real API

- No 24-hour or per-app rate-limit windows (only injected 429s).
- Media is not checked against the message that references it (the real server ties uploads to
  `message_id`); the bot follows the documented order anyway.
- Delete, read receipts, reactions, edits, groups and connected-app *mode* are not simulated
  (the bot does not use them; connected-app key copies are).
- Whether X clients open a `.glb` / `.stl` sent as `media_type` 5 can't be simulated. That needs a
  live check on X's apps.
- Billing is not simulated; costs are estimated in `docs/BUILD-NOTES.md` from the published price list.

## The xAI stand-in (`sim/xai_sim.py`)

Not a recording. It answers in the shapes documented at docs.grok.com (fetched 2026-12-18): chat
completions with a JSON answer, `b64_json` images, async video with `pending` (HTTP 202, as the live
API answers) then `done`, and `usage.cost_in_usd_ticks` at the prices the live API reported on
2026-12-19 (an edit $0.07, a generation $0.04, a 6 s lite video $0.19).

Its safety check is **fake** and permissive, so keyless demos and chats work with real photos: any
ordinary photo is "one clear object, nothing flagged", with the description
`an object (simulated check: local xAI stand-in, no key)`. Refusals come only from explicit fixtures:
a photo of one solid color from `COLOR_SCENARIOS` (`scenario_photo("minor")` and so on: person, minor,
public figure, nudity, weapon, unclear), and keywords in a description or caption (`crossbow`, `gore`,
`sonic`, ...). A real photo is never one solid color, so its average color can't pick a refusal by
accident (a grey museum cup used to come out as "nude"). Costs it reports are simulated: nothing is
charged. The same flows were run against the live API on 2026-12-19 (see `LIVE-TESTING.md`).

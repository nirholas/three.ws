# The X Chat simulator (`sim/`)

`xdevplatform/playground` (checked 2026-12-18) simulates X API v2 from the OpenAPI spec, but has no
X Chat semantics: no conversation keys, no encrypted events, no chat media, no message requests.
`sim/server.py` implements the endpoints this bot uses, with real chatxdk on both ends.

## What it does like the real API

| Area | Behavior |
|---|---|
| Events | stored in the server envelope (sequence id, message id, sender, conversation, created_at, detail, signature; `sim/thrift.py`), returned newest first with `meta.conversation_key_events` |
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
2026-12-19 (an edit $0.07, a generation $0.04, a 6 s lite video $0.19). Scenarios (person, minor,
public figure, nudity, weapon, unclear) are selected by the test photo's color, so tests are
deterministic. The same flows were run against the live API on 2026-12-19 (see `LIVE-TESTING.md`).

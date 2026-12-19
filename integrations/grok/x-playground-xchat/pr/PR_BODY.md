Title: Add X Chat simulation (/2/chat, public keys, activity stream)

## What this adds

A stateful simulation of X Chat, so an X Chat bot can be developed and
tested against the playground, in CI as well, with no X account, no real keys
and no API credits:

- **Every X Chat route in the X API OpenAPI spec 2.175** (56 operations, plus the Chat XDK feature-switch route):
  `/2/chat/*` (1:1 and group conversations, events, keys, messages, reactions,
  edits, deletes, read/unread, typing, mute/archive, disappearing messages,
  screen capture, group admin/invite/join flows, message requests, settings,
  chunked media upload and download), `/2/users/public_keys` and
  `/2/users/{id}/public_keys` (connected apps included), and
  `/2/activity/subscriptions` + `/2/activity/stream`. `receives_your_chat`
  and `receives_your_dm` are filled on the user lookup routes.
- **Real encryption, never on the server.** `internal/xchat` is a pure-Go port
  of the Chat XDK wire format (Thrift binary, ECIES P-256, XSalsa20-Poly1305,
  HKDF per-message keys, secretstream media, P-256 signatures, signature
  layouts v2-v11). The server only stores what clients post, wraps it in the
  `MessageEvent` envelope with snowflake sequence ids, and verifies signatures
  against registered signing keys, as X does.
- **Simulated users that are real clients.** A management API under
  `/xchat/*` creates users with test keys and tokens, and makes them send
  text and photos, react, edit, delete, create and change groups, rotate keys
  and accept message requests, all through the X API routes with their own
  token. A test can say "alice sends the bot a photo" in one request and read
  the bot's reply back decrypted and signature-checked.
- **Errors and limits shaped like the API:** X API problem documents
  (`missing-scopes`, `unsupported-authentication`,
  `conversation-key-out-of-date`, `recipient-key-changed`,
  `encryption-required`, `recipient-not-messageable`, `response-too-large`,
  ...), per-route rate limits with `x-rate-limit-*`, 24-hour headers and
  `retry-after`, the documented 75 / 15 min message-request limit, and media
  size limits, all adjustable at runtime so tests can trip them on purpose.

Test keys are labeled everywhere (`playground-xchat-` tokens, a
`PLAYGROUND TEST KEYS` warning with every private key, Juicebox realms on
`.invalid`), and the X Chat code never contacts X.

## Why

Anyone building an X Chat bot today has to test against production, with
real accounts and real encryption keys. That is slow, uses real credits and
real people's inboxes, and can't run in CI. The details that make X Chat hard
(two conversation id forms, per-message keys, key versions, connected apps,
signed group changes, base64 media envelopes) are exactly what a simulator
has to get right to be useful, so this PR checks them against the real Chat
XDK.

## How it was tested

- `go test ./internal/xchat/...`: wire format, crypto and signatures,
  including known-answer vectors captured from `chatxdk`.
- `go test ./internal/playground -run TestXChat`: 87 tests / 285 subtests
  covering every route and its errors. Every response is validated against
  the OpenAPI spec subset in `internal/playground/testdata/xchat_openapi.json`
  (strict about undocumented members). Also clean under `-race`.
- `scripts/xchat/test_crosscheck.py`: Go-made keys, messages, reactions,
  edits, media and group actions decrypt and verify in the real `chatxdk`
  0.8.4 and 0.5.2, and the other way round (15 tests).
- `scripts/xchat/e2e/test_skeleton_e2e.py`: runs the
  [`xchat-agent-skeleton`](https://github.com/xdevplatform/xchat-agent-skeleton)
  bot unmodified except for a base-URL override, as a separate process,
  offline, with a local stand-in for the xAI API. A simulated user sends it
  encrypted text, an encrypted photo and `/imagine`; the bot decrypts them,
  replies, and the user decrypts and verifies the replies, including the
  generated image byte for byte. Recording attached.
- `go vet ./...` and `govulncheck ./...` (0 vulnerabilities affecting the
  code). The one vet finding (`handlers_unified.go` lock copy) and the one
  failing test (`TestFormatSingleValidationError`) are already on `main`.

Two things the end-to-end test turned up in the skeleton, prepared as
separate small patches in `scripts/xchat/e2e/`: it hard-codes
`https://api.x.com` (patch adds `X_API_BASE_URL` / `XAI_API_BASE_URL`), and
it drops inbound photos because the Chat XDK returns `content.attachments` as
the Thrift union (`{"media": {...}}`), which also happens against production.

## Docs

- README: a short X Chat section.
- `docs/xchat.md`: routes, authentication, id forms, the management API,
  errors and limits, and what the simulation does not do.
- `docs/xchat-ci.md`: testing an X Chat bot in CI, with a GitHub Actions
  example and the skeleton end-to-end run.

## Limits (also in docs/xchat.md)

- Juicebox is not simulated; bots load the private key blob instead of
  unlocking with a PIN.
- Pinned messages are always empty (the API has no route that creates pins).
- Key changes signed at v6+ and group admin-settings changes are stored
  without signature verification, as on X (the server never sees the
  plaintext key; the Chat XDK has no payload for admin settings).
- OAuth 1.0a app permissions and Enterprise-only access levels are not
  modeled; rate limits other than message requests are simulator defaults.
- Only the X Activity stream is simulated (not Account Activity webhooks).
- X Chat state is in memory (cleared by `/state/reset`, `DELETE /state` and
  `/state/import`; not saved by state persistence).
- Undocumented behavior is a simulator choice and documented as such (for
  example, the lowest remaining user id becomes admin when the last admin
  leaves without promoting anyone).

## Notes for review

- New dependency: `golang.org/x/crypto` v0.33.0 (secretbox, chacha20,
  poly1305, hkdf), the newest release compatible with the module's `go 1.21`
  directive.
- Changes to existing files are small: dispatch in `handlers.go` and
  `handlers_unified.go`, X Chat reset in `state_handlers.go`, and
  `/2/users/me` returning the token's user.
- Commits are split by layer: crypto port, its tests and cross-checks, the
  server simulation, wiring, tests, end-to-end test, docs.

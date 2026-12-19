# X Chat simulation

The playground simulates X Chat, the end-to-end encrypted messaging API under
`/2/chat/*`, together with the public-key routes (`/2/users/{id}/public_keys`)
and the X Activity routes a bot uses to find new messages
(`/2/activity/subscriptions`, `/2/activity/stream`). An X Chat bot can be
developed and tested against it, in CI as well, with no X account, no real
keys and no API credits.

The simulation is stateful and faithful at the wire level:

- **Real encryption.** Simulated users are real X Chat clients. They hold
  P-256 identity and signing keys, encrypt conversation keys to each
  participant (ECIES), encrypt messages (v0 conversation-key messages and v1
  per-message keys), sign every event, and encrypt media with libsodium
  secretstream, all through a pure-Go port of the Chat XDK wire format
  (`internal/xchat`). The ciphertext they produce opens in the real `chatxdk`
  Python package, and ciphertext `chatxdk` produces opens in the playground
  (see `scripts/xchat/README.md`).
- **The server never decrypts.** As on X, the playground only stores what
  clients post. It wraps each event in the Thrift `MessageEvent` envelope
  with a snowflake sequence id, verifies message and action signatures
  against the signer's registered signing key, and fills
  `signing_public_key` in v1 signing-key lists.
- **Shapes match the X API.** Every response is checked in the test suite
  against the X API OpenAPI spec (version 2.175), and errors are X API
  problem documents (`https://api.x.com/2/problems/...`).

> **Test keys only.** Every key, token and Juicebox configuration the
> playground creates is for local testing. Private keys come with the
> warning `PLAYGROUND TEST KEYS: ...`, tokens start with `playground-xchat-`,
> and Juicebox realms use the reserved `.invalid` domain, so nothing can be
> mistaken for, or reach, a real X service. Never use them with real
> accounts, and never load real keys into the playground.

## Quick start

```bash
playground start --port 8080
B=http://localhost:8080

# Two simulated users: each gets a user id, an OAuth 2.0 token, a registered
# key pair, the private key blob a bot loads (CHAT_PRIVATE_KEYS_B64) and its
# public_key_version (CHAT_SIGNING_KEY_VERSION).
curl -s -X POST $B/xchat/users -d '{"username": "mybot"}'
curl -s -X POST $B/xchat/users -d '{"username": "alice"}'

# The bot follows alice, so her messages go to its inbox rather than to
# message requests.
curl -s -X POST $B/xchat/follows -d '{"source_user_id": "<bot id>", "target_user_id": "<alice id>"}'

# alice sends the bot an encrypted message (she creates the conversation
# key, encrypts and signs, and posts through the X API routes).
curl -s -X POST $B/xchat/users/<alice id>/messages -d '{"to": "<bot id>", "text": "hi bot"}'

# The bot reads its inbox and the encrypted events with its own token,
# exactly as against api.x.com.
curl -s -H "Authorization: Bearer <bot token>" "$B/2/chat/conversations"
curl -s -H "Authorization: Bearer <bot token>" "$B/2/chat/conversations/<alice id>/events"

# Read the conversation as any simulated user, decrypted and verified.
curl -s $B/xchat/users/<bot id>/conversations/<alice id>/messages
```

Before a first message, a bot can check
`GET /2/users/{id}?user.fields=receives_your_chat` (also on `/2/users`,
`/2/users/me` and `/2/users/by/username/{username}`): the simulation fills
`receives_your_chat` (`encrypted`, `unencrypted` or `none`) and
`receives_your_dm` for the authenticated user. This needs the OpenAPI spec
loaded, as the user routes are the upstream playground's.

Point the bot at the playground: set its X API base URL to
`http://localhost:8080` (with the Python `xdk`, `Client(base_url=...)`), and
set `CHAT_XDK_API_BASE_URL=http://localhost:8080` so the Chat XDK reads its
feature switches from the playground (`GET /2/chat/features`).

## Authentication

- **Simulated user tokens** (`playground-xchat-<user_id>-<random>`) act as
  that user, as OAuth 2.0 user-context tokens with the scopes they were
  issued with. `POST /xchat/users` returns one; `POST /xchat/tokens` issues
  more, with chosen scopes or for another app id. A token missing a scope a
  route needs gets the X API's 403 `missing-scopes` problem.
- **App-Only tokens** (`playground-xchat-app-<app_id>-<random>`, from
  `POST /xchat/tokens {"app_only": true}`) are for `GET /2/activity/stream`
  and the other App-Only routes. Using one on a user-context route returns
  403 `unsupported-authentication`, and the other way round as well.
- **Any other credentials** keep the upstream playground behavior: they act
  as the default playground user and skip scope checks. With
  `auth.disable_validation` set, requests without credentials are accepted
  too.
- A missing or unknown token gets the X API's bare 401.

## Conversation ids

As on X:

- REST paths take the hyphen form of a 1:1 conversation (`low-high`) or the
  bare id of the other participant; groups are `g<digits>`.
- Events and signatures carry the colon form (`low:high`). Chat media
  upload bodies take the colon form, the hyphen form or the bare peer id;
  chat media download takes the hyphen form.
- A colon in a REST path is rejected with 400 `invalid-request`.

## Routes

| Route | operationId | Auth | OAuth 2.0 scopes |
|---|---|---|---|
| `GET /2/chat/features` | (Chat XDK feature switches) | none |  |
| `GET /2/users/public_keys` | getUsersPublicKeys | user | `dm.read` `tweet.read` `users.read` |
| `GET /2/users/{id}/public_keys` | getUsersPublicKey | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/users/{id}/public_keys` | addUserPublicKey | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations` | getChatConversations | user | `dm.read` `users.read` |
| `POST /2/chat/conversations/group` | createChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/group/initialize` | initializeChatGroup | user | `dm.write` |
| `DELETE /2/chat/conversations/{id}` | deleteChatConversationLegacy | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}` | getChatConversation | user | `dm.read` `tweet.read` `users.read` |
| `PUT /2/chat/conversations/{id}` | updateChatGroup | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}/admin_requests` | getChatGroupAdminRequests | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/admin_requests` | createChatGroupAdminRequest | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/admin_requests/{user_id}/approve` | approveChatGroupAdminRequest | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/admin_requests/{user_id}/reject` | rejectChatGroupAdminRequest | user | `dm.write` `tweet.read` `users.read` |
| `PUT /2/chat/conversations/{id}/admin_settings` | updateChatGroupAdminSettings | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/admins` | addChatGroupAdmins | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/admins/remove` | removeChatGroupAdmins | user | `dm.write` `tweet.read` `users.read` |
| `DELETE /2/chat/conversations/{id}/archive` | unarchiveChatConversationLegacy | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/archive` | archiveChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/delete` | deleteChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}/events` | getChatConversationEvents | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/invite` | enableChatGroupInvite | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/invite/disable` | disableChatGroupInvite | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}/invites/{token}` | getChatGroupInvite | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/join_requests` | createChatGroupJoinRequest | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/join_requests/reject` | rejectChatGroupJoinRequests | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}/keys` | getChatConversationKeys | user | `dm.read` |
| `POST /2/chat/conversations/{id}/keys` | addConversationKeys | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/members` | addChatGroupMembers | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/members/remove` | removeChatGroupMembers | user | `dm.write` `tweet.read` `users.read` |
| `PUT /2/chat/conversations/{id}/message_ttl` | updateChatConversationMessageTtl | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/message_ttl/remove` | deleteChatConversationMessageTtl | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/messages` | sendChatMessage | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/messages/delete` | deleteChatMessages | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/mute` | muteChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/conversations/{id}/pinned_messages` | getChatConversationPinnedMessages | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/read` | markChatConversationRead | user | `dm.write` `tweet.read` `users.read` |
| `PUT /2/chat/conversations/{id}/screen_capture` | updateChatConversationScreenCapture | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/typing` | sendChatTypingIndicator | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/unarchive` | unarchiveChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/unmute` | unmuteChatConversation | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/conversations/{id}/unread` | markChatConversationUnread | user | `dm.write` `tweet.read` `users.read` |
| `POST /2/chat/media/upload/initialize` | chatMediaUploadInitialize | user | `media` |
| `POST /2/chat/media/upload/{id}/append` | chatMediaUploadAppend | user | `media` |
| `POST /2/chat/media/upload/{id}/finalize` | chatMediaUploadFinalize | user | `media` |
| `GET /2/chat/media/{id}/{media_hash_key}` | chatMediaDownload | user | `media` |
| `GET /2/chat/message_requests` | getChatMessageRequests | user | `dm.read` `tweet.read` `users.read` |
| `GET /2/chat/message_requests/{id}` | getChatMessageRequest | user | `dm.read` `tweet.read` `users.read` |
| `POST /2/chat/message_requests/{id}/accept` | acceptChatMessageRequest | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/chat/settings` | getChatSettings | user | `dm.read` `tweet.read` `users.read` |
| `PUT /2/chat/settings` | updateChatSettings | user | `dm.write` `tweet.read` `users.read` |
| `GET /2/activity/stream` | activityStream | App-Only |  |
| `DELETE /2/activity/subscriptions` | deleteActivitySubscriptionsByIds | App-Only |  |
| `GET /2/activity/subscriptions` | getActivitySubscriptions | user or App-Only | `tweet.read` |
| `POST /2/activity/subscriptions` | createActivitySubscription | user or App-Only | per event type (see below) |
| `DELETE /2/activity/subscriptions/{subscription_id}` | deleteActivitySubscription | user or App-Only |  |
| `PUT /2/activity/subscriptions/{subscription_id}` | updateActivitySubscription | user or App-Only |  |

Creating an activity subscription with a user-context token needs the
scope that matches the event type (`dm.read` for `chat.*` and `dm.*`, `like.read`,
`mute.read`, `block.read`, `follows.read` for `subscriptions.*`,
`broadcast.read`, otherwise `tweet.read`).

The simulation delivers these X Activity events from X Chat activity:
`chat.received` and `chat.sent` (plain-text message requests carry
`is_message_request: true`), `chat.conversation.join`,
`chat.conversation.member_added`, `chat.conversation.member_removed`,
`chat.conversation.admin_added`, `chat.conversation.admin_removed`,
`chat.update.group_name` and `chat.update.restrictions`, with the
documented tags and the sender's and subscribed user's profiles in
`includes.users`. The stream is
newline-delimited JSON with keep-alive newlines, and `backfill_minutes`
(0-5) replays the last five minutes.

## Management and seeding API

Everything under `/xchat/` is part of the playground, not of the X API. It
needs no credentials. Simulated users act only through the X API routes
above, with their own token, so a seeded conversation is exactly what a real
client would have produced.

| Route | What it does |
|---|---|
| `GET /xchat/config` | Current settings: feature switches, rate limits per operationId, size limits, stream keep-alive. |
| `PUT /xchat/config` | Change any of them, for example `{"features": {"v1_send": false}}`, `{"rate_limits": {"sendChatMessage": {"limit": 2, "window_sec": 60}}}`, `{"media_download_max_bytes": 1024}`. Resets rate-limit counters. |
| `POST /xchat/reset` | Remove every X Chat user, token, conversation, upload and subscription. `POST /state/reset` and `DELETE /state` do the same. |
| `POST /xchat/users` | Create a user. Body (all optional): `id`, `username`, `name`, `scopes` (default: `dm.read dm.write tweet.read users.read media offline.access`), `keys` (default `true`; `false` makes a user who has not set up X Chat), `verified`, `low_quality`, `follows`, `followed_by`, `connected_apps` (`[{"owner_id", "client_app_id"}]`). With the `id` of an existing playground user (seeded, imported, or kept by state persistence), it sets up X Chat for that user. Returns `user_id`, `access_token`, `public_key_version`, `private_keys_b64`, `juicebox_config` and the test-key `warning`. |
| `POST /xchat/tokens` | Another token: `{"user_id", "scopes", "app_id"}` or `{"app_only": true, "app_id"}`. |
| `POST /xchat/follows` | `{"source_user_id", "target_user_id"}`. Who follows whom decides whether a message is a message request. |
| `POST /xchat/users/{id}/messages` | Send `{"to": user_id}` or `{"conversation_id": ...}` with `text` and/or `image_base64` (+ `filename`), optional `ttl_msec` and `v0`. Creates the conversation key when needed, uploads the encrypted image in chunks, and returns the X API send response plus `encrypted`, `format` (`v0`/`v1`) and `media_hash_key`. |
| `POST /xchat/users/{id}/reactions` | `{"conversation_id", "sequence_id", "emoji", "remove"}` |
| `POST /xchat/users/{id}/edits` | `{"conversation_id", "sequence_id", "text"}` (own messages) |
| `POST /xchat/users/{id}/deletes` | `{"conversation_id", "sequence_ids", "for_all"}` |
| `POST /xchat/users/{id}/groups` | `{"member_ids", "admin_ids", "title"}`: initialize, encrypt the first key to every member, sign the GroupCreate. |
| `POST /xchat/users/{id}/groups/{g}/members` | `{"user_ids"}`; rotates the key as the Chat XDK does. |
| `POST /xchat/users/{id}/groups/{g}/members/remove` | `{"user_ids"}`; rotates the key for the remaining members (the user's own id leaves). |
| `PUT /xchat/users/{id}/groups/{g}` | `{"title"}` (encrypted title change) |
| `POST /xchat/users/{id}/conversations/{c}/rotate` | Rotate the conversation key. |
| `POST /xchat/users/{id}/message_requests/{c}/accept` | Accept a message request. |
| `POST /xchat/users/{id}/public_keys/rotate` | Register a new key pair (a new `public_key_version`); senders then get `recipient-key-changed` until they re-key. Returns the new key blob. |
| `GET /xchat/users/{id}/conversations/{c}/messages` | The conversation as that user sees it, decrypted and signature-checked: type, sequence id, sender, `verified`, text, reactions, edits, attachments, group changes. |
| `GET /xchat/users/{id}/conversations/{c}/media/{media_hash_key}` | Download and decrypt a file as that user (`data` is base64, with `sha256`). `?format=ciphertext` returns the stored bytes; `?format=mcp` returns the `{"content_type", "size_bytes", "encoding": "base64", "data"}` envelope of the X MCP `chat_media_download` tool. |
| `GET /xchat/typing` | Typing indicators sent so far (X does not put chat typing on the activity stream). |

Simulated users' own requests are exempt from rate limits, so seeding never
uses up a bot's quota.

## Errors and limits

Errors are X API problems: `invalid-request` (with the `errors` array naming
the parameter), `resource-not-found`, `not-authorized-for-resource`,
`missing-scopes`, `unsupported-authentication`, `too-many-requests`, and the
X Chat problems `conversation-key-out-of-date`, `recipient-key-changed`,
`encryption-required`, `recipient-not-messageable`, `xchat-setup-required`,
`recipient-xchat-setup-required` and `response-too-large`.

Every response carries `x-rate-limit-limit`, `x-rate-limit-remaining` and
`x-rate-limit-reset`. Routes with daily limits (sending messages, adding
conversation keys, registering public keys, starting media uploads) also
carry `x-user-limit-24hour-*`, and sending carries `x-app-limit-24hour-*`.
A 429 adds `retry-after`.

| Limit | Default | Source |
|---|---|---|
| `GET /2/chat/message_requests` | 75 requests / 15 min per user per app | documented by X |
| Encrypted file size | 100 MB, taken as 100 MiB (`media_max_total_bytes`) | documented by X |
| Media download (REST) | the upload limit (`media_download_max_bytes`); larger is 413 `response-too-large` | the 413 is documented without a threshold |
| Media download (MCP `chat_media_download` envelope, `?format=mcp`) | 16 MiB | documented for the X MCP tool |
| Upload segment | 5 MiB (`media_max_segment_bytes`), `segment_index` 0-999 | segment index documented; size is a simulator default |
| Message body | 20 KiB (`message_max_bytes`) | simulator default |
| Other routes | see `GET /xchat/config` | simulator defaults, generous for development |

All of them can be changed with `PUT /xchat/config`, so a test can trip a
limit on purpose.

## What the simulation does not do

The simulation is meant to be faithful where a bot can observe it. These are
the known differences from X:

- **Juicebox is not simulated.** `juicebox_config` is well-formed but its
  realms are unreachable (`.invalid`), so PIN-based key recovery (`unlock`)
  cannot work. Bots load the `private_keys_b64` blob instead.
- **Pinned messages are always empty.** Pins are created by X clients with a
  per-pin key, and the X API has no route that creates one.
- **Some signatures cannot be checked**, exactly as on X: key changes signed
  at version 6 or later sign the plaintext conversation key, which the
  server never holds, and the Chat XDK has no signature payload for group
  admin-settings changes. Both are stored as sent.
- **Unsigned group changes** are accepted (the API makes `action_signatures`
  optional); the server then records unsigned events, which Chat XDK
  clients reject by default.
- **Connected apps follow the documented group limits**: their
  signatures are refused for group key creation and rotation, member adds
  and removals, archive/unarchive and delete-for-all.
- **OAuth 1.0a app permissions are not modeled.** OAuth 1.0a and the
  upstream placeholder credentials act as the default playground user with
  every permission, so the X API's 403 `oauth1-permissions` never occurs.
- **Some documented problems are not produced**: 403
  `unencrypted-send-not-allowed` and 403 `message-request-not-supported`
  depend on app access levels the playground does not model; every app may
  send plain-text message requests.
- **Undocumented behavior is a simulator choice.** When the last admin
  leaves a group without promoting anyone, the remaining member with the
  lowest user id becomes admin. Removed group members keep their copy of the
  conversation and can still mute, archive or delete it.
- **Rate limits other than message requests are not published by X**; the
  defaults above are simulator values.
- **Only the X Activity stream is simulated**, not Account Activity API
  webhooks, and only for X Chat events.
- **X Chat state lives in memory.** Keys, tokens and conversations are not
  written by state persistence and are cleared by `POST /state/reset`,
  `DELETE /state` and `POST /state/import`. Users created through
  `/xchat/users` stay in the playground's user list; after a restart, post
  their `id` to `/xchat/users` again to give them new keys.
- The simulator does not contact X. (The playground itself downloads the X
  API OpenAPI spec and the pricing table at startup unless they are cached;
  see the CI guide for running fully offline.)

## Tests

```bash
go test ./internal/xchat/... ./internal/playground/...
```

- `internal/xchat`: wire format, crypto, signatures and Chat XDK known-answer
  vectors.
- `internal/playground/xchat_*_test.go`: every route and error, with each
  response checked against `testdata/xchat_openapi.json` (the X Chat,
  public-key and activity subset of the X API OpenAPI spec 2.175).
- `scripts/xchat/test_crosscheck.py`: cross-checks against the real
  `chatxdk` (0.8.4 and 0.5.2) in both directions.
- `scripts/xchat/e2e/test_skeleton_e2e.py`: runs the `xchat-agent-skeleton`
  bot as a separate process against the playground; see
  [Test your X Chat bot in CI](xchat-ci.md).

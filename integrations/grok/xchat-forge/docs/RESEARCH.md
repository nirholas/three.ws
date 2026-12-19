# Forge research (X Chat bot: photo/text -> Imagine reference -> image-to-3D GLB -> turntable -> STL)

Researched 2026-12-18. Every fact cites a URL. Anything not confirmed from a primary source is marked **UNVERIFIED**.
Raw copies of the fetched docs are in `/tmp/claude-1000/-home-nich/28427948-ffd3-48e6-8944-e1dc8f5b6854/scratchpad/web/`.

---

## 0. Findings that change the build plan

1. **X now has a first-party Bots API: `POST /2/bots`.** It creates a project-owned bot account (with no password and no login) and returns a bearer token (`xcbot_…`) with default scopes `dm.read, dm.write, tweet.read, users.read, media`. Bot accounts "carry an **"Automated by @owner"** label pointing to the X account that owns the client app". The server generates and registers the bot's Chat keys itself (`generateKeypairs` -> `POST /2/users/{id}/public_keys` -> `exportKeys`), so **no Juicebox PIN or `chatxdk` export from a phone is needed**. The default allowance is 1 bot per project (`meta.max_bots`). Source: https://docs.x.com/xchat/bots.md (and OpenAPI https://docs.x.com/openapi.json, tag `Bots`). This replaces the spec's owner steps "create a new X account", "turn on the automated label" and "chatxdk export + Chat PIN".
   - The handle limits disagree: the guide says "5–15 chars", but the OpenAPI schema says `^[A-Za-z0-9_]{5,20}$`. Use 5–15 to be safe.
   - `PUT /2/bots/{id}` sets `dm_permission`: `everyone` | `premium` (`no_one` is deprecated).
2. **A user's first DM to the bot is a message request, and the first message of a request is text only.** "While a request is unaccepted, messages in that request are **plain text** (unencrypted)." "**Text only at first:** The first message of a request is text only. Send media after the conversation becomes encrypted." "**Replying does not accept a request**", so call `POST /2/chat/message_requests/{id}/accept`, then set up keys (`POST /2/chat/conversations/{id}/keys`) and reply encrypted. Source: https://docs.x.com/xchat/message-requests.md. Plan: on a first text, accept it, then send an encrypted welcome that says "now send a photo".
3. **X Chat can carry arbitrary files, so `.glb`, `.stl` and `.zip` can be sent in the DM.** The attachment `media_type` values are `1=image, 2=gif, 3=video, 4=audio, 5=file, 6=svg` (https://github.com/xdevplatform/chat-xdk/blob/main/crates/core/src/types.rs, line ~1424). "Audio files, generic files, URL cards, and posts must be sent as the sole attachment"; images, GIFs and videos can be combined, up to 10 per message (https://docs.x.com/xchat/chat-xdk/sending-and-receiving.md). The maximum encrypted file size is 100 MB (https://docs.x.com/xchat/media.md). Whether the X app lets a recipient open or save a `.glb` or `.stl` file is **UNVERIFIED**.
4. **Quick replies and CTA buttons exist.** Chat XDK `encryptMessage` accepts `quickReply` (options with id, label, metadata) and `ctas` (`{label,url}` web buttons, Chat XDK v0.7.13, Dec 4 2026). Sources: https://docs.x.com/xchat/chat-xdk/sending-and-receiving.md and https://docs.x.com/changelog.md. These could drive "dance", "print" and "open 3D viewer" buttons.
5. **TRELLIS.2's default pipeline pulls a non-commercial background remover.** Its HF `pipeline.json` sets `rembg_model: briaai/RMBG-2.0` (CC BY-NC 4.0) and `image_cond_model: facebook/dinov3-…` (gated DINOv3 License). Both TRELLIS versions also need `nvdiffrast` (NVIDIA "1-Way Commercial" license: "only may be used or intended for use non-commercially"). Self-hosting TRELLIS commercially therefore needs those parts swapped. Hosted fal TRELLIS avoids the problem (see section 4).
6. **Hunyuan3D's license excludes the EU, UK and South Korea, including outputs.** That rules it out for a worldwide public bot (section 4).
7. **grok-bot.directory lists "Grok Bot" bots, a different product (x.ai/bot), not X Chat bots.** So "zero X Chat bots there" is a category mismatch rather than evidence of an empty market (section 5).
8. **xAI docs moved.** docs.x.ai now points to **docs.grok.com**, the API base is **`https://api.grok.com/v1`** and the company is branded "SpaceXSI". Source: https://docs.x.ai/llms.txt. Whether `api.x.ai` still works is **UNVERIFIED**, so make the base URL configurable.
9. **xdevplatform/playground** is "A standalone local HTTP server that simulates the X API v2 for testing and development" (https://github.com/xdevplatform/playground). Whether it covers `/2/chat/*` is **UNVERIFIED**.

---

## 1. X Chat API

Intro: https://docs.x.com/xchat/introduction.md. Index: https://docs.x.com/llms.txt and https://docs.x.com/x-api/llms.txt. Full contract: https://docs.x.com/openapi.json.

### Endpoints (host `https://api.x.com`)
| Purpose | Method + path | OAuth2 scopes (from openapi.json) |
|---|---|---|
| List conversations | `GET /2/chat/conversations` (filters `unread_only`, `participant_query`, `start_time`…; max_results 1–1000) | dm.read, users.read |
| Conversation metadata | `GET /2/chat/conversations/{id}` | dm.read, tweet.read, users.read |
| Events (history) | `GET /2/chat/conversations/{id}/events` (max_results 1–100, newest first) | dm.read, tweet.read, users.read |
| Get conversation keys | `GET /2/chat/conversations/{id}/keys` | dm.read |
| Add / rotate conversation keys | `POST /2/chat/conversations/{id}/keys` (for 1:1 the id is the recipient user id) | dm.write, tweet.read, users.read |
| Send message | `POST /2/chat/conversations/{id}/messages` (body is `message_id`, `encoded_message_create_event`, `encoded_message_event_signature`, `xdk_version`; plaintext `content.message` only when `receives_your_chat`=`unencrypted`) | dm.write, tweet.read, users.read |
| Typing | `POST /2/chat/conversations/{id}/typing` | dm.write, tweet.read, users.read |
| Mark read | `POST /2/chat/conversations/{id}/read` | dm.write, tweet.read, users.read |
| Media upload init | `POST /2/chat/media/upload/initialize` (`conversation_id`, `total_bytes`) -> `session_id`, `media_hash_key` | media |
| Media append | `POST /2/chat/media/upload/{session_id}/append` (`media` base64 or multipart, `segment_index` 0–999, `conversation_id`, `media_hash_key`) | media |
| Media finalize | `POST /2/chat/media/upload/{session_id}/finalize` (`num_parts` as a numeric string) | media |
| Media download | `GET /2/chat/media/{conversation_id}/{media_hash_key}` (raw ciphertext; 413 `response-too-large` if too big) | media |
| Message requests | `GET /2/chat/message_requests`, `GET /2/chat/message_requests/{id}`, `POST /2/chat/message_requests/{id}/accept` | dm.read… / dm.write… |
| Public keys | `POST /2/users/{id}/public_keys`, `GET /2/users/{id}/public_keys` | dm.write… / dm.read… |
| Chat settings | `GET/PUT /2/chat/settings` (`allow_dms_from`: all/verified/following) | dm.read / dm.write |
| Activity stream | `GET /2/activity/stream` (app Bearer; params `backfill_minutes`, `start_time`, `end_time`) | BearerToken |
| Activity subscriptions | `POST/GET/PUT/DELETE /2/activity/subscriptions[/{id}]` | user context; `dm.read` for `chat.*` |
| Bots | `GET/POST /2/bots`, `PUT/DELETE /2/bots/{id}`, `POST/DELETE /2/bots/{id}/token` | app bearer (or project-admin user token) |

Sources: https://docs.x.com/x-api/chat/send-chat-message.md, https://docs.x.com/x-api/chat/initialize-chat-media-upload.md, https://docs.x.com/x-api/chat/append-chat-media-upload.md, https://docs.x.com/x-api/chat/finalize-chat-media-upload.md, https://docs.x.com/x-api/chat/download-chat-media.md, https://docs.x.com/x-api/chat/get-chat-conversation-events.md, https://docs.x.com/x-api/chat/add-conversation-keys.md, https://docs.x.com/x-api/chat/send-typing-indicator.md, https://docs.x.com/xchat/bots.md.

**Upload order (v1 format)** (https://docs.x.com/xchat/media.md):
1. initialize with `total_bytes = encrypted_file_size(len(plaintext))`.
2. `encrypt_message` with `attachments=[{attachment_type:"media", media_hash_key, width, height, filesize_bytes, filename, media_type?, duration_millis?}]`.
3. `encrypt_file(plaintext, payload.event_b64, media_hash_key)`, then append in chunks (for example 3 MiB) and finalize.
4. POST the message.

Never reuse a `media_hash_key`. Use hyphenated conversation ids in URL paths (`:` becomes `-`) and colon ids in upload JSON bodies.

**Media types and limits.** The upload API has no MIME allow-list: `ChatMediaUploadInitializeRequest` has only `conversation_id` and `total_bytes` (https://docs.x.com/x-api/chat/initialize-chat-media-upload.md). The type lives in the encrypted attachment descriptor: `media_type` 1 image, 2 gif, 3 video, 4 audio, 5 file, 6 svg (chat-xdk `crates/core/src/types.rs`). The maximum encrypted file size is **100 MB** (https://docs.x.com/xchat/media.md). `detect_mime_type` recognizes "PNG, JPEG, GIF, WebP, BMP, TIFF, ICO, HEIC, AVIF, MP4, WebM, AVI, MOV, PDF, ZIP, MP3, WAV, OGG, FLAC" (https://github.com/xdevplatform/chat-xdk/blob/main/docs/API.md), so GLB and STL are not recognized and need an explicit `media_type: 5`. The SDK's temporary restriction: "audio, file, svg, or unrecognized media types, URL cards, and posts — must be the sole attachment" (same API.md). How the X clients render a video (`media_type: 3`, MP4) or a generic file is **UNVERIFIED** until tested live.

**Auth / scopes.** "Use **OAuth 2.0 user context** with DM-related scopes (`dm.read`, `dm.write`, `users.read`, `tweet.read`, **`media` for both media uploads and downloads**, and `offline.access` for refresh tokens). OAuth 1.0a user tokens also work on every X Chat endpoint until March 31, 2027" (https://docs.x.com/xchat/introduction.md). The scope matrix is at https://docs.x.com/xchat/migrate-from-legacy-dms.md: reads need `dm.read, tweet.read, users.read`, writes need `dm.write, tweet.read, users.read`, media needs `media`. The bot token defaults to the same set (https://docs.x.com/xchat/bots.md). The skeleton README still says `media.write` (https://github.com/xdevplatform/xchat-agent-skeleton), but the docs now say `media`.

**Real-time events** (https://docs.x.com/xchat/real-time-events.md):
- `chat.received`, `chat.sent`, `chat.conversation.join`, member and admin events.
- Typing and read receipts arrive as encrypted in-conversation events.
- "**Activity stream (often simplest for bots):** `GET /2/activity/stream` with an app Bearer token … **Every open stream connection for an app receives every event**, so run one consumer per app and fan out internally."
- Creating a subscription needs a user-context token with `dm.read` for the monitored user. Example body: `{"event_type":"chat.received","filter":{"user_id":"…"}}`.
- Subscriptions accept an optional `direction` filter (`sent`/`received`) (https://docs.x.com/changelog.md).
- Message requests arrive on `chat.received` with `is_message_request: true` and a plaintext `encoded_event` (https://docs.x.com/xchat/message-requests.md).

**Rate limits.**
- Chat endpoints are **not listed** on https://docs.x.com/x-api/fundamentals/rate-limits.md. There, Activity limits are: `GET /2/activity/stream` 450/15min, "2 connections; 250 posts/sec"; subscriptions 500/15min.
- "Limits are set per access package, per user and per app, across 15-minute (`x-rate-limit-*`) and 24-hour (`x-user-limit-24hour-*`, `x-app-limit-24hour-*`) windows; `429` includes `retry-after`" (https://docs.x.com/xchat/migrate-from-legacy-dms.md).
- `GET /2/chat/message_requests` allows "at most **75 requests per 15 minutes** for each user on each app" (same page).
- Media downloads are "rate-limited per account" (https://docs.x.com/xchat/media.md).
- Public-key registration is per-account plus platform-wide; register once (https://docs.x.com/xchat/troubleshooting.md).
- Bots: "Rate limits are per-app, in 15-minute windows" (https://docs.x.com/xchat/bots.md).
- **UNVERIFIED:** exact numeric limits for send, typing and media upload/download. Read them from response headers at runtime.
- Polling `/events` for every conversation causes 429s; use the stream plus `GET /2/chat/conversations?start_time=` (https://docs.x.com/xchat/troubleshooting.md).

**Message requests behavior** (https://docs.x.com/xchat/message-requests.md): requests are 1:1 only; plaintext until accepted; the first message is text only; there is no decline route (delete the conversation instead); "Once a conversation is encrypted, it cannot revert". Bots learn about group adds via `chat.conversation.join`.

**Keys for a bot** (https://docs.x.com/xchat/bots.md): generate keys once, register the public key, store the `exportKeys` blob and `public_key_version` in a secret manager, and on startup run `importKeys` then `setIdentity({userId, signingKeyVersion})` without `clientAppId`. Do not run first-time registration on an account that already uses X Chat in the app; it "breaks X Chat on the official X app" (https://docs.x.com/xchat/troubleshooting.md).

**Cutover**: Legacy DM endpoints stop on Dec 31, 2026, and encrypted-only enforcement starts Jan 1, 2027. This comes from third-party sources only (https://futuretweets.com/x-chat-xdk-legacy-dm-shutdown-cta-buttons-2026/), so it is **UNVERIFIED** against X docs. The X docs do mention testing connected apps "before December 31, 2026" (https://docs.x.com/xchat/migrate-from-legacy-dms.md).

---

## 2. X API pricing and policy

**Pricing is pay-per-use credits; there are no subscriptions on new accounts** (https://docs.x.com/x-api/getting-started/pricing.md):
- DM Event: Read **$0.010** per resource.
- DM Interaction: Create **$0.015** per request.
- User: Read $0.010.
- Media Metadata $0.005.
- Activity events (https://docs.x.com/x-api/activity/event-pricing.md): `chat.received` **$0.01/event**. `chat.sent`, `chat.conversation.join` and the other `chat.*` group events are **not billed**.
- Deduplication applies within a 24-hour UTC window.
- Spending limits and auto-recharge are available.
- Promotions: $20 credit on first card save plus an auto-recharge match up to $50 (https://docs.x.com/changelog.md); xAI credit rebate of 10–20% above $200 spend.
- Pay-per-use: "Billed events aren't delivered while your account is out of credits."
- **UNVERIFIED:** how chat media upload (init/append/finalize), media download, typing, mark-read, add-keys and accept-request are billed. None is listed by name. A third-party blog mentions "A free trial offers 500 messages per day" (https://www.twitterapis.com/blogs/x-chat-api-group-endpoints-2026), also **UNVERIFIED**.

**Per-conversation estimate** (6 inbound, 6 sends, 2–3 uploads, 1 download):
- 6 x `chat.received` = $0.06
- 6 sends x $0.015 = $0.09
- Subtotal from listed prices: **$0.15**
- If key setup, accept, typing and each media upload are each billed as "DM Interaction: Create" ($0.015), add roughly 2 + 6 + 3 calls, about $0.165. If the download is billed as a DM Event Read, add $0.01.
- **Range: about $0.15 (listed items only) to about $0.33 (worst case where every chat call is billed).** This is an ESTIMATE.

**Developer guidelines and automation** (https://docs.x.com/developer-guidelines.md):
- "**1. Enable the 'Automated' profile label**" … "**2. Disclose in bio** — State clearly that it's a bot and who operates it" … "**3. Link to a human-managed account**" … "**4. Honor opt-out requests immediately** — If a user says "stop," stop. Implement keyword detection for common opt-out phrases."
- Automated actions table: "**Send DMs** | Only after user DMs you first. Easy opt-out required."
- Examples: "App responds to DMs with helpful info | User-initiated"; "App auto-DMs new followers with welcome message | Unsolicited"; "App bulk-DMs users about a product launch | Spam".
- AI content: "**No written approval from X is needed** as long as you follow X's automation rules … Cannot impersonate humans".

**Developer Policy** (https://docs.x.com/developer-terms/policy.md):
- "Services that perform write actions, including … sending Direct Messages, must follow the Automation Rules."
- "Always get explicit consent before sending people automated replies or Direct Messages."
- "If you're operating an API-based bot account you must clearly indicate what the account is and who is responsible for it."
- You must get "express and informed consent" before "Storing non-public content such as Direct Messages (DMs)".
- "Notify people if you send read receipt events for DMs".

**Restricted uses** (https://docs.x.com/developer-terms/restricted-use-cases.md): "X prohibits any use of the X APIs and/or X Content to fine-tune or train a foundation or frontier model with the exception of Grok." Never derive or infer sensitive characteristics.

**Automated label steps**:
- For a normal account: "1. Go to your bot account's Settings 2. Select Your account → Automation 3. Link your managing account" (https://docs.x.com/fundamentals/developer-apps.md).
- Bots made by `POST /2/bots` get "Automated by @owner" automatically (https://docs.x.com/xchat/bots.md).
- help.x.com returned 403 to automated fetches, so the Automation Rules page (https://help.x.com/en/rules-and-policies/x-automation) and the label page (https://help.x.com/en/using-x/automated-account-labels) were **not read verbatim** (UNVERIFIED wording).

**Images of real people**: the X developer docs have no clause specific to generated images of real people. X's synthetic and manipulated media policy (https://help.x.com/en/rules-and-policies/manipulated-media) was blocked (403), so **UNVERIFIED**. Rely on the xAI AUP (section 3) plus the X Rules on impersonation and non-consensual nudity, also UNVERIFIED wording.

---

## 3. xAI API (docs.grok.com; API `https://api.grok.com/v1`)

Index: https://docs.x.ai/llms.txt (points to docs.grok.com).

**Image models** (https://docs.grok.com/developers/models.md, https://docs.grok.com/developers/pricing.md):
- `grok-imagine-image`: **$0.02/image**, 6 RPS, alias `grok-imagine-image-2026-03-02`.
- `grok-imagine-image-2.0`: **$0.04/image**, 6 RPS. Low quality is "$0.04 per 1K image and $0.06 per 2K image, plus $0.01 per input image on edits" (https://docs.grok.com/developers/migration/imagine-image-quality-nov-2.md).
- `grok-imagine-image-quality` and `-pro` redirect to 2.0 at `low` since Nov 2, 2026.

**Endpoints** (https://docs.grok.com/developers/rest-api-reference/inference/images.md):
- `POST /v1/images/generations` and `POST /v1/images/edits` (JSON only; "The OpenAI SDK's `images.edit()` method is not supported").
- Parameters:
  - `n` 1–10
  - `aspect_ratio`: 1:1, 3:4, 4:3, 9:16, 16:9, 2:3, 3:2, 9:19.5, 19.5:9, 9:20, 20:9, 1:2, 2:1, 21:9, 5:2, auto
  - `resolution` 1k (default), 2k (1.5k in schema)
  - `quality` low/medium/auto
  - `response_format` url | b64_json
  - `deferred: true`, then poll `GET /v1/images/{request_id}` (pending 202 / done / failed; results kept 24h)
  - `user`
- Edit inputs: public URL, base64 data URI, or Files API `file_id`. Up to 5 source images on 2.0.
- URLs are temporary.

**Video** (https://docs.grok.com/developers/model-capabilities/video/overview.md, https://docs.grok.com/developers/model-capabilities/video/generation.md, https://docs.grok.com/developers/rest-api-reference/inference/videos.md):
- `grok-imagine-video` **$0.050/s** (up to 720p).
- `grok-imagine-video-1.5` **$0.080/s** (native 1080p, 10 RPS).
- `grok-imagine-video-1.5-lite` **$0.020/s** (1080p upscaled from 720p; "the lowest price per second").
- **Async**: `POST /v1/videos/generations` returns `request_id`; poll `GET /v1/videos/{request_id}` for `status` pending/done/failed and `progress` 0–100.
- `duration` 1–15 s (default 8); `resolution` 480p (default) / 720p / 1080p; aspect ratios 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9, 5:2.
- Image-to-video: pass `image` (URL, data URL or file_id). "The output always matches the still's aspect ratio; `aspect_ratio` is ignored." On 1.5, `last_frame` plus up to 4 `keyframes`; "Pass the same image as `image` and `last_frame` to make a loop."
- Videos include generated audio.
- "typically takes up to several minutes".
- Per-resolution per-second prices are mentioned ("listed on the Models page") but the model page shows only the flat $/s. **UNVERIFIED** whether 1080p costs more.

**Moderation**:
- Video results include `respect_moderation` (bool): "Otherwise the field will be false and the video url field will be empty".
- A failed job's `error.code` is `invalid_argument` for "content blocked by moderation" (codes are invalid_argument, permission_denied, failed_precondition, service_unavailable, internal_error).
- Images: the SDK exposes `response.respect_moderation` ("Image filtered by moderation") (https://docs.grok.com/developers/model-capabilities/images/generation.md). The exact REST field for images is **UNVERIFIED**.
- **Billing on violations**: "When your request is deemed to be in violation of our usage guideline by our system, we will still charge for the generation of the request. For violations that are caught before generation in the Responses API, we will charge a $0.05 usage guideline violation fee per request." (https://docs.grok.com/developers/pricing.md)
- Cost on every response: `usage.cost_in_usd_ticks` (1 USD = 10,000,000,000 ticks).

**Vision chat models** (https://docs.grok.com/developers/models.md):
- grok-4.7, 4.6, 4.5: $2.00 in / $6.00 out per 1M.
- **Cheapest image-capable**: `grok-4.3` (text, image -> text; $1.25 in / $0.20 cached / $2.50 out per 1M; 37 RPS; reasoning effort can be `none`) (https://docs.grok.com/developers/models/grok-4.3.md). `grok-4.20-0309-non-reasoning` has the same price.
- Image inputs: max 25 MiB; JPEG, PNG, WebP, ICO; at least 8 px per side and 512 px total.
- Optional `guidelines` custom moderation (nsfw/violence/profanity: `decline`) (https://docs.grok.com/developers/advanced-api-usage/custom-moderation-controls.md).

**Acceptable Use Policy** (SpaceX Super Intelligence AUP, "Effective: August 14, 2026", https://spacexsi.com/legal/acceptable-use-policy; x.ai/legal URL returned 403). Under "Using the Service in a way that infringes, misappropriates or violates a person's privacy or their right to publicity, including by:":
- "Undressing or nudifying real persons, or otherwise altering a real person's image or likeness to depict them in an intimate or sexual context"
- "Deceptively impersonating a real person"
- "Depicting likenesses of persons in a pornographic manner"
- "Depicting a person in a defamatory manner or portraying them in a false light"
- "Sexualizing or exploiting children"

Also:
- "Misleading others or not being transparent regarding your use of AI"
- "Stripping, altering or circumventing embedded provenance metadata or watermarks"
- "Jailbreaking, adversarial prompting, or prompt injection"
- "Using the Service or any Output to develop (or assist anyone in developing) machine learning models or any products or services that compete with SpaceXSI"
- "We report suspected child sexual abuse material to the National Center for Missing and Exploited Children."

There is **no explicit clause for public figures** beyond impersonation, defamation and false light.

> Build note: re-encoding Imagine output (resize, convert to PNG) may strip provenance metadata. Whether Imagine images carry C2PA metadata is **UNVERIFIED**; the watermarking doc covers only text and audio (https://docs.grok.com/developers/advanced-api-usage/watermarking.md). Keep the original bytes where possible.

---

## 4. Image-to-3D options

| Model | Code license | Weights license | Commercial hosted use | Regions | CPU? | Output |
|---|---|---|---|---|---|---|
| **TRELLIS** (microsoft/TRELLIS) | MIT (https://github.com/microsoft/TRELLIS) | MIT (HF `microsoft/TRELLIS-image-large`) | Model: yes. **Deps**: `nvdiffrast` NVIDIA 1-Way Commercial = non-commercial only (https://github.com/NVlabs/nvdiffrast/blob/main/LICENSE.txt §3.3); `diffoctreerast` derived from Inria diff-gaussian-rasterization (separate license, README); modified FlexiCubes (NVIDIA license). rembg `u2net` for background removal. | none | **No.** Needs NVIDIA GPU with 16 GB or more; spconv/kaolin/CUDA (README) | Textured GLB (`postprocessing_utils.to_glb`, texture 1024), Gaussians, video |
| **TRELLIS.2** (4B) | MIT (https://github.com/microsoft/TRELLIS.2) | MIT (HF `microsoft/TRELLIS.2-4B`) | Model: yes, but the pipeline uses `briaai/RMBG-2.0` (**CC BY-NC 4.0**) and `facebook/dinov3-vitl16…` (DINOv3 License: royalty-free, requires "Built with DINOv3" display on redistribution, gated; https://ai.meta.com/resources/models-and-libraries/dinov3-license/) plus `nvdiffrast`/`nvdiffrec` (NVIDIA licenses). Code ships a BiRefNet (MIT) wrapper as an alternative. | none | **No.** "NVIDIA GPU with at least 24GB"; H100: ~3 s at 512³, ~17 s at 1024³, ~60 s at 1536³ | PBR GLB, 4096 textures |
| **TripoSR** | MIT | MIT (HF `stabilityai/TripoSR`) | Yes | none | **Yes.** CPU fallback via torchmcubes CPU (README); 6 GB VRAM on GPU. CPU time **UNVERIFIED** (expect tens of seconds to minutes) | Mesh with **vertex colors** by default; `--bake-texture` for a UV texture (GLB/OBJ) |
| **Stable Fast 3D (SF3D)** | Stability AI Community License | same, gated | Yes if annual revenue is under **US $1,000,000**; must register at https://stability.ai/community-license; above that you need an Enterprise license (LICENSE §III, https://github.com/Stability-AI/stable-fast-3d/blob/main/LICENSE.md). "You own any outputs." Subject to the Stability AUP. | worldwide | **Yes.** "CPU backend will automatically be used if no GPU is detected" (README). Speed **UNVERIFIED**. ~6 GB VRAM on GPU | UV-unwrapped textured GLB, remesh options |
| **SPAR3D** | Stability Community License | same, gated | same $1M terms | worldwide | Yes, but "Note that this will be really slow" (README); 10.5 GB VRAM (7 GB low-VRAM mode) | textured GLB |
| **Hunyuan3D 2.0 / 2.1** | Tencent Hunyuan 3D Community License | same | "THIS LICENSE AGREEMENT DOES NOT APPLY IN THE EUROPEAN UNION, UNITED KINGDOM AND SOUTH KOREA"; §5(c) "must not use … the Tencent Hunyuan 3D 2.1 Works, Output or results … outside the Territory"; more than 1M MAU requires a license from Tencent (https://huggingface.co/tencent/Hunyuan3D-2.1/raw/main/LICENSE) | **Excludes EU/UK/KR** | Practically no. 2.0: 6 GB shape plus 16 GB with texture; 2.1: 10 GB shape, 29 GB total VRAM | GLB via trimesh; 2.1 adds PBR |
| **Hunyuan3D 2.5 / 3.x** | closed (not on HF; `tencent/Hunyuan3D-2.5` not found) | n/a | Hosted only (Tencent Cloud / fal) | n/a | n/a | n/a |

**Hosted APIs** (prices scraped from each model page on 2026-12-18; fal pages tag these `licenseType: commercial`):
- **fal.ai**:
  - `fal-ai/trellis`: **$0.02 per generation** (https://fal.ai/models/fal-ai/trellis)
  - `fal-ai/trellis-2`: **$0.25 (512) / $0.30 (1024) / $0.35 (1536)** (https://fal.ai/models/fal-ai/trellis-2)
  - `fal-ai/hunyuan3d/v2`: $0.16 white mesh / $0.48 textured (https://fal.ai/models/fal-ai/hunyuan3d/v2)
  - `fal-ai/hunyuan3d-v3/image-to-3d`: $0.225 geometry / $0.375 normal / $0.45 lowpoly, +$0.15 PBR
  - Hunyuan 3D v3.1 Pro: $0.375
  - Tripo v2.5 on fal: $0.20 / $0.30 / $0.40 (no / standard / HD texture), page says "Commercial use permitted (Partner model)"
  - Meshy 6 on fal: $0.80
  - fal pages for `hunyuan3d-v21`, `triposr` and `stable-fast-3d` returned 404.
  - fal ToS: https://fal.ai/legal/terms-of-service. Clauses not read, **UNVERIFIED**.
  - fal's commercial tag does not lift the Tencent territory clause on outputs. That is a legal judgment, **UNVERIFIED**.
- **Replicate** (approximate per-run prices from model pages; billed per GPU-second):
  - `firtoz/trellis` ~$0.041
  - `fishwowater/trellis2` ~$0.28
  - `tencent/hunyuan3d-2` ~$0.11
  - `ndreca/hunyuan3d-2.1` ~$0.27
  - (https://replicate.com/firtoz/trellis etc.)
  - Model licenses still apply to Replicate-hosted community models.
- **Meshy API** (https://docs.meshy.ai/api/pricing.md):
  - Needs a Pro plan or higher.
  - Image-to-3D: meshy-7.5 20 credits mesh-only / 30 with textures; meshy-6-lite or meshy-t2 5 / 15.
  - Text-to-3D: same credits as image-to-3D.
  - Rigging 5 credits ("humanoid … or a four-legged animal"; every rig task also returns walk and run animations).
  - Animation 3 credits/action; Text to Motion 3–10; Remesh 5.
  - 3D print: `POST /openapi/v2/print/analyze` + `/print/repair`, and Creative Lab keychain/figure (https://docs.meshy.ai/llms.txt).
  - Plans (https://www.meshy.ai/pricing): Pro $20/mo for 1,000 credits (~$0.02/credit, so ~$0.60 per textured meshy-7.5 model, ~$0.30 for 6-lite); Premium $40 for 3,000.
  - Paid-plan assets are "Private & Customer owned"; Free is CC BY 4.0 (no API).
- **Tripo API** (https://developers.tripo3d.ai/en/docs/billing.md; 1 credit = $0.01 since Dec 1, 2026):
  - Tripo H3.5 image/text-to-3D **$0.30** no texture / $0.40 standard / $0.50 detailed / $0.60 8K (https://developers.tripo3d.ai/en/models/v3-5.md)
  - P2 (quads) $1.00–$1.30
  - Auto Rigging **$0.25**; Animation **$0.10** each (https://developers.tripo3d.ai/en/models/rig.md, https://developers.tripo3d.ai/en/models/animation.md)
  - Failed tasks are not charged.
  - Tripo ToS output-ownership clause not read, **UNVERIFIED**.

**Recommendation from the license facts:**
- Hosted: `fal-ai/trellis` ($0.02, commercial tag) as the default.
- Self-host fallback: TripoSR (MIT, runs on CPU, vertex colors), or SF3D (Community License, under $1M revenue, CPU).
- Avoid self-hosted TRELLIS/TRELLIS.2 (nvdiffrast non-commercial, RMBG-2.0 non-commercial) and Hunyuan (EU/UK/KR exclusion).

---

## 5. Existing X Chat bots

GitHub searches on 2026-12-18 (gh search repos and code):
- **xdevplatform/xchat-agent-skeleton** (MIT, 63★, pushed 2026-12-11): "XChat Bot Skeleton with Grok & Grok Imagine". Grok pass-through; `/imagine` generates or edits an image and sends it as encrypted media; uses activity stream plus SQLite; key blob, not PIN (https://github.com/xdevplatform/xchat-agent-skeleton). It has 10 forks, all untouched since 2026-08-26 except `basement-lab/xchat-agent` ("Public X Chat channel for derekclair.ai").
- **xdevplatform/xchat-grokbot-helper** (MIT, pushed 2026-12-18); 3 forks.
- **xdevplatform/gorkle** (MIT): reference X Chat game bot (@PlayGorkle per third-party blog).
- **xdevplatform/xchat-bot-python**: minimal DM reply bot demo.
- **xdevplatform/playground**: local X API v2 simulator.
- **vercel/chat** has `packages/adapter-x` (X Chat adapter for Vercel Chat SDK).
- **NousResearch/hermes-official-plugins** has `xchat/` (Hermes Agent xchat plugin, https://hermes-agent.nousresearch.com/docs/plugins/xchat).
- Rishikant181/Rettiwt-API (XChatSession); sneg55/warpdrive (x-dms juicebox).
- Small or unknown: M-Z-Developer/MySimpleXChatBot, launchpad001/MaiBot-XChat-Adapter, victoria-rose/olx-bot ("xchat polling" OLX seller bot; unclear if X Chat).
- **nirholas/xchat-forge** already exists (pushed 2026-12-18; "X Chat bot: DM a photo or a description, get back a real 3D model (GLB)…"). This is the owner's own repo.
- **No other X Chat bot found that makes 3D models, figures or avatars.**
- grok-bot.directory (fetched): "Community bots and apps for Grok Bot" (x.ai/bot product); 2,658 trending bots; no "X Chat" or "DM" matches on the homepage. It is not an X Chat bot directory.

---

## 6. `<model-viewer>`

- License **Apache-2.0** (https://github.com/google/model-viewer, npm `@google/model-viewer`).
- Latest **4.4.0** (npm published 2026-10-09; peerDependency `three ^0.183.0`).
- CDN (both return HTTP 200):
  - cdnjs: `https://cdnjs.cloudflare.com/ajax/libs/model-viewer/4.4.0/model-viewer.min.js` (cdnjs API reports version 4.4.0, Apache-2.0)
  - jsDelivr: `https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js`
- Load with `<script type="module" src=…>`.
- It renders glTF/GLB only, so STL needs a separate viewer or conversion. Whether the min.js bundles three.js: **UNVERIFIED** (believed yes for `model-viewer.min.js`).

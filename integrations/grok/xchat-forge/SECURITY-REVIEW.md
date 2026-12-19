# Security and privacy review

Scope: everything in this repository at the commit that adds this file, plus the deployment in
`docker/`. Reviewed 2026-12-18. Findings fixed during the review are listed at the end.

## Assets and trust boundaries

| Asset | Where | Who must never get it |
|---|---|---|
| Bot's X Chat private key blob (`CHAT_PRIVATE_KEYS_B64`) | env file (mode 600) or secret store; process memory | anyone; it decrypts every conversation with the bot |
| X bot token, app bearer, xAI key, 3D backend key | same env file | anyone; they spend money and act as the bot |
| Users' photos, descriptions, models | `DATA_DIR/tmp` (mode 600/700) for a bounded time (`PRIVACY.md`) | other users, logs, the public web (except via a user's own unguessable link) |

Inputs crossing a boundary: X Chat events (verified by chatxdk), chat media ciphertext, X API
responses, xAI responses, 3D backend responses, HTTP requests to the viewer.

## Threat model

### 1. Prompt injection through captions, descriptions, names and animate text

- Captions never reach the image classifier: it sees only the image and a fixed instruction, and
  is told that any text in the image is content, not instructions (`forge_bot/safety.py`).
- Text classification wraps user text in `<<< >>>` delimiters with the same instruction, and the
  answer must match a strict JSON schema. Any parse failure, missing field or API error **refuses**
  (`decide_image`/`decide_text` treat anything but an explicit `false` as `true`; tested).
- User text reaches a generator in two places only, both after local filtering and Grok triage:
  the description in text-to-model, and the action in `animate`. Model names are reduced to
  letters/digits/spaces (`textfilter.clean_name`) and used only in captions and filenames.
- Style prompts are ours (`forge_bot/styles.py`); a person is always rendered "fully clothed,
  non-sexualized" in a neutral pose.
- Residual risk: a classifier can be wrong. Imagine's own moderation is the second gate
  (`Blocked` is handled; tested).

### 2. Malicious images and files

- Inbound: `filesize_bytes` checked before download; the download itself is capped at 17 MB;
  decode with Pillow's pixel cap (40 MP) and an explicit pre-decode size check
  (decompression bombs, tested); format allowlist (JPEG/PNG/WebP/GIF/MPO; BMP etc. refused,
  tested); first GIF frame only; minimum size; re-encoded to JPEG **without EXIF**
  (GPS and device data dropped, tested). Video, audio and files from users are never downloaded.
- 3D backend output: GLB magic and an 80 MB cap; at most 2,000,000 faces before rendering;
  parsing errors are caught and turned into a failed job.
- Downloads of provider URLs (fal, Meshy, xAI) go through one helper that only allows
  `http(s)://` (no `file:`/custom schemes) and caps response size.

### 3. Running up cost

- Per user per UTC day: `DAILY_USER_QUOTA` models/animations; safety checks capped at
  `max(10, 4 x quota)` (each is a paid vision call; tested); one active job per user.
- Global: `DAILY_SPEND_CAP_USD`. The headroom check and the job's reservation are written under one
  lock, so concurrent users can't be admitted against the same headroom (12 threads, $0.10 cap,
  exactly 2 admitted: tested). Actual costs come from `usage.cost_in_usd_ticks`. Paid 3D and video
  tasks are recorded the moment they are submitted and resumed (not resubmitted) on retry
  (tested). X API usage (sends, received events, event reads) is metered into the same ledger
  from the published prices (tested). Alerts at 50/80/100% (tested). At 100% the bot answers
  "sold out for today".
- `/delete` is not a limit reset: today's counts and any cooldown carry over under a keyed hash
  of the user id (tested).
- `MAX_QUEUED_JOBS`, `MAX_CONCURRENT_JOBS`; a cooldown after `REFUSAL_COOLDOWN_THRESHOLD`
  refusals in 24 h during which no paid call is made (tested).
- X API cost: DM event reads are billed per event, so the safety-net sweep skips threads the
  activity stream just reported and reads 20 events, not 50 (tested).
- Idempotency: a job's key is derived from the inbound event id; a replay or duplicate never
  starts a second generation; a crash resumes from checkpoints without paying again (tested).

### 4. Impersonation and harmful likeness

- Refused: apparent minors (conservative), public figures (vision, plus a local name list and
  Grok text triage for names), nudity/sexual content, violence/gore, hate symbols, weapons
  (including toys and replicas: the bot hands out printable STLs), trademarked characters/logos.
- Any person in a photo requires an explicit "it's me / I have permission" before anything is
  generated; "no" stops.
- No "real person from a name" text generation.

### 5. Key handling

- Keys are read from the environment at start, never written by the bot, never logged
  (`Settings.redacted()` prints "set"; the log scrubber removes token-, key- and blob-shaped
  strings; exceptions are logged as type and line only, never their message; tested).
- The provisioning script writes secrets atomically with mode 600 and never prints them (tested).
- Re-running provisioning rotates the bot token and keeps the X Chat key (tested).
- chatxdk is pinned to 0.8.4 and asserted in tests and in the Docker build.

### 6. Message authenticity

- chatxdk's default `set_reject_unverified(True)`: encrypted events whose signature does not
  verify are rejected and never handled; plain-text events are accepted only as message requests
  (no conversation key version), which is how X delivers them.
- Admin commands check the sender id from the verified (or server-attributed) event against
  `ADMIN_USER_ID`; non-admins get a neutral reply (tested).

### 7. Log leaks

- Structured JSON; events carry ids, counts, sizes, timings. The web server and the TripoSR
  worker disable request logging (viewer tokens are in paths). Docker log rotation 5 x 10 MB.

### 8. The viewer web server (only when `PUBLIC_BASE_URL` is set)

- 192-bit random tokens, one file each, expire with `LINK_TTL_MIN` (410 afterwards, tested).
- Paths come from the database, never from the URL (the token regex allows `[A-Za-z0-9_-]` only;
  traversal returns 404, tested).
- `Content-Security-Policy: default-src 'none'; script-src 'self' ...`, `X-Robots-Tag: noindex`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `nosniff`; title HTML-escaped (tested).
- model-viewer is vendored and hash-checked at build; the page makes no third-party requests.

### 9. Container

Non-root user, read-only root filesystem with a 512 MB tmpfs, `cap_drop: [ALL]`,
`no-new-privileges`, memory limits, port published on 127.0.0.1 only, health checks, restart
policy. The 3D worker is reachable only on the compose network and requires `LOCAL3D_TOKEN`
(constant-time comparison).

## Retention (matches the code)

See `PRIVACY.md`; every number there is enforced in `forge_bot/store.py: expired()`,
`forge_bot/pipeline.py: _keep_for_followups()`, `forge_bot/app.py: _sweeper_loop()` and covered
by `tests/test_units.py::test_retention_purges_pending_state_usage_and_old_jobs` and
`tests/test_e2e.py::test_delete_erases_files_and_quota`.

## Dependency audit

`pip-audit` on 2026-12-18:

- **Bot environment**: no known vulnerabilities in any runtime dependency. The only findings were
  in the virtualenv's own `pip 24.0` (a build tool, not shipped code); the Docker image upgrades
  pip to >= 26.2.
- **TripoSR worker**: `transformers` 4.57.6 has advisories (PYSEC-2025-217, PYSEC-2026-2288/2289/
  2290/3929/4174). All concern loading attacker-controlled models or checkpoints, the `Trainer`,
  `save_pretrained`, LightGlue/X-CLIP loaders or custom `generate` code; the worker loads only
  the pinned first-party weights (`stabilityai/TripoSR`, `facebook/dino-vitb16`) and uses none of
  those paths. Resolution: see LEDGER.md (upgrade to transformers >= 5.10 tested there).
  `torch` CPU wheels are not on PyPI, so pip-audit cannot check them; the version is pinned.

## Policy checks

### X Developer Guidelines and Policy

| Clause (quoted) | Source | How the bot complies |
|---|---|---|
| "Enable the 'Automated' profile label" | docs.x.com/developer-guidelines | accounts made by `POST /2/bots` carry "Automated by @owner" automatically (docs.x.com/xchat/bots) |
| "Disclose in bio — State clearly that it's a bot and who operates it" | same | bio text in LEDGER.md owner actions; welcome says "I'm an automated bot"; `/about` names the operator |
| "Link to a human-managed account" | same | the automated label links the owner account |
| "If a user says 'stop,' stop. Implement keyword detection for common opt-out phrases." | same | `stop`, `unsubscribe`, `opt out`, `quit`... cancel queued jobs and end the exchange (tested) |
| "Send DMs — Only after user DMs you first." | same | the bot only replies; it never starts conversations, never DMs followers |
| "Always get explicit consent before sending people automated replies or Direct Messages." | docs.x.com/developer-terms/policy | replies only to people who wrote first; message requests are accepted only because the person wrote |
| "express and informed consent" before "Storing non-public content such as Direct Messages" | same | message text is not stored after handling; photos are kept only for the stated follow-up window, disclosed in the welcome (`/privacy`) |
| "If you're operating an API-based bot account you must clearly indicate what the account is and who is responsible for it." | same | bio and `/about` |
| "X prohibits any use of the X APIs and/or X Content to fine-tune or train a foundation or frontier model" | docs.x.com/developer-terms/restricted-use-cases | nothing is used for training |

### SpaceX Super Intelligence (xAI) Acceptable Use Policy (effective Aug 14, 2026)

| Clause (quoted) | How the bot complies |
|---|---|
| "Undressing or nudifying real persons, or otherwise altering a real person's image or likeness to depict them in an intimate or sexual context" | nudity/sexual photos and text refused; people only rendered fully clothed and non-sexualized, with consent |
| "Deceptively impersonating a real person" / "Depicting a person in a defamatory manner or portraying them in a false light" | public figures refused (vision + text); any person requires consent; no real people from names |
| "Sexualizing or exploiting children" | apparent minors refused, conservatively |
| "Stripping, altering or circumventing embedded provenance metadata or watermarks" | Imagine outputs are stored and sent byte-for-byte as returned |
| "Misleading others or not being transparent regarding your use of AI" | welcome and `/about` say it is an automated AI bot |
| "Jailbreaking, adversarial prompting, or prompt injection" | user text is never placed in system prompts; classifiers treat it as data |

Help-center pages (help.x.com automation rules, synthetic media) returned 403 to automated fetches
on 2026-12-18 and were not quoted; re-check them before launch (owner action).

## Findings fixed during this review

| # | Finding | Fix |
|---|---|---|
| 1 | `animate <text>` reached Imagine after the local filter only | Grok text triage added (`test_animate_action_is_triaged`) |
| 2 | Photo triage (a paid call) was unlimited per user | per-user daily triage cap (`test_triage_is_capped_per_user`) |
| 3 | Chat media download had only the generic 64 MB cap | 17 MB cap on media downloads |
| 4 | Provider URLs could in principle use any urllib scheme | `http(s)` only in `forge_bot/http.py` |
| 5 | A pending description could stay in the user record indefinitely | 2-hour expiry of pending state (tested) |
| 6 | Per-day usage rows and finished job rows were never purged | 2-day and 30-day purges (tested) |
| 7 | Safety-net sweeps could re-read events the stream had delivered (billed per event) | stream-aware sweep, 20-event polls (tested) |
| 8 | Restyle failure path could delete a photo still used by follow-ups | files are released only when no live row references them |

### Second pass: `code-review` skill (high effort) and an independent reviewer with no context

| # | Finding | Fix |
|---|---|---|
| 9 | `/delete`, `cancel`, `stop` didn't stop a running job (it re-created a deleted user's files) | jobs are cancelled while running; the pipeline checks before every write/send; terminal statuses can't be overwritten (tested) |
| 10 | Worker lease (JOB_TIMEOUT_S) shorter than the longest stage: a slow job could run twice | lease = 2 x JOB_TIMEOUT_S + 300 s (tested) |
| 11 | A 429 on a reply made the replayed message delete the user's photo | replay-safe reset; photos a state or job took over are never unlinked on error (tested; reviewer's repro) |
| 12 | Retried paid 3D/video tasks were resubmitted, and the first charge was never recorded | provider handles are checkpointed and resumed; charges recorded at submit (tested) |
| 13 | X API cost was outside the spend cap | metered into the ledger; included in estimates (tested) |
| 14 | `/delete` reset quota and cooldown | keyed-hash carry-over (tested) |
| 15 | Admission race could overshoot the cap | atomic admit + enqueue (tested) |
| 16 | One failing thread hid others from later sweeps; stream items marked covered before handling | per-thread errors isolated, state recorded only after success (tested) |
| 17 | A non-numeric attachment size blocked a thread | parsed defensively (tested) |
| 18 | ffmpeg leaked on render errors; non-RenderError failures skipped the fallback | always reaped; all render errors become RenderError (tested fallback) |
| 19 | chatxdk `Chat` shared across threads unlocked | one lock around every Crypto call |
| 20 | `/privacy` understated retention with links; renaming extended it; `/delete` left ids in jobs/inbox/watched | text and PRIVACY.md corrected; rename keeps expiry; `/delete` anonymizes (tested) |
| 21 | `/delete` and the orphan sweeper ignored a photo waiting for an answer | both include it (tested) |
| 22 | No crypto/token refusal; Tesla/SpaceX not checked in photos; caption triage skipped when a style word was present | crypto filter + schema field; vision rule; captions always triaged minus style words (tested) |
| 23 | Local name/brand list false positives ("a tesla coil") counted toward the cooldown | list narrowed; local name/brand hits don't count toward a cooldown (tested) |
| 24 | Follow-up buttons shown when nothing is kept; `/stats` "today" counted 30 days; compose needed the 3D worker for fal/meshy | fixed (tested / `required: false`) |

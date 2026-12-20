# Privacy

This describes exactly what the code in this repository does. The bot's `/privacy` reply is built
from the running configuration (`forge_bot/copy.py: privacy()`), so it states the same numbers.

## What the bot receives

X Chat is end-to-end encrypted. The bot decrypts only messages people send to it, with its own
keys, on its own server. It reads:

- **Text** you send: commands, descriptions, captions, a model name.
- **Photos** you send (JPEG, PNG, WebP, GIF). Other attachments (video, audio, files) are not
  downloaded.

## What happens to a photo

1. It is downloaded, decrypted, decoded with a pixel cap, flattened, downscaled to at most
   1536 px, and **re-encoded as JPEG without EXIF** (no GPS, no camera data) before anything else
   sees it (`forge_bot/media.py`). The file is written with mode 600 in a mode-700 folder under
   `DATA_DIR/tmp/`.
2. It is sent to **xAI** (Grok) for a safety check, and, if you go ahead, to **Grok Imagine** to
   make a clean reference image of the subject.
3. The reference image is sent to the **3D service** configured for this deployment
   (`FORGE_3D_BACKEND`): our own TripoSR server (`local`), fal.ai (`fal`), Meshy (`meshy`) or
   three.ws Forge (`threews`). With `threews` the reference image is uploaded to three.ws and the
   model is made for your X account: three.ws keeps it **unlisted** (only people with its link
   can see it) so you can claim it by signing in to three.ws with X; `/delete` removes every model
   three.ws keeps for you, and three.ws counts your models against a daily allowance of its own.
   The reference image (never your original photo) is uploaded to three.ws for that model and is
   deleted with it (three.ws removes a model's source images when the model is deleted). A model
   whose job is cancelled or deleted while three.ws is still making it is deleted there as soon as
   it lands. If three.ws refuses a job before making it, the uploaded reference image stays in
   three.ws storage under an unguessable address.
4. You get back a still image, a turntable video and the model file.

A link to a public X post works like a photo: the bot reads that post through the X API, takes
its first photo, and from there it is handled exactly as above. Private and deleted posts are not
readable, and the bot fetches photos only from X's own media host.

## How long things are kept

| Item | Kept until |
|---|---|
| Photo waiting for your style or consent answer | you answer, or **2 hours** after it arrived (then deleted) |
| Description waiting for a style | you answer, or **2 hours** pass (then cleared) |
| Turntable video and still | deleted **as soon as they are delivered** |
| Animation video | deleted as soon as delivered |
| Printable STL | deleted as soon as delivered (with viewer links on: when its link expires) |
| Your photo or description, the reference image and the GLB after delivery | `FOLLOWUP_WINDOW_MIN` (default **30 minutes**), so print, animate and another style work. `0` deletes them on delivery. Renaming a model does not extend this. |
| A model file behind a 3D viewer link (only with `PUBLIC_BASE_URL`) | until the link expires (`LINK_TTL_MIN`, default 60 minutes); only that one file |
| Leftover temp files after a crash | deleted by the sweeper after **2 hours** |
| Other message text (commands, chat) | dropped from the database **as soon as the message is handled** |
| Arrival times of your last few messages (no content), for the per-minute limit (`RATE_LIMIT_PER_MIN`) | in memory only, about **1 minute** after your last message; never written to disk |
| Your user record: user id, conversation id, "welcomed" flag, refusal timestamps (24 h), cooldown end | until you send `/delete` |
| Your per-day model count | 2 days (only today's count is used) |
| Job rows (job id, your user id, kind, status, timings; no content) | 30 days, for `/stats`; `/delete` removes your id from them at once |
| Conversation id of your thread with the bot | until 30 days without messages, or `/delete` |
| Spend ledger (provider, item, cost, job id; no user id) | kept, for cost accounting |
| Delivery bookkeeping: ids of events already handled (with the conversation id; no content) | 30 days, also after `/delete`, so old messages are never answered twice |
| Abuse limits after `/delete`: today's model and safety-check counts and any active cooldown, stored under a keyed hash of your id (not the id itself) | until the end of the UTC day / the cooldown |

The sweeper runs every minute, so "deleted after N minutes" means within N+1 minutes.

## /delete

`/delete` immediately: deletes your user record, pending and running jobs (cancelled before their
next step), follow-up files, a photo waiting for an answer, viewer links and their files, queued
messages, the record of your conversation thread, and your id from past job rows. Today's counts
and any cooldown survive only under a keyed hash (see the table), so `/delete` can't be used to
reset limits. It cannot delete
messages inside your X Chat app; delete those there.

## Logs

Logs are structured JSON with ids, counts, sizes and timings. They never contain message text,
photos, captions, keys or tokens; a scrubbing filter removes anything that looks like a token or a
long base64 blob as a second safety net, and exception logs record only the error type and line,
never its message. Docker keeps at most 5 × 10 MB of logs per container.

## What the bot never does

- No training: nothing you send is used to train or fine-tune any model.
- No ads, no analytics on content. Only counts and costs are recorded.
- No posting: the bot never posts to X. It suggests a post text; you decide.
- No sharing beyond the processors above (xAI and the configured 3D service), which receive the
  photo or reference image only to produce your model.

## Third parties

- **X** carries the encrypted messages (X's own privacy policy applies to X Chat).
- **xAI** receives photos and descriptions for safety checks and image generation
  (SpaceX Super Intelligence Acceptable Use Policy and privacy policy apply).
- **3D service**: none beyond our own server with `local`; fal.ai or Meshy with `fal` / `meshy`;
  three.ws with `threews` (three.ws's terms and privacy policy apply; models stay unlisted there
  until you claim them or `/delete`).

## Keys

The bot's X Chat private key blob (`CHAT_PRIVATE_KEYS_B64`) and all API keys live in a mode-600
env file outside the repository (or the host's secret store). They are never logged.

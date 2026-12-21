# Forge storage failover and the generation probe

Two things that exist because of the same incident: object storage was allowed to
be a single point of failure for the platform's flagship flow, and nothing we ran
proved otherwise until users said so.

## What happened

On 2026-09-07 the Cloudflare R2 credential stopped verifying. Every signed
operation began answering `SignatureDoesNotMatch`, and text to 3D returned a 502
to every caller on every surface. The message users saw was the storage vendor's
own sentence, verbatim: *"The request signature we calculated does not match the
signature you provided. Check your secret access key and signing method."*

Two things made it worse than it needed to be:

- **Image to 3D kept working the whole time.** It supplies its own reference view
  URLs and never touches the write path, so half the product looked healthy.
- **`/api/healthz` reported `forge_generation: unknown, 0 finished generations`.**
  The failure happens *before* a `forge_creations` row is written, so a total
  outage and a quiet afternoon produce the identical signal.

## Why one write could do that

Text to 3D synthesizes a reference view (FLUX, Vertex Imagen, or Gemini) and then
has to hand that image to a reconstructor. Reconstructors take a URL, not bytes,
so the image is parked in the bucket first
([api/_lib/image-persist.js](../../api/_lib/image-persist.js)). That one
`putObject` sat on the critical path of every text prompt with no failover of any
kind: if it threw, the generation was over before a GPU was ever asked for
anything.

## The failover

Our own GPU workers never needed the bucket. Every `workers/model-*` service
declares its input as `images: [data-uri|url, ...]` and base64-decodes an inline
payload directly (see `_decode_image` in
[workers/model-trellis/main.py](../../workers/model-trellis/main.py), and the
same contract in `model-hunyuan3d` and `model-triposg`).

So `persistImageBytes` no longer throws on a storage fault. Since the
fallback bucket landed (`STORAGE_FALLBACK_BUCKET`,
[api/_lib/storage-fallback.js](../../api/_lib/storage-fallback.js)) there are two
rungs below R2. The bucket is on Google Cloud Storage unless
`STORAGE_FALLBACK_S3_ENDPOINT` and its keys point it at any S3-compatible store;
production uses a private Oracle bucket set up by
[deploy/oracle/storage.sh](../../deploy/oracle/storage.sh), since the Google Cloud
account closed on 2026-12-10. The rungs are: `putObject` itself writes to the fallback bucket under the same
key when R2 refuses the credential or cannot be reached, and only when that write
fails too does `persistImageBytes` return the view inline as a `data:` URI:

| Condition | Result |
|---|---|
| R2 healthy | Durable `/cdn/` URL, exactly as before |
| R2 infrastructure fault, fallback bucket accepts the write | Durable `/cdn/` URL; `/cdn/` reads the object from the fallback bucket |
| Both stores fail, payload under 4 MB | Inline `data:` URI, generation proceeds |
| Both stores fail, payload over 4 MB | Rethrows (never smuggle megabytes into a request body) |
| Any other error | Rethrows (a programming bug must not hide behind a fallback) |

While R2 keeps refusing the credential, `api/_lib/r2.js` stops asking it for a
cooling-down window and goes straight to the fallback bucket. Objects served
through that degraded path carry a 60 second cache lifetime instead of the usual
day, so the CDN picks the R2 copy back up soon after the credential is restored.

Reads have one more rung. When neither the bucket nor the fallback holds a key,
`fallbackFetch` tries the public domain of a retired bucket named by
`STORAGE_LEGACY_PUBLIC_DOMAIN`, so files written before the 2026-12-18 move to a
new R2 account keep loading. It is read-only: writes, deletes and listings never
touch it, and unset means off.

A fallback call that GCS refuses with 401 (a lapsed cached Google token) drops
that token and is sent once more with a fresh one; a second 401 still fails, and
a streamed upload body is not retried (`signedFetch` in
[api/_lib/storage-fallback.js](../../api/_lib/storage-fallback.js)). An
S3-compatible fallback signs with its own key, so this does not apply there.

"Storage infrastructure fault" is `isStorageInfrastructureError` in
[api/_lib/r2.js](../../api/_lib/r2.js): a rejected or revoked credential, a
missing bucket, an account not entitled to R2 (`NotEntitled`), an unreachable
endpoint. Object-level faults are not included,
because those blame the object and the fallback would be wrong.

### Which lanes may receive an inline view

Only ours. `backendAcceptsInlineViews` in
[api/_lib/forge-tiers.js](../../api/_lib/forge-tiers.js) is true exactly for the
backends whose `provider` is `gcp` (`trellis2`, `trellis_selfhost`, `hunyuan3d`,
`modly`, `modly_hunyuan`, `triposg`, `pixal3d`, `anigen`, `partcrafter`),
and it is derived from the registry rather than a hand-written list, so a backend
added later is classified by what it is.

A third-party reconstructor (NVIDIA NIM, Hugging Face Spaces, Replicate, and the
BYOK vendors) fetches a URL it is given. Handing one a data URI would fail
opaquely, so [api/forge.js](../../api/forge.js) refuses it with a designed 503
that names the real cause and suggests the lanes that can still run:

```json
{
  "error": "storage_unavailable",
  "message": "Our image storage is not accepting writes right now, so this engine cannot be given the reference view. Try again on the free built-in engine, or retry shortly.",
  "retryable": true,
  "retry_backends": ["trellis_selfhost", "hunyuan3d"]
}
```

When the write failure happens later, after a lane was already chosen, the
handler answers a generic 503 `storage_unavailable` with `retry_after: 60`
instead of a 502 carrying the vendor's sentence.

That path also closes the information leak: a caller is no longer told to check
our secret access key.

An inline view is a transport detail and never becomes an artifact. It is not
echoed as `preview_image_url` and not written to `forge_creations`, where a
multi-megabyte base64 string would bloat every poll payload and the row. The
field is `null` for that generation, which is the truth: nothing was parked. The
turnaround multi-view lane is skipped for the same reason (it edits an image it
fetches by URL), so those generations reconstruct from the single view.

**This is degradation, not a fix.** A generation that runs on the fallback has no
durable copy of its reference view, cannot use multi-view fusion, and cannot run
on a vendor lane. Restore the credential; the failover only buys the time to do
it without the product being down.

## A finished model's bytes

A lane hands back the mesh (and sometimes a preview) as a link on the provider's
host, which expires within hours. `materializeCreation` in
[api/_lib/forge-store.js](../../api/_lib/forge-store.js) is the only writer of
`status = 'done'`, and it marks a row done only after it has copied the mesh into
our own storage:

- The copy is written with `putObject({ verify: true })`: the body's MD5 travels
  as `Content-MD5`, and R2 and the fallback bucket both recompute it and
  refuse a mismatch, so a write that resolves is a checked write.
- `glb_url` on a done row is always our own `/cdn/` URL. If the mesh copy fails,
  the row is not marked done.
- The preview is copied the same way. If that copy fails, the row keeps the
  preview only when it is already ours (a `/cdn/` upload or reference image) or
  inline. A provider's link is cleared, so the poster step and the thumbnail
  backfill give the model a real image instead of a gray box hours later.

Previewless models are healed by
[api/cron/forge-thumbnail-backfill.js](../../api/cron/forge-thumbnail-backfill.js)
every five minutes: a failed render is retried up to three times, and a model that
cannot be rendered shows the designed gradient card built from its prompt. The
backfill shares the API container, so its sizes are clamped (24 models, 3 parallel
renders, 100 legacy re-encodes per tick) and each tick stops starting renders at a
deadline that keeps the last one inside its time budget.
Each tick also renders a few agent-bought `/forged` props to a 512px thumbnail
(served as `thumb_url`) and yields to people through the shared background
budget (`api/_lib/forge-background-budget.js`, `FORGE_BACKGROUND=off` stops it).

## What deletes Forge files, and what never does

Nothing deletes a Forge model by age. Exactly three code paths remove Forge rows
or stored objects; the rules live in
[api/_lib/forge-retention.js](../../api/_lib/forge-retention.js) and are pinned
by `tests/api/forge-retention-rules.test.js`.

1. **`deleteCreation`: a person asked.** The owner deletes a model, a moderator
   takes one down, or a removal request is honored. The row and its objects (the
   mesh and its web and LOD copies, the preview, uploaded source images, the
   display thumbnail, game-ready exports and resized variants) go together. An
   object goes to the purge queue only if storage is down at that moment, and
   `/cdn/` refuses to serve a queued key, so a deleted model is gone at once
   either way. One exception: an object another live creation still points at
   (a quality retry or re-generation reuses the same uploaded photo, a remix can
   start from its parent's preview) is kept, with its variants, and goes with the
   last row that uses it.
2. **`retireAttempt`: the quality stage discards a losing attempt.** This is the
   only automatic delete, and it is refused whenever any of these holds:
   - **public**: visibility is public or unset (showcase, feeds, search);
   - **viewed**: the model page was opened at least once, or it has a comment;
   - **kept**: a pay-to-keep payment was redeemed for it;
   - **paid**: an x402 settlement, a paid High submit, a credit spend or refund,
     or a Game-Ready redemption is bound to it;
   - **remixed**: another creation names it as its parent;
   - **avatar**: a live avatar was saved from its mesh;
   - **published**: a Sketchfab listing, a board or event win, a print order or
     a print certificate;
   - **aged**: older than 6 hours (an attempt is only ever retired moments after
     it was made);
   - **unverified**: the database could not answer, so nothing is assumed.

   Embeds point at the same `/cdn/` mesh URL as the model page, so an embedded
   model is covered by the public and viewed holds.
3. **`drainStoragePurges`: finishing a delete storage refused.** The cron
   (`api/cron/forge-storage-purge.js`, every 15 minutes) retries queued objects
   and prefixes once storage answers again. Before deleting it asks which queued
   keys a live creation points at; those are kept and the entry is closed with
   `last_error = 'kept: a live creation references this object'`, which also
   lets `/cdn/` serve the key again. A resized-variant prefix whose source image
   is still in use is kept whole. If the database cannot answer, nothing is
   deleted on that run.

A purge is never run by hand from an agent session; it destroys data that cannot
be regenerated.

## Proving it, instead of assuming it

```bash
npm run probe:generation                       # every row against production
node scripts/probe-generation-suite.mjs --only text-to-3d,rig --verbose
node scripts/probe-generation-suite.mjs --base http://localhost:3000 --json out.json
```

[scripts/probe-generation-suite.mjs](../../scripts/probe-generation-suite.mjs)
submits real work to the real endpoints, polls to completion, downloads the
result and asserts the bytes are what they claim to be: glTF magic and a
non-empty primitive for a mesh, a PNG signature for a cutout, a parseable clip
for a motion. A `configured: true` in the catalog counts for nothing here, which
is the entire point, because that is what read green throughout the outage.

It exits non-zero when any selected row fails, so it works as a gate. Rows that
need a signed-in user (region retexture) read `AUDIT_EMAIL` / `AUDIT_PASSWORD`
from `.env`; without them that row reports the missing session rather than
passing quietly.

Paid rows are asserted at the challenge, never by paying: the x402 leg checks
that the 402 carries usable Solana accepts and that the generation surfaces are
listed in `/.well-known/x402.json`.

## Related

- Automated version of the same bar: [api/cron/forge-smoke.js](../../api/cron/forge-smoke.js), twice a day (09:30 UTC runs the text leg and the checks, 21:30 UTC alternates the photo and editing legs; write-up in [forge-smoke.md](./forge-smoke.md)). A text prompt answered without a reference image is a failure at the reference step even when a GLB came back, which is the shape of this incident's cousin on 2026-11-26. Each run stores one outcome, shown to operators at `GET /api/ops/forge-smoke`, and alerts through the ops alert channels (the dashboard always, Telegram and email when configured; `api/_lib/alert-channels.js`). Critical alerts push at once, warnings arrive as an hourly digest, and `/api/healthz` flags production degraded when no push channel is wired.
- Which failure classes recur, from the outcome ledger: [forge-error-triage.md](./forge-error-triage.md).
- The credential's own health signal: [api/_lib/ops/object-storage-health.js](../../api/_lib/ops/object-storage-health.js). It retries the signed list once after a 300 ms backoff before classifying the bucket down (`metrics.retried`), so a one-off network blip does not page, while two consecutive failures still do.
- Worker URLs and env: [gcp-model-workers.md](./gcp-model-workers.md).

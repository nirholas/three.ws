# Additive Wardrobe — dress any avatar from the garment catalog

The wardrobe has two halves. The **subtractive** half has existed for a while:
recolour or hide the garment layers an avatar's GLB already contains
(`src/avatar-wardrobe.js`). This document covers the **additive** half: putting
a garment ON an avatar that was never generated with it — a catalog shirt onto
a Forge-generated character, a hairstyle onto a selfie reconstruction.

Open any avatar in the editor (`/avatar-edit?id=…`), Wardrobe tab. The layer
cards for the model's built-in garments render first; the **Closet** renders
beneath them with one rack per slot (tops, bottoms, footwear, outerwear, hair,
headwear, glasses, accessories). Click a piece to wear it, click again or "Take
off" to remove it. Saving the avatar persists what it wears, and the baked GLB
served to embeds, AR, and external engines includes the garments.

An avatar imported from VRoid Hub carries the creator's license
(`avatar.vroid_license`, see [vroid-hub-import.md](vroid-hub-import.md)). When that
license does not permit modification the editor does not open: it shows the
creator's credit line and a link to the license conditions instead of the
Wardrobe, so outfits and edits are off for that character (the server enforces
the same gate through `api/_lib/vroid/license-gate.js`).

The catalog also has a standalone public surface: `/wardrobe`
([`src/wardrobe-page.js`](../src/wardrobe-page.js)) browses every published
wearable (search, per-slot filter, inline 3D inspection, jump into the editor
to wear it) and runs the text-prompt generator lane over the same
`POST /api/garment-forge` proxy described below. A generated piece is not
listed until its maker has seen it worn and added it.

## Why this is not the usual wardrobe

Commercial avatar platforms author every garment against one skeleton they
control, so "attach" is trivial — and their wardrobe only fits avatars from
their own generator. Ours binds at runtime instead: a garment authored on its
own skeleton, with its own bone naming and its own rest pose, is rebound onto
whatever humanoid is loaded. That works because the platform already
normalises arbitrary rigs to a canonical bone set
([`src/glb-canonicalize.js`](../src/glb-canonicalize.js)) — the same machinery
that lets any humanoid drive the animation clip library. That includes HumanIK-named rigs (`Character1Hips`): the canonicaliser resolves them after three.js strips the namespace colon, so they bind instead of staying in bind pose, as do Auto-Rig Pro deform skeletons (`root.x` pelvis, `.x` centre bones).

Concretely, `attachGarment()`:

1. rewrites the garment's skin indices from garment-bone-order into
   avatar-bone-order by canonical name, with helper/twist joints the avatar
   lacks falling back to their nearest mapped ancestor;
2. re-indexes the garment's inverse bind matrices, keeping the **garment's**
   values where the two skeletons correspond — which is what makes a T-pose
   garment land correctly on an A-pose avatar;
3. refuses any garment that binds under 60% of its skin **weight**
   (`MIN_BIND_COVERAGE`) rather than attaching a mesh that would deform into
   garbage;
4. refuses any garment whose bounding extent on any axis exceeds 0.75x the
   avatar's height (`MAX_GARMENT_EXTENT_RATIO`). Bind coverage proves a mesh
   deforms correctly and says nothing about its size; the catalog is public
   and long-lived, so a malformed piece published before the forge's own
   proportion gate, or supplied by a third party, is refused at wear time
   too, not just at publish time;
5. masks the body in the regions the garment declares it covers
   (`occludes`), so skin never pokes through cloth. Declarations are clamped
   at apply time to the slot's plausible region set (`SLOT_OCCLUDABLE` in
   [`src/garment-taxonomy.js`](../src/garment-taxonomy.js)): a shirt cannot
   hide the legs, and headwear/hair can hide nothing at all, because the
   `scalp` region resolves to the Head bone and culling it would take the
   avatar's face with it. The same clamp runs in the server-side baker, so a
   legacy or third-party manifest can never produce a defaced avatar.

A garment with no skin at all (hat, glasses) is parented to a single joint
(`rig.attachBone`) instead of deformed.

On the Parametric base, skinned garments and hair also follow the body's
identity morphs and free-sculpt deltas (jaw, chest, hips, limbs), which skin
weights alone do not carry. [`src/garment-conform.js`](../src/garment-conform.js)
binds each garment vertex once to its nearest body triangle in the rest pose
and moves it with the morphed body, keeping its standoff and fading by the
manifest's `fit.looseness`. The editor (`conformGarments()` in
`src/avatar-garment.js`) and the server bake (`api/_lib/bake-garments.js`,
which snapshots the unmorphed body before the morph fold; pass `conform: false`
to skip) share the one algorithm, so the baked GLB matches what the editor
shows. Rigid pieces (hats, glasses) are never conformed.

## The pieces

| Piece | Where | Job |
|---|---|---|
| Attachment engine | [`src/avatar-garment.js`](../src/avatar-garment.js) | Skin rebind, occlusion, slot occupancy — the runtime core |
| Shared taxonomy | [`src/garment-taxonomy.js`](../src/garment-taxonomy.js) | Slots, body regions, region→bone map, coverage gate |
| Catalog loader | [`src/garment-catalog.js`](../src/garment-catalog.js) | Fetch (three bounded attempts, then the last copy this browser loaded) + validate manifests; drops anything malformed or unlicensed |
| Closet UI + controller | [`src/garment-closet.js`](../src/garment-closet.js) | Racks/tiles in the editor, attach/detach queue, appearance sync |
| Editor wiring | [`src/avatar-edit.js`](../src/avatar-edit.js) | Hydrate on load, persist `appearance.garments`, reset/save |
| Region mask (pixel-exact occlusion) | Baker [`scripts/build-body-region-mask.mjs`](../scripts/build-body-region-mask.mjs) → `public/avatars/parametric-base.regions.png`, sampler [`src/garment-region-mask.js`](../src/garment-region-mask.js) | On the parametric base, worn garments cut the skin via a baked UV mask (alphaMap) instead of triangle culling; any other body falls back to bone-cull |
| Server schema | [`api/_lib/validate.js`](../api/_lib/validate.js) | `appearance.garments` — one garment per slot, catalog-shaped refs |
| Bake pass | [`api/_lib/bake-garments.js`](../api/_lib/bake-garments.js) | Same rebind on the @gltf-transform document, so exports are dressed |
| Manifest contract | [`specs/GARMENT_MANIFEST.md`](../specs/GARMENT_MANIFEST.md) | What a wearable must declare to enter the catalog |

## The catalog

One public JSON array of Garment Manifest v1 documents:

```
https://storage.googleapis.com/three-ws-garments/garments/catalog.json
```

That bucket belonged to the Google Cloud account that closed on 2026-12-10 (see
[ops/oracle-production.md](ops/oracle-production.md)). Until the catalog is copied
to our own storage and the URL is changed in
[`src/garment-catalog.js`](../src/garment-catalog.js) and
[`api/_lib/bake-garments.js`](../api/_lib/bake-garments.js), expect the behavior
described under Failure posture for an unreachable catalog.

Assets live under `garments/<slot>/<id>/v<version>/` in the same bucket, one
immutable directory per version. Every manifest pins its GLB's `sha256`; both
the client and the baker verify the bytes before attaching, so a swapped or
truncated download is refused, never worn.

Validation is strict and central (`validateManifest`): unknown spec, unknown
slot, unknown body region, malformed hash, or a licence outside the approved
commercial set (CC0, CC-BY, MIT, Apache-2.0, BSD) drops the entry with a
console warning. A broken manifest becomes a missing tile, not a broken avatar.

`loadCatalog()` fetches the file with a 10 s deadline and retries a 5xx or a
dropped connection twice more before giving up; a 4xx is final, and is held
for the rest of the session so each closet render does not re-ask a bucket that
already refused (the closet's Retry button forces a fresh request). When every
attempt fails it falls back to the copy the browser last loaded (kept in
`localStorage` under `three.ws:garment-catalog:<url>` for 24 hours) and logs a
warning, so a bucket blip no longer empties the closet. Only with no cached copy
does the load reject. The server-side baker reads the same URL through the shared
`fetchUpstream` helper (15 s deadline, two attempts) and caches it for five
minutes.

## Generating new garments

The catalog is fed by the Garment Forge
([`workers/garment-forge/`](../workers/garment-forge/README.md)): a text
prompt becomes a rigged, fit-checked garment in about seven minutes, and the
person who asked decides whether it enters the catalog. The platform endpoint
is a proxy over that worker:

```
POST /api/garment-forge   { "prompt": "a red varsity jacket", "slot": "outerwear" }
                          → 202 { job_id, status, eta_seconds }   (signed in)
GET  /api/garment-forge?job=<id>
                          → { status, stage, published, discarded, removed, mine,
                              glb_url, manifest_url, thumb_url, coverage, occludes,
                              garment_id, triangle_count, error?, error_code?, ref? }
POST /api/garment-forge?job=<id>&action=publish   maker only: list it
POST /api/garment-forge?job=<id>&action=discard   maker only: delete it unlisted
POST /api/garment-forge?job=<id>&action=remove    maker only: unlist it later
```

Before any GPU work the submit is checked: an unknown slot or an empty or
too-long prompt gets a `400` with a message, and a prompt that is not that kind
of garment ("a car" for headwear, `not_wearable`) or is for a different slot
(`slot_mismatch`, which names the slot it belongs in as `suggested_slot`) gets a
`422`. The description then runs the same prompt content check a Forge batch
runs (`screenGarmentPrompt`); a flagged one answers `422 content_blocked` with
the categories, and nothing is started or charged. When the garment worker is
not configured on the service, the submit answers `503 unconfigured` with a
shopper-facing line (making new garments is switched off, nothing was charged,
the existing wardrobe still works); which variables are missing goes to the
server log only. A failed job reports an
honest `error` (the image model refused, every mesh engine failed, the
garment failed its fit check, an outage) with a `ref` to quote; throttles and
limits answer `429` with the same wording Forge uses.

`action=publish` runs the same fail-closed content screen as every public
listing: a flagged garment answers `422 listing_blocked` and stays private, an
unanswered screen answers `503 listing_screen_unavailable` and nothing is
listed. Only the signed-in maker (`requester` on the job) may act: anyone else
gets `403 not_owner`, a wrong state gets `409 invalid_state` with the reason.

The proxy gives a submit one attempt with a 60 s deadline (it starts a GPU job,
so it is not safely repeatable) and a job read three attempts at 10 s each; both
share the `garment-forge-worker` circuit breaker, so a dead worker answers every
caller with `502 garment_forge_unavailable` at once instead of each paying the
full deadline.

`stage` walks `image → mesh → compose → rig → extract → validate → save`.
`validate` includes the per-slot fit check (enough skin weight on the bones
where that slot is worn, a triangle budget, a texture cap; see the worker
README); a garment that fails it is never saved anywhere public. When the job
reports `done` the piece is saved but unlisted. `/wardrobe` then mounts it on
the canonical body with [`src/garment-tryon.js`](../src/garment-tryon.js) (the
same `attachGarment` bind and skin occlusion the closet uses, four camera
sides, standing or walking) and the maker chooses **Add to wardrobe** or
**Discard**. A piece they added carries a two-step **Remove** on its card in
that browser. The catalog file is cached for 60 s, so the page re-reads it on
a bounded schedule until the change shows. Every listed piece passed the same
≥60% bind-coverage gate the closet enforces, measured against the canonical
body before it was saved, so a generated garment can never be a tile the
closet then refuses to wear. A link to `/wardrobe?job=<id>` opens that job's
review directly. Offline proof harness:
`node scripts/verify-garment.mjs <manifest url> [avatar.glb]`.

Seven minutes is longer than most people keep a tab open, so `/wardrobe` saves
the job id in `localStorage` under `twx_wardrobe_job` and resumes polling on
the next visit. That resume is deliberately bounded, because a saved id that
can never resolve would otherwise leave the generator disabled forever:

- a `404` (or `job_not_found`) is **terminal**, not a blip. The saved id is
  dropped, the form unlocks, and the page says the job is no longer on the
  forge. Finished jobs are cleared upstream, so this is the normal end state
  for a resume that arrives too late;
- any other poll failure is treated as transient and retried on a longer
  interval, up to six consecutive failures. After that the form unlocks and
  the page says the job is still saved and a reload will pick it back up. The
  id survives, so a genuine outage never destroys a running generation.

## Persistence shape

```json
"appearance": {
  "garments": [
    { "slot": "top", "id": "oxford-shirt-white" },
    { "slot": "footwear", "id": "low-top-sneakers" }
  ]
}
```

One garment per slot, max 8, enforced by the zod schema. The same record also carries `base`, `proportions`, texture `layers` and the avatar's `animation` identity; the baker ignores `animation`, and `appearance.garments` is what the Surprise-me composer on the Parametric body fills (with seeded shape, proportions and accessories) so the result is replayable from its seed. Existence against the
live catalog is deliberately NOT checked at save time — a garment retired from
the catalog later degrades to "not worn" on the next load/bake instead of
bricking the avatar.

The record is the only place an outfit lives, which is why a surface that
exports the live scene as a new avatar's **base** model has to strip the
garments off first. Avatar Studio's create-mode save does exactly that through
`GarmentCloset#withGarmentsOff()`: it detaches every worn piece scene-side, lifts
the skin occlusion they impose, exports, then re-attaches from the closet's own
byte cache (a parse, not a download). `working.garments` is never touched,
because that array is precisely what the server bake replays onto the base. Skip
the strip and every garment is applied twice.

## Failure posture

- Garment can't reach the skeleton → refused with the measured coverage in the
  reason string; the slot keeps its previous occupant.
- Catalog unreachable → the closet serves the last catalog this browser loaded;
  with no cached copy it shows a retry state. The rest of the editor is
  unaffected either way.
- Bake-time garment failure → logged and skipped; the bake always lands.
- Non-humanoid model → the closet is withheld (`supportsWardrobe` gate), same
  policy as the animation library's humanoid gate.

## Related

- [`docs/avatar-reconstruction.md`](avatar-reconstruction.md) — selfie → avatar
- [`docs/avatar-fidelity-program.md`](avatar-fidelity-program.md) — identity fidelity program
- [`specs/GARMENT_MANIFEST.md`](../specs/GARMENT_MANIFEST.md) — the wearable contract

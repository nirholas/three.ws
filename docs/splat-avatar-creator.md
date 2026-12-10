# Splat avatar creator (`/splat-avatar`)

Turns an uploaded full-body Gaussian-splat scan into a rigged, animated three.ws avatar. The person uploads a `.ply`, `.spz`, `.splat` or `.sog` from a capture app (Polycam, Scaniverse, Luma, Postshot and others). The page finds the body and fits a skeleton to it, binds every splat to that skeleton, and saves the result as an avatar that walks, waves and talks like any other. It can be attached to an agent.

The scan is processed entirely in the browser. Only the finished avatar is uploaded, and only when the person saves it.

- Page: [pages/splat-avatar.html](../pages/splat-avatar.html), controller [src/splat-avatar/creator-page.js](../src/splat-avatar/creator-page.js). Linked from [/create](https://three.ws/create) (the "Splat scan" card) and from the [Splat Viewer](splat.md).
- Pipeline: [src/splat-avatar/rig-from-scan.js](../src/splat-avatar/rig-from-scan.js) and the modules in [src/splat-avatar/scan/](../src/splat-avatar/scan/). The skeleton, proxy and binding fit runs in a Web Worker ([scan/fit.worker.js](../src/splat-avatar/scan/fit.worker.js)).
- Output format: the version-1 splat-avatar GLB from [src/splat-avatar/format.js](../src/splat-avatar/format.js) (the `THREEWS_splat_avatar` extension). It is played by the same runtime as every splat avatar.
- Server: the `splat_avatar` content type in [api/_lib/splat-avatar-store.js](../api/_lib/splat-avatar-store.js), used by `POST /api/avatars`. API reference: [docs/api-reference.md](api-reference.md#splat-avatar-api-scan-to-avatar).

## The flow

The page has five steps. Each one has its own designed state, and every failure carries a fix.

1. **Upload.** Drop or pick a file. Capture guidance sits beside the drop zone: A or T pose, arms away from the body, even light, whole body in frame and nobody else in the capture area. Reading shows real byte progress. Decoding, orientation and cropping are reported as real step completions.
2. **Orient.** The scan is shown in a Spark preview, already turned upright and facing the camera by the automatic orientation (floor plane first, principal axes when no floor is found). Buttons turn it in 90 degree steps or flip it upside down. Each of these runs again from the original decode, so they never accumulate error.
3. **Crop.** A box around the person, with sliders for its radius and height, and a floor-removal toggle. The kept splat count updates live.
4. **Rig.** Progress per step: render, detect, triangulate, pose, skeleton, proxy, binding, package. The render and detect steps count views. The result plays idle, walk, wave and dance clips in the preview, with a quality report beside it.
5. **Save.** Name, visibility and the likeness consent (below), then upload with real byte progress. The done screen states the content-screen verdict and links to the avatar page.

The avatar page (`/avatars/<id>`) and the page of every agent that wears the avatar play it as the scan, in `<agent-3d>` with the same four clip buttons ([profile-stage.js](../src/splat-avatar/profile-stage.js)). Their Pose tab and Make a clip work on a mesh rig, so on a scan avatar the Pose tab points to the stage buttons and Make a clip is not offered.

Signed-out visitors can run the whole flow. Saving asks them to sign in first, and the page says so before they start.

The orient and crop preview draws only while something changes (a drag, a zoom, a rebuilt crop, a resize) and for a moment after it settles, so Spark's last background sort reaches the screen. Then it stops drawing until the next change ([draw-scheduler.js](../src/splat-avatar/draw-scheduler.js)). A still preview costs no GPU time while the person reads the controls. The site's corner walk companion sits this page out. If the browser takes the preview's graphics context away, the page says so and offers another scan; when rigging finishes the page releases that context itself to make room for the rigged avatar, and that release is not reported as an error ([context-loss.js](../src/splat-avatar/context-loss.js)).

## How the rig works

All coordinates are in the canonical scan frame: +Y up, facing +Z, floor at y = 0, metres.

1. **Decode** with Spark (`@sparkjsdev/spark`, MIT). Splat centres and opacities are read into flat arrays for the geometry stages ([scan/spark-scan.js](../src/splat-avatar/scan/spark-scan.js), [scan/ply.js](../src/splat-avatar/scan/ply.js)).
2. **Orient** ([scan/orient.js](../src/splat-avatar/scan/orient.js)). A RANSAC plane over the lowest splats finds the floor, which gives up and the floor height. The body's principal axes give the facing. A scan whose height is outside 1.0 to 2.4 units is not metric, and is scaled to 1.7 m.
3. **Crop** ([scan/crop.js](../src/splat-avatar/scan/crop.js)). Keep the splats inside the box, drop the floor band (1.2% of the height), drop near-transparent splats, and drop fragments that are not connected to the body.
4. **Render** the cropped subject from 12 virtual cameras: 8 around it at eye level and 4 from 22 degrees above ([scan/cameras.js](../src/splat-avatar/scan/cameras.js), [scan/render-views.js](../src/splat-avatar/scan/render-views.js)). Each camera's projection matrix is recorded.
5. **Detect** with MediaPipe Pose Landmarker (Apache-2.0, heavy model, GPU delegate with a CPU fallback) on every view ([scan/pose-detect.js](../src/splat-avatar/scan/pose-detect.js)). If too few views find a person, the scan is rendered flipped and tried once more, because an upside-down scan is the usual cause.
6. **Triangulate** every landmark with DLT, using RANSAC over view pairs ([scan/triangulate.js](../src/splat-avatar/scan/triangulate.js)). A view whose detection is wrong is outvoted instead of dragging the joint. Left and right swaps (the detector mirrors a body seen from behind) are found and corrected per view. The inlier threshold is 2.5% of the image size (16 px at 640 px).
7. **Refine and check the pose.** The landmarks fix the final up direction and facing. Then [scan/pose-check.js](../src/splat-avatar/scan/pose-check.js) measures knee, hip, shoulder and elbow angles and classifies the pose as A or T, or rejects it.
8. **Re-crop** with the body landmarks as seeds, so detached fragments next to the body are judged against the real skeleton.
9. **Fit** in the Worker ([scan/fit-body.js](../src/splat-avatar/scan/fit-body.js)):
   - **Skeleton** ([scan/skeleton-fit.js](../src/splat-avatar/scan/skeleton-fit.js)): one global scale, one length scale per bone (left and right averaged), and a rotation per joint. The rest pose is the scan's own capture pose, so the splats never move until an animation plays.
   - **Proxy** ([scan/proxy-fit.js](../src/splat-avatar/scan/proxy-fit.js)): the CC0 template body ([public/avatars/parametric-base.glb](../public/avatars/parametric-base.glb)) carried onto the fitted skeleton, then pushed along its normals onto the outer surface of the splats. The displacement field gets Laplacian smoothing, so unseen regions (armpits, crotch, soles) follow their neighbours.
   - **Binding**: every splat takes the four joint weights of its nearest proxy triangle, interpolated barycentrically.
10. **Package** the kept splats as SPZ inside the splat-avatar GLB, with the proxy skeleton, per-splat joints and weights, and a thumbnail rendered from the front.

### Quality and rejection

Every stage reports a score from 0 to 1. `overall` is the lowest of them. A scan is rejected as `bad_fit`, with each failing measurement named, when any limit in `FIT_LIMITS` ([rig-from-scan.js](../src/splat-avatar/rig-from-scan.js)) is missed:

- mean reprojection error above 1.2 thresholds (19 px at 640 px)
- mean skeleton residual above 3.5% of the height
- fewer than 80% of the splats within reach of the fitted body
- body surface found for less than 70% of the template

The MIT sample scan the tests use measures:
- 5.4 px reprojection error
- 4.6 mm skeleton residual
- 99.1% proxy coverage
- 99.99% of splats bound, with a median distance of 3.5 mm

The other rejections come before the fit. Each has a title, the measured facts and a fix ([scan/scan-errors.js](../src/splat-avatar/scan/scan-errors.js)):

- `file_too_large`: the scan file is over 600 MB.
- `unsupported_format`: the bytes are not a splat format.
- `decode_failed`: the file could not be decoded.
- `too_few_splats`: the crop keeps fewer than 20,000 splats.
- `too_many_splats`: the crop keeps more than 1,500,000 splats.
- `not_a_person`: fewer than 3 views show a person.
- `multiple_people`: two people appear in more than half the views.
- `partial_body`: a required joint was not found. The message names it, for example "right knee".
- `pose_sitting`: the knees or hips are bent.
- `pose_arms_down`, `pose_arms_raised`, `pose_arms_bent`: the arms are not in an A or T pose.
- `webgl_unavailable`, `pose_model_failed`: the browser cannot render the scan, or the pose model did not load.

## Consent and safety

- **Likeness consent.** Saving requires a ticked box and a subject: "This scan is of me" or "This scan is of another adult who has given me permission". The text and its version live in [src/splat-avatar/consent.js](../src/splat-avatar/consent.js). The page renders that text, and the server checks the version and the subject. The server records both in the avatar's `source_meta.likeness_consent`, with a SHA-256 of the exact text. A page loaded before the text changed gets `409 consent_outdated` and is told to reload.
- **Content screen.** Four of the rendered views go to the platform image rubric (`api/_lib/content-safety.js`). Only a `clear` verdict lets the requested visibility stand.
  - `undecided` (for example, a vision outage) saves the avatar private. The next share attempt screens it again.
  - `blocked` saves it private, and it cannot be shared.
  - A minors hit alerts the operator and keeps that one object for review.
- **Deletion.** Deleting the avatar deletes the stored scan object and its thumbnail.
- **Server checks.** The stored object's real size is capped at 160 MB before any of it is read. The extension, payload type, splat count (at most 1.5 million), skeleton and per-splat binding are validated. Client-sent `kind`, `splat_avatar` and `likeness_consent` metadata is discarded.
  - A splat-avatar GLB uploaded through the plain avatar path without consent is refused, so the consent and the screen cannot be skipped.

## Tests and fixtures

- `tests/splat-scan-pipeline.test.js` checks triangulation, the pose check, orientation, floor removal and the body fit against real data:
  - **Committed fixtures** in [tests/fixtures/splat-scan/](../tests/fixtures/splat-scan/). These are what the browser stages measured: per-view MediaPipe landmarks with each view's exact camera, the triangulated landmarks, the final matrix and the outcome.
  - **The MIT sample scan**, fetched into the gitignored `.cache/splat-scans/` by `node scripts/fetch-splat-scans.mjs`. The scan-level tests skip, and say so, when it is missing.
  - **The sample scans are scans of real people.** They are never committed. The browser run below stores the rigged sample only to delete it before it exits.
- `tests/api/splat-avatar-api.test.js` exercises the real avatar handlers against the production schema in PGlite. Only storage, vision and alerts are stubbed, because those are network boundaries. It covers:
  - create, list, attach to an agent, thumbnail
  - the moderation outcomes
  - consent errors
  - size-limit rejection with no vision call
  - stripping of server-owned metadata
  - cross-user isolation
  - delete removing the objects
- `scripts/splat-avatar-e2e.mjs` drives the page in headless Chromium on port 4898, from upload to a saved, animated, agent-attached avatar, then deletes it. It runs the real `server/index.mjs` in-process on a throwaway Postgres with the production schema, the production storage credential and the real content screen, with Vite proxying `/api` to it. It also covers:
  - the avatar page and the agent page: each must mount the scan in `<agent-3d>` (not `<model-viewer>`, which would draw only the proxy mesh), show the four `idle,walk,wave,dance` clip buttons and light the stage
  - delete removing the stored objects (polled for up to 60 seconds, because the row is soft-deleted first and the objects go right after)
  - the file errors (too large, not a scan)
  - phone width (no sideways scroll)
  - keyboard-only operation of the whole save path
  - the three rejection scans

  The animation check compares two frames of the wave clip. Screenshots and a JSON report of every API call go to the gitignored `.cache/splat-avatar-e2e/`. Its header lists the storage variables to load first.
- `scripts/capture-splat-scan-fixture.mjs <scan> <name>` re-records a fixture by running the real pipeline in headless Chromium against a dev server.
- `scripts/build-splat-scan-variants.mjs` derives the rejection scans from the real capture:
  - `sample4-bystander`: the subject removed. A second man stands half hidden behind a record shelf, which gives `partial_body`.
  - `sample4-empty`: the bystander cut out as well, leaving a record shelf, a speaker and a screen. This gives `not_a_person`.
  - `sample4-sitting`: the subject re-posed seated through the rig's own skeleton and binding. This gives `pose_sitting`.

To re-run the full check locally:

```bash
node scripts/fetch-splat-scans.mjs
node scripts/build-splat-scan-variants.mjs
npx vitest run tests/splat-scan-pipeline.test.js tests/api/splat-avatar-api.test.js
```

## Licences

- Spark: MIT.
- MediaPipe Pose Landmarker and its model: Apache-2.0.
- The template body `parametric-base.glb`: CC0.
- The test scans: MIT, from the gaussian-vrm sample avatars, recorded with their sha256 in `.cache/splat-scans/SOURCES.json`. Nothing from that repository's `assets/` directory is used.
- No FLAME, BFM, SMPL, SMPL-X or MANO model is used, and nothing trained on them.

# Splat avatar creator (`/splat-avatar`)

Turns an uploaded full-body Gaussian-splat scan into a rigged, animated three.ws avatar. The person uploads a `.ply`, `.spz`, `.splat` or `.sog` from a capture app (Polycam, Scaniverse, Luma, Postshot and others). The page finds the body and fits a skeleton to it, binds every splat to that skeleton, and saves the result as an avatar that walks, waves and talks like any other. It can be attached to an agent.

The scan is processed entirely in the browser. Only the finished avatar and a few rendered views of it (for the content screen) are uploaded, and only when the person saves it.

- Page: [/splat-avatar](https://three.ws/splat-avatar). Linked from [/create](https://three.ws/create) (the "Splat scan" card) and from the [Splat Viewer](splat.md).
- Pipeline: also available as a package, [`packages/splat-scan/`](../packages/splat-scan/README.md). The skeleton, proxy and binding fit runs in a Web Worker.
- Output format: the version-1 splat-avatar GLB (the `THREEWS_splat_avatar` extension, see [Splat avatars](./splat-avatars.md)). It is played by the same runtime as every splat avatar.
- API: `POST /api/avatars`, described in the [API reference](api-reference.md#splat-avatar-api-scan-to-avatar).

## The flow

The page has five steps. Each one has its own designed state, and every failure carries a fix.

1. **Upload.** Drop or pick a file. Capture guidance sits beside the drop zone: A or T pose, arms away from the body, even light, whole body in frame and nobody else in the capture area. Reading shows real byte progress. Decoding, orientation and cropping are reported as real step completions.
2. **Orient.** The scan is shown in a Spark preview, already turned upright and facing the camera by the automatic orientation (floor plane first, principal axes when no floor is found). Buttons turn it in 90 degree steps or flip it upside down. Each of these runs again from the original decode, so they never accumulate error.
3. **Crop.** A box around the person, with sliders for its radius and height, and a floor-removal toggle. The kept splat count updates live.
4. **Rig.** Progress per step: render, detect, triangulate, pose, skeleton, proxy, binding, package. The render and detect steps count views. The result plays idle, walk, wave and dance clips in the preview, with a quality report beside it.
5. **Save.** Name, visibility and the likeness consent (below), then upload with real byte progress. The done screen states the content-screen verdict and links to the avatar page.

The avatar page (`/avatars/<id>`) and the page of every agent that wears the avatar play it as the scan, in `<agent-3d>` with the same four clip buttons. Their Pose tab and Make a clip work on a mesh rig, so on a scan avatar the Pose tab points to the stage buttons and Make a clip is not offered.

Signed-out visitors can run the whole flow. Saving asks them to sign in first, and the page says so before they start.

The orient and crop preview draws only while something changes (a drag, a zoom, a rebuilt crop, a resize) and for a moment after it settles, so Spark's last background sort reaches the screen. Then it stops drawing until the next change. A still preview costs no GPU time while the person reads the controls. The site's corner walk companion sits this page out. If the browser takes the preview's graphics context away, the page says so and offers another scan; when rigging finishes the page releases that context itself to make room for the rigged avatar, and that release is not reported as an error.

## How the rig works

All coordinates are in the canonical scan frame: +Y up, facing +Z, floor at y = 0, metres.

1. **Decode** with Spark (`@sparkjsdev/spark`, MIT). Splat centres and opacities are read into flat arrays for the geometry stages.
2. **Orient**. A RANSAC plane over the lowest splats finds the floor, which gives up and the floor height. The body's principal axes give the facing. A scan whose height is outside 1.0 to 2.4 units is not metric, and is scaled to 1.7 m.
3. **Crop**. Keep the splats inside the box, drop the floor band (1.2% of the height), drop near-transparent splats, and drop fragments that are not connected to the body.
4. **Render** the cropped subject from 12 virtual cameras: 8 around it at eye level and 4 from 22 degrees above. Each camera's projection matrix is recorded.
5. **Detect** with MediaPipe Pose Landmarker (Apache-2.0, heavy model, GPU delegate with a CPU fallback) on every view. If too few views find a person, the scan is rendered flipped and tried once more, because an upside-down scan is the usual cause.
6. **Triangulate** every landmark with DLT, using RANSAC over view pairs. A view whose detection is wrong is outvoted instead of dragging the joint. Left and right swaps (the detector mirrors a body seen from behind) are found and corrected per view. The inlier threshold is 2.5% of the image size (16 px at 640 px).
7. **Refine and check the pose.** The landmarks fix the final up direction and facing. Then a pose check measures knee, hip, shoulder and elbow angles and classifies the pose as A or T, or rejects it.
8. **Re-crop** with the body landmarks as seeds, so detached fragments next to the body are judged against the real skeleton.
9. **Fit** in the Worker:
   - **Skeleton**: one global scale, one length scale per bone (left and right averaged), and a rotation per joint. The rest pose is the scan's own capture pose, so the splats never move until an animation plays.
   - **Proxy**: the CC0 template body carried onto the fitted skeleton, then pushed along its normals onto the outer surface of the splats. The displacement field gets Laplacian smoothing, so unseen regions (armpits, crotch, soles) follow their neighbours.
   - **Binding**: every splat takes the four joint weights of its nearest proxy triangle, interpolated barycentrically.
10. **Package** the kept splats as SPZ inside the splat-avatar GLB, with the proxy skeleton, per-splat joints and weights, and a thumbnail rendered from the front.

### Quality and rejection

Every stage reports a score from 0 to 1. `overall` is the lowest of them. A scan is rejected as `bad_fit`, with each failing measurement named, when any limit in `FIT_LIMITS` is missed:

- mean reprojection error above 1.2 thresholds (19 px at 640 px)
- mean skeleton residual above 3.5% of the height
- fewer than 80% of the splats within reach of the fitted body
- body surface found for less than 70% of the template

One MIT-licensed sample scan measures:
- 5.4 px reprojection error
- 4.6 mm skeleton residual
- 99.1% proxy coverage
- 99.99% of splats bound, with a median distance of 3.5 mm

The other rejections come before the fit. Each has a title, the measured facts and a fix:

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

- **Likeness consent.** Saving requires a ticked box and a subject: "This scan is of me" or "This scan is of another adult who has given me permission". The server checks the version of the text and the subject, and records both with the avatar, with a SHA-256 of the exact text. A page loaded before the text changed gets `409 consent_outdated` and is told to reload.
- **Content screen.** Four of the rendered views go to the platform's image screen. Only a `clear` verdict lets the requested visibility stand.
  - `undecided` (for example, a vision outage) saves the avatar private. The next share attempt screens it again.
  - `blocked` saves it private, and it cannot be shared.
- **Deletion.** Deleting the avatar deletes the stored scan object and its thumbnail.
- **Server checks.** The stored object's real size is capped at 160 MB before any of it is read. The extension, payload type, splat count (at most 1.5 million), skeleton and per-splat binding are validated. Client-sent `kind`, `splat_avatar` and `likeness_consent` metadata is discarded.
  - A splat-avatar GLB uploaded through the plain avatar path without consent is refused, so the consent and the screen cannot be skipped.

## Licences

- Spark: MIT.
- MediaPipe Pose Landmarker and its model: Apache-2.0.
- The template body `parametric-base.glb`: CC0.
- No FLAME, BFM, SMPL, SMPL-X or MANO model is used, and nothing trained on them.

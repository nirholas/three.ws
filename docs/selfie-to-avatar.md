# Selfie to Avatar: scan your face into a rigged 3D character

Point your camera at your face, hold still for a countdown, and about a minute later you have a rigged, animation-ready 3D avatar in the browser. The scanner captures a single clean frontal photo (side angles optional), gates it for quality on-device, and hands it to a server-side face-reconstruction pipeline that fits your likeness onto a pre-rigged humanoid template. No modeling, no rig setup, no download of desktop tools.

Page: [/create/selfie](https://three.ws/create/selfie) (the working surface) · [/scan](https://three.ws/scan) (redirects here) · [/features/scan](https://three.ws/features/scan) (overview)
API: `POST /api/avatars/reconstruct` · `GET /api/avatars/regenerate-status` · `GET /api/avatars/:id`

## Why it exists

Every other surface on three.ws (agents, the marketplace, Play worlds, talking-avatar video, AR) needs a body to drive. A text prompt gives you a character; a selfie gives you *yourself*. The scanner is the shortest path from a real face to a shareable, riggable GLB, and it runs entirely from a phone or laptop browser with a camera. The output is not a static bust: it is a humanoid with a skeleton and a full ARKit blendshape set, so it can walk, emote, lip-sync, and be exported the moment it finishes.

`/scan` is an alias that redirects to `/create/selfie`, which carries the complete flow including the bring-your-own-key path. Link to `/create/selfie`.

## How it works

A live 468-point face mesh (MediaPipe, served from three.ws) gives framing feedback while you line up the shot, and the client rejects a photo for the same reasons the reconstruction service would.

1. **Capture, in the browser.** `getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1706 } } })` opens the front camera. A real-time wireframe overlay tracks head pose, yaw, centering, blur, luminance, and highlight clipping, and only unlocks the shutter when a face is found; the hint line names the single most actionable fix ("Face the camera straight on.", "Hold steady. The image is blurry.", "Too dark. Find better light.", "Too bright. Move out of direct light or turn away from the window.") until every gate passes. A 3-2-1 countdown fires, then `shoot()` draws the current video frame to a canvas and calls `canvas.toBlob(blob, 'image/jpeg', 0.92)`. This is a **single still**, not a video scan. Camera support is feature-detected; if none exists, the shutter is disabled and an "Upload instead" path takes any image file. Photos shared into three.ws from a phone's share sheet fill the frontal slot and then left and right.
2. **Review the still.** The countdown leaves ~3 seconds for motion blur, a head turn, or a lighting change to land in the actual capture, so the frozen still is re-scored against the same gates before you accept it. The review screen shows per-gate chips plus a verdict line; only a missing face disables "Use this" (the one hard rejection), everything else is a warning you can accept.
3. **Optional side angles.** Under an "Add side angles" disclosure you can capture two extra stills (`left`, `right`, turned ~45 degrees). They raise fidelity and the ETA, but only the frontal is required. Confirmed shots (and the style choice) are mirrored to `sessionStorage`, so a refresh or accidental back-swipe mid-capture restores every slot instead of starting over.
4. **Refine, in the browser.** The page checks the frontal (no face is the only hard block; blur, illustration, or a distant subject are non-fatal warnings). It then isolates the subject from its background and reframes to a clean head-and-shoulders square, rendered at 1024x1024 with JPEG quality 0.92. The refined frontal is previewed so you see exactly what the engine sees.
5. **Submit.** The page downscales each photo to a 1024px longest edge at JPEG quality 0.88, POSTs them as data URIs to `/api/avatars/reconstruct`, and gets back a `jobId`. Before any GPU work starts the handler pre-flights the caller's avatar library against its plan ceiling and refuses a full library with `402 plan_limit`, so nobody waits ninety seconds for a mesh that could never be saved.
6. **Reconstruct, server-side.** The reconstruction service uses **MediaPipe FaceLandmarker** (468 landmarks, Apache-2.0) to transfer your face texture and geometry onto a fixed-topology, pre-rigged humanoid template carrying a Mixamo-compatible skeleton, 52 ARKit blendshapes, and 15 visemes.
7. **Auto-rig fallback.** The template is born rigged. If a generic mesh comes back unrigged and a rig lane is available, the job moves through a `rigging` status before surfacing the avatar. If rigging is impossible it delivers the static mesh tagged `unrigged` rather than nothing.
8. **Poll and finish.** The client polls `GET /api/avatars/regenerate-status?jobId=...` every ~3 seconds (backing off on errors). On `status: 'done'` it fetches the finished avatar from `GET /api/avatars/:id` and shows it in a `<model-viewer>`. A `done` job with no `resultAvatarId` means the last step has not completed; it re-runs on every poll, so poll a few more times before treating it as a failure. If your library filled up while the avatar was generating, the job ends as `failed` with a message that says so.
9. **Register and mint.** The finished avatar is also added to your creations, so galleries, share and embed pages, and provenance treat a capture like any other creation, and fires a best-effort [draft agent identity mint](https://three.ws/docs/draft-agent-mint): a Metaplex Core asset on Solana. Both are best-effort by design: the avatar is already delivered, so neither can fail the job.
10. **Backstop for a closed tab.** The same finishing steps run server-side every few minutes, so closing the tab mid-build does not strand the job: an abandoned capture still lands in your library.

### The text-to-avatar variant

The same `/api/avatars/reconstruct` endpoint accepts a `prompt` instead of `photos`, but a prompt never touches the face pipeline: face-texture transfer keeps only the face, so a described character would come back in the template's own clothes. Instead:

1. The prompt is painted as one square (1:1) full-body reference image, with framing cues appended (single figure, neutral A-pose, head to feet in frame, plain background) that say nothing about style.
2. That image is reconstructed on a full-figure image-to-3D engine. Which engines are available depends on your region.
3. The unchanged finalize tail auto-rigs the bare mesh and materializes the avatar and its agent, exactly as for a selfie. The job records `source: 'prompt'`, the reference image, and the engine that ran.

One endpoint, two front doors.

## Walkthrough

1. Open [/create/selfie](https://three.ws/create/selfie). Sign in if prompted (the job resumes after login).
2. Allow camera access. Center your face in the wireframe until the shutter unlocks; good light and a plain background help.
3. Let the countdown run and hold still for the capture. Review the frame, or retake.
4. Optionally open "Add side angles" and capture a left and right turn for higher fidelity.
5. Press the submit button (labeled with the ETA, ~90s frontal-only or ~120s with sides). Watch the build steps: mesh, geometry and textures, auto-rig.
6. When it lands, use "Open my avatar" to view it, "Customize in editor" to edit, "Turn this into an agent", or the export buttons (.GLB, .FBX) and share panel.

## Examples

The reconstruct endpoint is authenticated. With a session cookie or a bearer token scoped `avatars:write`:

```bash
# Submit a reconstruction from a single frontal data-URI (or a hosted image URL).
curl -X POST 'https://three.ws/api/avatars/reconstruct' \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <TOKEN>' \
  -d '{
    "name": "My selfie avatar",
    "photos": ["data:image/jpeg;base64,/9j/4AAQ..."],
    "visibility": "private",
    "params": { "bodyType": "average", "style": "realistic" }
  }'
# -> 202 { "ok": true, "jobId": "…", "status": "queued", "eta": 90, "provider": "gcp" }

# Poll until done, then fetch the rigged GLB.
curl -H 'authorization: Bearer <TOKEN>' \
  'https://three.ws/api/avatars/regenerate-status?jobId=<JOBID>'
# -> { "ok": true, "jobId": "…", "status": "done", "resultAvatarId": "<ID>" }

curl -H 'authorization: Bearer <TOKEN>' 'https://three.ws/api/avatars/<ID>'
# -> { "avatar": { "url": "<signed GLB url>", "model_url": null, ... } }
```

Request body: `name` (1-120, required), `photos` (1-6 image URLs or data URIs) **or** `prompt` (3-600 chars), optional `description`, `visibility` (`private` | `unlisted` | `public`), `params`, and the BYOK pair `provider_key` + `provider_name`. Status values progress `queued` -> `running` -> (`rigging`) -> `done` | `failed`.

## States and limits

- **Auth is required.** No session or scoped token returns `401`, and the page redirects to `/login?next=/create/selfie`, resuming the pending job afterward via `sessionStorage`.
- **Cost.** On the platform-hosted lane there is no per-use charge; usage is rate-limited, and over-quota returns `402 plan_limit`.
- **Bring your own key.** If no platform reconstruction backend is configured, the server returns `402 { code: 'regen_needs_byok', providers: ['meshy','tripo'] }` and the page shows a key-entry form. Meshy and Tripo run image-to-3D with your own API key; credit exhaustion surfaces as `402 insufficient_credits`. A key a provider echoes back is redacted from errors and job records.
- **Single frame.** The scanner takes one manual still per slot; side angles are an optional manual add.
- **Timing.** The build screen says "1-2 minutes"; polling gives up after 8 minutes, and a job still reported running 10 minutes after submit (possible when a pending job resumes across a reload) stops with a "taking unusually long" message pointing you to your dashboard, since the avatar may still finish server-side.
- **Quality gating.** Only a frontal with no detectable face hard-blocks. Blur, illustrations, or multiple faces are surfaced as warnings you can proceed past. If the face detector itself cannot load, the gate steps aside rather than blocking: an unavailable model is not evidence about your photo, and the worker runs its own face pass regardless.
- **Vision models are on a deadline.** The client-side refinement pass (subject matte, reframe, face box) needs MediaPipe's 11 MB runtime plus a model file. Every wait on one is capped at 15 seconds; past that the raw photo is submitted and the reconstruction proceeds.
- **Error handling.** Camera denial distinguishes `NotAllowedError` ("Camera access was denied... use Upload instead") from other failures. Job failures map to friendly messages (no face, content-safety flag, blur, service unavailable, timeout, out-of-memory). Poll tolerates up to 5 consecutive network errors with backoff before "Lost connection to the avatar engine." Rate limits (`429`) start a 60-second cooldown with a live countdown. Pending jobs resume across reloads.
- **Output.** glTF 2.0 GLB with a Mixamo-standard humanoid rig, 52 ARKit blendshapes, and 15 visemes. Private avatars return a short-lived signed `url`; `model_url` is the public CDN URL once you make it public.
- **Error copy.** The service classifies a failure as either the caller's input or a service fault. An input rejection ("no face detected in any of the provided photos") or a plan refusal is relayed verbatim, and the status response carries `errorKind: 'input'` so the client shows that text as-is instead of rewriting an unrecognised message into generic "try a clearer photo" advice; a service fault gets neutral retry copy. Your visibility choice rides along, so a private capture never surfaces in a public gallery.

## Related

- [Avatar pipeline](./avatar-pipeline.md): the distinct Forge text-to-3D generation lane.
- [Draft agent mint](https://three.ws/docs/draft-agent-mint): the on-chain identity every finished reconstruction gets.
- [Trait-based avatar builder](https://three.ws/docs/character-studio): customize and dress the avatar after you scan it.
- [Talking Avatar Video](https://three.ws/docs/talking-avatar-video) and [Lipsync](./lipsync.md): drive the finished avatar's mouth.
- Pages: [/create/selfie](https://three.ws/create/selfie), [/create](https://three.ws/create), [/features/scan](https://three.ws/features/scan).

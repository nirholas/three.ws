# Edit a part (Forge G7)

Select one region of a finished Forge model, say what it should become, and
only that region is rebuilt. Every other triangle keeps its exact bytes. The
result is a new version in the Iterate strip with its parent recorded, so Undo,
the version list, branching and Compare work as they do for Iterate.

Surfaces:

| Surface | Where |
| --- | --- |
| Panel on `/forge` | **Edit a part** in the result toolbar, `src/forge-region-edit.js` |
| HTTP API | `POST/GET /api/forge-region-edit`, `api/forge-region-edit.js` |
| Job pipeline | `api/_lib/region-edit-job.js` |
| Mesh surgery | `api/_lib/glb-region-replace.js` |
| Selection logic (DOM-free) | `src/shared/region-select.js` |
| MCP tool | `regenerate_region` in `api/_mcp3d/tools/studio.js`, `api/_mcp3d/region-edit.js` |

## Using the panel

1. Generate or open a model on `/forge`, then press **Edit a part**.
2. Select the region:
   - **Brush** (B): drag over the model. Hold Shift to erase. Right-drag turns
     the model and the wheel zooms, so you can brush around it without changing
     tools. The slider sets the brush size.
   - **Pick part** (P): click a part to select all of it. On a segmented model
     a part is a named node; otherwise it is a connected piece of the mesh.
   - **Turn** (T): drag to turn the model.
   - **Grow** and **Shrink** widen or narrow the selection by one ring of
     neighbouring faces. **Clear** empties it.
   - **Whole parts** lists every part as a button, so a keyboard user can select
     parts without a pointer (Tab to a part, Enter to toggle it).
3. Type what the part should become ("a curved wooden handle") and press
   **Rebuild this part**.

On a touch screen the brush is hidden and the panel says so: a finger cannot
brush and turn the model at once, so a tap picks the part under it, and Grow and
Shrink refine the pick.

While the job runs the panel shows the server's own stage (Drawing the new
part, Building the part in 3D, Fitting it into your model), the elapsed time,
the 3D engine's progress, and the images the part was drawn from. Nothing is
simulated: each poll advances the job one real step and the panel shows what it
answered.

When it is done the new version is already in the Iterate strip and on screen.
**Before** and **After** switch the editor between the two models, **Undo**
returns the viewer to the version you had (the edited one stays in the strip),
**Edit another part** starts over on the new version, and **Download GLB** saves
it.

If a step fails, the panel says which stage stopped, why, and that your model is
unchanged, with **Try again** (resends the same request) and **Change the
selection**. A request the image model refuses on safety grounds hides Try
again, since the same words would be refused again.

Selecting the whole model is refused before anything runs (`whole_model`):
generate a new model instead.

## How it works

1. **Region.** The panel sends face numbers that are the file's own: GLTFLoader's
   `parser.associations` names the glTF node and primitive of every mesh, and
   three-mesh-bvh's indirect BVH keeps original triangle order. The wire form is
   `[{ node, primitive, faces: [i | [first, last], ...] }]`. Agents can instead
   name a part (`part_name`) or give a world-space box (`bbox`; a face is in it
   when its centroid is).
2. **Reference image** (stage `reference`). With Grok, Grok edits three
   renders of the region (the front and the two most revealing of side, back
   and top) into one picture of the new part. Otherwise, or when Grok fails for
   any reason other than a refusal, the keyless text-to-image ladder draws the
   part from the instruction, and the job notes which drawer was used.

   Who gets Grok is decided when the job starts (`chooseRegionDrawer` in
   `api/_lib/region-edit-job.js`):

   - `grok-byok`: the caller saved their own xAI key at
     `/api/user/provider-keys`. Their key pays for the call; it is labelled
     `byok` in usage and never metered against the platform's xAI credits.
     The key is not written to the job; the job reads it again when it draws,
     and draws from the words, saying so, if the key was removed meanwhile.
   - `grok`: an admin, on the platform key. Until Grok features have been
     tested in house, admins are the only callers the platform key serves.
   - `text-to-image`: everyone else. No other caller ever spends the platform
     key.
3. **Part in 3D** (stage `generating`). One ordinary `/api/forge` image-to-3D
   job, sent with the caller's own credentials and the idempotency key
   `region:<job>`, so the generation allowance is charged, refunded and
   attributed exactly as for any model.
4. **Fit** (stage `fitting`). The region's oriented box (yaw-only PCA in the
   ground plane, so up stays up) and the new part's box are matched: the part is
   turned to the smallest of four yaws, scaled per axis, with very thin axes
   protected, then baked into world space under a node named `edited_<n>`.
   The old triangles are cut by rewriting index lists only, so every vertex
   array is byte-identical to the source; a mesh shared by several nodes is
   un-shared first so only the selected instance changes. The output is
   validated with gltf-validator, stored in R2 and appended to the lineage with
   `refKind: "region"`.

Job state lives in R2 under `forge/region-edit/<owner>/<job>/state.json` with an
If-Match lease, so two polls at once run a step once. The job id is an
HMAC-signed token; another account's id answers 404 and a forged one 400. A job
older than 30 minutes fails with `timeout`.

### Allowance

POST takes one hourly tool use (the bucket every tool that edits a finished
model shares) and the part's `/api/forge` generation is charged by `/api/forge`
itself. A failed job hands the tool use back, as `api/forge-segment.js` does.

## API

Signed in (session cookie or `Authorization: Bearer <api key>` from
[/dashboard/api-keys](https://three.ws/dashboard/api-keys)).

```http
POST /api/forge-region-edit
{
  "glb_url": "https://three.ws/cdn/forge/....glb",
  "instruction": "make the handle a curved wooden grip",
  "face_ids": [{ "node": 1, "primitive": 0, "faces": [12, [40, 97]] }],
  "parent_prompt": "a cast iron pan",
  "parent_lineage": [...], "parent_index": 0
}
-> 202 { "job_id": "re1....", "status": "queued", "stage": "reference", "stages": [...], "poll_after": 2 }
```

Send exactly one of `face_ids`, `part_name` or `bbox` (`{ "min": [x,y,z],
"max": [x,y,z] }`). `instruction` is 3 to 500 characters. `parent_lineage` and
`parent_index` extend an Iterate history; the parent version must be the model
named by `glb_url`.

```http
GET /api/forge-region-edit?job=<job_id>
-> 200 { "status": "running", "stage": "generating", "stages": [{ "id", "label", "state" }],
         "crops": [...], "reference_url": "...", "forge": { "status", "progress" },
         "notes": [...], "poll_after": 3 }
-> 200 { "status": "done", "result": { "glb_url", "viewer_url", "node_name", "lineage", "active_index" } }
-> 200 { "status": "failed", "error": { "code", "stage", "message", "hint" } }
```

Each GET runs the next step. Poll at `poll_after` seconds.
`GET /api/forge-region-edit?health=1` answers `{ available, drawer, message }`
for the caller asking, where `drawer` is `grok-byok`, `grok` or
`text-to-image` (see Reference image above).

Error codes at POST: `sign_in_required` (401), `invalid_json`,
`missing_instruction`, `instruction_too_long`, `invalid_region`,
`empty_selection`, `unknown_part` (the message lists the parts the model has),
`whole_model`, `invalid_glb`, `source_too_large` (64 MB), `fetch_failed`, and
429 when the hourly bucket is spent. Job failures: `refused`,
`provider_error`, `generation_failed`, `quota_exceeded`, `not_configured`,
`invalid_output`, `empty_part`, `empty_geometry`, `timeout`.

## MCP: `regenerate_region`

```json
{ "name": "regenerate_region",
  "arguments": { "mesh_url": "https://three.ws/cdn/forge/....glb",
                 "part_name": "seat",
                 "instruction": "a saddle in brown leather" } }
```

Give `part_name` or `bbox`. The answer carries a `job_id`; poll it with
`generation_status`, which advances the job one step per call and returns the
edited model's URL when it is done (usually 2 to 4 minutes). Priced at the
standard image-to-3D tier.

## Proving the Grok drawer live

The keyless path is what serves until Grok is turned on. Signed in as an admin
with the platform key installed, or as any account with its own xAI key saved,
this one command shows the Grok drawer is the one that would serve that caller
(`"drawer": "grok"` or `"grok-byok"`), and a POST then records
`reference_source` with the same value on the job:

```bash
curl -sS -H "Authorization: Bearer $KEY" https://three.ws/api/forge-region-edit?health=1
```

## Tests

- `tests/glb-region-replace.test.js`: selection forms, byte-identical untouched
  vertices and indices, shared-mesh cuts, the oriented-box fit.
- `tests/api/forge-region-edit.test.js`: the full job through every stage, the
  Grok path, fallback and refusal, refunds, busy waits, concurrent polls,
  ownership and forged tokens.
- `tests/api/mcp-regenerate-region.test.js`: the MCP tool end to end.
- `tests/region-select.test.js`: brush, grow, shrink, parts and the wire form.
- `tests/iterate-versions.test.js`: the part-edit version kind.

## Not in this slice

The seam between the old surface and the new part is not welded or blended,
only one region is edited per job, the generator is not conditioned on the
surrounding shape, and `/m/<id>` model pages do not offer the panel yet. The
remaining slices are listed in `prompts/finish/_context/studio-PROGRESS.md`.

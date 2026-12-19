# 3D critique: a reviewer for any GLB

[3D Vision](./3d-vision.md) gives an agent eyes: it renders a model so a vision model can look at it. This gives it a reviewer. Hand three.ws any GLB and get back a specific, actionable review: every issue names the **view** and **region** where it was seen, a **severity**, the **evidence**, and the **exact three.ws tool call** that fixes it. Ask, and it applies the safe fixes, looks again, and stops when the model is clean or stops getting better, keeping every version.

There is no aesthetic score. A number tells you nothing to do; an issue with a fix does.

Free with a three.ws account. Reviewing needs a signed-in account (an anonymous call answers `401 sign_in_required`); running fixes makes new models, so on an OAuth grant it also needs `avatars:write`.

---

## Three ways in

| You are | Use | You get |
| --- | --- | --- |
| An MCP client (Claude, Grok, any MCP host) | tool `critique_model` on `/api/mcp-studio` or `/api/mcp-grok` | The review as text, then the six frames as **MCP image blocks**, each announced with the issues seen in it |
| Anything that speaks HTTP | `POST /api/3d/critique` | JSON: verdict, issues, and a frame URL per view |
| The model's owner, in a browser | **Review this model** on the model page (`/m/<id>`) | Frames in a grid, issues pinned to their views, a button per fix, and **Apply safe fixes** |

`critique_model` is not on the ChatGPT app (`/api/mcp-chatgpt`): that app's tool set is the one its directory listing was reviewed with, so the tool joins it with the next listing submission.

---

## What it checks

One rubric, used by every critic ([`CRITIQUE_RUBRIC`](../api/_lib/model-critique.js)):

1. **Completeness of each side.** Is every side finished, or is one side (often the back or the underside) blank, flattened, smeared or missing?
2. **Texture seams and untextured regions.** Visible seams, stretched or blurred texture, grey or flat-colour patches where the rest is textured.
3. **Floating or fused parts.** Pieces hovering apart from the body, or parts merged that should be separate (fingers, legs, handles, straps).
4. **Holes.** Gaps, missing faces or see-through areas in a surface that should be closed.
5. **Symmetry where the subject implies it.** A face, a vehicle, a chair or a creature that should be mirror-symmetric but is lopsided.
6. **Prompt match, only when a prompt is given.** Is this the subject that was asked for, with the parts the prompt names?

The critic also gets the model's geometry facts (triangles, materials, textures, from `/api/3d/inspect`) as context, never as a fault on their own.

Severity: **1** cosmetic, **2** visible to anyone, **3** breaks the model. The verdict is `clean` (nothing to fix), `fixable` (fixes can address it) or `regenerate` (better made again than patched). At most eight issues, worst first.

---

## Who reviews it

| Order | Critic | When |
| --- | --- | --- |
| 1 | **Grok** vision, through the xAI Responses API (`POST https://api.x.ai/v1/responses`) with the six frames as `input_image` parts and a strict JSON schema (`text.format: json_schema`) | When the caller has saved their own xAI key (`PATCH /api/user/provider-keys`, Provider keys in account settings), billed to their xAI account. The platform's xAI key serves internal accounts only, while the team tests the Grok features. Model from [`api/_lib/chat-models.js`](../api/_lib/chat-models.js) (`GROK_DEFAULT_MODEL`) |
| 2 | The **platform vision chain** ([`api/_lib/vision.js`](../api/_lib/vision.js)), shown one labelled contact sheet of the six views | When the caller has no xAI key of their own, or Grok fails (the answer then carries `grok_note`). Lanes fail over when a reply is not a valid critique, and the free keyless lane is last |
| 3 | `unavailable` | Neither answered. The six frames still come back, with the plain reason and, over MCP, the rubric, so the calling model can judge the frames itself |

`critic: "grok" | "platform-vision"` pins one; the default `auto` follows the order above. Every answer names its critic (`critic`, `critic_model`), and a Grok review says whose key paid (`grok_key`: `own` or `platform`). The key rule lives in [`api/_lib/critique-grok-key.js`](../api/_lib/critique-grok-key.js).

### How long Grok takes

`GROK_DEFAULT_MODEL` is a reasoning model, and it spends most of its time reasoning about a faulty model. Measured on 2026-12-19 with six 512 px frames of a generated screwdriver with a melted handle (internal test, platform key, localhost only):

| Reasoning | Grok answer | Whole review | Cost | What came back |
| --- | --- | --- | --- | --- |
| full (default) | 75.6 s on one call, about 150 s on the next | 221 s | $0.037 | `fixable`, 4 issues: a spur and a melted butt on the handle (`refine_model`), brown smears on the plastic (`retexture_region` with a box on the back view) |
| `low` | 12.9 s | | $0.010 | `fixable`, 3 coarser issues, all `refine_model` |

Rendering the six frames takes about 60 s of the whole review. So the critic sizes the request to the time it has: full reasoning (up to 200 s) when at least 180 s are left, low effort when less is left, and no Grok call below 20 s. The answer says which ran (`grok_reasoning`: `full` or `low`). The HTTP route has 270 s for a direct call. A request through Cloudflare (production sits behind its tunnel, which answers 524 after 100 s) gets 90 s, so it is reviewed with low effort, and a fix still generating comes back `pending` with its `job_id`. An MCP call gets its host's deadline, usually 40 to 60 s, so Grok runs with low effort there too.

Every reply is validated into one shape before anyone sees it ([`validateCritique`](../api/_lib/model-critique.js)): an issue on a view that was not rendered is dropped, severity is clamped to 1..3, and the verdict is reconciled with the issues.

---

## The fixes it may propose

The critic may only name these tools. A fix naming anything else is dropped and counted in `dropped_fixes`; its issue stays.

| Tool | Args | Safe | What it does |
| --- | --- | --- | --- |
| `refine_model` | `instruction` | yes | Generates a new version of this model with the change described |
| `retexture_region` | `view`, `box` (`[x0, y0, x1, y1]` fractions of that frame, 0 at top left), `prompt`, `color?` | yes | Repaints one region (Magic Brush). The box is turned into a UV mask by projecting the model's visible triangles from that exact camera |
| `mesh_repair` | none | yes | Merges duplicate vertices, drops collapsed and duplicate faces, makes winding consistent and recomputes normals, in process. Never moves a UV |
| `mesh_smooth` | `iterations?` | no | Smooths the surface |
| `mesh_decimate` | `target_triangles` | no | Reduces the triangle count |
| `rig_mesh` | none | no | Rigs the model for animation |
| `forge_free`, `mesh_forge` | `prompt` | no | Generates the model again from an adjusted prompt |

"Safe" means it makes a new version of *this* model. Only safe fixes run automatically. A regeneration, smoothing, decimation or rig is only ever **proposed**; a person or agent runs it on purpose with `fix`.

---

## The fix loop (`apply: "safe"`)

[`applyCritiqueFixes`](../api/_lib/model-critique-loop.js) runs in process with the same clients the MCP tools use (no HTTP calls back into our own critique or MCP endpoints):

1. Run every safe fix of the current review, worst issue first, one fix per issue, each on top of the version the previous fix made.
2. Render the result from every side and review it again.
3. Stop when the review is `clean`, when the new review is no lighter than the last (the sum of severities), after `max_rounds` (default 2, at most 3), when nothing safe was proposed, when every fix of a round failed, when a fix is still generating, when the critic cannot answer, or when the call's time runs out.

Every version is kept in a `refine_model`-compatible lineage (the original at index 0), so you can go back to any of them. `best_glb_url` is the version whose review weighed least, which is not always the last.

---

## HTTP

```bash
curl -sS -X POST https://three.ws/api/3d/critique \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"glb_url":"https://three.ws/avatars/default.glb","prompt":"a friendly cartoon avatar"}'
```

Body: `glb_url` (required), `prompt?`, `views?` (default all six), `size?` (128 to 1024, default 512), `critic?` (`auto` | `grok` | `platform-vision`), `apply?` (`false` | `"safe"`), `max_rounds?` (1 to 3), or `fix: { tool, args }` (copied from an issue) to run just that one fix.

Answer: `{ model_url, viewer_url, critic, critic_model, verdict, summary, issues: [{ id, view, region, problem, severity, evidence, fix: { tool, args, why, safe, label } | null }], dropped_fixes, views: [{ view, theta, phi, image_url, issue_ids }], stats?, notes?, message? }`. With `apply: "safe"` it adds `apply: { stopped, rounds, final, best_glb_url, best_viewer_url, lineage, proposed }`; with `fix` it answers `{ model_url, viewer_url, fix: { status: "done" | "pending" | "failed" | "unavailable", glb_url?, job_id?, error? } }`. A pending fix is collected with `GET /api/gpt-forge?job=<job_id>` (or `check_job` over MCP).

Errors: `400 invalid_url | invalid_request | invalid_fix`, `401 sign_in_required`, `422 render_failed`, `429 rate_limited | daily_limit` (with `retry_after`).

`GET /api/3d/critique` returns the discovery doc: critics, rubric, fix tools, limits and an example.

## MCP

```json
{
  "jsonrpc": "2.0", "id": 1, "method": "tools/call",
  "params": { "name": "critique_model", "arguments": { "glb_url": "https://three.ws/avatars/default.glb", "apply": "safe" } }
}
```

Same arguments as the HTTP body (`glb_url`, `prompt`, `views`, `apply`, `max_rounds`, `fix`). The critic respects the host's call budget: rendering eats part of it, and the critic is only asked with the time that is left, so the answer gets back before the host gives up.

---

## Limits

- 40 reviews per account per day, on top of the shared render bucket of `/api/3d/look` (six frames hold the shared headless browser).
- 10 fix runs per account per day (one `apply` call or one `fix` call each), since they start generations.
- Region repaint needs the texture worker; when it is not running, `retexture_region` answers `unavailable` and the loop moves on.

---

## Live proof

Review any GLB on this machine, through the platform vision chain, with no xAI key:

```bash
node scripts/critique-model.mjs https://three.ws/avatars/default.glb --critic platform-vision --frames /tmp/critique-frames
```

Prove the Grok request without a key or any spend. It renders the six views, builds the exact Responses API request the critic sends, and posts it twice:

```bash
node scripts/critique-model.mjs https://three.ws/avatars/default.glb --grok-probe
```

Observed 2026-12-19: `request: POST https://api.x.ai/v1/responses, 6 input_image parts, 386 KB`; with no credentials xAI answers `HTTP 401 {"code":"unauthenticated:no-credentials","error":"No credentials presented."}`; with a dummy bearer `HTTP 400 {"code":"invalid-argument","error":"Incorrect API key provided. ..."}`. With the platform key installed, the same request returns the critique. With the internal key on the team's own machine (`XAI_INTERNAL_KEY`), `node scripts/critique-model.mjs <glb> --prompt "..." --frames <dir>` returned the Grok review in the table above.

---

## Files

| Piece | File |
| --- | --- |
| Critic, rubric, schema, fix allowlist | [`api/_lib/model-critique.js`](../api/_lib/model-critique.js) |
| Fix runner (one fix) | [`api/_lib/critique-fixes.js`](../api/_lib/critique-fixes.js) |
| Region box to UV mask | [`api/_lib/critique-region-mask.js`](../api/_lib/critique-region-mask.js) |
| Fix loop | [`api/_lib/model-critique-loop.js`](../api/_lib/model-critique-loop.js) |
| Input parsing, answer shape, discovery | [`api/_lib/model-critique-service.js`](../api/_lib/model-critique-service.js) |
| HTTP route | [`api/3d/critique.js`](../api/3d/critique.js) |
| MCP tool | `critique_model` in [`api/_mcp-studio/tools.js`](../api/_mcp-studio/tools.js) |
| Model page panel | [`src/model-review.js`](../src/model-review.js) |
| CLI | [`scripts/critique-model.mjs`](../scripts/critique-model.mjs) |
| Tests | [`tests/model-critique.test.js`](../tests/model-critique.test.js), [`tests/model-critique-loop.test.js`](../tests/model-critique-loop.test.js), [`tests/critique-region-mask.test.js`](../tests/critique-region-mask.test.js), [`tests/api-3d-critique.test.js`](../tests/api-3d-critique.test.js), [`tests/mcp-studio-critique.test.js`](../tests/mcp-studio-critique.test.js), [`tests/model-review-panel.test.js`](../tests/model-review-panel.test.js) |

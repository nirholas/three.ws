# glTF Validation

three.ws integrates the official [Khronos glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (compiled to WebAssembly) to check every GLB or glTF 2.0 file against the specification before it is presented or registered. Validation runs automatically after a model loads, and its result drives both the UI and the agent's emotional response.

---

## What validation checks

The validator measures conformance against the glTF 2.0 specification and reports four severity levels:

| Severity | Code | Meaning |
|----------|------|---------|
| Error | 0 | Spec violation. Fix before publishing — some renderers will refuse to load the file. |
| Warning | 1 | Non-conformant but likely to load. Behavior in different renderers may differ. |
| Info | 2 | Informational only. No action needed. |
| Hint | 3 | Best-practice suggestion. Not a problem, but worth addressing. |

A model passes validation when `numErrors === 0`. Warnings, hints, and infos are allowed for a pass verdict.

---

## Reading a validation report

Every validation produces a structured report. Here is what each field means.

### Summary counts

```json
{
  "issues": {
    "numErrors": 1,
    "numWarnings": 2,
    "numHints": 5,
    "numInfos": 1,
    "maxSeverity": 0
  }
}
```

`maxSeverity` is the code of the most severe non-empty bucket (`0` = errors present, `1` = warnings only, `2` = infos, `3` = hints only, `-1` = completely clean).

### Individual messages

Each message in `issues.messages` has three fields:

- **`code`** — machine-readable issue identifier (e.g. `ACCESSOR_VECTOR3_NON_UNIT`)
- **`message`** — human-readable description
- **`pointer`** — JSON Pointer to the offending node (e.g. `/meshes/0/primitives/0`)

When many instances of the same error appear on the same node (for example hundreds of `ACCESSOR_VECTOR3_NON_UNIT` entries on one mesh), the viewer aggregates them into a single `[AGGREGATED]` entry so the report stays readable.

### Model info

Alongside the issue list, the validator also extracts metadata from the asset:

- glTF version and generator (e.g. `"Blender 4.1"`)
- Draw call count, vertex count, triangle count
- Animation, material, and texture counts
- Extensions used
- `asset.extras` fields: `title`, `author`, `license`, `source`

This information appears in the **Model Info** overlay and is used by the `present-model` agent skill.

---

## Common errors and how to fix them

| Code | What it means | Fix |
|------|---------------|-----|
| `ACCESSOR_VECTOR3_NON_UNIT` | Normal or tangent vectors are not unit-length | Re-export with **Normalize Normals** checked in your exporter |
| `ACCESSOR_INDEX_TRIANGLE_DEGENERATE` | Triangle has zero area (reported as info, not an error) | Remove degenerate faces in your 3D editor before exporting |
| `MESH_PRIMITIVE_JOINTS_WEIGHTS_MISMATCH` | The number of joint indices does not match the number of weight values | Re-export the skinned mesh after verifying vertex group assignments |
| `ACCESSOR_ANIMATION_INPUT_NON_INCREASING` | Animation keyframe times are not monotonically increasing | Re-bake animations; check for duplicate or reversed keyframes |
| `ACCESSOR_INVALID_SIGN` | Tangent vectors are malformed (the fourth component must be 1 or -1) | Regenerate normals and tangents in Blender (`Object Data → Geometry Data → Clear Custom Split Normals Data`, then re-export) |
| `GLB_LENGTH_MISMATCH`, `BUFFER_BYTE_LENGTH_MISMATCH` or `BUFFER_VIEW_TOO_LONG` | The binary chunk is truncated or corrupt | Re-export the file from scratch |
| `IMAGE_DATA_INVALID` | An embedded texture cannot be decoded | Re-export with valid PNG or JPG textures; avoid WebP if broad viewer support matters |
| `UNUSED_OBJECT` | The file contains materials, textures, or other objects that nothing references (reported as info, not an error) | Remove unused data-blocks before exporting |

### Common warnings

- `NODE_SKINNED_MESH_NON_ROOT` — a skinned mesh is not a direct child of the scene root. Most renderers handle this, but moving the root armature to scene level is safer.
- `MESH_PRIMITIVE_GENERATED_TANGENT_SPACE` — a material has a normal map but the mesh ships no tangents, so each renderer generates its own. Export tangents if the lighting must match everywhere.

---

## Running validation

### In the viewer

Validation runs automatically after every model load. The result appears in the **validator toggle bar** at the bottom of the screen:

- `N errors.` — errors found; click to expand the full report
- `N warnings.` — warnings only
- `N hints.` — hints only
- `N notes.`: infos only
- `Model details` — clean; no issues

Clicking the bar opens the full **ValidatorReport** panel, which shows the model metadata, a summary banner, and per-severity tables of messages.

### On the /validation page

[`/validation`](https://three.ws/validation) runs both checks in the browser with no upload and no account. Three tabs share one input:

| Tab | What it shows |
|-----|----------------|
| **Validate** | The Khronos report: summary banner, model metadata, and per-severity message tables. |
| **Inspect** | A glTF-Transform pass the spec check does not cover: file and texture weight, triangle and draw-call counts, extensions used, and ranked optimization suggestions. |
| **Records** | On-chain attestations for an agent, and the form that submits a new one. |

Load a model three ways: drop a `.glb`/`.gltf` on the drop zone, click it to open the file picker (it is in the tab order, so this works from the keyboard), or paste a URL and press **Fetch**. The sample chips load Khronos reference models from jsDelivr. Both checks run in parallel on the same bytes, so opening **Inspect** after a run needs no second load. Every state has a designed result: an unreadable file, a fetch the host refuses (CORS is the usual cause), or a validator crash each render a failure card naming the cause, what to try next, and a **Try again** button that reruns the same input. Nothing leaves the browser on either lane.

Each report offers **Download JSON**. **Sign & pin on-chain** hands the in-memory report straight to the Records submit flow with its keccak256 hash precomputed, skipping the download-and-re-upload round trip.

The tab is reflected in the URL hash (`#validate`, `#inspect`, `#records`), and the Records tab reads `?agent=` and `?chain=` from the query string, so a specific agent's records are linkable.

### Via the agent

Ask the agent in natural language:

> "Validate this model."  
> "Are there any issues with this GLB?"  
> "Does this file have errors?"

The agent runs the `validate-model` skill, reads the current validation state, and responds conversationally — explaining any major errors and their likely causes.

The agent's emotional state also reflects the result:

- **Clean model** (0 errors) → `celebration` emotion (slight smile, head nod)
- **Errors found** → `concern` + `empathy` emotions

---

## Model stats overlay

Separate from validation, the **Model Info** overlay displays live geometry stats computed from the loaded Three.js scene:

| Stat | Source |
|------|--------|
| Meshes | Count of `Mesh`, `Points`, and `Line` nodes |
| Vertices | `geometry.attributes.position.count` per mesh |
| Triangles | Index count ÷ 3 (or position count ÷ 3 for unindexed geometry) |
| Materials | Unique material UUIDs across all meshes |
| Textures | Unique texture UUIDs found on all materials |
| Animations | Animation clip count passed from the loader |

Feature chips — `Skinned`, `Morph`, `Animated`, plus material type names — appear below the stats.

---

## On-chain validation attestation

Validation results can be attested on-chain through two complementary mechanisms.

### ValidationRegistry (ERC-8004)

For registered agents, a validation record can be written to the `ValidationRegistry` smart contract. The registry is currently deployed on the testnets only (e.g. Base Sepolia, chain ID 84532), so use a testnet chain ID.

The registry is request/response based: the agent's owner (or an approved operator) opens a request naming a validator, and only that validator may answer it. The **Records** tab on [`/validation`](https://three.ws/validation) drives both legs from the connected wallet, so that wallet has to own the agent (or be its operator).

The hash stored on-chain is `keccak256(JSON.stringify(report))`. Anyone can check it:

1. Fetch the full report from the record's `proofURI`. Re-running the validator is not enough, because a report also contains the time of the run and the file's URL.
2. Take keccak256 of `JSON.stringify(report)`.
3. Query `ValidationRegistry.getValidationStatus(requestHash)` (or `getAgentValidations(agentId)` for every request id on the agent) and compare its `responseHash`.

The registry has no on-chain validator allow-list: any address the owner requests can answer. Which verdicts three.ws presents as "Validated" is off-chain policy, maintained in [`/.well-known/validators.json`](https://three.ws/.well-known/validators.json). See [`specs/VALIDATORS.md`](../specs/VALIDATORS.md) for how to be recognized, and [`docs/erc8004/validation-attestation.md`](erc8004/validation-attestation.md) for the platform's own automatic attestation flow.

The minimum check suite for a `pass` verdict includes:

- `glb-schema` — file parses as valid GLB with all required chunks
- `gltf-validator` — Khronos validator reports zero errors
- `manifest-integrity` — the agent card's `model.sha256` matches the actual bytes
- `card-schema` — the card validates against the three.ws Card v1 spec

### ValidationRegistry (Solana)

Solana agents (Metaplex Core assets) get the same on-chain validation guarantee
without a deployed registry contract. On Solana, attestations are first-class
**SPL Memo transactions** that three.ws indexes — that
index *is* the registry. A glTF/schema validation is a `threews.validation.v1`
memo with `subkind: "glb-schema"`, signed by the platform validator and carrying
the same proof fields as the EVM record.

The platform validator signs and records automatically when an agent is
registered (`/api/agents/solana-register-confirm`), and on demand:

```js
// POST /api/agents/solana-validate  (owner-authenticated)
// body: { asset_pubkey, network: "mainnet"|"devnet", glb_url? }
// glb_url defaults to the agent's avatar GLB.
// Runs on a three.ws page: the call uses the owner's session cookie.
const res = await fetch('/api/agents/solana-validate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  credentials: 'include',
  body: JSON.stringify({ asset_pubkey, network: 'mainnet' }),
}).then((r) => r.json());

// → { passed, signature, proof_hash, proof_uri, model_sha256, validator, explorer }
```

The on-chain memo payload:

```json
{
  "v": 1,
  "kind": "threews.validation.v1",
  "subkind": "glb-schema",
  "agent": "<asset pubkey>",
  "ts": 1781483899,
  "passed": true,
  "proof_hash": "<sha256 of the canonical report JSON>",
  "proof_uri": "<URL to the full pinned report>",
  "model_sha256": "<sha256 of the GLB bytes>",
  "source": "threews.model-check"
}
```

The proof hash is `sha256(JSON.stringify(report))` (Solana convention; the EVM
side uses keccak256). Anyone can check it: fetch the report from
`proof_uri`, `JSON.stringify` it, sha256 it, and compare against `proof_hash` in
the memo. Read the latest and history:

```
GET /api/agents/solana-validation?asset=<pubkey>&network=mainnet
→ { latest, history[], count, last_indexed_at }
```

The validation status also rides on the agent card
(`/api/agents/solana-card`, `validation` block) and renders as a **model
verified / model failed** badge on the agent passport. Schema:
[`/.well-known/agent-attestation-schemas`](https://three.ws/.well-known/agent-attestation-schemas). Recording is gated to
the platform validator key; re-attesting an identical
report is idempotent (returns the existing signature, no duplicate tx).

---

## Best practices for clean GLBs

Following these guidelines before exporting will avoid the most common validation errors:

**Geometry**
- Apply all modifiers before exporting (Blender: enable *Apply Modifiers* in the glTF exporter).
- Delete loose vertices and zero-area faces.
- Avoid non-manifold geometry if the model will be used for physics or fabrication.

**Normals and tangents**
- Enable *Normals* in the Blender glTF exporter.
- If you see `ACCESSOR_VECTOR3_NON_UNIT` or `ACCESSOR_INVALID_SIGN`, clear custom split normals data and re-export.

**Textures**
- Use **PNG** for maps that need transparency (albedo with alpha).
- Use **JPEG** for fully opaque maps (roughness, metallic, AO) to save space.
- For GPU-compressed textures, use **KTX2** (`gltf-transform uastc` or `etc1s` after export).
- Avoid embedding textures larger than 4096×4096; prefer 2048×2048 for real-time use.

**Animations**
- Name every clip descriptively — `"idle"`, `"wave"`, `"run"` — because the `play_clip` agent tool finds clips by name.
- Keep keyframe times strictly ascending; duplicate or reversed timestamps cause `ACCESSOR_ANIMATION_INPUT_NON_INCREASING`.

**Housekeeping**
- Remove unused materials, textures, and shape keys before the final export. These inflate file size and produce `UNUSED_OBJECT` infos.
- Use **Draco** mesh compression for geometry-heavy models (reduces GLB size 5–10× with negligible visual loss).

**Cross-viewer testing**
Check your file in at least two other viewers before registering it:
- [model-viewer.dev](https://modelviewer.dev/) — good baseline for web use
- [Babylon.js sandbox](https://sandbox.babylonjs.com/) — strict PBR interpretation
- three.ws itself — run validation and read the report

---

## Related

- [ERC-8004 identity](https://three.ws/docs/erc8004): the registry contracts validation records attach to
- [Reputation](https://three.ws/docs/reputation): the human-feedback counterpart to validation
- [3D asset pipeline](3d-asset-pipeline.md): formats, optimization, and export guidance
- [Provenance](provenance.md): signed content credentials for generated models

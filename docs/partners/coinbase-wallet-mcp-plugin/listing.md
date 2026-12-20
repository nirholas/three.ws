# What three.ws lists in Coinbase Wallet MCP

The choice behind the three.ws plugin for Coinbase Wallet MCP: which endpoint, which tools, what each costs, how an agent pays, and the checks that say the endpoint is ready. The plugin draft that carries this choice is [three-ws.md](./three-ws.md). Chosen 2026-12-20.

**Solana first.** Every tool below is paid in USDC on Solana as the first accept of its 402, on our own settlement rail, and that does not change. Coinbase Wallet MCP pays on Base, so this listing is the Base leg next to it: the same 402 also offers `exact` on Base. Nothing here re-points or reorders the Solana accept.

The list is code, not prose: [`api/_mcp3d/wallet-mcp-listing.js`](../../../api/_mcp3d/wallet-mcp-listing.js). Prices come from [`api/_mcp3d/pricing.js`](../../../api/_mcp3d/pricing.js) and, for the two generation tools, the tier prices in [`api/_lib/forge-tiers.js`](../../../api/_lib/forge-tiers.js). `tests/coinbase-wallet-mcp-plugin.test.js` fails if this page or the plugin draft names a tool or a price the code does not serve.

## Endpoint

| | |
|---|---|
| URL | `https://three.ws/api/mcp-3d` |
| Server | three.ws 3D Studio MCP (`api/mcp-3d.js`), MCP 2025-06-18, Streamable HTTP |
| Wire | JSON-RPC 2.0 over `POST`: `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"<tool>","arguments":{...}}}` |
| Free with no credentials | `initialize`, `tools/list`, `ping`, and the tools `getting_started`, `generation_status`, `list_animations` |
| Paid | every other `tools/call`, per call over x402; a batch is charged the sum of its calls |
| How Wallet MCP pays | `initiate_x402_request` with `url` = the endpoint, `method: POST`, the JSON-RPC body and a `maxPayment` ceiling; the user approves in their Base Account (or a headless session pays inline) |

Not listed: `https://three.ws/api/mcp`. It carries wallet, trading and launch tools, so it is not safe to hand to a stranger's agent as a whole.

## Tools

9 paid tools from $0.01 to $0.50 a call, and 2 free tools. Prices in USDC. Every paid tool's 402 offers `exact` on Base (`eip155:8453`, Base USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, EIP-3009 domain `USD Coin` version `2`) after the Solana USDC accept.

| Tool | What it does | Price (USDC) | Schemes on Base | Why it is safe for a stranger's agent |
|---|---|---|---|---|
| `text_to_3d` | Text prompt to a textured GLB (async job) | by `tier`: $0.05 draft, $0.15 standard (default), $0.50 high | `exact` | Makes a new asset from words; reads no account, moves no money, writes nothing on chain |
| `image_to_3d` | 1 to 4 public image URLs of one object to a textured GLB (async job) | by `tier`: $0.05 draft, $0.15 standard (default), $0.50 high | `exact` | Fetches only public https images the caller names; output is a new asset |
| `auto_rig_model` | Add a humanoid skeleton and skin weights to a GLB (async job) | $0.05 | `exact` | Works on a copy of a public GLB; the source is never changed |
| `apply_animation` | Retarget library clips onto a rigged GLB, clip JSON or a baked GLB | $0.01 per clip | `exact` | Reads a public GLB and the built-in clip library; nothing persisted |
| `pose_model` | Text to a deterministic mannequin pose, joint rotations and a preview link | $0.01 | `exact` | Pure computation over the built-in preset library |
| `retexture_model` | Paint a new texture onto a GLB from a prompt (async job) | $0.05 | `exact` | New GLB from a public one; the source is never changed |
| `remesh_model` | Repair, simplify or convert a mesh (GLB, OBJ, STL, PLY, USDZ, 3MF, FBX) (async job) | $0.02 | `exact` | Mesh in, mesh out |
| `stylize_model` | Voxel, brick, voronoi or low-poly restyle of a mesh (async job) | $0.02 | `exact` | Mesh in, mesh out |
| `segment_model` | Split a mesh into named parts (async job) | $0.02 | `exact` | Mesh in, mesh out |
| `generation_status` | Poll any job above; when done it returns the GLB URL and a viewer | free | none (no payment) | Read of a job by its id; free so polling never costs a payment approval |
| `list_animations` | The clip names `apply_animation` takes | free | none (no payment) | Static catalog read |

Left out on purpose: `remove_background` (priced and harmless, but `generation_status` does not yet report a finished background-removal job, whose result is an image rather than a GLB, so a paying agent could not collect it), tools that reach an account or saved data (`save_avatar`, workspaces, workflows), anything that can move money (`persona_tip`, `persona_send`), `anchor_provenance` (an on-chain write), the LLM helpers that depend on server credentials which may be absent (`direct_prompt`, `generate_material`, `build_material_graph`), and the larger scene, CAD and print tools, which stay payable over x402 and listed in `/.well-known/x402.json` but are not part of this first, focused listing.

## From prompt to GLB

1. `tools/call text_to_3d {"prompt":"a brass steampunk owl, full body","tier":"draft"}` through `initiate_x402_request` (POST, `maxPayment` 0.05). The paid response carries `structuredContent.job_id`.
2. `tools/call generation_status {"job_id":"<job_id>"}` with a plain POST (free, no payment), every 10 to 20 seconds, until `status` is `done` (then `glb_url` and a viewer link) or `failed`.
3. Optional: `auto_rig_model {"glb_url":"<glb_url>"}` (paid, $0.05), poll again, then `apply_animation {"model_url":"<rigged glb_url>","animation":"walk"}` (paid, $0.01).

Payment settles only after the tool succeeds: a call that fails as a whole is not charged, and a signed payment cannot be replayed.

## Payment schemes on Base

- **`exact`: offered** on every paid tool, the scheme Coinbase Wallet MCP tries first. Measured on production 2026-12-20: `text_to_3d` at `tier: draft` quotes `50000` atomic USDC on `eip155:8453` with `extra: { name: "USD Coin", version: "2", decimals: 6 }`.
- **`auth-capture`: not offered.** The installed `@x402/evm` 2.34.0 does ship `@x402/evm/auth-capture/server`, but serving it needs an operator signer for the escrow, a shared store of authorized payments with atomic updates across server instances, and a deferred capture step. Our 402, verify and settle path (`api/_lib/x402-spec.js`) is a direct facilitator integration (`exact` here; `upto` and `batch-settlement` only on other routes), not the `@x402/core` resource server those classes plug into. Base escrow work lives in the Agent Tab (`api/_lib/agent-tab/`), which is the place a capture-based flow would come from.
- **`upto`, `batch-settlement`: not offered** on this endpoint. Every listed tool has a fixed price known before the call, so `exact` covers it.

## Validate results

### CDP `/v2/x402/validate`, production, 2026-12-20

`npm run x402:cdp-validate` (POST probe of `https://three.ws/api/mcp-3d`). The operation is public in CDP's OpenAPI spec, so it ran with no key; with `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET` set the script signs the request.

```
valid: true   status: 402   x402Version: 2
simulation: accepted
bazaar index: not indexed yet
bazaar input: type=http method=POST
pass: url_valid, url_https, endpoint_reachable, returns_402, valid_json, x402_version,
      payment_required_header, has_accepts, accepts[0].scheme (exact), accepts[0].network (Solana),
      accepts[0].asset (USDC), accepts[0].amount, accepts[0].payTo, accepts[0].maxTimeoutSeconds,
      has_resource, has_bazaar_extension, bazaar.info, bazaar.info.input, bazaar.info.input.type,
      bazaar.info.input.method, bazaar.info.input.method.matches_request,
      bazaar.info.output (advisory), bazaar.info.output.example (advisory), bazaar.schema, parse
```

No finding to fix. Two facts from the same run:

- CDP's probe sends no request body, so it validates the endpoint-level challenge only. The per-tool 402s (below) are checked locally with the same `@x402/extensions` validators CDP's facilitator uses. A GET probe fails `method.matches_request` by design: the resource is called with POST.
- The endpoint is **not in the CDP Bazaar index yet** (`index: null`; `GET /v2/x402/discovery/merchant?payTo=<our Base payTo>` returned 0 resources). CDP indexes a resource when a payment for it settles through CDP's facilitator, carrying the 402's bazaar extension; with this change that first paid call indexes the tool it paid for.

The production run above is the baseline: production does not yet serve the per-tool entries or the free polling. After the owner deploys, rerun `npm run x402:cdp-validate` and the live check below.

### Per-tool 402s, local server, 2026-12-20

`PORT=5550 node server/index.mjs` with the production pay-to addresses, then `node scripts/verify-x402-discovery.mjs --base=http://localhost:5550`:

```
Coinbase Wallet MCP listing (http://localhost:5550/api/mcp-3d):
  ✓ /api/mcp-3d :: text_to_3d (402)  exact on Base 50000 atomic USDC
  ✓ /api/mcp-3d :: image_to_3d (402)  exact on Base 150000 atomic USDC
  ✓ /api/mcp-3d :: auto_rig_model (402)  exact on Base 50000 atomic USDC
  ✓ /api/mcp-3d :: apply_animation (402)  exact on Base 10000 atomic USDC
  ✓ /api/mcp-3d :: pose_model (402)  exact on Base 10000 atomic USDC
  ✓ /api/mcp-3d :: retexture_model (402)  exact on Base 50000 atomic USDC
  ✓ /api/mcp-3d :: remesh_model (402)  exact on Base 20000 atomic USDC
  ✓ /api/mcp-3d :: stylize_model (402)  exact on Base 20000 atomic USDC
  ✓ /api/mcp-3d :: segment_model (402)  exact on Base 20000 atomic USDC
  ✓ /api/mcp-3d :: generation_status (free)
  ✓ /api/mcp-3d :: list_animations (free)
--- summary ---
  ✓ clean:        4564
  ▲ warnings:     2
  ✗ will be DROPPED by CDP/indexers: 0
```

Each ✓ means: the body and the `PAYMENT-REQUIRED` header both carry a bazaar entry of type `mcp` for that tool that validates against its own schema and the bazaar spec, `exact` on Base with Base USDC and the EIP-3009 domain is offered, and the Solana accept still leads. The two warnings are catalog rows outside this listing (`regenerate_region`, `build_material_graph` have no output example).

The same command against production on 2026-12-20 shows `exact` on Base at the right price for every listed tool, and fails the MCP entry and free-tool checks: the expected baseline until the deploy.

### Rerun

```bash
npm run x402:cdp-validate                                         # CDP's own check, production
node scripts/verify-x402-discovery.mjs                            # catalog + per-tool 402s, production
node scripts/verify-x402-discovery.mjs --base=http://localhost:5550
npx vitest run tests/mcp3d-wallet-mcp-discovery.test.js
```

## Production capacity, 2026-12-20

Discovery and payment are ready; the work behind most listed tools is not running on production today. `curl -s 'https://three.ws/api/forge?health'` at 2026-12-20T04:37Z:

- `status: degraded`; 11 of 1221 accepted Forge requests in the last 24 hours became a model (0.9%, bar 75%); the top cause before a job existed was `submit/generation_failed` (509).
- Every editing worker reports `unconfigured`: `rig`, `texture`, `remesh`, `stylize`, `segment`, `rembg`. Those back `auto_rig_model`, `retexture_model`, `remesh_model`, `stylize_model` and `segment_model`.
- The 3D lanes in rotation are the free NVIDIA NIM and Hugging Face lanes; the reconstruction lanes the MCP generation path submits to (the self-hosted reconstruction worker, TRELLIS on Replicate) report `unconfigured`.

A failed call is not charged, so a stranger's agent would not lose money, but it would pay approvals for calls that fail. `pose_model`, `apply_animation`, `list_animations` and `generation_status` run on the API server itself and are unaffected. The rerun is the same `curl`; the PR should wait until it shows the workers and a reconstruction lane serving.

## Self-check (2026-12-20)

**Method: manual checklist.** The spec names a `plugin-review` skill at `.claude/skills/plugin-review/` in `coinbase/agents`; it is not in the public tree today (`gh api 'repos/coinbase/agents/git/trees/HEAD?recursive=1'`, HEAD `06b441d95f`, spec last changed in `31bee3c939` on 2026-12-09). The draft was walked against every rule in `skills/wallet-mcp/references/plugin-spec.md`: the frontmatter schema and "Choosing each field's value", the Integration Types table, Required Body Sections and "What goes in each section", Canonical heading names, Contribution Scope and the Authoring Checklist. `tests/coinbase-wallet-mcp-plugin.test.js` holds the mechanical part of that walk (required fields, enums, tag shape, chains, section order, one Risks bullet per risk tag, the Submission tool, 2 to 4 examples) plus the truth check against the code.

| # | Finding | Fix | Spec line |
|---|---|---|---|
| 1 | `risk` was `[irreversible]` only, while photos and prompts can show people and results are public URLs | Added `pii` and a **PII.** bullet in `## Risks & Warnings` | "`risk`: include **every** tag that applies"; tag `pii`: "The plugin handles personal/sensitive data" |
| 2 | `## Example Prompts` had no read | Added "What can three.ws make, and what does it cost?" (free `tools/list`) | "Cover the main capabilities (a read, a primary write, and at least one edge such as a management action or chat-only fallback)" |
| 3 | `integration` decided by the ordered questions: no CLI (1 fails); the plugin calls an HTTP API and submits the paid request through a Wallet MCP tool, `initiate_x402_request` (2 matches, first match wins) | `http-api`, so `## Endpoints` and `allowlist: [three.ws]`; no `## Detection`, `## Installation` or `## Auth` | "answer, in order, until one fits (the first match wins)"; Integration Types row `http-api` |
| 4 | Chat-only behavior had to be explicit for a `POST`-only API | `## Surface Routing` says: `web_request` when `three.ws` is allowlisted, otherwise do not start a paid async job and send the user to an HTTP-capable harness; the user-paste fallback is GET-only and does not apply | "**Always** state what happens on a shell-less / chat-only surface: the fallback, or an explicit stop" |
| 5 | Three tags are not in the shared vocabulary: `3d`, `media-generation`, `animation` | Kept (they describe what the user can do); the PR appends them to the vocabulary list | "when you introduce a new tag, add it to this list" |
| 6 | `remove_background` was in the first draft, but `generation_status` cannot hand back its finished PNG | Removed from the listing and the draft | Plugin correctness, not a spec line: the plugin must only promise what the API delivers |

No open findings. Checked and passing with no change: the callout is first; title `"three.ws Plugin"`; one-line description naming the routing; `name` slug, semver `version: 0.1.0`; `chains: [base]` (no Base Sepolia endpoint exists); `shell: none`, `externalMcp: null`, `cliPackage: null`, `auth: none`; canonical heading names, in canonical order; `## Submission` names `initiate_x402_request` with the mapping; relative links point at `../references/custom-plugins.md` and `../references/approval-mode.md`, which resolve once the file sits at `skills/wallet-mcp/plugins/three-ws.md`.

## Opening the PR (owner)

Not opened. The PR is public, under the nirholas account, on `coinbase/agents`; that is the owner's call (runbook 993).

- **Target path upstream:** `skills/wallet-mcp/plugins/three-ws.md`, a copy of [three-ws.md](./three-ws.md) as it is on main. The deprecated `skills/base-mcp/` tree is gone from the repo (checked 2026-12-20), so no second copy is needed.
- **Also in the PR:** append `3d`, `media-generation` and `animation` to the tag vocabulary list in `skills/wallet-mcp/references/plugin-spec.md` ("Choosing each field's value", `tags`). Nothing else in that file.
- **Do not touch** (maintainer-managed): the registry table in `skills/wallet-mcp/references/plugins.md`, the Examples column of the Integration Types table, and the Existing Plugin Conformance table and its count.
- **Before opening:** deploy the change on main (per-tool discovery, free polling), then rerun `npm run x402:cdp-validate` and `node scripts/verify-x402-discovery.mjs` against production and paste the results above; wait for `/api/forge?health` to show the editing workers and a reconstruction lane serving (see Production capacity); run `npx vitest run tests/coinbase-wallet-mcp-plugin.test.js` so the copy matches the code.
- **Worth asking Coinbase with the PR:** adding `three.ws` to the `web_request` allowlist, which is what lets chat-only surfaces poll a paid job.

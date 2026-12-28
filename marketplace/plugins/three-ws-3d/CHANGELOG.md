# Changelog: three.ws 3D (Claude Code plugin)

All notable changes to this plugin are documented here. Versions follow [semver](https://semver.org).

## 2.0.0 - 2026-12-27

The plugin now connects the whole three.ws 3D suite through one hosted server,
`https://three.ws/mcp/3d`, the same server the three.ws Cursor and Grok Build
plugins use.

### Breaking
- `mcpServers` is one hosted HTTP server, `three-ws` at `https://three.ws/mcp/3d`.
  The 1.x servers are gone from the manifest: the hosted studio
  (`https://three.ws/api/mcp-studio`) and the `@three-ws/mcp-server`,
  `@three-ws/scene-mcp` and `@three-ws/avatar-mcp` npx packages. Nothing runs
  locally any more, and no server in the plugin takes a payment.
- The 1.x skills `forge-3d`, `text-to-avatar`, `mesh-forge` and `auto-rig`
  (which quoted x402 prices for the npx server) are replaced by
  `generate-3d-model`, `create-3d-avatar`, `rig-a-model`, `find-3d-assets`,
  `3d-print` and `anatomy`, byte-identical to the three.ws skill pack in `.agents/skills/`.

### Added
- Every 3D tool three.ws runs, listed by the server at run time: text and photo
  to 3D, avatars, rigging, motion and posing, parametric CAD and 3D-print
  checks, interactive Anatomy cutaways, AR viewer links and OpenUSD export,
  Three.js scenes and 360 capture, and renders the agent inspects to check its
  own work. The README's tool table is generated from the server's registry
  (`npm run build:plugin-tools`) and checked by the release gate.
- OAuth sign-in on first connect (`/mcp`, then Authenticate), or an API key as
  an `Authorization: Bearer` header.

### Compatibility
- `https://three.ws/mcp`, `https://three.ws/api/mcp-studio` and the npm
  packages stay online, so a setup that names one of them keeps working.

## Unreleased (before 2.0.0)

- Removed the Cursor manifests (`.cursor-plugin/plugin.json`, `mcp.json`) added for the 2026-11-21 Cursor Marketplace application. This plugin starts local npx servers, one of them payment-capable, and its manifests failed Cursor's schema. The repository's `.cursor-plugin/marketplace.json` now lists `integrations/cursor/three-ws` (hosted studio server, OAuth sign-in) as the Cursor plugin. See `docs/claude-code-plugin-submission.md` in the three.ws repository.

## 1.0.0 — 2026-07-01

Initial release. Generate textured 3D models and rigged, animation-ready avatars
from text or images, directly inside Claude Code.

### Skills
- `three-ws-3d:forge-3d` — free text → 3D GLB (NVIDIA NIM / TRELLIS); no key or wallet.
- `three-ws-3d:text-to-avatar` — text or 1–4 reference images → textured 3D avatar (paid, $0.15 USDC via x402).
- `three-ws-3d:mesh-forge` — directed text / single-image / multi-view → high-fidelity mesh (paid, $0.25 USDC via x402).
- `three-ws-3d:auto-rig` — add a humanoid skeleton + skin weights to an existing GLB, or go prompt → rigged avatar in one call (paid, $0.20 / $0.45 USDC via x402).

### Bundled MCP servers
- `@three-ws/mcp-server` — the full generation surface: `forge_free`, `text_to_avatar`, `mesh_forge`, `rig_mesh`, `forge_avatar`. Paid tools settle over x402; set `MCP_SVM_PAYMENT_ADDRESS` to enable them.
- `@three-ws/scene-mcp` — `compose_scene` / `get_scene` / `list_scenes` (free, no key).
- `@three-ws/avatar-mcp` — live avatar render, paste-anywhere embed iframe, and avatar metadata (free, no key).

Every result returns a downloadable `glbUrl` plus a `https://three.ws/viewer?src=…` preview link.

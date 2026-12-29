# @three-ws/spatial-mcp

`@three-ws/spatial-mcp` is a dependency-free JavaScript library that builds and validates Spatial MCP artifacts, so an MCP server author can return a 3D scene from a tool call and check it against the spec before shipping. It is a library, not an MCP server: it has no binary and registers no tools.

Validator, builder, and conformance fixtures for **Spatial MCP**, the open (CC0) shape for returning a live, interactive 3D scene as a first-class MCP tool result instead of a URL in text.

- Spec: [Spatial MCP](https://github.com/nirholas/three.ws/blob/main/specs/SPATIAL_MCP.md)
- Live reference renderer + paste-in checker: [three.ws/spatial-mcp](https://three.ws/spatial-mcp)
- Same module as one file, without npm: `https://three.ws/spatial-mcp/spatial-validator.js` (download it and serve it from your own origin)

Dependency-free. Runs in any browser and any bundler, and in Node `^22.20.0 || >=24.5.0`.

## Install

```bash
npm install @three-ws/spatial-mcp
```

## Emit a conformant artifact

Put the artifact in your MCP tool result's `structuredContent`. Only `spatialMcpVersion`, `kind`, and `scene.glbUrl` are required; `buildSpatialArtifact` fills the recommended blocks and omits anything you don't provide.

```js
import { buildSpatialArtifact } from '@three-ws/spatial-mcp';

const spatial = buildSpatialArtifact({
	glbUrl: 'https://three.ws/avatars/xbot.glb',
	kind: 'rigged-model',
	prompt: 'a sci-fi robot',
	title: 'Sci-fi robot',
});

return {
	content: [{ type: 'text', text: 'Here is your 3D model.' }],
	structuredContent: { glbUrl: spatial.scene.glbUrl, spatial },
};
```

## Validate before you ship

`validateSpatialArtifact` returns actionable diagnostics, never a bare boolean: every problem names the offending `path` and how to fix it.

```js
import { validateSpatialArtifact } from '@three-ws/spatial-mcp';

const { valid, errors, warnings } = validateSpatialArtifact(spatial);
// errors:   [{ path: 'scene.glbUrl', message: 'required — must be an https URL to a .glb asset' }]
// warnings: [{ path: 'camera', message: 'recommended — include `{ autoRotate: true }` …' }]
```

## Data-minimization lint

The spec requires emitters to strip internal identifiers, wallet addresses, prices, and auth material from the artifact; that keeps user identifiers, wallet data and credentials out of what the host renders. `lintSpatialMeta` flags the common violations. Findings are advisory and never affect validity.

```js
import { lintSpatialMeta } from '@three-ws/spatial-mcp';

lintSpatialMeta(artifact);
// [{ path: 'meta.session_id', message: 'looks like an internal/auth/coin field — …' }]
```

## Conformance fixtures

`fixtures/` is the spec's test corpus: real artifacts a conformant validator must accept, reject, or lint, with the required verdicts in `fixtures/manifest.json`. Point your own implementation at it:

```js
import manifest from '@three-ws/spatial-mcp/fixtures/manifest' with { type: 'json' };

for (const { file, valid, mustFlag = [] } of manifest.fixtures) {
	const artifact = await loadFixture(file); // read from node_modules/@three-ws/spatial-mcp/fixtures/<file>
	const result = myValidator(artifact);
	assert.equal(result.valid, valid, file);
	for (const path of mustFlag) assert(result.errors.some((e) => e.path === path), `${file} must flag ${path}`);
}
```

If your validator disagrees with a required verdict or misses a `mustFlag` path, it is not conformant. Fixture asset URLs use the reserved `assets.example` host: they exercise the validator and are not fetchable.

## API

| Export | What it does |
|---|---|
| `SPATIAL_MCP_VERSION` | the shape version this module implements (`'0.1'`) |
| `buildSpatialArtifact(fields)` | assemble a conformant artifact from what a generation tool already has |
| `validateSpatialArtifact(payload)` | `{ valid, version, errors, warnings }` with per-path diagnostics |
| `isConformantSpatialArtifact(payload)` | boolean convenience over the validator |
| `lintSpatialMeta(payload)` | advisory data-minimization findings, `[{ path, message }]` |

## Rendering

This package is emit-and-validate only. The framework-free reference renderer lives at [`public/spatial-mcp/spatial-renderer.js`](https://three.ws/spatial-mcp/spatial-renderer.js) (importable at `https://three.ws/spatial-mcp/spatial-renderer.js`) and displays any conformant artifact, including one transformed from a foreign tool result.

## FAQ

### What is Spatial MCP?

Spatial MCP is an open (CC0) shape for the `structuredContent` of an MCP tool result that carries a 3D scene, so a host can render it (orbit, animate, AR) instead of showing a link in text. Version 0.1 requires `spatialMcpVersion: "0.1"`, a `kind` and a `scene.glbUrl` that is an https URL to a `.glb`. This package is the reference builder, validator and test corpus for that shape.

### Is this an MCP server I can add to Claude or Cursor?

No. It is a library you import inside your own MCP server (or any other code that produces tool results). It exposes five exports (`SPATIAL_MCP_VERSION`, `buildSpatialArtifact`, `validateSpatialArtifact`, `isConformantSpatialArtifact`, `lintSpatialMeta`) and starts no process.

### Does it need an account, an API key or network access?

No. The package has no runtime dependencies and makes no network calls: it only inspects the object you pass in. Asset URLs are checked for the `https:` scheme, never fetched.

### Which `kind` values are valid?

`model`, `mesh`, `avatar`, `rigged-model` and `scene`. `buildSpatialArtifact` falls back to `model` when `kind` is missing or unknown, while `validateSpatialArtifact` reports an unknown `kind` as an error at the path `kind`.

### What is the difference between errors and warnings?

Errors make `valid` false and cover the required fields and wrong types, such as a non-https `scene.glbUrl` or `ar.supported: true` with no AR asset. Warnings never affect validity: they flag recommendations (a missing `camera` or `scene.format`) and unknown top-level fields, which are ignored by conformant renderers so the shape can grow.

### What does `lintSpatialMeta` check, and does it block anything?

It scans `meta` and any unknown top-level field for key names and values that should not ship to a host, such as session or job ids, `wallet`, `price`, `secret`, `api_key`, EVM addresses, base58 account-shaped strings and JWTs. Findings are advisory `{ path, message }` entries, the check is heuristic, and an empty result is not a guarantee that the artifact is clean.

### How do I test my own validator against the spec?

Import `@three-ws/spatial-mcp/fixtures/manifest` and run your validator over every file it lists: 5 valid artifacts, 7 invalid ones with the error paths you must flag (`mustFlag`), and one lint case. A validator that disagrees with a required verdict or misses a `mustFlag` path is not conformant. The fixture asset URLs use the reserved `assets.example` host and are not fetchable.

### Where is the renderer?

Not in this package, which only emits and validates. A framework-free reference renderer is served at `https://three.ws/spatial-mcp/spatial-renderer.js`, and `https://three.ws/spatial-mcp` is a live page where you can paste an artifact and see it render with its conformance result.

## License

CC0-1.0 ([LICENSE](LICENSE)). The spec and this implementation are public domain: reimplement, extend, and ship them anywhere.

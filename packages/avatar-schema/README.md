<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" width="72" height="72" alt="three.ws" /></a>
</p>

<h1 align="center">@three-ws/avatar-schema</h1>

<p align="center"><strong>JSON Schema and validator for three.ws on-chain avatar manifests — the canonical, hash-anchored avatar format.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/avatar-schema"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/avatar-schema?logo=npm&color=cb3837"></a>
  <a href="https://www.npmjs.com/package/@three-ws/avatar-schema"><img alt="downloads" src="https://img.shields.io/npm/dm/@three-ws/avatar-schema?color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/avatar-schema?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/avatar-schema?color=339933&logo=node.js">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#manifest-fields">Manifest fields</a> ·
  <a href="#api">API</a> ·
  <a href="https://three.ws">three.ws</a>
</p>

---

> `@three-ws/avatar-schema` is a JavaScript library that ships the JSON Schema and an
> Ajv validator for three.ws avatar manifests, the canonical, hash-anchored format any
> cross-chain client can use to resolve and verify a three.ws avatar. It's a tiny,
> dependency-light spec package — bundled JSON Schema (`avatar.v1.json`) plus an
> Ajv-backed validator — so any third-party viewer, indexer, or marketplace can
> integrate with three.ws avatars without pulling in the full runtime.

## Install

```bash
npm install @three-ws/avatar-schema
```

## Usage

```js
import { readFile } from 'node:fs/promises';
import { validate, assertValid } from '@three-ws/avatar-schema';

// A manifest you scaffolded with @three-ws/avatar-cli, or fetched from wherever
// you host it (IPFS, S3, your own resolver).
const manifest = JSON.parse(await readFile('./manifest.json', 'utf8'));

const result = validate(manifest);
if (!result.valid) {
  console.error(result.errors); // Ajv ErrorObject[]
}

// Or throw on the first failure (useful in pipelines):
assertValid(manifest);
```

The raw JSON Schema is exported separately so you can bind it to any validator
(Python `jsonschema`, Go `gojsonschema`, etc.). It is a `.json` file, so Node's
ESM loader needs the import attribute:

```js
import schema from '@three-ws/avatar-schema/schema' with { type: 'json' };
// or the version-pinned subpath:
import schemaV1 from '@three-ws/avatar-schema/schema/v1' with { type: 'json' };
```

On Node versions without import attributes, or from CommonJS, use `require`:

```js
import { createRequire } from 'node:module';
const schema = createRequire(import.meta.url)('@three-ws/avatar-schema/schema');
```

The already-parsed object is also a named export of the package root
(`import { schema } from '@three-ws/avatar-schema'`), which needs neither.

The schema is served at its `$id` too: <https://three.ws/schema/avatar.v1.json>.

## Manifest fields

An on-chain avatar manifest binds a 3D mesh (and optional animations and
accessories) to an owner identity on a specific chain. Every binary asset is
referenced by URI plus SHA-256, so clients can verify they fetched the exact bytes
the manifest signer attested to.

| Field | Required | Purpose |
|---|---|---|
| `schemaVersion` | yes | Always `1` for this version of the schema. |
| `id` | yes | CAIP-10 account id, or an ENS-style `*.eth` / `*.ws` / `*.sol` name. |
| `name` | yes | Human-readable name. |
| `mesh` | yes | `{ uri, sha256, format, kBytes? }` — `format` is `glb`/`gltf`/`vrm`. |
| `skeleton` | yes | One of `avaturn`/`mixamo`/`rpm`/`vrm-humanoid`/`custom`. |
| `animations` | no | `{ uri, sha256 }` pointer to an animation manifest. |
| `accessories` | no | Array of `{ slot, uri, sha256 }` (slots: `head`, `eyes`, `ears`, `neck`, `torso`, `back`, `hands`, `waist`, `feet`). |
| `traits` | no | Flat key/value attributes (`string` / `number` / `boolean`). |
| `owner` | yes | `{ chain, address }` — current on-chain holder; `chain` is a CAIP-2 id. |
| `creator` | no | `{ chain, address }` original creator (omit if same as owner). |
| `createdAt` | yes | ISO 8601 UTC timestamp. |
| `signature` | no | `{ algorithm, value, signer }` — `eip-712` / `ed25519` / `secp256k1`. |

See [examples/basic.json](examples/basic.json) for a fully-populated manifest.
TypeScript consumers get an `AvatarManifestV1` interface and the supporting types
(`MeshRef`, `AccessoryRef`, `ChainAccount`, `Signature`, …) from the package types.

## API

| Export | Signature | Notes |
|---|---|---|
| `validate(manifest)` | `(unknown) => { valid: true } \| { valid: false, errors }` | Non-throwing. `errors` is Ajv's `ErrorObject[]`. |
| `assertValid(manifest)` | `(unknown) => void` | Throws `Error` with a joined message on the first invalid manifest; narrows to `AvatarManifestV1`. |
| `schema` | `object` | The parsed `avatar.v1.json` JSON Schema. |
| `SCHEMA_VERSION` | `1` | Integer schema version. |
| `SCHEMA_ID` | `string` | `https://three.ws/schema/avatar.v1.json`. |

Validation is backed by [Ajv](https://ajv.js.org) (2020 dialect) with `ajv-formats`,
compiled once at module load.

## Versioning

The schema uses an integer `schemaVersion`. Breaking changes get a new file
(`avatar.v2.json`), a new `SCHEMA_VERSION` const, and a new published major version
of this package. Old versions remain valid forever.

## Requirements

- Node `^22.20.0 || >=24.5.0`.
- Bundled dependencies: `ajv`, `ajv-formats` (no peer deps).
- Run the test suite with `npm test` (Node's built-in `node:test`, no extra runner).

## Related packages

- [`@three-ws/avatar-cli`](https://www.npmjs.com/package/@three-ws/avatar-cli) — scaffold, validate, hash, and preview manifests in this format from your shell or CI.
- [`@three-ws/avatar`](https://www.npmjs.com/package/@three-ws/avatar) — the runtime SDK that renders avatars resolved from these manifests.

## FAQ

### Does `validate()` check the mesh `sha256` or the `signature`?

No. It checks structure only: required fields, allowed enum values, and that each
`sha256` is 64 lowercase hex characters and each `signature.value` is `0x`-prefixed hex.
It never downloads a mesh and never verifies a signature, so a client must hash the
fetched bytes and compare them with `mesh.sha256` itself.

### Why does my manifest fail with "must NOT have additional properties"?

The schema sets `additionalProperties: false` on the manifest and on every nested object
(`mesh`, `owner`, `creator`, `signature` and each accessory), so any field not listed in
the fields table is rejected. Put custom attributes under `traits`, which allows up to 32
string, number or boolean values.

### Can I validate manifests from Python, Go or another language?

Yes. The package exports the plain JSON Schema (draft 2020-12) at
`@three-ws/avatar-schema/schema`, and the same file is served at
`https://three.ws/schema/avatar.v1.json`. Load it into any validator that supports
draft 2020-12 and the `uri-reference` and `date-time` formats.

### Does the package make network requests?

No. The schema is read from disk and compiled with Ajv when the module loads. The
`$id` URL is only an identifier, not something the validator fetches.

### Which chains can an avatar be bound to?

Any chain with a CAIP-2 id. `owner.chain` only has to match the CAIP-2 pattern in the
schema (for example `eip155:1` or `solana:mainnet-beta`), and `owner.address` is a free
string of 1 to 128 characters, so the schema does not check the address format for a
given chain. The manifest `id` is either a CAIP-10 account id or a lowercase name with one
of the suffixes in the fields table.

### Does it include TypeScript types?

Yes. `src/index.d.ts` is wired up as the package `types`, with `AvatarManifestV1`,
`MeshRef`, `AccessoryRef`, `ChainAccount`, `Signature` and `ValidationResult`, and
`assertValid` is typed as an assertion that narrows to `AvatarManifestV1`.

### Is there a command-line tool for this?

Yes, `@three-ws/avatar-cli` (binary `three-ws-avatar`) builds a manifest from a mesh file,
validates it with this package, hashes files and prints embed snippets.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0, see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite — 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>

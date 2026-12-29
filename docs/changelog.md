# Changelog & Versioning

This document covers how three.ws is versioned and how to upgrade safely. It is aimed at developers pinning the SDK or CDN bundle.

> **Looking for what shipped this week?** Day-to-day product updates are published continuously on the live changelog at [three.ws/changelog](https://three.ws/changelog) (also available as [JSON](https://three.ws/changelog.json) and [RSS](https://three.ws/changelog.xml)).

### The two JSON feeds

`/changelog.json` is the complete history and is the documented public feed: every
entry since the site existed, newest first, and it keeps that contract. It also
grows forever, so it is a large download.

`/changelog-recent.json` is the newest 150 of the same entries in the same
envelope, plus two fields that say so:

```json
{
  "generated_at": "2026-09-08T17:18:00.000Z",
  "site": { "name": "three.ws", "url": "https://three.ws" },
  "total": 3552,
  "complete": false,
  "full_feed": "/changelog.json",
  "entries": [ { "date": "2026-09-08", "type": "update", "title": "…", "summary": "…", "link": "/…", "tags": ["improvement"] } ]
}
```

`total` is how many entries exist; `complete` says whether this file is all of
them. Read this one when you want what shipped lately (a "what's new" strip, a
notification, a single entry someone linked to) and fall back to
`/changelog.json` when `complete` is `false` and you need older history. Both are
served with `cache-control: public, max-age=600`.

`three.ws/changelog` itself paints from the small feed and fetches the full one
only when a reader filters or asks for older updates.

---

## Versioning Policy

three.ws follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`):

| Segment | When it increments | Example |
|---|---|---|
| **Major** | Breaking changes to the web component API, agent manifest schema, or SDK public exports | `2.0.0` |
| **Minor** | New backwards-compatible features | `1.6.0` |
| **Patch** | Bug fixes with no API changes | `1.5.1` |

**Current platform version:** `latest` in [versions.json](https://three.ws/agent-3d/versions.json)  
**Current SDK version (`@three-ws/sdk`):** see [npm](https://www.npmjs.com/package/@three-ws/sdk)

The SDK is versioned independently from the platform. A platform patch release does not necessarily bump the SDK version if no public API changed.

---

## Breaking Changes Policy

Breaking changes are rare and follow a defined process:

1. **Deprecation notice** — the feature or behavior is marked deprecated in the preceding minor version. A console warning is emitted at runtime where applicable.
2. **Migration guide** — published before the breaking release so you can update before upgrading.
3. **Grace period** — old behavior is supported for at least one full minor version after the deprecation notice.

What counts as a breaking change:

- Removing or renaming a web component attribute or property
- Changing the agent manifest schema in a non-backwards-compatible way (field removal or rename)
- Changing an API endpoint path, method, or response shape
- Removing a public export from `@three-ws/sdk`

Adding new optional fields to manifests, new optional API response properties, or new SDK exports is **not** a breaking change.

---

## HTTP API deprecation policy

The HTTP API is versioned in its paths (`/api/v1/...`) and described at [`/openapi.json`](https://three.ws/openapi.json). A breaking change to an endpoint ships as a new path or a new version; the old one is deprecated first, never changed in place.

When an endpoint is deprecated:

1. **It is marked in the spec.** The operation carries `deprecated: true` in `/openapi.json`, and its description names the replacement.
2. **Its responses say so.** Every response carries a `Deprecation` header ([RFC 9745](https://www.rfc-editor.org/rfc/rfc9745)) with the date it was deprecated, a `Sunset` header ([RFC 8594](https://www.rfc-editor.org/rfc/rfc8594)) with the date it stops answering, and a `Link: <...>; rel="deprecation"` header pointing to the migration notice.
3. **It is listed below** under [Deprecated Features](#deprecated-features) with the replacement and the sunset date.
4. **It keeps answering for at least 90 days** after the deprecation date, and for at least one full minor version, whichever is longer.

After the sunset date the endpoint answers `410 Gone` with a JSON body naming the replacement, so a client that missed the notice still learns where to go.

Every API response from a rate-limited route advertises its budget as `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds), and a `429` adds `Retry-After`. Errors answer as JSON: `{ "error": "<code>", "message": "..." }`.

---

## SDK Changelog (`@three-ws/sdk`)

The SDK is published separately. Its changelog lives at [sdk/CHANGELOG.md](../sdk/CHANGELOG.md).

---

## CDN Versioning

The CDN bundle is served from three.ws. The URL includes the version so you can pin to an exact release.

```html
<!-- Pinned to 1.5.3 — safe for production; won't break when 2.0.0 releases -->
<script type="module" src="https://three.ws/agent-3d/1.5.3/agent-3d.js"></script>

<!-- Always latest stable — convenient for development, risky for production -->
<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
```

The CDN also maintains rolling channel aliases:

Every channel is a directory holding the same file name, so only the path segment changes:

| URL | Tracks |
|---|---|
| `https://three.ws/agent-3d/1.5.3/agent-3d.js` | Exact version (immutable) |
| `https://three.ws/agent-3d/1.5/agent-3d.js` | Latest `1.5.x` patch |
| `https://three.ws/agent-3d/1/agent-3d.js` | Latest `1.x` minor |
| `https://three.ws/agent-3d/latest/agent-3d.js` | Latest stable (any version) |

**Recommendation:** Pin to a full `MAJOR.MINOR.PATCH` version in production. Upgrade intentionally after reviewing the migration notes for the target version. Only the versions listed in [versions.json](https://three.ws/agent-3d/versions.json) are served, so host your own copy of the file if you need one version to stay available.

The immutable exact-version directory ships an `integrity.json` sidecar for [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) verification. The rolling channels deliberately have none, because their contents change:

```
https://three.ws/agent-3d/1.5.3/integrity.json
```

The same SHA-384 hashes are published for every version at once in the CDN version index, `https://three.ws/agent-3d/versions.json`.

---

## Smart Contract Versioning

ERC-8004 contracts are immutable after deployment. This is a property of the blockchain, not a limitation of the platform.

**What this means in practice:**

- Contract code never changes after deployment. The address is permanent.
- New features that require contract changes are deployed as new contracts at new addresses.
- Old contract addresses continue to work indefinitely — existing agent registrations remain valid.
- The platform always uses the latest contract address for **new** registrations.
- `REGISTRY_DEPLOYMENTS` in the SDK contains all historical deployment addresses; old addresses are never removed.

**When a new contract is deployed:**

1. The new address is added to `REGISTRY_DEPLOYMENTS` for the relevant chain ID.
2. Agents registered on older contracts continue to resolve normally.
3. A migration path is documented if agent owners want to re-register under the new contract (e.g., to gain access to new on-chain features).

```js
// All deployed contract addresses, by chain ID
import { REGISTRY_DEPLOYMENTS } from '@three-ws/sdk';

// Base Mainnet
console.log(REGISTRY_DEPLOYMENTS[8453].identityRegistry);

// Base Sepolia (testnet)
console.log(REGISTRY_DEPLOYMENTS[84532].identityRegistry);
```

---

## Manifest Format Versioning

Agent manifests carry a `spec` field that identifies the format version, and can point `$schema` at the matching JSON Schema:

```json
{
  "$schema": "https://three.ws/schemas/agent-manifest/0.3.json",
  "spec": "agent-manifest/0.3",
  "name": "My Agent",
  "body": { "uri": "https://example.com/agent.glb", "format": "gltf-binary" }
}
```

The published schemas are `0.1`, `0.2` and `0.3`. The full field reference is [AGENT_MANIFEST.md](../specs/AGENT_MANIFEST.md).

---

## How to Upgrade

### npm package

```bash
# Upgrade to latest
npm update @three-ws/sdk

# Pin to a specific version
npm install @three-ws/sdk@0.2.3
```

### CDN embed

Change the version number in the `src` attribute of your script tag. Before upgrading across a major version boundary, read the migration notes for every version between your current version and the target.

### Checking your current version

For the SDK, run `npm ls @three-ws/sdk`.

```js
// The latest CDN version, from the version index
const { latest } = await fetch('https://three.ws/agent-3d/versions.json').then(r => r.json());
console.log(latest); // "1.5.3"
```

---

## Deprecated Features

No public-facing features are currently deprecated.

When features are deprecated, they will be listed here with:

- The version that introduced the deprecation
- The target version for removal
- A migration path

---

## Staying Up to Date

- **npm outdated** — Add `npm outdated @three-ws/sdk` to your CI pipeline to detect available upgrades automatically.
- **`versions.json`** — The CDN publishes a machine-readable index at `https://three.ws/agent-3d/versions.json` listing the available versions, channel aliases, and SRI hashes.

---

## Related

- [Introduction](https://three.ws/docs/introduction): what the platform is and how the layers fit together
- [Quick Start](https://three.ws/docs/quick-start): pin the CDN bundle or install the SDK
- [SDK Reference](https://three.ws/docs/sdk): the npm packages this versioning policy covers

# Adding an open source credit

`/open-source` lists every third-party dependency, model, and asset source three.ws runs on: license, upstream link, and what it powers on the platform. The dataset is generated, not hand-maintained, and a guard test fails the build if a new direct dependency lands without a credit.

## How it works

- `scripts/lib/open-source-credits.mjs` builds the dataset from three sources: every direct dependency in `package.json` (resolved against its own installed `package.json` for version, license, repository, and funding link), the hand-curated `WORKER_MODELS` list (GPU worker models whose license lives in prose in each worker's README, not in machine-readable metadata), and `ASSET_SOURCES` (non-code assets like Poly Haven and the CC0 animation packs, every bundled typeface, the CC BY club venue models, plus vendored/forked source trees already recorded in `NOTICE` and `third_party/README.md`).
- `scripts/build-open-source-credits.mjs` calls `buildCredits()` and writes the result to `data/open-source-credits.json`, wired into `npm run prebuild`'s parallel block so the dataset regenerates on every build.
- `api/open-source-credits.js` serves that committed JSON at `GET /api/open-source-credits`. `src/open-source.js` renders it on `pages/open-source.html`.
- `tests/open-source-credits.test.js` runs `buildCredits()` fresh and deep-equals it against the committed `data/open-source-credits.json`. If they differ, either the dataset was edited by hand (don't; it is generated) or a dependency changed without regenerating it.

## Adding a credit

**A new npm dependency** needs nothing extra: `npmEntries()` in `scripts/lib/open-source-credits.mjs` picks up every direct dependency in `package.json` automatically, reading its license, repository, and funding link from its own installed package metadata. The repository field is passed through `normalizeRepoUrl()`, which turns `git+https`, `git://`, `github:` shorthand, bare `owner/repo`, `git@host:owner/repo`, `host:owner/repo`, and `ssh://git@host/owner/repo` into an `https://host/owner/repo` link (bare `owner/repo` and `github:` mean GitHub; so the page's Source link never resolves relative to `/open-source`). If a package declares no license in its metadata, add the verified license to `LICENSE_OVERRIDES`. If its published tarball declares no repository or homepage (so the Source link would be empty), add the upstream URL to `REPO_OVERRIDES` (today only `@upstash/ratelimit`). Versions that a tarball publishes with a `v` prefix are shown as bare semver. If it is a major, recognizable project, add an entry to `CURATED_PACKAGES` in the same file with an `area` (one of the ids in `AREAS`) and a one-line `powers` string describing what it does on three.ws; otherwise it still gets a full entry, grouped by `fallbackArea(name)`, with no "what it powers" line.

**A worker model** (a GPU model a worker under `workers/*` loads): add an entry to `WORKER_MODELS` with the license copied verbatim from the worker's own README or the model's upstream license file, not guessed. If the upstream project declares no license, say so plainly in the `license` field (for example `livepeer`'s entry reads "not declared upstream") rather than defaulting to a permissive label.

**An asset source** (a free asset library, a bundled font, an attribution-required model, a vendored source tree): add an entry to `ASSET_SOURCES`. A bundled font needs a `asset:font-<name>` entry and, for an OFL font, its license text shipped beside the font files (the OFL requires it); a CC BY asset must also be credited on screen wherever it is visible, as the `/club` entrance models are. Never bundle a typeface or model without a license on file (a commercial font was replaced with OFL Space Grotesk on 2026-12-02 for exactly this reason). Vendored/forked trees use an id prefixed `vendor:`, which routes them into the `vendored` kind on the page.

After editing any of the three lists, regenerate the dataset and rerun the guard test:

```
node scripts/build-open-source-credits.mjs
npx vitest run tests/open-source-credits.test.js
```

Commit the regenerated `data/open-source-credits.json` alongside the source edit.

## In-surface credits

Beyond the `/open-source` page itself, a few product surfaces carry an inline credit next to the content it applies to:

- `/objects` and the object detail viewer (`src/app-next-overlay.js`) name Poly Haven, the CC0 asset library most of the catalog sources from. The 91 Halloween models from the Kenney Graveyard Kit (also CC0) are credited on `/open-source` through the `asset:kenney-graveyard` entry, but the viewer's inline credit still reads Poly Haven for every object.
- A Forge result names the engine that generated it (already wired through the existing Forge result metadata).
- The animation gallery (`src/animations-gallery.js`) shows each clip's source and license; studio-tier clips without an explicit manifest `source`/`license` field fall back to `studioClipCredit(name)`, a filename-prefix classifier validated against the real manifest.
- The Forge export dialog (`src/forge-export.js`) names meshoptimizer and glTF-Transform, the libraries that compress and optimize the exported file, and links to `/open-source#area-formats`.

A new surface that visibly depends on a credited dependency, model, or asset source should link to the relevant `/open-source#area-<id>` anchor rather than repeating the license text inline.

## Sponsorship status

[`data/sponsorships.json`](../data/sponsorships.json) records, per upstream project, whether three.ws sponsors it: the owner's `decision` (`pending`, `approved`, `declined`, or `no-route` when the project takes no money), `decidedOn`, `startedOn` and `endedOn`, plus the `creditIds` of the credit entries it covers. `buildCredits()` passes it through `applySponsorships()`, which adds a top-level `sponsorships` list to the dataset and a `sponsoredSince` field to every credit entry a live sponsorship names. A row is live only when it is `approved`, has a `startedOn` day and no `endedOn`. `/open-source` renders the list as a "Projects three.ws sponsors" section (hidden when empty) and the field as a badge on the card.

`applySponsorships()` throws on an unknown decision, a date that is not `YYYY-MM-DD`, a `startedOn` on a row that is not approved, or a `creditIds` value that names no credit entry, so a bad edit fails the build rather than the page. Tests: [`tests/open-source-sponsorships.test.js`](../tests/open-source-sponsorships.test.js). The tiers, recommendations and owner decisions behind each row are in [`docs/partners/sponsorships.md`](partners/sponsorships.md).

A credit entry's Sponsor link comes from the package's own `funding` metadata. When an npm tarball omits it but the upstream repository's `.github/FUNDING.yml` declares one, add it to `FUNDING_OVERRIDES` in `scripts/lib/open-source-credits.mjs` (today only `three`).

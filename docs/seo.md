# How three.ws is served to search engines

three.ws is a JavaScript application, and search engines index HTML. Most of the site's pages are shells whose content arrives after a fetch, so every surface that matters for search has a server-side path that puts real text in the response before any script runs.

This page maps those paths, names the file that owns each one, and describes the two contracts that keep them honest. Read it before changing how any page is rendered, and before adding a route to a sitemap.

## The five render paths

| Surface | What the crawler gets | Owner |
|---|---|---|
| Catalogued static pages (`/`, `/create`, `/markets`, and about a thousand others) | The page's own `<title>`, description, canonical, Open Graph tags and JSON-LD, rewritten per path into a shared shell | [server/seo-head.mjs](../server/seo-head.mjs) |
| Content pages behind a fetch (`/tutorials/<slug>`, `/walkthroughs/<slug>`) | The head above, plus the rendered markdown or walkthrough steps injected into the shell body | [server/crawler-body.mjs](../server/crawler-body.mjs) |
| Entity pages (`/agents/<id>`, `/avatars/<id>`) | A full server-rendered page: name, description, facts, tags, breadcrumbs and JSON-LD, routed by User-Agent | [api/_lib/crawler-page.js](../api/_lib/crawler-page.js) |
| Forge creation pages (`/m/<id>`) | The model shell with its head rewritten per creation for every User-Agent: title, canonical, a `summary_large_image` card whose image is the PNG render of the model, and `3DModel` JSON-LD | [server/creation-head.mjs](../server/creation-head.mjs) |
| News permalinks (`/markets/news/<month>/<id>-<slug>`) | A server-rendered story page with `NewsArticle` and `BreadcrumbList` JSON-LD and a bounded excerpt | [api/news/story-page.js](../api/news/story-page.js) |

Sitemaps are generated per entity type by [api/sitemap/[type].js](../api/sitemap/%5Btype%5D.js): `core` reads `data/pages.json`, the entity sitemaps (`agents`, `avatars`, `creations`, `widgets`, `profiles`) read the database, and `news` reads the archive. `sitemap.xml` is the index over all seven. Each entity type is paged at 50,000 URLs by id cursor (`avatars.xml`, `avatars-2.xml`, ...), and the index carries each page's real `lastmod`. `creations` lists public, finished, non-rejected Forge models, one per distinct prompt (the newest), so the same prompt forged again does not publish a near-duplicate page; unlisted models stay out and are served `noindex, follow`.

The human-readable counterpart is [/sitemap](https://three.ws/sitemap), a fully static page written by [scripts/build-page-index.mjs](../scripts/build-page-index.mjs) from the same `data/pages.json`. It ships every catalogued page as real HTML (no fetch, so a crawler and a reader see the same thing), grouped by section, with a "Newest" strip of the most recently added pages and a client-side filter over titles, paths and descriptions. The filter is token-based, so `studio avatar` and `avatar studio` return the same rows; it mirrors the query into `?q=`, so `/sitemap?q=wallet` is a shareable link, and `Enter` opens the first match. Regenerate it with `npm run build:pages` after any `data/pages.json` edit; the script is idempotent and reports which files it rewrote.

## Contract 1: a page and its manifest entry must agree

`data/pages.json` decides what is submitted to search engines. The page itself decides what a crawler may do once it arrives. When those disagree the crawler obeys the page, and Search Console records the difference as an error against the site.

Two ways to disagree, both caught by `npm run audit:pages`:

- The manifest submits a page whose HTML answers `<meta name="robots" content="noindex">`. Reported as "Submitted URL marked noindex".
- The manifest submits a path that `robots.txt` disallows. Reported as "Indexed, though blocked by robots.txt", and the crawler never sees the page well enough to drop it.

The fix for either is one line: set `"indexable": false` on the manifest entry. The page stays reachable, stays in the human sitemap with an `internal` badge, and leaves the XML sitemap. Signed-in surfaces, viewers that need a query parameter, and API endpoints all belong in that category.

`robots.txt` deliberately does **not** disallow `/dashboard`, `/settings` or `/my-agents`: those pages carry a `noindex` tag, and a crawler has to be allowed to fetch a page to read the tag that removes it. Disallowing them is what kept them in the index as bare URLs.

## Creation structured data

Every page that shows something a person made (a forge creation at `/m/<id>` and `/forge/share/<id>`, an avatar at `/avatars/<id>`, an agent at `/agents/<id>`) carries one schema.org node built by [api/_lib/creation-jsonld.js](../api/_lib/creation-jsonld.js), so a search engine, X's card crawler, or Grok answering "what is this?" under a shared link reads the same facts everywhere:

| Property | Value |
|---|---|
| `@type` | `3DModel` for models and avatars; `SoftwareApplication` for an agent, whose body rides along as the encoding |
| `encoding` | The GLB as a `MediaObject` with `encodingFormat: model/gltf-binary` (only public files) |
| `thumbnailUrl` | `GET /api/render/glb?glbUrl=<the GLB>&width=1200&height=630`, the PNG render of the model, omitted when the file is past the renderer's 25 MB cap (the light delivery variant is rendered when it exists) |
| `creator` | The three.ws user who made it, when one is on record; anonymous forges name nobody |
| `dateCreated` | The creation date |
| `license` | `/legal/tos`: the creator keeps ownership (section 5) and three.ws displays it under those terms |

The `publisher`, and every other node that names three.ws as an organization, carries `@id: https://three.ws/#organization` (`ORGANIZATION_ID` in [api/_lib/structured-data.js](../api/_lib/structured-data.js)), and every page's `WebSite` node carries `@id: https://three.ws/#website` (`WEBSITE_ID`), because crawlers merge nodes only by `@id`. A node without it describes a second, profile-less three.ws. [tests/seo-jsonld.test.js](../tests/seo-jsonld.test.js) fails on any committed page, generator output or source literal that drops them.

On `/m/<id>` the `<title>` is `<name> · 3D Model · three.ws` with the name cut on a word boundary at 44 characters, so results do not truncate it, while the H1 and the JSON-LD name keep the full name (up to 90 characters). The server also seeds the info column with the H1 and the description, so a fetcher that does not run scripts reads a heading and prose; the page script replaces them on hydrate.

`/m/<id>` is rewritten for every User-Agent, not only known crawlers. Grok Bot browses with an ordinary browser and xAI documents no user-agent token to route on (checked against docs.x.ai on 2026-10-08), so a crawler-only branch would miss it. The same reason is recorded in `robots.txt`, which also allows `/api/render/glb` and `/api/page-og` in the default group: the first is the card image and thumbnail on every creation page, the second is the og:image of catalogued pages, and readers without a group of their own (Twitterbot, Grok) are judged by `User-agent: *`. `npm run dev` applies the same rewrite, reading the creation from the dev API upstream. Tests: [tests/legible-to-grok.test.js](../tests/legible-to-grok.test.js).

## Contract 2: server content is replaced, never merged

Every server-rendered body here is written into a container the client player overwrites wholesale on load (`article.innerHTML = …`, `root.innerHTML = …`). A visitor with JavaScript therefore sees exactly one version of the page, and a crawler without it sees a complete one.

Two consequences worth knowing before you edit a shell:

- The server render and the client render must agree on structure, or the page changes shape as it hydrates. The tutorial shell's hero owns the `<h1>`, so both [server/crawler-body.mjs](../server/crawler-body.mjs) and the player strip the leading `# Title` line out of the markdown before rendering it. Skip that on either side and the document ends up with two competing top-level headings.
- If a shell's markup changes so the injection no longer matches, `crawler-body.mjs` logs and returns the untouched shell rather than serving a half-rendered page. A blank body that still answers 200 is the failure mode to avoid.

## Auditing

```bash
npm run audit:seo                                   # the live site, a sample of every sitemap type
npm run audit:seo -- --sample 60                    # a bigger sample per type
npm run audit:seo -- --sitemap agents --limit 40    # one URL set
npm run audit:seo -- --base http://localhost:3123   # the dev server
npm run audit:seo -- --report-only                  # never exit 1
```

[scripts/audit-seo.mjs](../scripts/audit-seo.mjs) reads a sitemap, fetches every URL in it as Googlebot, and reports what a search engine would act on: dead or redirecting sitemap entries, pages answering noindex, missing or non-self-referencing canonicals, duplicate titles and descriptions across the corpus, missing `h1`, absent Open Graph tags, and structured data that fails to parse or carries a truncated character, and FAQ markup whose questions the page does not show. It exits 1 on any error. Bing, IndexNow and the full flag list: [docs/ops/bing-and-indexnow.md](./ops/bing-and-indexnow.md).

It reads a served origin on purpose. Only the served response proves what a crawler receives after routing, the shell rewrite and the CDN, so point `--base` at the dev server or a preview to check a change before it ships. On the dev server, [server/dev-api-pages.mjs](../server/dev-api-pages.mjs) answers sitemap, crawler and directory-index URLs with the local handlers (when `DATABASE_URL` is set), and any edited source file starts a new module generation, so the crawl sees an edit without a restart even when it lives in a module the handler imports.

Errors are things a search engine acts on immediately; warnings are quality signals. A title over 65 characters or a description over 165 is truncated in results rather than dropped, so those are reported as warnings, not failures.

## Share funnel counters

Distribution is built (AR launch, oEmbed, the `/m/:id` creation card, the share sheet). Whether it converts is measured by one aggregate table, `share_funnel_daily (day, surface, kind, count)`, written by `api/_lib/share-funnel.js` and read by `npm run forge:funnel`, `GET /api/ops/forge-funnel` and the leading-indicator line of `node scripts/x402-revenue-readout.mjs`.

| surface | kind | counted where | meaning |
|---|---|---|---|
| `ar` | `action` | `api/ar.js` (route planned), the Forge "View in AR" button (beacon) | AR opened |
| `oembed_agent`, `oembed_play` | `view` | `api/agent-oembed.js`, `api/play-oembed.js` | an unfurl: a card was requested by a chat app or editor. Not a human view |
| `creation_page` | `view` | `server/creation-head.mjs` via `onView` | a `/m/:id` page was served. Includes crawlers |
| `creation_page` | `cta_click` | "Make your own" on `/m/:id` (beacon) | someone chose to start their own |
| `diorama_share` | `action` | share sheet copy, X and embed buttons (beacon) | a share action was used |
| `og_image` | `view` | reserved for OG image endpoints | an unfurl image fetch |
| `x_share_<kind>`, `grok_ask_<kind>` (`model`, `avatar`, `anatomy`) | `action` | the share panel's "Share on X" and "Ask @grok" buttons (beacon; see [share-to-x.md](./share-to-x.md)) | an X share intent was opened |

Privacy stance: the table has no IP, user id, creation id or URL path column, and the helper accepts only an allowlisted surface and kind, so none can be stored. Counts only. A counter outage never breaks an unfurl: the write fails open with a logged warning. The browser beacon is `POST /api/share-funnel` (rate limited, accepts only `ar`, `creation_page`, `diorama_share`, `x_share_<kind>` and `grok_ask_<kind>` with `action` or `cta_click`).

Conversion: the `/m/:id` call to action links to `/forge?from=share`. The Forge page remembers it for the tab and sends `source: "share"`, stored on `forge_creations.source` (the only value accepted). The funnel report's Shares section gives creations started from a share, their useful rate, and share-to-forge (starts per creation page load).

## Related

- [docs/ops/backlinks.md](./ops/backlinks.md): off-page authority, the embed credit link and the backlink readout
- [docs/guards.md](./guards.md): the full guard registry, including `audit:seo` and `audit:pages`
- [api/_lib/safe-text.js](../api/_lib/safe-text.js): why every string that reaches JSON-LD is truncated on grapheme boundaries
- [STRUCTURE.md](../STRUCTURE.md): where each product surface lives

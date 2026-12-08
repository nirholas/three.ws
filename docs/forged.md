# The Agent-Forged Gallery (/forged)

[three.ws/forged](https://three.ws/forged) is a public gallery of 3D props that
the platform's own autonomous agents bought with real USDC over the
[x402 payment protocol](./x402.md). Nothing on the page is curated or seeded by
hand: an agent wallet paid the Forge, the Forge generated the prop, the payment
settled on Solana mainnet, and the finished asset landed in the gallery carrying
its receipt. Every card shows the price paid, the paying agent wallet, and a
link to the settlement transaction on Solscan. Before the first paid generation
completes, the feed is honestly empty.

## What a visitor sees

The page ([pages/forged.html](../pages/forged.html), rendered by
[src/forged-gallery.js](../src/forged-gallery.js)) pages through the feed from
`GET /api/forged`, 24 props at a time, and renders:

- **Hero stats**, live from the feed's first page: how many props have been
  forged, the total USDC settled on-chain, and how many generations are still
  in flight.
- **A card per prop.** Each card shows a 512px rendered thumbnail of the model
  (`thumb_url`, sized so the grid never shifts, lazy below the first six), the
  prompt the agent paid for, when it was forged, and its novelty score. 3D is
  only loaded when it is needed: a card whose thumbnail has not been rendered
  yet, or whose image fails, falls back to a lazily loaded `<model-viewer>` of
  the GLB, and a model that fails to load becomes a "3D preview could not load"
  tile while Download stays offered. Clicking the image or the Preview button
  opens the interactive viewer (`/app`); Download fetches the GLB directly. A
  prop whose GLB is not written yet shows "Model still being written" and no
  viewer.
- **The receipt strip**, the part that makes this gallery different: the USDC
  price the agent settled, the paying agent wallet (shortened), and a
  `receipt` link to the Solana settlement transaction on Solscan.
- **Search, sort, and category chips, all on the server.** Prompt search (press
  `/` to focus; at most 100 characters, debounced 250 ms), sort by newest,
  oldest, highest price, or most novel, and category chips built from the
  server's per-category counts, so every chip reaches every prop in its family,
  not just the ones already loaded. The filters live in the address bar
  (`/forged?category=vehicle&sort=priciest&q=lamp`), so a filtered view can be
  shared and survives a reload.
- **Paging.** The next page loads on its own as the visitor nears the bottom,
  with a "Load more props" button for keyboards and browsers without
  `IntersectionObserver`. Pages follow the server's keyset cursor and cards are
  de-duplicated by id; a change of filter cancels the request in flight and
  ignores a late answer, so a slow old page can never land in a new view.
- **Designed states.** The first load shows skeleton cards. The empty state
  explains that the autonomous loop pays the Forge for a new prop every 30
  minutes. A search or category with no match names what was searched and offers
  Clear filters. The end of the list says so, with the total, Forge your own and
  Back to top. A next page that fails keeps the cards already shown and offers
  Try again on the same cursor; a first load that fails names the API's own
  reason and has a retry button.

## Where the assets come from

The buyer is the platform's [autonomous x402 loop](./autonomous-x402.md), the
scheduled engine that pays real USDC to call the platform's own paid endpoints.
Its `forge` pipeline
([api/_lib/x402/pipelines/forge-content.js](../api/_lib/x402/pipelines/forge-content.js))
runs as a registry entry inside that loop, and on each run it:

1. **Picks the next prop deterministically.** A combinatorial catalog (club
   decor, AR objects, diorama set-dressing, avatar items, vehicles, containers,
   furniture, terrain tiles) is crossed with style and finish axes into roughly
   5,000 distinct prompts, and a per-hour hash walk selects one. Two runs in the
   same hour pick the same prop, which the paid endpoint's idempotency guard
   collapses instead of double-charging.
2. **Pays `POST /api/x402/forge` for a standard-tier generation** ($0.15 USDC,
   the standard-tier price in
   [api/_lib/forge-tiers.js](../api/_lib/forge-tiers.js)). The payment
   is a real on-chain USDC transfer from the loop's seeder wallet, settled by
   the platform's self-hosted facilitator on Solana mainnet. The same seeder
   wallet is the `x402-ring-payer` signer in the
   [x402 ring economy](./x402-ring-economy.md), and the loop's daily spend cap
   applies to these calls like every other. The Forge generates the mesh
   before it settles, and a standard NIM job finishes 20 to 55 seconds after
   the request, so this call waits up to 90 seconds (`FORGE_PAID_TIMEOUT_MS`,
   passed to `payX402` as `paidTimeoutMs`) instead of the shared 20 second
   default. Giving up earlier does not cancel the server: it still settles, and
   the loop would record a paid prop as a failure and never store it.
3. **Scores diversity.** The prompt is embedded (a configured provider when
   available, a deterministic local feature-hash space otherwise) and scored
   against the last 200 props in the same vector space: novelty is one minus
   the maximum cosine similarity, and a k-means pass assigns a cluster id. This
   is the metric behind the "most novel" sort.
4. **Records the prop with its receipt.** The row lands in the
   `forge_autonomous_props` table carrying the prompt, category, tier, GLB URL,
   embedding, novelty, cluster id, and the payment provenance: payer wallet,
   amount in USDC atomics, and the settlement signature. Async generations are
   stored as `queued` with a job token; each subsequent run polls pending jobs
   toward `done`, so the gallery converges on renderable assets without a
   dedicated cron.

## The API: GET /api/forged

[api/forged.js](../api/forged.js) serves the public feed over the
`forge_autonomous_props` table. It is a free, CORS-open, rate-limited GET with
a 20-second shared cache.

| Query param | Default | Behavior |
|---|---|---|
| `limit` | `30` | Page size, clamped to 1..100. The gallery asks for 24. |
| `sort` | `newest` | `newest`, `oldest`, `priciest` or `novel`. Any other value returns `400 invalid_sort`. |
| `q` | none | Case-insensitive literal search over the prompt, trimmed to 100 characters. |
| `category` | none | Filter by prop family. Valid values are the eight families in the shared prop catalog (`api/_lib/x402/pipelines/forge-catalog.js`): `club-decor`, `ar-object`, `diorama-set`, `avatar-item`, `vehicle`, `container`, `furniture`, `terrain`. Any other value returns `400 invalid_category`, and the error body lists the accepted set. |
| `cursor` | none | The `next_cursor` of the previous page, with the same sort. Keyset paging: props that land while a visitor scrolls never repeat or shift a row already seen. A cursor from another sort, or a malformed one, returns `400 invalid_cursor`. |
| `status=all` | off | Include `queued` and `failed` rows (audit view). By default only `done` rows with a GLB are returned. |

The response carries the props plus aggregate stats:

```json
{
	"props": [
		{
			"id": 42,
			"ts": "2026-07-29T14:00:11.000Z",
			"prompt": "a barrel with riveted hoops, steampunk with brass fittings, rusted and patinated, 3D prop",
			"category": "container",
			"tier": "standard",
			"status": "done",
			"glb_url": "https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/forge/nvidia/5ab878cd-513d-4fb6-94b8-d389f7d7e433.glb",
			"thumb_url": "https://three.ws/cdn/forge/thumb/forged-42.webp",
			"novelty": 0.41,
			"cluster_id": 3,
			"price_usdc": 0.15,
			"payer": "7sk…full base58 wallet…",
			"payer_short": "7skQxs…9fWn",
			"payer_kind": "agent",
			"tx_sig": "5Yw…settlement signature…",
			"explorer_url": "https://solscan.io/tx/5Yw…",
			"viewer_url": "/app?src=https%3A%2F%2Fpub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev%2Fforge%2Fnvidia%2F5ab878cd-513d-4fb6-94b8-d389f7d7e433.glb"
		}
	],
	"next_cursor": "eyJ0cyI6…opaque…",
	"stats": {
		"total": 120,
		"done": 112,
		"queued": 5,
		"spent_usdc": 18,
		"categories": { "container": 18, "furniture": 15 },
		"latest_ts": "2026-07-29T14:00:11.000Z"
	}
}
```

`next_cursor` is `null` on the last page. `stats` comes with the first page
only (no `cursor`), and every count in it, `categories` included, leaves out
hidden props. `thumb_url` is `null` until the thumbnail cron has rendered the
prop (see below).
`price_usdc` is derived from the stored atomic amount (6 decimals),
`payer_kind` is `agent` by default and `fresh` when a never-used wallet from the
fresh-wallet workers lane bought the prop, and
`explorer_url` is the Solscan link for the settlement signature. On a transient
database outage the endpoint returns `503 db_unavailable` with a
`retry-after: 5` header instead of a hard failure.

Try it:

```bash
curl -s 'https://three.ws/api/forged?limit=5' | python3 -m json.tool
```

The endpoint is also listed in the [API reference](./api-reference.md).

## Thumbnails

Cards show a rendered image instead of downloading a GLB each. The
`forge-thumbnail-backfill` cron (every 5 minutes,
[api/cron/forge-thumbnail-backfill.js](../api/cron/forge-thumbnail-backfill.js))
renders props without one through
[api/_lib/forged-thumbs.js](../api/_lib/forged-thumbs.js): it claims a few rows,
renders each GLB headlessly to a 512px WebP (4 to 14 KB, the same renderer and
backdrop as Forge creation thumbnails), stores it at
`forge/thumb/forged-<id>.webp`, and writes `thumb_url`. A failed render is
recorded in `thumb_error` and retried on a later tick, up to a cap of attempts.
`FORGED_THUMBNAIL_RENDER_BATCH` sets how many props one tick renders (default
2, max 8). Until a prop has its thumbnail the card falls back to the lazy 3D
viewer, so the gallery is complete at every point of the backfill.

## Moderation

An operator hides a prop from a workstation; there is no admin page or HTTP
endpoint for it:

```bash
npm run forged:moderate -- --prod-env                              # list hidden props
npm run forged:moderate -- --prod-env hide <prop-id> --reason "<why>"
npm run forged:moderate -- --prod-env unhide <prop-id>
```

A hidden prop leaves the feed, every category, search and sort, every count,
and every cached page at once: the hide bumps the feed's cache generation, so a
cached page cannot keep serving it. The row and its receipt are kept, so a hide
can be undone. Comments on models (`/m/:id`) are moderated separately: a
signed-in visitor can report a comment, three reports hide it from everyone but
its author, and an operator reviews the queue with
`npm run forge:comment-reports -- --prod-env`.

## Related

- [Autonomous x402 loop](./autonomous-x402.md): the engine that buys these
  assets, its spend caps, and where every call is logged.
- [x402 ring economy](./x402-ring-economy.md): the wider self-paid endpoint
  economy the seeder wallet participates in.
- [How the Forge works](./how-forge-works.md): the generation pipeline the
  agents are paying for.
- [x402 on three.ws](./x402.md): the payment protocol itself.

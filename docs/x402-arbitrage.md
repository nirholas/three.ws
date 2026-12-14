# x402 Arbitrage, Bazaar and Provider pages

three.ws merges the discovery catalogs of every configured x402 facilitator into
one market, then derives three views from it:

| Page | API | What it answers |
| --- | --- | --- |
| [/bazaar](https://three.ws/bazaar) | `GET /api/bazaar/list`, `GET /api/bazaar/search`, `GET /api/bazaar/context` | What paid HTTP endpoints and MCP tools exist, and what one listing looks like next to its peers |
| [/providers](https://three.ws/providers) | `GET /api/bazaar/providers[?host=]` | Who operates them: every listing a host exposes, its price band, networks and facilitators |
| [/arbitrage](https://three.ws/arbitrage) | `GET /api/bazaar/arbitrage` | Where the same capability is sold at different prices |

All of these routes are free, anonymous `GET` endpoints with wildcard CORS.
`list`, `search` and `context` are rate limited per IP. `arbitrage` and
`providers` take no parameters that affect what is fetched, so they always
read the same shared, memoized sweep.

## How a price gap is found

1. **Merge.** Each facilitator's `/discovery/resources` is paged (200 per page)
   and normalized. HTTP listings dedupe by resource URL, MCP tools by
   `(resource, toolName)`. The merged catalog is held in memory for 60 seconds
   (`BAZAAR_CATALOG_TTL_MS`), so concurrent page views share one sweep.
2. **Price.** A listing's price is its cheapest quote **in verified USDC**: an
   accepted asset whose contract address is in the client's USDC table, at
   6 decimals, with a whole-number atomic amount. A quote in any other asset is
   left out of the comparison, never converted. That includes native coins,
   other stablecoins, 18-decimal tokens and testnet USDC. Some listings put a
   decimal string where the atomic amount belongs ("0.015"). Reading those as
   USDC put "0 USDC" rows on the tape before 2026-12-14.
3. **Group.** Listings are keyed by capability
   (`api/_lib/x402/bazaar-capability.js`):
   - MCP tools by normalized tool name.
   - HTTP listings by their service name, or failing that by the last literal
     URL segment. Route placeholders (`:id`, `{mint}`, `<x>`, `[x]`) and a
     trailing hash suffix such as `-97ccc0` are stripped.

   `/api/bazaar/context` uses the same key, so its peer set always matches the
   arbitrage group.
4. **Qualify.** A group becomes an opportunity when its listings span at least
   `minProviders` hosts (default 2) and the USDC prices differ. At the default
   floor, a single host also qualifies when two facilitators quote the same
   resource at two prices (a venue spread).

## `GET /api/bazaar/arbitrage`

| Param | Default | Range | Meaning |
| --- | --- | --- | --- |
| `minSpreadPct` | 0 | 0 to 10000 | Drop groups whose `(max - min) / min` is below this percentage |
| `minProviders` | 2 | 2 to 10 | Distinct provider hosts a group must span |
| `limit` | 100 | 1 to 500 | Opportunities returned |

Opportunities are ordered by absolute spread (in atomic USDC), with spread % as the
tiebreak. Each one carries:

- `key`, `type` (`http` | `mcp`), `capability`, `serviceName`, `description`,
  `tags`
- `providerCount`, `facilitatorCount`, `listingCount`
- `minPriceAtomic`, `maxPriceAtomic`, `spreadAtomic`, `spreadPct` and their
  `*Label` forms
- `cheapest` and `mostExpensive`: `{ host, facilitator, resource, toolName, method, priceLabel }`
- `providers[]`, sorted cheapest first: `{ host, facilitator, resource, toolName, method, serviceName, type, priceAtomic, priceLabel, networks, iconUrl }`

`method` is the listing's HTTP verb (`GET`, `POST`, …) and `null` for MCP
tools. The page pays a `GET` listing in one click through the x402 modal. A
`POST`/`PUT`/`PATCH` listing needs a request body that only its schema
describes, so the page opens it in the catalog instead. MCP tools are handled
the same way.

The response also returns `sources` (per facilitator and type: `count`, `ok`)
and `errors`. A partial facilitator outage still answers 200, and the page
names the facilitators that dropped out. A total outage answers 502.

```bash
curl -s 'https://three.ws/api/bazaar/arbitrage?minSpreadPct=100&limit=5' \
  | jq '.opportunities[] | {capability, cheapest: .cheapest.priceLabel, spreadPct}'
```

## What a spread does and does not mean

A spread compares listed prices. It does not prove that two listings return the
same thing: quality, latency, payload and uptime differ between providers. Use
the provider page and the context panel on `/bazaar` to check a listing before
routing money to it.

## Limits on the public catalog routes

- Facilitators are always paged at 200, whatever response `limit` the caller asks for.
- `maxItems` is rounded up to a sweep size of 500, 1000, 3000 or 5000, so
  arbitrary values share one memoized sweep.
- `?facilitators=` (on `/api/bazaar/list` and `/api/bazaar/search`) accepts at
  most 5 URLs. Each URL is fetched through the SSRF guard, and the results are
  memoized apart from the platform catalog so they can never evict it.

## Code map

| File | Role |
| --- | --- |
| `api/_lib/x402/bazaar-client.js` | Facilitator paging, normalization, merge, memo |
| `api/_lib/x402/bazaar-capability.js` | Capability key and verified-USDC price, shared by every aggregate view |
| `api/bazaar/arbitrage.js` | Opportunity grouping and ranking |
| `api/bazaar/providers.js` | Per-host profiles |
| `api/bazaar/context.js` | "What's the context?" panel (LLM with a deterministic fallback) |
| `public/arbitrage.{html,js}`, `public/providers.{html,js}`, `public/bazaar.{html,js}` | Pages |
| `tests/api/bazaar-endpoints.test.js`, `tests/api/bazaar-arbitrage-pricing.test.js`, `tests/x402-arbitrage-*.test.js` | Contract and regression tests |

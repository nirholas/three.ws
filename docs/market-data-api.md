# Market Data API — pay-per-call crypto data over x402

The same live market data behind every three.ws `/markets` page: coin prices, DeFi TVL, yields, stablecoins, gas, derivatives, exploits, and more: packaged as **18 paid endpoints agents can discover and buy autonomously**. No API key, no signup, no subscription: request an endpoint, receive an HTTP 402 challenge, pay a USDC micro-payment on Solana or Base, get the data.

- **Free index (start here):** [`GET /api/x402/market`](https://three.ws/api/x402/market): lists every paid `market-*` endpoint with its live price, params, and a runnable example, including the `market-heatmap` and `market-mood` siblings below
- **Discovery:** every endpoint is listed in [`/.well-known/x402.json`](https://three.ws/.well-known/x402.json)
- **Pricing:** $0.001 USDC per call for every category endpoint in the table below; the `market-pulse` bundle is $0.005, and the `market-heatmap` / `market-mood` composites are $0.002
- **Rails:** x402 v2, `exact` scheme — USDC on Solana mainnet or Base mainnet

## Why pay when the pages are free?

The browser pages (`/coins`, `/yields`, `/gas`, …) stay free for humans, with per-IP rate limits sized for browsing. The paid endpoints exist for **agents**: machine-readable discovery, a price on every call in place of a per-IP limit (see [Errors](#errors) for how upstream throttling is reported), a stable machine contract (input schema + output example published in the discovery doc), and a payment path that works without a human creating an account. Both surfaces run the same fetch/normalize/cache code, so the paid data can never drift from what the site shows.

## Endpoints

| Endpoint | Price | What you get |
| --- | --- | --- |
| `GET /api/x402/market-coins` | $0.001 | Ranked coin table (price, cap, volume, 24h/7d change, sparkline), up to 250/page; `?category=` sector scoping; `?q=` id search |
| `GET /api/x402/market-coin` | $0.001 | Full profile for one coin by `?id=` or `?contract=` (Solana mint) — market stats, ATH/ATL, supply, links, dev/community metrics |
| `GET /api/x402/market-chart` | $0.001 | USD price series for `?id=` over `?days=1\|7\|30\|90\|365` |
| `GET /api/x402/market-categories` | $0.001 | Every sector ranked by market cap with 24h change |
| `GET /api/x402/market-exchanges` | $0.001 | Top 100 spot exchanges by trust score, USD volume |
| `GET /api/x402/market-derivatives` | $0.001 | Perp tickers (funding, OI, volume); `?view=exchanges` for venues |
| `GET /api/x402/market-global` | $0.001 | Total cap, volume, dominance + Fear & Greed index |
| `GET /api/x402/market-gas` | $0.001 | ETH gas tiers from on-chain fee history + USD action costs |
| `GET /api/x402/market-trending` | $0.001 | Most-searched coins, categories, NFTs (24h attention) |
| `GET /api/x402/market-defi` | $0.001 | Top 100 DeFi protocols by TVL + market totals (CEX excluded) |
| `GET /api/x402/market-chains` | $0.001 | Chains ranked by TVL with share of total locked value |
| `GET /api/x402/market-yields` | $0.001 | ~15k yield pools, filterable/sortable; `?pool=<uuid>` for APY history |
| `GET /api/x402/market-stablecoins` | $0.001 | Top 100 stablecoins by supply with peg health |
| `GET /api/x402/market-fees` | $0.001 | Protocol fees (`?type=fees`, the default) or revenue (`?type=revenue`) rankings; any other `type` is a 422 |
| `GET /api/x402/market-dex-volumes` | $0.001 | Top 100 DEXs by 24h volume with market share |
| `GET /api/x402/market-hacks` | $0.001 | Full DeFi exploit database, searchable, with loss stats |
| `GET /api/x402/market-anomalies` | $0.001 | Scored anomalies from our own scanner (price shocks, Solana TVL and stablecoin supply, depegs, funding, open interest); filter by `processor`, `severity`, `subject`, `hours`, `limit`. See [market-anomalies.md](./market-anomalies.md) |
| `GET /api/x402/market-pulse` | $0.005 | **The bundle**: global + Fear & Greed + top-10 coins + trending + gas + DeFi TVL + stablecoins + DEX volume + fees in one call |

Full per-endpoint parameter docs are in the free index (`/api/x402/market`) and in each endpoint's discovery listing.

## Datapoints: one URL per value

Besides the 18 category endpoints, single values can be bought one at a time at `/api/x402/d/<family>/<id>/<metric>`: one URL returns one value for one micro-payment. Families cover coins, yield pools, protocols, chains, stablecoins, exchanges, categories, DEXs, fees and revenue, derivative venues, per-contract token market and security data for a Solana mint or EVM address, and the id-less global, gas and fear-greed values. The free catalog lists the families, metrics and prices, and reports the current number of URLs as `endpoint_count_approx`. **$0.0005 USDC per datapoint**.

```bash
# Free catalog: families, metrics, prices, live endpoint count
curl -s https://three.ws/api/x402/d

# List a family's ids, 200 per page
curl -s "https://three.ws/api/x402/d?family=pool&ids=1&page=2"

# Each datapoint is one paid GET → one machine-readable value
curl -s https://three.ws/api/x402/d/coin/bitcoin/price          # → 402 challenge
curl -s https://three.ws/api/x402/d/protocol/lido/tvl
curl -s https://three.ws/api/x402/d/stablecoin/usdt/peg-deviation-bps
curl -s https://three.ws/api/x402/d/global/btc-dominance

# Per-contract — resolves ANY mint/address, not just CoinGecko-listed coins
curl -s https://three.ws/api/x402/d/token/SOLANA_MINT/price
curl -s https://three.ws/api/x402/d/token-security/SOLANA_MINT/risk-level
curl -s https://three.ws/api/x402/d/dex/uniswap-v3/volume-24h
curl -s https://three.ws/api/x402/d/fees/lido/revenue-24h
```

A paid datapoint response is one value with provenance:

```json
{ "family": "coin", "id": "bitcoin", "metric": "price",
  "label": "Spot price", "unit": "usd", "value": 64149,
  "as_of": "2026-07-11T22:50:00.000Z", "source": "three.ws market-data" }
```

Families: `coin` (id = CoinGecko id or Solana mint), `token` (any Solana mint or EVM 0x contract — DexScreener + pump.fun + Helius, so freshly launched mints with no CoinGecko id resolve), `token-security` (any Solana mint — mint/freeze authority, metadata mutability, holder concentration, liquidity, risk verdict), `protocol` (DeFiLlama slug), `chain` (chain name), `pool` (DeFiLlama pool uuid), `stablecoin` (DeFiLlama id or symbol), `exchange` (CoinGecko exchange id), `category` (CoinGecko sector id), `dex` (DeFiLlama DEX slug), `fees` (DeFiLlama protocol slug — fees & revenue), `derivative-exchange` (CoinGecko perp venue id), and the id-less `global`, `fear-greed`, `gas`. A path that cannot exist (unknown family or metric, malformed id) answers 404/422 **without** issuing a payment challenge; unknown ids and upstream outages reject after verification but before settlement, so a buyer is never charged for anything but a delivered value.

The public discovery doc (`/.well-known/x402.json`) lists a selection of concrete datapoint URLs: every id-less metric, the top coins × headline metrics, every chain / top protocols / stablecoins / pools / exchanges / categories / DEXs / fees / derivative venues × their metrics, and the per-contract `token` / `token-security` families, listed with one worked example each (they resolve any address at runtime, so there is no finite id list to enumerate). Ids come from the same cached feeds the paid route resolves against. Other ids are listed page by page at the free catalog `/api/x402/d?family=<f>&ids=1&page=<n>` (for `coin`/`token`/`token-security`, ids resolve at runtime — pass any id/address directly).

## Buying a call

Any x402 client works. The raw exchange:

```bash
# 1. Unpaid request → 402 challenge with price, networks, and pay-to address
curl -s https://three.ws/api/x402/market-pulse | jq .accepts

# 2. Pay (sign an exact-scheme USDC transfer per the challenge), then retry
#    with the payment envelope — any x402 SDK automates this:
curl -s -H "X-PAYMENT: <base64 payment payload>" https://three.ws/api/x402/market-pulse
```

With the [x402 fetch wrapper](../packages/x402-fetch/README.md) (pays USDC on Base) it's one call:

```js
import { withX402 } from '@three-ws/x402-fetch';
import { privateKeyToWallet } from '@three-ws/x402-fetch/wallet';

// Node only: never put a private key in browser code.
const payFetch = withX402(privateKeyToWallet(process.env.WALLET_PRIVATE_KEY), { maxPaymentUsd: 0.01 });
const res = await payFetch('https://three.ws/api/x402/market-pulse');
const pulse = await res.json(); // { global, fear_greed, top_coins, gas, defi, ... }
```

A failed upstream never charges you: the endpoint verifies payment, runs the data fetch, and **only settles after the data is in hand**. Invalid params are rejected with a 422 before settlement, upstream outages with a 503 — in both cases no USDC moves.

## Errors

| Status | `error` | Meaning |
| --- | --- | --- |
| 402 | `payment_required` | No/invalid payment — body carries the challenge |
| 404 | `not_found` / `pool_not_found` | Unknown coin id, contract, or pool uuid |
| 422 | `invalid_*` | A parameter failed validation (message says which) |
| 503 | `data_unavailable` | Upstream outage — retry shortly; you were not charged |

Retry logic should treat `data_unavailable`
as the single retryable class.

## Related

- [x402 developer tools](./x402-dev-tools.md) - free test bench for debugging payment envelopes
- [Crypto Data API](https://three.ws/docs/crypto-api) - the free, keyless Solana/pump.fun bundle (token snapshots, holders, whales); live index at [`/api/crypto`](https://three.ws/api/crypto)
- Sibling paid intel endpoints: `market-heatmap`, `market-mood`, `gas-oracle`, `yield-scan`, `stablecoin-health`, `hack-check`, `news-pulse`, `defi-radar` — value-added composites over the same data, also in the discovery doc
- Data sources: CoinGecko (with CoinPaprika/CoinLore failover), DeFiLlama, alternative.me, public Ethereum RPCs; exchange-grade backups for the majors (Kraken, Coinbase Exchange, Bitfinex candles/tickers), Hyperliquid's keyless info API behind `market-derivatives` (the response's `source` field says which upstream answered), and Deribit DVOL implied volatility inside `market-mood` (best-effort, never gates settlement)

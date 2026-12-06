# Sperax x402 facilitator on Cloudflare Workers

A Cloudflare Workers port of the `sperax-x402-facilitator` Cloud Run service (GCP project `aerial-vehicle-466722-p5`, `us-central1`). It verifies and settles x402 v2 `exact` payments:

| Network | Asset | How the buyer authorizes |
|---|---|---|
| Arbitrum One `eip155:42161` | USDs `0xD74f…5748` | Permit2, with sponsored gas for the buyer's one-time `approve` (USDs `permit()` sets no allowance) |
| Arbitrum One `eip155:42161` | USDC `0xaf88…5831` | EIP-3009 `transferWithAuthorization` |
| Base `eip155:8453` | USDC `0x8335…2913` | EIP-3009 `transferWithAuthorization` |

Base Sepolia and Arbitrum Sepolia are also supported, for local testing only. Production enables neither.

## Where the code comes from

The Cloud Run image was built from [`github.com/Sperax/USDs-x402-facilitator`](https://github.com/Sperax/USDs-x402-facilitator) (Apache-2.0, commit `6860ac9` of 2026-11-21). Its `deploy/cloud-run.sh` names this project, region, service and Artifact Registry image, and its `docs/OPERATIONS.md` documents the live service. `src/` here is that code with the changes listed below. `tests/unit/` is the upstream unit suite (minus the mainnet-fork tests) plus `workers-port.test.ts` for the port's changes. `LICENSE` is the upstream license.

Two similarly named repositories are older designs without Permit2 and are **not** the deployed service: `Sperax/x402-facilitator` and `nirholas/x402-facilitator`.

## HTTP API (unchanged)

Existing callers only change the base URL.

| Method | Path | |
|---|---|---|
| POST | `/verify` | `{ x402Version, paymentPayload, paymentRequirements }` → `{ isValid, invalidReason?, payer? }` |
| POST | `/settle` | Same body → `{ success, transaction, network, errorReason?, payer? }` |
| GET | `/supported` | Schemes, networks, extensions and signer |
| GET | `/assets` | Payment assets and the `extra` block a seller must publish |
| GET | `/health` | Liveness |
| GET | `/ready` | Per-network RPC and signer gas balance. 503 when degraded |
| GET | `/stats` | USDs payments settled through the x402 Permit2 proxy on Arbitrum One |
| GET | `/demo`, `/demo/usds-snapshot` | Demo page and a real paid route ($0.001, pays `DEMO_PAY_TO`) |
| GET | `/openapi.json` | Discovery document for x402scan |
| GET | `/` | Service info |

`/verify` and `/settle` keep the 64 KiB body limit and the per-client rate limit (120 requests a minute by default).

## Design

```
caller ──HTTPS──> Worker (stateless) ──> Durable Object "signer" (one instance worldwide)
                   sets X-Forwarded-For      Hono app + x402 facilitator + viem signer
                   from CF-Connecting-IP     nonce manager, approval locks, rate limiter
                                             SQLite: /stats index progress
                                                │
                                                └──> Arbitrum / Base RPC (keyed, from secrets)
```

**Edge headers.** Cloudflare sets none of the `X-Forwarded-*` headers, so any a caller sends are its own claims. The Worker (`fromCloudflareEdge` in `src/forwarded.ts`) replaces `X-Forwarded-For` with `CF-Connecting-IP` for the rate limiter, drops `X-Forwarded-Host`, and sets `X-Forwarded-Proto` from the URL it served. Without that, a caller could put any host into the `servers` URL of `/openapi.json`, which is served `Cache-Control: public`. Setting `PUBLIC_URL` pins that base URL outright.

**Why a Durable Object.** The upstream service has to run as exactly one instance, which is why Cloud Run ran it with `--max-instances 1`:
- viem's nonce manager hands out the signer's transaction nonces from memory. Two instances signing at once would reuse a nonce, and one settlement would fail or replace the other.
- The per-payer lock that serializes sponsored Permit2 approvals only works inside one process.

Plain Workers run many isolates in parallel, so all requests are forwarded to one Durable Object (`idFromName("signer")`), which Cloudflare runs as a single live instance. Requests interleave on I/O exactly as they did in the Node process. After a restart, viem re-reads the pending nonce from the RPC, the same as a Cloud Run restart.

**Signing.** viem signs in software with `FACILITATOR_PRIVATE_KEY`, held in the Durable Object's memory, as it was on Cloud Run. There is no database of payments. Replay protection is on chain: EIP-3009 authorization nonces and Permit2 nonces are single-use in the contracts, and `simulateInSettle` catches a spent nonce before gas is paid.

**Time limits.** A settle spends almost all of its time waiting for confirmations (up to `CONFIRMATION_TIMEOUT_MS`, 60 s). That is wall time, not CPU time. Workers have no wall-clock limit while the caller stays connected. CPU per request is a few milliseconds of signature work. The `limits.cpu_ms` of 30 s is headroom, and the Workers Paid plan is required: the free plan's 10 ms cannot load viem.

**Placement.** `DO_LOCATION_HINT=enam` creates the object in eastern North America, near the RPC providers and the old `us-central1` service. The hint only applies when the object is first created.

### Changes from upstream

| File | Change |
|---|---|
| `src/worker.ts` | New. Worker entry, the `Facilitator` Durable Object and the SQLite store for `/stats` |
| `src/config.ts` | Reads Worker bindings instead of `process.env`. Drops `PORT`/`HOST`. Adds the Sepolia networks and the `TESTNET_ONLY` latch |
| `src/assets.ts` | Adds test USDC on Base Sepolia and Arbitrum Sepolia (EIP-712 domains read from the contracts) |
| `src/facilitator.ts` | Adds the Sepolia chains to the chain map |
| `src/logger.ts` | Writes JSON lines with `console` (Workers Logs indexes the fields) instead of `process.stdout` |
| `src/stats.ts`, `src/app.ts` | The `/stats` index can take a `SettlementStore`, so a restart resumes the scan instead of rereading about 20M blocks |
| `src/index.ts` | Removed (the Node `serve()` entry) |

The verify and settle logic (`@x402/core`, `@x402/evm`, `@x402/extensions`), the Permit2 sponsoring code, the guards and the redaction of RPC URLs are unchanged. Dependency versions are pinned exactly, and some sit ahead of upstream's lockfile to clear security advisories: the `@x402/*` packages at 2.33.0, `zod` 4.6.7 (which `@x402/*` 2.33 requires), `hono` 4.13.23, `vitest` 4.1.12, and a `ws` override to `^8.23.1` because viem and miniflare pin an older 8.x exactly.

Under zod 4, `.default()` returns its value without parsing it, so the RPC URL defaults in `src/config.ts` use `.prefault()`, which still runs the comma-split transform on the default string.

## Configuration

### Secrets (Workers Secrets, never in `wrangler.jsonc`)

| Name | Holds | Cloud Run source |
|---|---|---|
| `FACILITATOR_PRIVATE_KEY` | Signer key (0x + 64 hex). Pays settlement gas and sponsored approvals on both chains | Secret Manager `sperax-x402-facilitator-key-20261121` |
| `ARBITRUM_RPC_URL` | Keyed Arbitrum One RPC URL(s), comma-separated for failover | `sperax-facilitator-arbitrum-rpc-url` |
| `BASE_RPC_URL` | Keyed Base RPC URL(s) | `sperax-facilitator-base-rpc-url` |

### Plain settings (`vars` in `wrangler.jsonc`)

Production matches upstream's `deploy/cloud-run.sh`: `ENABLE_ARBITRUM=true`, `ENABLE_BASE=true`, `LOG_LEVEL=info`, `CONFIRMATION_TIMEOUT_MS=60000`, `DEMO_PAY_TO=0x40252CFDF8B20Ed757D61ff157719F33Ec332402`, `TRUSTED_PROXY_HOPS=1`, `DO_LOCATION_HINT=enam`.

Optional, with upstream defaults: `MIN_GAS_BALANCE_WEI` (2e14), `MAX_SPONSORED_GAS_WEI` (1e14), `RATE_LIMIT_MAX` (120), `RATE_LIMIT_WINDOW_MS` (60000), `CORS_ORIGINS` (`*`), `PUBLIC_URL`, `CONTACT_EMAIL`, `DEMO_PRICE` (0.001), `STATS_FROM_BLOCK` (506000000), `STATS_RPC_URL` (public Arbitrum RPC).

Testnet only: `ENABLE_BASE_SEPOLIA`, `ENABLE_ARBITRUM_SEPOLIA`, `BASE_SEPOLIA_RPC_URL`, `ARBITRUM_SEPOLIA_RPC_URL`, and `TESTNET_ONLY`, which makes the service refuse to start if any mainnet network is enabled.

## Local testing (testnet only)

```bash
cd cloudflare/x402-facilitator
npm ci
npm test                      # 69 unit tests: upstream suite + port tests
npm run typecheck

# Throwaway testnet keys, written to ~/.x402-testnet-keys (mode 600). Prints addresses only.
node scripts/testnet-keys.ts
# Fund the printed addresses: signer with ~0.001 Base Sepolia ETH, buyer with a little
# Base Sepolia USDC (https://faucet.circle.com). The buyer needs no ETH.

npx wrangler dev --env testnet --env-file ~/.x402-testnet-keys/facilitator.env

# In another shell:
node scripts/testnet-e2e.ts --method eip3009            # verify only
node scripts/testnet-e2e.ts --method eip3009 --settle   # USDC via EIP-3009
node scripts/testnet-e2e.ts --method permit2 --settle   # Permit2 + sponsored approve (the USDs path)
```

The `testnet` environment turns mainnet off and sets `TESTNET_ONLY`. `testnet-e2e.ts` accepts only Sepolia chain ids, refuses a non-local facilitator unless `ALLOW_REMOTE_FACILITATOR=1`, and refuses a facilitator that reports a mainnet network. With `--settle` it checks on chain that exactly the requested amount moved from buyer to payee.

The `permit2` method prices test USDC the way USDs is priced on mainnet: Permit2 transfer method, no EIP-712 name or version (so the buyer does not sign an EIP-2612 permit), and the `erc20ApprovalGasSponsoring` extension. A buyer with no ETH and no Permit2 allowance then signs an `approve` that the facilitator funds, broadcasts and confirms before settling, through the same code that serves USDs.

## Cost

| | Monthly |
|---|---|
| Workers Paid plan (account minimum; $0 extra if the account already pays it) | $5 |
| Requests: 10M included; each call is 1 Worker + 1 Durable Object request | $0 at expected volume |
| Durable Object duration: 400,000 GB-s included; about 1.25 GB-s per settle (10 s wall time × 128 MB) covers roughly 300,000 settles | $0 at expected volume |
| SQLite storage for `/stats`: a few KB | $0 |
| Gas and keyed RPC | Unchanged |

For comparison, Cloud Run as upstream deploys it (`min-instances 1`, 1 vCPU, 512 MiB, always on) is about $45-55 a month. The reserved static IP `sperax-x402-ip` costs about $7 a month while unattached. The service uses a domain mapping, not that IP.

## Deploy (needs owner approval)

The Worker goes in the three.ws Cloudflare account, not Sperax's. Its URL is `https://sperax-x402-facilitator.<account-subdomain>.workers.dev`, or a custom domain on a zone in the same account.

```bash
cd cloudflare/x402-facilitator
npm ci
export CLOUDFLARE_ACCOUNT_ID=<account id>
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN   # token with Workers Scripts: Edit

npx wrangler deploy --env="" --dry-run     # review bindings
npx wrangler deploy --env=""               # creates the Worker and the Durable Object class

# Secrets: piped, never printed or written to disk. Run from a shell logged in to GCP.
P=aerial-vehicle-466722-p5
gcloud secrets versions access latest --secret <signer secret> --project $P | npx wrangler secret put FACILITATOR_PRIVATE_KEY --env=""
gcloud secrets versions access latest --secret sperax-facilitator-arbitrum-rpc-url --project $P | npx wrangler secret put ARBITRUM_RPC_URL --env=""
gcloud secrets versions access latest --secret sperax-facilitator-base-rpc-url --project $P | npx wrangler secret put BASE_RPC_URL --env=""

URL=https://sperax-x402-facilitator.<account-subdomain>.workers.dev
curl -fsS $URL/supported && curl -fsS $URL/ready
```

Until the secrets are in, the Worker answers 503 `facilitator_misconfigured`, and the reason is in the Worker logs.

**One signer, one live service.** Two services signing with the same key will collide on nonces. Choose one:
- **Fresh key (recommended).** Follow upstream's rotation steps in `docs/OPERATIONS.md`: generate the key offline into a new dated secret, fund it with ETH on Arbitrum One and Base, and use that secret above. Then Cloud Run and the Worker never share a key.
- **Reuse `sperax-x402-facilitator-key-20261121`.** Only if Cloud Run stays at zero instances and nothing scales it up.

Rollback: callers point back at the Cloud Run URL. Nothing in GCP is changed by this deploy.

## Cutover and callers

Nothing in three.ws calls this service in code. Only translated UI strings mention `x402.sperax.io`. The callers are external, and they need the new URL because the Worker is not in the Cloudflare account that holds `sperax.io`:

- SperaxOS clients and sellers configured with `https://x402.sperax.io` as their facilitator.
- The x402scan listing: re-register with upstream's `pnpm register:x402scan <new URL>`. It reads `/openapi.json`, which builds its URLs from the request.
- The `modelcontextprotocol.name` listing (`sperax-facilitator/metadata.json`, `facilitatorUrl`).
- Sperax docs that publish the URL.

To keep `x402.sperax.io` with no caller changes, the Worker would have to be deployed in the Sperax Cloudflare account that holds the zone, using a custom domain.

## Operations

- **Logs:** Workers Logs (`observability.enabled`), the same JSON events as before: `verify`, `settle`, `sponsored approve gas`, `payment rejected before chain interaction`. Live tail with `npx wrangler tail --env=""`. The three.ws GCP log triage (`scripts/gcp-triage.mjs`) no longer sees them.
- **Health:** `/ready` behaves as on Cloud Run. Upstream's Cloud Monitoring uptime check targets `https://x402.sperax.io/ready` and needs repointing after cutover.
- **Gas:** `/ready` returns 503 when the signer holds less than `MIN_GAS_BALANCE_WEI` on any enabled network.

# x402 v2 `batch-settlement` on Solana

`exact` puts every paid call on chain, so a 20-call session costs 20 transactions and 20 network fees. With `batch-settlement` the buyer opens a payment channel once and pays each later call with an off-chain voucher. A voucher is the buyer's ed25519 signature over the channel id and the new **cumulative** amount. The newest voucher is worth the whole session, so the seller claims it once. A session of any length then costs three transactions: a deposit, a claim and a payout.

All signing and channel accounting comes from the official `@x402/svm` (>= 2.32) `batch-settlement/{client,server,facilitator}` schemes. Nothing in this repo hand-rolls a voucher, a claim or a payout. The facilitator runs in-process, like the [`upto`](x402-upto.md) one. The sponsor key that backs the `exact` self-facilitator (`X402_FEE_PAYER_SECRET_BASE58`) co-signs opens and claims and is each channel's receiver authorizer.

Solana only. There is no EVM leg yet, for a measured reason: `@x402/evm` 2.34 ships `batch-settlement/{client,server,facilitator}` and the public x402.org facilitator lists `batch-settlement` on Base Sepolia (`eip155:84532`), but the channel store, the redeem cron and the receiver-authorizer key here are built for the Solana payment-channels program. A Base leg needs its own Postgres channel store for the EVM scheme, its own receiver-authorizer key and its own redeem pass. Paying each sub-cent call with `exact` on Base instead would put every call on chain, which is the cost this scheme exists to remove.

## How a session flows

1. **402.** The challenge lists the route's usual `exact` accepts plus one extra accept: `{ scheme: "batch-settlement", amount: <per-call price>, extra: { feePayer, receiverAuthorizer, withdrawDelay, minDeposit, maxClaimChannels, maxSettleChannels, tokenProgram, ... } }`.
2. **Deposit (first call).** The buyer signs a channel-open transaction that deposits enough for many calls, plus the first voucher. The facilitator broadcasts the open before the handler runs, so the seller never does work it cannot collect.
3. **Voucher (every later call).** The payload carries only a voucher for `previous cumulative + price`. The voucher is checked against the channel row in Postgres (signature, payer, cumulative, deposit headroom), and nothing touches the chain. A voucher signed against a stale cumulative gets a corrective 402 that carries the channel's current state, and the official client re-signs.
4. **Commit before the response ships.** The server scheme reserves the charge for the request, commits it once the handler succeeds, and releases it if the handler throws. A handler that throws charges nothing, and the buyer's next voucher still pays.
5. **Redeem (cron).** Every 5 minutes `/api/cron/x402-batch-redeem` claims the newest voucher of every open channel and pays the claimed amount out to the route's payee.
6. **Refund (buyer's choice).** The buyer can close cooperatively at any time. The seller keeps what the vouchers cover and the rest of the deposit goes back to the buyer. A refund request answers itself: the handler does not run.

Receipts, `onSettled`, the spend ledgers and the signed offer-receipt record the per-call price of each voucher, the same as an `exact` call.

## Seller

```js
export default paidEndpoint({
  route: '/api/x402/example',
  priceAtomics: '1000',
  networks: ['solana', 'base'],
  batch: true,
  handler: async ({ req }) => { /* ... */ },
});
```

`batch: true` is additive: the `exact` accepts stay, so existing clients keep working unchanged. A route advertises the scheme only when all of these hold:

| Env | Purpose |
| --- | --- |
| `X402_BATCH_ENABLED=true` | The opt-in. Unset, no route advertises the scheme and every 402 challenge is byte-identical to before (asserted in `tests/x402-batch-settlement.test.js`). |
| `X402_FEE_PAYER_SECRET_BASE58` | The sponsor key: fee payer, co-signer and receiver authorizer. It must match `X402_FEE_PAYER_SOLANA`. |
| `X402_PAY_TO_SOLANA` (or the route's `payTo.solana`) | Where payouts land. |
| `X402_BATCH_ASSET_MINT` (default `X402_ASSET_MINT_SOLANA`) | The mint channels are priced in. |
| `X402_BATCH_NETWORK` (default Solana mainnet CAIP-2) | The cluster channels live on. |
| `X402_BATCH_RPC_URL` (default the RPC of `X402_BATCH_NETWORK`) | Where the facilitator and the redeem pass read and broadcast. A devnet network uses `SOLANA_RPC_URL_DEVNET`, never the mainnet RPC. |
| `X402_BATCH_WITHDRAW_DELAY_SECONDS` (default 86,400) | The forced-close grace period new channels open with. Clamped to 1,800 to 2,592,000 seconds. |

`batch` cannot be combined with `streaming`, because the body would ship before the voucher is committed. The definition throws. The route must sell on `solana`.

## Durable state

The package ships in-memory stores only. Cloud Run runs several replicas with no session affinity and restarts them at will, and a voucher is worth nothing until it is claimed, so every store is a Postgres table (migration `api/_lib/migrations/20261208120000_x402_batch_settlement.sql`, classes in `api/_lib/x402/batch-store.js`):

| Table | Holds | Store |
| --- | --- | --- |
| `x402_batch_channels` | One row per channel: payer, receiver, mint, deposit, charged and signed cumulative, settled and payout watermarks, newest voucher signature, status, close and forced-close times, plus the complete channel state as JSON. | `PgBatchChannelStore` |
| `x402_batch_operations` | Per-request idempotency records. A request id is consumed for good once it is reserved. | `PgBatchOperationStore` |
| `x402_batch_pending_settlements` | The facilitator's broadcast dedup records. An open, claim or payout in flight on one replica is never rebroadcast by another. | `PgBatchPendingSettlementStore` |
| `x402_batch_facilitator_channels` | The facilitator's per-channel bindings and activity clock. | `PgPaymentChannelStorage` |
| `x402_batch_channel_locks` | Short per-channel leases, and the per-network `redeem-pass:<network>` lease. A crashed holder's lease expires on its own. | (internal) |

Every channel write is a compare-and-set on `version`. The charged and signed cumulative, `settled` and the payout watermark never move down: a stale or replayed write is refused (`BatchWatermarkError`), not applied. A restart between the last voucher and the redeem pass loses nothing, because a new process reads the same rows and the claim still pays.

## Redemption cron

`api/cron/x402-batch-redeem.js` runs `runBatchRedeemPass()` from `api/_lib/x402/batch-redeem.js` every 5 minutes. The cron is `{ "path": "/api/cron/x402-batch-redeem", "schedule": "*/5 * * * *" }` in `vercel.json`, and the scheduler tick fires it. It is authenticated like every other cron (`requireCron`). One pass:

1. Lists the distinct (receiver, mint) terms of live channels. A claim and a payout are bound on chain to one payee and one mint, so each set of terms gets its own official `BatchChannelManager` over a store scoped to those terms.
2. Takes the per-network lease (TTL of two intervals). If another replica holds it, the pass returns `skipped: "pass_in_progress"`.
3. Runs `manager.redeem()` for each set of terms: one claim transaction per batch of open channels, a seal for each channel the buyer has asked to close, then one payout transaction per batch of claimed channels.
4. Alerts on the ops channel (`sendOpsAlert`) when a channel is within one interval of its forced close and still holds unclaimed voucher value, and on every claim, seal or payout error.

The pass is idempotent per channel. It claims only `signed > settled` and pays out only `settled > payout watermark`, so a second pass right after the first does nothing. It runs whether or not `X402_BATCH_ENABLED` is still set, because turning the offer off must not strand vouchers buyers already signed. Before the migration is applied (and with the offer off), it answers `skipped: "not_migrated"`.

**Interval and grace.** The interval is `BATCH_REDEEM_INTERVAL_SECONDS = 300`. Every grace period this deployment opens channels with spans at least `BATCH_MIN_REDEEM_PASSES = 6` passes, so the floor is 1,800 s. The default 86,400 s grace is 288 passes. A pass or two lost to an RPC outage still leaves many more before any voucher value goes back to a buyer who forced a close. If you change the schedule, change the constant: a test pins the two together.

The response is a JSON summary: `terms`, `claimed`, `distributed`, `sealed`, `transactions.{claim,payout,seal}` (signatures), `nearForcedClose`, `errors`.

## Devnet proof

`scripts/x402-batch-devnet-proof.mjs` runs the shipped code against the payment-channels program on devnet. A local HTTP server serves one `paidEndpoint` route with `batch: true`, and every store is the Postgres one on a throwaway database with the production schema (`scripts/lib/isolated-db.mjs`). The script creates fresh keys and a throwaway 6-decimal mint, makes 20 paid calls through `@x402/fetch` and the official batch client, runs the cron's own redeem pass, then prints every signature with an explorer link and the on-chain vs off-chain counts. It exits 0 only when all 20 calls returned 200, the channel used exactly 3 confirmed transactions (open, claim, payout), and the receiver holds 20 x the price.

```bash
node scripts/x402-batch-devnet-proof.mjs --check                                  # cluster, program, schema, offer; signs nothing
node scripts/x402-batch-devnet-proof.mjs --funder ~/.config/solana/devnet.json   # the full run, about 0.02 devnet SOL
```

It refuses any cluster that is not devnet (exit 2): first by URL, then by genesis hash, before it creates a key. The public devnet faucet is often rate-limited, so `--funder` pays from a devnet keypair you funded once at https://faucet.solana.com. Leftover SOL is returned to the funder at the end.

## Pay per reply (embedded agents)

An agent embedded on any site with `<agent-3d agent-id="..." pay="reply">` can sell each reply to the visitor. The visitor pays from their own Solana wallet (Phantom, Backpack, Solflare or any injected wallet) in USDC, over this scheme: one deposit opens a channel, every reply after that is one off-chain voucher the wallet signs, and the visitor closes the channel to get the unused part back. The reply price goes to the platform treasury (`X402_PAY_TO_SOLANA`). It does not change who pays for the model: the agent's brain is billed exactly as in [AI charges](ai-charges.md).

**Turn it on (agent owner).** `PUT /api/agents/:id/reply-settings` with `{ "enabled": true, "price_usd": 0.002 }`. The price is floored at `EMBED_REPLY_FLOOR_USD` (default `0.001`) and capped at `0.25`. Only agents whose brain three.ws hosts can sell replies: a `key-proxy` brain answers `409 brain_not_hosted`. The agent's [embed policy](embedding.md#embed-policy) still applies, so a site that is not on the allowlist gets `403 embed_denied_origin` before any payment is asked for.

```bash
curl -X PUT https://three.ws/api/agents/$AGENT/reply-settings \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"enabled":true,"price_usd":0.002}'
```

**Routes.**

| Route | What it does |
|---|---|
| `POST /api/agents/:id/reply` | The paid reply. Body is Anthropic Messages shape (`messages`, optional `system`, `tools`, `max_tokens` up to 1024). Unpaid, it answers the 402 with a Solana `batch-settlement` accept and a Solana `exact` accept. Paid, it answers whole as JSON (no stream) with a `payment` block: `price_usd`, `network`, `scheme`, `payer`, `channel` (`id`, `deposit_usd`, `charged_usd`) and `session` (`replies`, `paid_usd` for this payer and agent). A brain failure charges nothing. `404 pay_per_reply_off` when the owner has not turned it on. |
| `GET /api/agents/:id/reply-session` | Resume on another device. Without a `SIGN-IN-WITH-X` header it answers `401 siwx_required` with the challenge. With a valid single-use proof from a Solana wallet it returns that wallet's open channel (id, config, deposit, charged amount and the wallet's own last voucher as proof) and its reply totals. Signing in never makes a reply free: it only lets the wallet keep paying into the channel it already opened. |
| `GET/PUT/POST/DELETE /api/agents/:id/reply-settings` | Owner only. Read or set the price, register a site that earns a share (`POST { host, share_bps, payout_kind, payout_target }`), remove one (`DELETE ?host=`). The answer lists each site with what it has accrued and whether payouts are on. |

**What the embed does.** With `pay="reply"` the element asks the reply route for its price before the first message and shows it above the composer. Without a wallet it says which wallets work. With one, the first reply asks the wallet to sign the deposit (100 replies' worth) and later replies ask only for a message signature, with no network fee. The panel keeps a running total and what is left in the channel, offers **Resume an earlier session** (SIWX) and **Close and refund the rest**. The wallet is held to the shown price: the client's spend cap is the price per reply and the deposit cap is that price times 100. Agents that do not sell replies ignore the attribute.

**Sites that earn a share.** The owner registers a host with a share in basis points (capped by `EMBED_REPLY_SITE_SHARE_MAX_BPS`, default `3000`) and a payout target: a Coinbase user id, a Base address or a Solana address. Each paid reply is booked in `embed_reply_charges` with the host its `Origin` named and that site's share at the time. Once a day `/api/cron/embed-reply-payouts` pays each site whose unpaid share reaches `EMBED_PAYOUT_MIN_USD` (default `1`) through a Coinbase Disbursement, with a stable idempotency key per payout, then reconciles submitted payouts until Coinbase reports them settled. A failed disbursement releases its charges for the next pass and alerts ops. Payouts need the owner's Coinbase Business account: without `EMBED_PAYOUTS_ENABLED=true`, a `COINBASE_DISBURSEMENT_SOURCE_ACCOUNT_ID` (`account_...`) and `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET`, the cron answers `503 disbursements_not_configured` and charges keep accruing. The cron is in `vercel.json` but production has no scheduler tick yet, so it does not fire until one is added.

**Proof on a real cluster.** `scripts/embed-reply-channel-proof.mjs` runs the shipped reply route, the production facilitator and every store on a throwaway database against the payment-channels program on a local validator cloned from devnet (Agave 4.4 or newer; the header has the exact command). Fresh keys and a throwaway mint every run. It exits 0 only when five replies answered 200 with one on-chain open, the full deposit was escrowed, the close refunded deposit minus five prices, and the ledger holds five rows with the site's share. Last run (2026-12-20, Agave 4.4.2): deposit 40000, charged 10000, refund 30000, two transactions in total.

```bash
node scripts/embed-reply-channel-proof.mjs --rpc http://127.0.0.1:18899
```

## Limits

- **The sponsor key is a hot key.** It co-signs every open and claim and pays the claim, seal and payout fees. Keep it out of every `X402_PAY_TO_*` wallet and keep SOL on it. A dry sponsor wallet is exactly the case the near-forced-close alert exists for.
- **The deposit caps a session.** A buyer whose vouchers reach the deposit gets a 402 until they top up. The official client's `depositAmount` decides how many calls one deposit buys.
- **One requirement per route.** The batch accept is priced at the route's flat `priceAtomics`. Metered pricing per call is what [`upto`](x402-upto.md) is for.
- **Revenue lag.** Payouts land up to one interval after the voucher. Until then the money is a voucher in `x402_batch_channels` (`batchLedgerTotals(network)` reports signed vs settled).

## Tests

- `tests/x402-batch-store.test.js`: monotonic watermarks, concurrent writers, restart durability, idempotent redeem bookkeeping and scoped listing, on PGlite.
- `tests/x402-batch-settlement.test.js`: `paidEndpoint()` driven by the real `@x402/svm` batch client and server schemes over a local facilitator (`tests/helpers/batch-local-facilitator.js`, real ed25519 checks against a local ledger). It covers the byte-identical 402 with the flag unset, the streaming refusal, the offer shape, N vouchered calls with one claim, refund, throwing handler, tampered and replayed vouchers, restart before redemption, the buyer's spend cap, and the redeem cron (schedule vs grace floor, auth, one full pass then nothing, the lease, the forced-close alert, the devnet RPC choice).

- `tests/embed-reply.test.js`: pay per reply end to end on PGlite with the real batch client and a local facilitator: pricing and floor, site share cap, the gates before the 402 (off, origin, key-proxy brain), five vouchered replies with one open and the refund, an uncharged brain failure, SIWX resume on a second device with no new open, replay refused, and the Disbursements payout pass (off is 503, request body and idempotency key, reconcile, failure releases). `tests/api/embed-reply-brain.test.js` runs the real embed brain handler; `tests/runtime-provider-paid-fetch.test.js` covers the embed runtime's paying fetch.

## Related

- [x402 `upto`](x402-upto.md): pay-for-what-you-use on one call, the other channel-based scheme.
- [x402 paid endpoints](x402-endpoints.md): the catalog these routes live in.
- [x402 protocol](x402.md): the challenge and settle mechanics.

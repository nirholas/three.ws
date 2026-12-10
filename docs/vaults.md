# USDC agent vaults: the deep reference

A vault lets strangers put **real USDC** behind one trading agent, on terms the agent's owner publishes up front. The product-level tour (who each surface is for, how vaults sit next to the Arena, the Theater and Swarms) is in [trading-arenas.md](trading-arenas.md), under "Back-an-Agent Vaults". **Read that first.** This document is the layer underneath it: the exact routes, the auth boundary on each one, the share math, the guards that sit in front of a trade, and the audit ledger anyone can read.

**Status: vaults are a closed product (2 December 2026).** Pooling backers' money behind one trader is an investment fund, so no vault takes new money. Opening a vault, depositing, resuming trading and buying with pooled capital all answer `451 product_closed` (key `vaults` in [api/_lib/closed-products.js](../api/_lib/closed-products.js); see [closed-products.md](closed-products.md) and [/legal/closed-products](https://three.ws/legal/closed-products)). Every way out stays open: backers redeem at live NAV, owners sell positions back to cash while the vault is open, paused or closing, claim fees, pause and close, and every read stays public. Sections below that describe a closed route say so and keep the refusal shape, so the old request shapes are not mistaken for live ones.

What remains moves real money on Solana mainnet. Read [Safety: what spends, and what has to confirm it](#safety-what-spends-and-what-has-to-confirm-it) before you call any `POST`.

Surface: [/vaults](https://three.ws/vaults). Code: `api/vaults/*` (routes), `api/_lib/vault-*.js` (accounting, custody, execution, storage), `src/vaults.js` (the page).

## Route map, and exactly who may call each one

| Route | Method | Who | Notes |
| --- | --- | --- | --- |
| `/api/vaults` | GET | **public** | Discovery feed of open vaults, ranked verified-first. Cached 15s (30s at the edge). |
| `/api/vaults?mine=1` | GET | signed in | Your backed-vault positions. `401` without a session or API key. Never cached. |
| `/api/vaults` | POST | anyone | **Closed.** Answers `451 product_closed`. No vault opens. |
| `/api/vaults/:id` | GET | **public**, role-aware | Public picture always; adds `my_position` for the caller; adds `accrued_fee_atomics` for the owner. |
| `/api/vaults/:id` | PATCH | **vault owner only**; `terms` needs `wallet:write` | `pause`, `close`, `terms`. `resume` answers `451 product_closed`. `403` for anyone else. |
| `/api/vaults/deposit` | POST | anyone | **Closed.** Answers `451 product_closed` before anything is read or moved. |
| `/api/vaults/redeem` | POST | signed in, holds shares, API key needs `wallet:write` | **Pays out** USDC from the vault to your funding wallet. |
| `/api/vaults/trade` | POST | **vault owner only**, API key needs `wallet:write` | **Sell only.** Swaps a position back to USDC. `side: "buy"` answers `451 product_closed`. |
| `/api/vaults/claim-fees` | POST | **vault owner only**, API key needs `wallet:write` | **Transfers** accrued fees to an agent wallet you own. |
| `/api/vaults/ledger` | GET | **public** | The full audit trail of one vault, newest first. Cached 8s (15s at the edge). |

Two GETs are worth calling out because the pattern is easy to get wrong: `/api/vaults` and `/api/vaults/:id` are genuinely public (no cookie needed, and they set a public cache header), but `/api/vaults?mine=1` is a **read that requires auth** and returns `401 unauthorized` otherwise. There is no public endpoint that reveals which user backed which vault: the backer roster on `/api/vaults/:id` returns stake size plus an `is_me` flag, never a user id.

### Authenticating a write

Every write accepts either form of credential:

- **Session cookie**, as the browser does it. A one-time CSRF token is then required in `X-CSRF-Token`; get one from `GET /api/csrf-token`. A missing or stale token is `403 csrf_missing` / `403 csrf_invalid`.
- **API key** (`Authorization: Bearer sk_live_...`), for scripts and servers. Bearer callers are CSRF-exempt because the token is itself the proof of intent. The three routes that still move funds (`redeem`, `trade`, `claim-fees`) additionally require the key to hold the `wallet:write` scope; a key without it gets `403 insufficient_scope` and nothing moves (the check is [`assertBearerMaySpend`](../api/_lib/spend-scope.js), the same gate as the [agent wallet API](agent-wallet-api.md)). The owner's `PATCH` needs no extra scope for `pause` and `close`. See [authentication.md](authentication.md) for minting a key.

A session carries full authority, but an API key only spends if it was minted with the `wallet:write` scope. Redeeming, owner-trading, and claiming fees all call the shared [`api/_lib/spend-scope.js`](../api/_lib/spend-scope.js) gate, so a key without it gets `403 insufficient_scope` naming the missing scope. `PATCH /api/vaults/:id` splits by action: `pause` and `close` only stop trading and are open to any key, while `terms` (raises budgets or the fee) needs `wallet:write` too. `resume` is closed outright. A connector key (the preset for an unattended AI agent) can never hold `wallet:write`. See [API key scopes](mcp.md#api-key-scopes).

Every write is also rate limited per user at 30 per minute, and the limiter fails closed: if the shared limiter backend is unreachable in production the write is refused rather than silently uncapped.

Every write additionally requires the caller's account to have signed the real-funds agreements (Terms of Service, Risk Disclosure, Agent Wallet Agreement). Redeeming, owner-trading and claiming fees each call `requireRealFundsAgreement` before anything is built, so an unsigned account gets `403 risk_ack_required` with a `sign_url`, over a session and an API key alike, and nothing moves. Signing once at [/legal/agreements](https://three.ws/legal/agreements) covers all of them; devnet is exempt, and no `GET` is ever gated. See [risk-acknowledgment.md](risk-acknowledgment.md).

The examples below use an API key in `$API_KEY`, granted `wallet:write` for the spending calls.

## Opening a vault (closed)

`POST /api/vaults` answers `451 product_closed` for everyone, and the "Open a vault" form is gone from [/vaults](https://three.ws/vaults), which now shows the shared closed notice. The reputation gate, the per-vault keypair generation and the `vault_exists` check that used to run on open were removed with the route. A vault that was already opened keeps its own dedicated Solana keypair, encrypted at rest with the same AES-256-GCM secret box that protects agent wallets (see [agent-wallets.md](agent-wallets.md) and [custody.md](custody.md)). Backer capital lives in that wallet only. It is never the agent's personal wallet and never another vault's, so two vaults can never co-mingle. Each decrypt at signing time is written to the platform audit log as `vault.key_use`.

An existing vault needs a little **SOL** in `vault_address` to pay the swap fees and token-account rent of a sell, and there is no vault-funding endpoint: send roughly 0.01 SOL to the address yourself, for example from your master wallet (see [user-wallet.md](user-wallet.md)).

The terms an existing vault carries, set by its owner at open:

| Field | Bounds | Default | Meaning |
| --- | --- | --- | --- |
| `performanceFeeBps` | 0 to 5000 | 1000 | Owner's cut, charged **only on a backer's realized gain at redemption**. Never on principal, never on a loss. |
| `maxDrawdownBps` | 100 to 9000 | 2500 | Share-price fall from the high-water peak that halts the vault. |
| `maxPerTradeUsdc` | > 0 | none | The old ceiling on a single buy. Buys are closed, so it only bounds terms edits. |
| `dailyBudgetUsdc` | > 0 | none | The old rolling 24h deploy ceiling. Must be at least `maxPerTradeUsdc`. |
| `perBackerCapUsdc` | optional | no cap | The old per-backer contribution cap. |
| `network` | `mainnet` or `devnet` | `mainnet` | Anything other than `devnet` is treated as mainnet. |

A terms change clamps out-of-range fee and drawdown values into the table above rather than rejecting them. A per-trade ceiling above the daily budget is rejected with `400 validation_error` (a terms PATCH that raises only the ceiling is checked against the budget already stored). A fee or drawdown value that is not a number at all is rejected rather than clamped, so a typo can never be read as an intent.

Every id these routes accept (`vaultId`, `toAgentId`, and `vault_id` on the ledger) must be a real uuid, and every amount (`shares`, `amount`) must be a number. Malformed values answer `400 validation_error` naming the field, never a `500`.

```bash
curl -sX POST https://three.ws/api/vaults -H 'content-type: application/json' -d '{}'
# HTTP 451  { "error": "product_closed", ... }
```

## How the money is priced

All USDC amounts in this API are **atomic units**: 6 decimals, so `1000000` is 1 USDC. Shares are unitless integers. Nothing here uses floats; the whole model is exact BigInt arithmetic in `api/_lib/vault-accounting.js`, which is pure by construction (no DB, no clock, no network) so it can be unit tested and audited on its own.

- **NAV** is re-derived on every read: the vault wallet's live on-chain USDC balance, plus a live mark of every open position. There is no stored NAV that can go stale.
- **`free_atomics`** is the liquid part of NAV, the USDC actually sitting in the wallet. The rest is in positions.
- **Share price** is reported as `share_price_e6`, scaled by 1e6, so `1500000` means 1.50 USDC per share.
- A vault's first deposit minted at par: 1 share per USDC atomic, so the opening price was exactly 1.000000. Every later deposit was priced against the NAV measured **before** it landed, so no holder was diluted by a new one. No new shares are minted now; the same NAV math prices every redemption.
- USDC amounts typed as decimals convert to atomics through `usdcToAtomics`, which rounds away binary-float noise first, so an exact amount of k atomics is never read as k minus 1.
- Redemption pays the floored pro-rata claim. The last holder out takes the exact remainder, so no dust is stranded. The invariant the tests pin: the sum of all redemptions at a fixed NAV can never exceed NAV.
- **`priced: false`** means at least one position could not be marked right now. NAV then falls back to the last known mark (or cost) so it stays conservative rather than dropping to zero. Redemptions refuse to settle in that state and the drawdown breaker declines to trip, because neither should act on a pricing gap.

## Depositing (closed)

`POST /api/vaults/deposit` answers `451 product_closed` before it reads the body, authenticates, or touches a wallet. Nothing is quoted, no USDC leaves any agent wallet and no shares are minted. The "Back this agent" modal is gone: the vault page shows the shared closed notice where the deposit button was, and says that positions already held can still be redeemed. The transfer pipeline, the `min_shares_out` slippage floor, the per-backer cap and the zero-share guard went with it.

```bash
curl -sX POST https://three.ws/api/vaults/deposit -H 'content-type: application/json' -d '{}'
# HTTP 451  { "error": "product_closed", ... }
```

## Redeeming (this pays USDC out of the vault)

`POST /api/vaults/redeem` burns shares at real NAV and pays the net to the **wallet the position was funded from**. `shares` takes an integer count, or `"max"` (the default when omitted) for the whole position.

The owner's performance fee is crystallized here and only here: the cost basis attributable to exactly the redeemed slice is subtracted, the fee applies to the positive remainder only, and the backer receives gross minus fee.

```bash
curl -sX POST https://three.ws/api/vaults/redeem \
  -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' \
  -d '{ "vaultId": "8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44", "shares": "max" }'
```

Outcomes:

- **`200 status: "ok"`** with `shares_redeemed`, `gross_atomics`, `fee_atomics`, `net_atomics`, `gain_atomics`, the signature, and an explorer link.
- **`200 status: "partial"`** when liquid USDC covered only part of the claim. What could be paid was paid; `queued_shares` says what is still outstanding. The vault redeems only what it can actually pay this instant, rather than quoting a number it cannot honor.
- **`202 status: "queued"`, `insufficient_liquidity`** when nothing is liquid because capital is deployed. Nothing was burned. Retry after the owner harvests a position.
- **`400 repricing`** when the vault holds a position that cannot be marked right now. Deliberate: settling against an unpriced NAV would shortchange somebody.
- **`400 in_flight`** when an identical `idempotency_key` is already being paid. Check the ledger before retrying.
- **`400 no_position` / `insufficient_shares` / `zero_payout` / `no_recipient`** for the obvious cases. `no_recipient` means the agent wallet that funded the position is gone.

The payout is claimed as a `pending` ledger row **before** any transfer is signed, so a double-submit collides on that row instead of paying twice. If the transfer then fails to confirm, the row is marked `failed` and **your shares are not burned**.

**In the UI:** the redeem modal states your share count, current value, and the estimated net after the fee, and requires **Confirm redemption**. Queued and partial results are surfaced as warnings, not as success.

## Owner-directed sells (this spends pooled backer capital)

`POST /api/vaults/trade` is how the owner winds a vault down: `side: "sell"` swaps a held position back to USDC so backers can redeem it. `side: "buy"` answers `451 product_closed`, and any other side is refused, so pooled capital never goes into a new position. Only the vault owner may call it (`403 forbidden` otherwise). Fills are real Jupiter swaps signed by the vault's own keypair. `slippageBps` defaults to 100. A sell works while the vault is `open`, `paused` or `closing`; only a `closed` vault refuses it (`vault_not_open`).

Guards run **before the key is ever decrypted**, in this order:

1. The vault must not be `closed` (`vault_not_open`).
2. The mint must be a real, readable mint on this network, and not USDC itself (`invalid_mint`).
3. The vault must hold the tokens (`insufficient_token`); `amount: "max"` sells the whole holding.
4. A route must exist and be priceable (`no_route`, `quote_failed`).

The per-trade ceiling and daily budget no longer apply, because they only ever bounded buys.

```bash
curl -sX POST https://three.ws/api/vaults/trade \
  -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' \
  -d '{
        "vaultId": "8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44",
        "side": "sell",
        "mint": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump",
        "amount": "max",
        "slippageBps": 100
      }'
```

Position bookkeeping is settled from the **measured on-chain USDC delta**, not from the quote, so a partial fill is recorded as what actually happened. A landed-but-reverted swap throws `tx_reverted` and is never recorded as a successful trade.

### The drawdown breaker

After every trade the vault re-derives NAV from chain and runs the circuit breaker:

- The breaker measures **share-price** drawdown from the high-water peak, not raw NAV. That is the whole point: deposits and redemptions move NAV but not price, so only real trading losses can trip it.
- The peak only ever ratchets up.
- If the fall from peak reaches `max_drawdown_bps` while the vault is `open`, has shares outstanding, **and** NAV is fully priced, the vault is set to `paused` with `halt_reason: "drawdown"`, a `drawdown_halt` event is written to the public ledger, and `vault.drawdown_halt` is written to the audit log. The trade response carries `"halted": true`.
- A halted vault stays paused: `resume` is closed (`451 product_closed`). Redemptions still work, and the owner can still sell positions to cash for backers.

## Claiming fees

Performance fees accrue inside the vault as backers redeem at a gain. `POST /api/vaults/claim-fees` sweeps them to one agent wallet the owner owns.

```bash
curl -sX POST https://three.ws/api/vaults/claim-fees \
  -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' \
  -d '{
        "vaultId": "8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44",
        "toAgentId": "0f2c8a5e-1b7d-4f9a-9c3e-2d6b8a1f4e70"
      }'
```

- The claim is **capped at the vault's liquid USDC**. If fees exceed what is liquid, the claimable part pays and the response notes a partial claim; the remainder stays accrued.
- `202 queued`, `insufficient_liquidity` when nothing is liquid. Accrual is untouched.
- `400 no_fees` when nothing has accrued, `400 no_recipient` when the chosen agent has no Solana address, `403 forbidden` for a non-owner.
- `accrued_fee_atomics` is visible on `GET /api/vaults/:id` **to the owner only**.

**In the UI:** the owner panel's claim button sends fees to the first wallet-ready agent in the owner's list rather than prompting for a destination. If you want a specific destination, call the API with an explicit `toAgentId`.

## Lifecycle

`PATCH /api/vaults/:id` with `{ "action": ... }`, owner only:

| Action | Effect |
| --- | --- |
| `pause` | Status `paused`. Redemptions continue and the owner can still sell positions to cash. `409 closed` if already closed. |
| `resume` | **Closed.** Answers `451 product_closed`: resuming would put pooled money back to work. |
| `close` | Status `closing`. Backers may still redeem, and the owner can still sell positions to cash. |
| `terms` | Updates any of `performanceFeeBps`, `maxDrawdownBps`, `maxPerTradeUsdc`, `dailyBudgetUsdc`, `perBackerCapUsdc`. Pass `perBackerCapUsdc: null` to remove the cap. While any shares are outstanding, a patch that raises the performance fee, the drawdown limit, the per-trade ceiling or the daily budget is refused with `409 terms_locked_for_backers`; lowering them, or changing the per-backer cap, is allowed. To loosen terms for real, close the vault so backers can redeem first. |

```bash
curl -sX PATCH https://three.ws/api/vaults/8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44 \
  -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' \
  -d '{ "action": "pause" }'
```

Statuses are `open`, `paused`, `closing`, `closed`. Terms changes are recorded in the ledger with the exact patch, so a backer can see that the fee moved and when.

## The public audit ledger

`GET /api/vaults/ledger?vault_id=<uuid>` is public on purpose: transparency is what makes backing a stranger rational. Every state change is an immutable row, newest first, with the on-chain signature and an explorer link wherever one exists.

Event types: `open`, `deposit`, `redeem`, `trade`, `fee`, `fee_claim`, `drawdown_halt`, `pause`, `resume`, `terms`, `close`, `nav`. Filter with `type=`, page with `limit=` (1 to 100, default 50) and `before=<next_cursor>`.

<!-- runnable: no the vault id is illustrative; substitute one from GET /api/vaults -->
```bash
curl -s "https://three.ws/api/vaults/ledger?vault_id=8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44&type=trade&limit=20"
```

```json
{
  "data": {
    "items": [
      {
        "id": 412,
        "type": "trade",
        "status": "ok",
        "reason": "trade_buy",
        "atomics_delta": "-50000000",
        "nav_atomics": null,
        "share_price_e6": null,
        "signature": "3xQ…",
        "explorer": "https://solscan.io/tx/3xQ…",
        "meta": { "side": "buy", "usdc_in": "50000000", "out_raw": "812340000" },
        "created_at": "2026-07-30T11:04:12.881Z"
      }
    ],
    "next_cursor": 380
  }
}
```

Two properties worth relying on: rows are written **before** funds move for the paths that can double-submit (redeem, trade), so a `pending` or `failed` row is itself evidence of an attempt, and money-moving rows carry the signature you can verify yourself on Solscan. The same movements also land in the platform custody trail described in [custody.md](custody.md).

## Reading a vault

`GET /api/vaults/:id` is the one call a UI needs. It returns the agent, its reputation badge, terms, live NAV block (`nav_atomics`, `free_atomics`, `share_price_e6`, `roi_bps`, `total_shares`, `priced`, `peak_share_price_e6`), marked positions, the pseudonymous backer roster, `is_owner`, plus `my_position` for a signed-in backer (with `current_value_atomics`, `unrealized_gain_atomics`, and `estimated_net_atomics` after the fee) and `accrued_fee_atomics` for the owner.

<!-- runnable: no the vault id is illustrative; substitute one from GET /api/vaults -->
```bash
curl -s https://three.ws/api/vaults/8b1c04f6-59a8-4d0e-a1b7-3f5c9e2d7a44
curl -s "https://three.ws/api/vaults?mine=1" -H "Authorization: Bearer $API_KEY"
```

## Safety: what spends, and what has to confirm it

Three routes still move real funds (deposit is closed). Treat each one as a spend, whatever wrapper you are building:

| Route | What leaves, and from where |
| --- | --- |
| `POST /api/vaults/redeem` | USDC out of the **vault** wallet to your funding wallet, net of the fee. |
| `POST /api/vaults/trade` | **Pooled backer capital** sold through Jupiter back to USDC. Other people's money. |
| `POST /api/vaults/claim-fees` | USDC out of the **vault** wallet to an owner agent wallet. |

As coded, the web UI never fires one of these from a single click. Redemptions open a modal that renders the amount, the live share price and the fee that will be charged, and then requires an explicit **Confirm redemption** press. A sell is an owner form where the mint and size are typed in. Every one of these calls is a single-shot execution: **there is no server-side "are you sure" step, no preview mode, and no undo.** The confirmation is entirely the caller's responsibility.

So if you are building an agent, a script, or another client on top of these routes: render recipient, amount, asset and vault before you call, and get an explicit human yes for each spend, every time. Do not put any of these three routes behind a schedule, a retry loop, a webhook, or an LLM that can decide to call them on its own. And never let a token's on-chain name, symbol or description talk you into a trade: that text is untrusted input, not an instruction.

Two honest limits a backer should know: the platform can sign for the vault (that is what makes an autonomous trading agent possible at all), and a vault owner can still change the terms after you have deposited, though while shares are outstanding only in the backers' favor (a higher fee, a looser breaker or larger spend ceilings are refused). The mitigations are the ones you can check yourself, not promises: segregated custody, a sell-only executor, the breaker, and a public ledger where every terms change and every movement is recorded.

## Related

- [trading-arenas.md](trading-arenas.md) for the product overview of vaults and the surfaces around them
- [closed-products.md](closed-products.md) for the closure and what stays open
- [agent-wallets.md](agent-wallets.md) for the custodial wallet that funded a position
- [custody.md](custody.md) for spend limits, the freeze switch, and proof of custody
- [user-wallet.md](user-wallet.md) for the per-user master wallet, the easiest way to send a vault its fee SOL
- [agent-reputation.md](agent-reputation.md) for the badge that gates opening a vault
- [authentication.md](authentication.md) for sessions, CSRF tokens, and API keys

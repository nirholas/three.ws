# Money map

The single source of truth for **where every dollar flows** in three.ws: which
wallet receives each kind of payment, what share the platform keeps, and which
treasury pays it forward. If you're adding a paid surface or auditing revenue,
start here.

Companion docs: [x402 endpoints](x402-endpoints.md) (the paid endpoint catalog),
[Financial controls](financial-controls.md) (how settlements are recorded),
[Solana signers runbook](../api/_lib/solana-signers.js) (the
signer/funder wallets and how to fund them).

---

## 1. The wallets

Money-routing is deliberately **config-driven** - no receiver is hardcoded, so an
unset receiver fails closed rather than silently routing real USDC to a baked-in
address (the `X402_PAY_TO_*` getters in [env.js](../api/_lib/env.js)).

### Receivers (inbound USDC)
| Env var | Role | Value |
| ------- | ---- | ----- |
| `X402_PAY_TO_SOLANA` | Primary x402 receiver (all generic paid calls) | `wwwwwDxFWRn7grgr3Esrsg5C6NvDoDHSA4gaCffccrU` |
| `X402_PAY_TO_BASE` | x402 receiver on Base (EVM) | `0x4022…f402` |
| `X402_PAY_TO_BSC` | x402 receiver on BSC | (config) |
| `X402_PAY_TO_XLAYER` | x402 receiver on X Layer (OKX Agent Payments rail); unset means that accept is not advertised | (config) |
| `X402_PREPAID_DEPOSIT_WALLET` | where buyers send a prepaid x402 deposit; unset falls back to the prepaid settler's own address (`X402_PREPAID_SETTLER_SECRET_BASE58`) | (config) |
| `X402_ASSET_MINT_SOLANA` | USDC mint accepted | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (default constant) |

### $THREE split receivers (inbound $THREE)
Every $THREE-priced purchase on the API (Forge paid tiers, token-priced
marketplace sales, scarcity mints) is split by a
named policy in [token/config.js](../api/_lib/token/config.js) and paid straight
to the seller (on a marketplace sale) and the treasury by the buyer's own
transaction. The treasury and the quote key are **required in production and
fail closed**: unset, `/api/token/quote` answers `503
treasury_unavailable` and no purchase can be priced
at all. The refusal says "Paying in $THREE is not switched on yet, so nothing
was charged." with no retry hint, and the Forge pay sheet reads
`treasury_configured` from `/api/token/config` to show
that state before a buyer reaches the wallet (see
[x402.md](x402.md#three-is-a-token-2022-mint-never-pass-a-default-token-program)).

| Env var | Role | Production state (2026-12-15) |
| ------- | ---- | ----------------------------- |
| `THREE_TREASURY_WALLET` | Platform share of every split | `wwwwwDxFWRn7grgr3Esrsg5C6NvDoDHSA4gaCffccrU` (the x402 receiver; owner-confirmed and set on 2026-12-10) |
| `THREE_QUOTE_SECRET` | HMAC key that seals a quote's amount, split and destinations | **Unset since the 2026-12-12 move to Oracle** (it lived in Google Secret Manager and cannot be recovered). Any new random value works, because a quote lives 90 seconds. Set it with [`deploy/oracle/set-env.sh`](../deploy/oracle/set-env.sh) after storage is back: see the [distribution checklist](./distribution-checklist.md) |

There is no rewards wallet. Holder rewards and $THREE buybacks are closed
products ([closed-products.js](../api/_lib/closed-products.js)): paying holders
a share of platform revenue makes the coin look like an investment contract,
and the platform buying its own coin with revenue is price support. The
platform share of every split is platform revenue and goes to the treasury
only; it is never used to buy $THREE and never paid to holders. A leftover
`THREE_REWARDS_WALLET`, `THREE_BUYBACK_*` or `THREE_MICROBUY_*` value on the
service is ignored.

The treasury has never been set on any `three-ws-api` revision (all 465
through 2026-09-30 were checked, and the live service env was re-read on
2026-10-25 with the same result), so there is no prior value to restore. The
candidate is an ordinary system-owned mainnet account that already holds a
$THREE token account; the buyer's transaction creates one if needed
(`src/token-pay.js` adds an idempotent ATA create for every leg). It is
written here as a candidate, not a value, because it decides where every
buyer's $THREE lands and the owner has not named it. Setting it is one
config-only command once the owner confirms:

    gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
      --update-env-vars THREE_TREASURY_WALLET=<treasury>

Setting it arms no transfer on its own: it only names where buyers' payments
land. Readiness is reported live by the `three_token_rail` subsystem in
`/api/healthz`.

No platform split routes to the burn sink. Supply is never destroyed
([token/config.js](../api/_lib/token/config.js)).

#### Receiver rollout

1. Preflight (read-only, signs and sends nothing):

       npm run token:preflight -- --treasury <treasury>

   It validates the address, reads mainnet to confirm it is an ordinary
   system-owned wallet and shows any existing $THREE token account, and prints
   the exact `--update-env-vars` command (never `--set-env-vars`, which
   replaces the whole env set). Exit code 0 means safe to apply.
2. Apply the printed command once the owner has confirmed the address.
3. Verify: `/api/healthz` reports `three_token_rail` `ok`, and a signed-in
   `POST /api/token/quote` returns a quote whose platform leg is the treasury.

#### Consolidating the platform's own $THREE

`scripts/consolidate-platform-three.mjs` moves every $THREE held by a
platform-owned agent wallet (the house account and the `*@agents.three.ws`
circulation bots, `isPlatformOwnedAgent`) into one platform wallet. It buys and
sells nothing: each source signs a Token-2022 `transferChecked` of its whole
balance, a fee payer that holds SOL pays every fee, and the source token accounts
stay open. Customer agents are never sources. It refuses a destination that is
not a system-owned wallet with an existing $THREE account, skips and reports any
wallet whose key will not open, and simulates every batch with signatures
verified before anything is sent.

    # kms1-sealed keys open as the operator's gcloud login (docs/ops/wallet-kms.md)
    export KMS_GCLOUD_ACCOUNT=<operator with decrypt on the wallet key>
    node scripts/consolidate-platform-three.mjs --to <treasury> --fee-payer-signer pump-x402-launcher             # dry run
    node scripts/consolidate-platform-three.mjs --to <treasury> --fee-payer-signer pump-x402-launcher --apply --yes

Needs `DATABASE_URL`, `WALLET_ENCRYPTION_KEY`, `JWT_SECRET`, `WALLET_KMS_KEY`
and the fee payer's secret in the environment. A rerun is safe: it reads live
balances, so it only moves what is still in the source wallets.

### Payout treasuries (outbound - pay third parties out-of-band)
| Env var (secret) | Pays | Network |
| ---------------- | ---- | ------- |
| `CLUB_SOLANA_TREASURY_SECRET_KEY_B64` | dancers (tip sweep) + vanity-bounty fallback | Solana |
| `CLUB_EVM_TREASURY_PRIVATE_KEY` | dancers on Base | Base |
| `COSMETIC_SPLIT_TREASURY_SECRET_KEY_B64` | cosmetic creators (their split) | Solana |
| `VANITY_BOUNTY_PAYOUT_KEY` | vanity-bounty winners (→ club treasury fallback) | Solana |
| `PLATFORM_TREASURY_KEYPAIR` (→ `TREASURY_KEYPAIR`) | withdrawal gas, marketplace/pump fee sink, tops up other hot wallets | Solana |

### Fee sink wallets (platform's cut)
| Env var | Fills from | Default rate |
| ------- | ---------- | ------------ |
| `MARKETPLACE_PLATFORM_FEE_WALLET` (→ platform treasury pubkey) | marketplace skill sales | `MARKETPLACE_PLATFORM_FEE_BPS` = **0** (off), ≤10% |
| `PUMP_PLATFORM_FEE_WALLET` (→ platform treasury pubkey) | pump trades + coin launches | `PUMP_PLATFORM_FEE_BPS` = **100 (1%)**, ≤5%; `PUMP_LAUNCH_FEE_BPS` = **100 (1%)** on the dev buy, ≤5% |

### Signer / funder wallets
Every engine signs from its **own** keypair; a single **funding root** tops those
signers up with SOL when they run low, and does nothing else. Documented in full -
encodings, minimum balances, guards, funding tool - in the
[Solana signers runbook](../api/_lib/solana-signers.js) and the
[economy master](economy-master.md) subsystem doc.

| Wallet | Role |
| ------ | ---- |
| `WwwuGbqHrwF5…T3WwW` (capital `W`) | **Economy master / funding root** (`ECONOMY_MASTER_SECRET_BASE58`) - funder-only; never trades, tips, or settles. The `treasury-topup` cron refills every engine signer from it every 30 min, allowlist-guarded (can only pay a registry pubkey). |
| `wwwww…ccrU` | x402 **receiver** (`X402_PAY_TO_SOLANA`) + closed-loop spender |
| `wwwqv…HGUn` | a funded **engine signer** wallet |
| `PLATFORM_TREASURY_KEYPAIR`, `LAUNCHER_MASTER_*`, `CIRCULATION_TREASURY_*`, … | per-engine signers, each its own keypair, funded by the master |

---

## 2. Where each payment lands

| Paid surface | Receiving wallet | Platform cut | Downstream |
| ------------ | ---------------- | ------------ | ---------- |
| Generic x402 endpoints | `X402_PAY_TO_SOLANA/BASE/BSC` | 100% | platform revenue (`x402_audit_log`) |
| `skill-call` | skill author `author_payto_*` | 0% | direct to author (payTo override) |
| `service/<slug>` | provider `payout_address` | 0% | proxied to provider API (payTo override) |
| `asset-download`, `animation-download` | creator `creator_payto_*` | 0% | direct to creator (payTo override) |
| `pay-by-name` | buyer-named recipient | 0% | direct SPL transfer |
| `dance-tip` | platform receiver → dancer | 0% net | swept by `club-payouts` from `CLUB_SOLANA_TREASURY_*` |
| `club-cover` | platform receiver (kept) | 100% | funds the club float; issues a door pass |
| `cosmetic-purchase` | platform receiver → split | 50% | creator 50% (≤90%) from `COSMETIC_SPLIT_TREASURY_*` |
| marketplace skill sale | agent owner `payout_address` | 0-10% fee | atomic split; fee → fee wallet |
| labor skill (escrow) | worker + author | author 10% royalty | paid from escrow ([labor-settle.js:104](../api/_lib/labor-settle.js#L104)) |
| pump trade | counterparty | **1%** | fee transfer appended to the trader's own tx (SOL, or USDC on a USDC-paired coin) |
| coin launch dev buy (`/launch`) | the bonding curve | **1%** of the dev buy | fee transfer inside the launch tx; no dev buy, no fee |
| `pump-launch` | `X402_PAY_TO_SOLANA/BASE` | 100% of $5 | pump.fun creator rewards accrue on-chain to nominated wallet |
| `ring-settle` (internal) | `X402_PAY_TO_SOLANA` | 100% | recirculates (platform's own volume, left out of public figures) |
| $THREE purchase (Forge High, spin, scarcity mint) | `THREE_TREASURY_WALLET` | 100% treasury | no seller leg, nothing paid to holders |
| $THREE marketplace sale | seller + the treasury | 10% treasury | seller keeps 90% |
| claimed pump.fun creator fee (launcher claimer) | agent wallet, then creator payout | 50% buyback earmark | 50% to the creator's payout wallet; not an on-chain payment split (`CREATOR_FEE_CLAIM_POLICY`) |
| vanity bounty | worker | escrow-based | from `VANITY_BOUNTY_PAYOUT_KEY` (→ club treasury fallback) |

Two mechanisms above are easy to confuse - see the [split explainer](x402-endpoints.md#where-payments-land):
a **`payTo` override** settles USDC straight to a third party (skill-call, service,
asset/animation download, pay-by-name); a **post-settlement split** lands the USDC
in the platform receiver first, then a separate treasury forwards a share
(cosmetics, dance tips).

---

## 3. Fee & split rates

| Flow | Rate | Config | Default |
| ---- | ---- | ------ | ------- |
| Cosmetic creator split | creator share | `cosmetics-economy.js` `DEFAULT_CREATOR_BPS` | **50%** (cap 90%) |
| Labor skill royalty | author royalty | `LABOR_SKILL_ROYALTY_BPS` | **10%** (cap 50%) |
| Marketplace platform fee | platform cut | `MARKETPLACE_PLATFORM_FEE_BPS` | **0%** (cap 10%) |
| Pump trade fee | platform cut | `PUMP_PLATFORM_FEE_BPS` | **1%** (cap 5%) |
| Coin launch fee | platform cut on the dev buy | `PUMP_LAUNCH_FEE_BPS` | **1%** (cap 5%) |
| Club tip | dancer share | - | **100%** to dancer (platform nets 0) |
| Club cover | platform share | - | **100%** (club float) |

The trade and launch fees are live at 1% (owner decision, 2026-09-16): every
customer trade three.ws builds or signs pays it in the same transaction, and
platform-owned agents are exempt. The rest are a low/off demo curve; production
deployments tune them to real unit economics. Detail, surfaces and disclosure:
[pump platform fee](pump-platform-fee.md).

---

## 4. Services catalog (what three.ws sells)

- **x402 HTTP endpoints**: 97 priced routes in the
  [ring catalog](../api/_lib/x402/ring-catalog.js), the single source of truth,
  across intel/oracle, agent/reputation, generation/3D, launch/naming/utility,
  club, avatar shop, and bazaars. Full list and prices:
  [x402 endpoints](x402-endpoints.md).
- **Paid MCP tools** -
  - Main MCP ([api/mcp.js](../api/mcp.js), pricing `api/_lib/pump-pricing.js`):
    `mint_3d_asset` $0.25, `retexture_model` $0.10, `optimize_model` $0.05,
    `segment_model` $0.04, `retexture_region` $0.03, `apply_animation` $0.02 per clip,
    `inspect_model`/`validate_model` $0.01, `render_avatar` $0.005,
    `search_public_avatars`/`solana_agent_reputation` $0.001.
  - 3D Studio MCP ([api/mcp-3d.js](../api/mcp-3d.js), pricing `api/_mcp3d/pricing.js`):
    26 priced tools: `text_to_3d`/`image_to_3d` tiered (draft/standard/high), `product_shot` $0.08,
    `auto_rig_model`/`capture_scene`/`retexture_model`/`retexture_region`/`anchor_provenance`/`cad_generate`/`scene_forge_generate`/`three_live_from_image`/`three_live_bake_textures` $0.05,
    `stylize_model`/`remesh_model`/`segment_model` $0.02,
    `remove_background`/`pose_model`/`apply_animation`/`direct_prompt`/`generate_material`/`cad_rebuild`/`scene_forge_compile`/`three_live_render`/`three_live_convert`/`three_live_sim`/`three_live_gym_reset` $0.01.
- **OKX.AI ASP #2632 "three.ws 3D Studio"** - the same 3D pipeline listed on OKX.AI
  (ERC-8004 / XLayer) as an Agent Service Provider, endpoint `https://three.ws/api/mcp-3d`,
  serviceType `A2MCP`. The 7 registered services (fees $0.01-$0.15 USDC): Text &
  Image-to-3D, Video-to-3D Scene Capture, Auto-Rig, Universal Animation Retarget,
  Masked Texture Repaint, Mesh Repair/Export, Mesh Segmentation. **This list lives
  in the on-chain ASP record, not in repo code** - update it here if the ASP
  registration changes.
- **Marketplace skills** - agent skill marketplace over Solana Pay
  ([api/marketplace/](../api/marketplace/)); see [marketplace skills](ux-flows/06-marketplace-skills.md).
- **Labor market** - bounty/escrow jobs with worker + author-royalty settlement; see
  [labor market](labor-market.md).
- **Other** - vanity bounties, forge REST ([api/x402/forge.js](../api/x402/forge.js)),
  subscriptions, credit deposits.

---

## 5. Autonomous money movement

Engines that move money on their own (cron/worker driven) draw from the signer
wallets, not the receivers - and each signer is kept funded by the
[economy master](economy-master.md) via the `treasury-topup` cron (every 30 min,
allowlist-guarded, reserve/per-engine/per-run caps). Which wallet funds which
engine and minimum balances are in the
[Solana signers runbook](../api/_lib/solana-signers.js). The
recurring payout crons that forward the flows above:

| Cron | Moves | From |
| ---- | ----- | ---- |
| `treasury-topup` | SOL refill → every low engine signer | `ECONOMY_MASTER_SECRET_BASE58` (funding root) |
| `club-payouts` | tip sweeps → dancers | `CLUB_SOLANA_TREASURY_*` / `CLUB_EVM_TREASURY_*` |
| `cosmetic-splits-sweep` | creator USDC payouts | `COSMETIC_SPLIT_TREASURY_*` |
| `run-buyback` | a creator's own agent-coin buyback | `PUMP_CRON_RELAYER_*` |
| `run-distribute-payments` | coin creator/holder payouts | `PUMP_CRON_RELAYER_*` |
| `process-withdrawals` | user withdrawals | `PLATFORM_TREASURY_KEYPAIR` + `EVM_TREASURY_PRIVATE_KEY` |
| `x402-autonomous-loop` / `x402-seed-cron` | x402 self-spend (closed loop) | `X402_SEED_SOLANA_SECRET_BASE58` |

---

## Monitoring coverage

Every wallet that moves money is watched on-chain, and every always-active loop is
watched for silence. One board rolls it all up.

| Layer | What it watches | Where |
|---|---|---|
| **All-wallet leak scan** | Every mainnet `SOLANA_SIGNERS` wallet (masters, all treasuries, ring wallets) - any SOL/token debit to an address outside the controlled set, or an SPL Approve; its alarm links the [leaked-wallet rescue runbook](ops/wallet-rescue.md) | `api/cron/wallets-leak-scan.js` (`*/15`), verdict source `wallets_onchain` |
| **Ring leak scan** | The x402 ring role wallets first, then registry wallets with recent ledger activity, then the rest oldest-checked first. One lease per cadence and a 200 s run budget, so overlapping callers skip instead of stacking scans | `api/cron/x402-ring-leak-scan.js` (`*/10`), source `x402_ring_onchain` |
| **Economy-master breach/tamper** | Unrecorded outbound + hash-chain integrity of the funding root. Lease-gated to one run per 30-minute window | `api/cron/economy-reconcile.js` (`*/30`) |
| **Zero-activity tripwire** | Enabled-but-silent money loops (the alarm the ring outage lacked) | `api/_lib/financial-tripwire.js`, wired for `x402_autonomous_loop` in `wallets-leak-scan.js` |
| **Reconciliation** | Ring settlements/sweeps + revenue vs chain | `ring-reconciliation.js`, `revenue-reconciliation.js` |
| **Unified board** | Per-subsystem open critical/warn verdicts + last activity, one call | `GET /api/ops/money-health` (admin session, or `x-ops-secret: $OPS_SECRET`) |

Guardrails on outflow: the economy master is funder-only with reserve/per-transfer/
per-run caps and a registry allowlist; the ring can only settle to allowlisted
wallets (anti-drain gate); the sniper auto-funder moves money only for strategies
that set `auto_fund_enabled = true` (default off); agent spend above a payment
session's approval threshold parks for owner approval instead of settling (see
[a2a payments](a2a-payments.md)). See
[financial-controls.md](financial-controls.md) for the full register.

## Related

- [Financial controls & audit register](financial-controls.md) - every ledger's integrity, reconciliation, retention, monitoring, and the ranked gap list.
- [x402 endpoints](x402-endpoints.md) - the paid endpoint catalog and price overrides.
- [x402 ring economy](x402-ring-economy.md) - the internal recirculation loop.
- [Pump platform fee](pump-platform-fee.md) - the pump trade fee detail.
- [Coin-launch wallets](ux-flows/08-coin-launch-wallets.md) - launch-time wallet flow.
- [Creator revenue splits](../api/_lib/cosmetics-economy.js) - `recordSaleAndSplit`: the cosmetic split math and its real USDC payout.
- [Agent wallet custody](agent-wallets.md) - how custodial keys are held.
- [Solana signers runbook](../api/_lib/solana-signers.js) - signer/funder wallets + funding.

# coinbase: shared context for the `coinbase-` work orders (550 to 570)

Read this after `CLAUDE.md` and before you start any `coinbase-` order in [../../incomplete/](../../incomplete/). It holds the rules every order shares and the **contracts** that let the orders run in any order and in parallel: when two orders could both build the same piece (the Agent Tab tables, the listing choice file), both build it to the contract below, at the path below, so whichever runs second finds it and reuses it. Written 2026-12-18. Facts rot: every order re-measures in its own Step 0.

Progress log: [coinbase-PROGRESS.md](coinbase-PROGRESS.md) (append only). Source to-do: [docs/partners/coinbase-todo.md](../../../docs/partners/coinbase-todo.md) (tick your box there with the commit hash when your item lands).

## Docs to read first (all on main)

| Doc | What it holds |
|---|---|
| `docs/partners/coinbase-todo.md` | Every task, priority and who must act |
| `docs/partners/coinbase-agentic-finance-plan.md` | Why, the product ideas, the Agent Tab status and fork-test result |
| `docs/partners/coinbase-open-source-reference.md` | What each Coinbase and Base repo does, audit state, addresses (shortened addresses must be copied from the upstream repo, never typed from the doc) |
| `docs/partners/coinbase-2026-12.md` | Contact record, what we may say in public, the "What to ask for" list |
| `docs/coinbase-business.md`, `docs/ai-charges.md` | Coinbase Business checkout, credits, plans, AI charge rules already on main |

## Rules every order shares

- **Never call Coinbase a "partner"** (or sponsor, supporter). It is contact plus a program membership. Never claim Base traction we do not have.
- **Gates:** live payments, mainnet transactions (including gas for a registration), production deploys, publishing, public PRs or issues on repos the owner does not own (coinbase/agents included), and any message to Coinbase are the owner's. Testnets (Base Sepolia, chain 84532), local anvil forks and local validators are fine.
- **Commit gate on other crypto projects (CLAUDE.md).** The Coinbase docs above already name Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new text stays inside that scope. A diff that would name any other crypto project (a token, a protocol, an exchange, another plugin's brand) is a stop-and-ask: keep it in the working tree, commit everything else, and put the exact lines in the owner message.
- **Solana first (CLAUDE.md).** Everything here is a Base leg added next to the Solana rail. Never re-point, reorder or demote a Solana path; where a feature has a Solana path, say so first in docs and reports.
- **Fresh keys only.** Generate every test key with `viem/accounts` `generatePrivateKey()`. Never use anvil or hardhat default accounts: on forks of live chains they carry EIP-7702 sweepers (seen on BSC forks) and anything sent to them is drained. Store a key you must keep in a mode-600 file under `~/.config/three-ws/agent-tab/` (or the order's own subfolder), never in git.
- **Key-ready, not key-blocked.** A missing CDP key, operator key or Coinbase account never stops the build: ship the code behind a clean `503 <feature>_not_configured` and prove it on a fork or testnet.
- **The CDP key we already use for x402** (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, read in `api/_lib/x402-spec.js`) may be used for read-only and testnet calls (`/v2/x402/validate`, discovery, the testnet faucet). It never signs a mainnet payment.
- **Production:** Oracle server `three-ws-amd`, deployed only via `deploy/oracle/up.sh` by the owner (`docs/ops/oracle-production.md`). `curl -s https://three.ws/api/version` shows what is live. **No cron runs in production today** (oracle-production.md, "Scheduled jobs" row): a new cron goes in `vercel.json` `crons` like the others and the report says it will not fire until the owner schedules the tick.
- **Migrations:** `npm run db:migrate` APPLIES immediately; never run it against production. Apply a single file to a local or throwaway database with `node scripts/apply-migrations.mjs --apply --file <name>.sql` only when `DATABASE_URL` points at a non-production database.

## Agent Tab: the shared contract

Built and fork-tested in commit 99be7a0109: `api/_lib/agent-tab/escrow.js` (terms, typed data, escrow hash, `operatorClient`) and `api/_lib/agent-tab/meter.js` (`normalizeCharge`, `planCaptures`, `shouldSettle`, `TabExhaustedError`, `headroom`, `usd`). Escrow: Base AuthCaptureEscrow v1.1 at the same CREATE2 address on Base (8453) and Base Sepolia (84532); `CHAINS` in escrow.js carries both USDC addresses. Units are USDC base units (6 decimals); one credit is one dollar, so `units = round(usd * 1e6)`.

Any order that needs a piece below and finds it missing on `main` builds exactly this, here:

**Migration** `api/_lib/migrations/20261218120000_agent_tabs.sql` (use `create table if not exists`, idempotent):

- `agent_tabs`: `id uuid pk default gen_random_uuid()`, `agent_id uuid not null`, `visitor_user_id uuid null`, `chain_id integer not null`, `payer text not null` (checksummed), `operator text not null`, `receiver text not null` (treasury), `payment_info jsonb not null` (from `serializePaymentInfo`), `payment_hash text not null unique`, `token_hash text not null` (sha256 hex of the tab token), `status text not null default 'opened' check (status in ('opened','active','closing','closed','expired','failed'))`, `held_units numeric(40,0) not null default 0`, `captured_units numeric(40,0) not null default 0`, `markup_bps integer not null default 0 check (markup_bps between 0 and 10000)`, `owner_payout text null`, `authorize_tx text`, `void_tx text`, `expires_at timestamptz not null` (the `authorizationExpiry`), `created_at`, `updated_at`, `closed_at`. Indexes on `(agent_id, payer, status)` and `(status, expires_at)`.
- `agent_tab_charges`: `id bigserial pk`, `tab_id uuid not null references agent_tabs(id) on delete cascade`, `amount_units numeric(40,0) not null check (amount_units > 0)`, `creator text null`, `creator_share_bps integer not null default 0`, `memo text not null default ''`, `call_id text unique`, `capture_tx text null`, `captured_at timestamptz null`, `created_at timestamptz not null default now()`. Index on `(tab_id) where capture_tx is null`.

**Service** `api/_lib/agent-tab/service.js`, exports (names fixed so callers agree):

- `agentTabConfig()` returns `{ chainId, operatorAddress, receiver, rpcUrl, maxFeeBps, settleThresholdUnits }` or `null` when `AGENT_TAB_OPERATOR_KEY` or `AGENT_TAB_TREASURY` is unset. Env: `AGENT_TAB_OPERATOR_KEY`, `AGENT_TAB_TREASURY`, `AGENT_TAB_CHAIN_ID` (default `84532`; the owner flips it to 8453), `AGENT_TAB_RPC_URL`, `AGENT_TAB_MAX_FEE_BPS` (default `8000`), `AGENT_TAB_SETTLE_THRESHOLD_USD` (default `0.50`).
- `openTab({ agentId, payer, maxUnits, visitorUserId })` returns `{ tab, paymentInfo, typedData, token }`; `token` is 32 random bytes hex, shown once, stored only as `token_hash`.
- `activateTab({ tabId, signature })`: verifies the signature off-chain with viem `verifyTypedData` against `receiveAuthorizationTypedData`, then `operatorClient(...).authorize`; sets `held_units`, `authorize_tx`, `status='active'`.
- `chargeTab({ tabId, amountUnits, creator, creatorShareBps, memo, callId })`: `normalizeCharge` against held, captured and pending; inserts one row (idempotent on `call_id`); throws `TabExhaustedError`.
- `settleTab({ tabId, closing = false })`: follows `shouldSettle`, runs `planCaptures`, one `capture` per group, stamps `capture_tx` on the charge ids of that group.
- `closeTab({ tabId })`: settle with `closing: true`, then `void`; `status='closed'`, `void_tx`.
- `getTab(tabId)` and `findActiveTab({ agentId, tabId, token })` (checks `token_hash` and `status='active'` and not within 10 minutes of expiry).

**Routes** (rate-limited with a new `limits.agentTab` in `api/_lib/rate-limit.js`, modeled on `coinbaseTopup`): `POST /api/tab/open` `{ agent_id, payer, max_usd }` → `201 { tab, typed_data, token }`; `POST /api/tab/activate` `{ tab_id, signature }` → `{ tab }`; `GET /api/tab/:id` → `{ tab, remaining_usd, pending_usd }`; `POST /api/tab/:id/close` → `{ tab, void_tx }`. Files `api/tab/open.js`, `api/tab/activate.js`, `api/tab/[id].js`; the dynamic paths need explicit entries in the `routes` array of `vercel.json` (copy the shape of `/api/agents/([^/]+)/earnings`). Off without config: `503 agent_tab_not_configured`. Added 2026-12-20 for the `/agent-tab` demo: `GET /api/tab/config` → `{ enabled, chain_id, chain_name, testnet, explorer, usdc, escrow, operator, treasury, min_usd, max_usd, max_uses, settle_threshold_usd, demo_agent_id }` (`{ enabled: false }` when off); `POST /api/tab/:id/settle` (token) pays out every pending use now; `GET /api/tab/:id` also returns `charges`, `captures` (each with `receiver_usd`, `fee_usd`, `fee_receiver`, `url`) and `returned_usd` from `tabLedger(tabId)` in the service. On a testnet tabs default to $2 and 20 uses (`AGENT_TAB_MAX_USD`, `AGENT_TAB_MAX_CHARGES`).

**Visitor header:** an embed proves it holds a tab with `x-agent-tab: <tab_id>.<token>`.

**Owner markup:** `meta.tab.markup_bps` (0 to 10000) on the agent row, payout address `meta.tab.payout_address`, falling back to the first `0x` address from `agentPayoutWallets(agentId)` (`api/_lib/agent-payout-wallets.js`). The visitor pays `price * (1 + markup)`; the markup reaches the owner as the capture fee: charge `creator = owner payout`, `creatorShareBps = floor(markup_bps * 10000 / (10000 + markup_bps))`, which must fit under the tab's signed `maxFeeBps`.

**Cron:** `api/cron/agent-tab-sweep.js`, schedule `*/5 * * * *`, added to `vercel.json` `crons` and its functions block like `api/cron/labor-escrow-sweep.js`; guarded by the same cron auth (`docs/ops/cron-auth.md`).

## Wallet MCP listing: the shared contract

The choice of what three.ws lists in Coinbase Wallet MCP lives in `docs/partners/coinbase-wallet-mcp-plugin/listing.md`: endpoint URL, transport, the tools (name, one line, price in USDC, x402 schemes accepted on Base), why each is safe for a stranger's agent, and the validate result with a date. The plugin draft sits next to it at `docs/partners/coinbase-wallet-mcp-plugin/three-ws.md`. Strong default if nobody has chosen yet: the 3D Studio MCP at `https://three.ws/api/mcp-3d` (`api/mcp-3d.js`, discovery in `api/_mcp3d/discovery.js`, prices in `api/_mcp3d/pricing.js`). The plugin spec lives upstream at `coinbase/agents` `skills/wallet-mcp/references/plugin-spec.md`; the `/plugin-review` skill it names was **not** in the public tree on 2026-12-18 (`gh api 'repos/coinbase/agents/git/trees/HEAD?recursive=1'`), so check again and fall back to a manual review against the spec's checklist.

## Base Sepolia facts

Chain 84532. USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (EIP-712 domain name `USDC`, version `2`). Same escrow and collector addresses as mainnet (escrow.js). Public RPCs: `https://sepolia.base.org`, `https://base-sepolia-rpc.publicnode.com`. Faucets: the CDP faucet through `@coinbase/cdp-sdk` (`requestFaucet`, needs the CDP key) is scriptable; the browser faucets are an owner step.

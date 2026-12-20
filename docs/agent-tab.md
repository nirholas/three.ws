# Agent Tab

A visitor signs once, without paying gas, for a ceiling such as $2 in USDC on Base. three.ws holds that money in Base's audited AuthCaptureEscrow contract, charges each use against it, pays the creators involved at every settlement, and sends the rest back to the visitor when the tab closes. If three.ws disappears, the visitor takes the money back from the escrow without us.

**Solana first.** On three.ws, visitors and owners pay with prepaid credits and Solana wallets ([AI charges](./ai-charges.md)), and nothing here changes that rail. Agent Tab is an extra Base leg for visitors who already hold USDC on Base.

**Status (2026-12-20):** built and tested, **off** until the operator switches it on. Every `/api/tab/*` route answers `503 agent_tab_not_configured` until `AGENT_TAB_OPERATOR_KEY` and `AGENT_TAB_TREASURY` are set. It passed end to end through the HTTP routes on a local fork of Base mainnet against the real escrow and USDC contracts ([run it yourself](#run-it-locally-against-a-fork)).

## For visitors

### What you sign

`POST /api/tab/open` returns EIP-712 typed data for a USDC `ReceiveWithAuthorization`. Your wallet shows it as a signature request, not a transaction, so it costs no gas. It says:

- **from:** your wallet; **to:** the escrow's token collector;
- **value:** the ceiling you chose (between $0.50 and $50);
- **valid before:** 15 minutes from now (after that the signature is useless and you open a new tab);
- **nonce:** a hash of the full tab terms, so the signature can only ever be used for this one tab, once.

The terms behind that nonce (returned as `payment_info`) fix who may charge (our operator address), where payments go (our treasury), the most a creator can get from any one payment (`maxFeeBps`, 80% by default), when charging stops (24 hours) and when refunds stop (30 days).

### What happens next

1. `POST /api/tab/activate` checks your signature, then our operator moves the ceiling from your wallet into the escrow. Our operator pays the gas.
2. Each use is recorded against the tab. A use that would go over what is left is refused with `402 tab_exhausted`; it is never charged partially.
3. Every few minutes, once the unpaid uses reach $0.50 (or the tab nears its end), they are paid out of escrow: one payment per creator, each creator getting their share, and the rest to the three.ws treasury.
4. `POST /api/tab/:id/close` pays out what was used and **voids the rest back to your wallet** in the same step. A tab you never close is settled and voided automatically 10 minutes before it expires.

### Taking your money back without us

The escrow lets the payer call `reclaim(paymentInfo)` once `authorizationExpiry` has passed (24 hours after you opened the tab). Anything still held then comes straight back to your wallet; three.ws cannot stop it. The terms you need are the `payment_info` from `/api/tab/open`:

```js
import { createWalletClient, custom } from 'viem';
import { base } from 'viem/chains';
import { ESCROW, ESCROW_ABI, deserializePaymentInfo } from './api/_lib/agent-tab/escrow.js';

const wallet = createWalletClient({ chain: base, transport: custom(window.ethereum) });
const [account] = await wallet.requestAddresses();
await wallet.writeContract({
	account,
	address: ESCROW,
	abi: ESCROW_ABI,
	functionName: 'reclaim',
	args: [deserializePaymentInfo(paymentInfo)],
});
```

## For agent owners

### Your markup

Set `meta.tab.markup_bps` on your agent (0 to 10000, so 2500 is 25%) and, optionally, `meta.tab.payout_address`. A visitor paying with a tab then pays the price times (1 + markup). Your markup reaches you as the escrow's fee leg on each payout, to `meta.tab.payout_address` or else the first `0x` address among your payout wallets ([api/_lib/agent-payout-wallets.js](../api/_lib/agent-payout-wallets.js)). With no EVM payout address the markup is not applied, so a visitor is never charged for money nobody would receive.

The markup and payout address are copied onto each tab when it opens (`markup_bps`, `owner_payout`), so changing them later never changes a tab a visitor already signed. The share of each charge that pays the markup is `floor(markup_bps * 10000 / (10000 + markup_bps))` (25% markup: 20% of the charge), which always fits under the signed 80% cap.

### Creator shares

A charge can name a creator (the avatar's maker, a skill author, a voice creator) and a share in basis points. The share is capped at the `maxFeeBps` the visitor signed. At payout, charges are grouped by creator: each creator gets one escrow capture whose fee is the sum of their per-charge shares, floored per charge; charges with no creator form one capture with no fee. Everything that is not a fee goes to the treasury.

## API

All routes are open to any origin (the tab token is the credential, never a cookie). Rate limit: 30 writes an hour per IP, and 30 opens an hour per payer wallet.

The tab token comes back once from `/api/tab/open` and is stored only as a hash. Present it as `x-agent-tab: <tab id>.<token>` (the same header an embed sends with each use), as `authorization: Bearer <token>`, or as `token` in the close body. A signed-in visitor who opened the tab may use their session instead.

### Open

```bash
curl -s -X POST https://three.ws/api/tab/open \
  -H 'content-type: application/json' \
  -d '{"agent_id":"<agent uuid>","payer":"<your 0x address>","max_usd":2}'
```

`201 { tab, typed_data, payment_info, token }`. Sign `typed_data` with `eth_signTypedData_v4` (numbers arrive as decimal strings, which wallets accept).

### Activate

```bash
curl -s -X POST https://three.ws/api/tab/activate \
  -H 'content-type: application/json' \
  -d "{\"tab_id\":\"$TAB\",\"signature\":\"$SIG\"}"
```

`200 { tab }` with `status: "active"`, `held_usd` and `authorize_tx`. Retrying is safe: a tab the escrow already holds answers the same way.

### Read

```bash
curl -s https://three.ws/api/tab/$TAB -H "x-agent-tab: $TAB.$TOKEN"
```

`200 { tab, remaining_usd, pending_usd }`. `tab` carries `status`, `held_usd`, `captured_usd`, `pending_usd`, `remaining_usd`, `expires_at` (also `reclaim_after`), and explorer links for the authorize and void transactions.

### Close

```bash
curl -s -X POST https://three.ws/api/tab/$TAB/close -H "x-agent-tab: $TAB.$TOKEN"
```

`200 { tab, void_tx, captures }`. Closing twice returns the same answer.

### Errors

| Status | `error` | Meaning |
|---|---|---|
| 503 | `agent_tab_not_configured` | Agent Tab is off on this server |
| 400 | `bad_amount` | `max_usd` outside the allowed range (the reply carries `min_usd` and `max_usd`) |
| 400 | `bad_signature` | The signature is not the payer's over these exact terms |
| 401 | `tab_token_required` | Read or close without the tab token |
| 402 | `tab_exhausted` | A use needs more than is left (`remaining_usd` in the reply) |
| 402 | `authorize_failed` | The escrow refused the money; usually the wallet does not hold the ceiling in USDC |
| 404 | `not_found` | No such tab or agent |
| 409 | `sign_window_closed` | The 15 minutes to sign have passed; open a new tab |
| 409 | `tab_not_open`, `tab_not_active`, `tab_expiring` | The tab is in the wrong state for this |
| 502 | `settle_failed`, `void_failed` | The chain did not answer; the tab stays `closing` and the sweep finishes it |

### Server code

[api/_lib/agent-tab/service.js](../api/_lib/agent-tab/service.js) exports `agentTabConfig`, `openTab`, `activateTab`, `chargeTab`, `settleTab`, `closeTab`, `getTab`, `findActiveTab`, `parseAgentTabHeader`, `canUseTab` and `sweepTabs`. No public route charges a tab: server code that bills a use calls `findActiveTab({ agentId, tabId, token })` with the visitor's `x-agent-tab` header, then `chargeTab({ tabId, amountUnits, creator, creatorShareBps, memo, callId })`. Amounts are USDC base units (6 decimals, $1 = 1,000,000). `callId` makes a retry free; two charges racing for the last of a tab cannot both pass, because the insert runs under a row lock and re-checks what is left.

Settlement never captures twice: before paying out, the service compares the escrow's own record of what was captured with ours, and if they differ (a payout landed but its receipt was lost) it captures nothing more for that tab and logs `agent_tab.capture_drift`. Closing still voids everything left to the visitor.

## Tables

Migration [20261218120000_agent_tabs.sql](../api/_lib/migrations/20261218120000_agent_tabs.sql):

- `agent_tabs`: one row per tab, the exact signed terms (`payment_info`) and their escrow hash, the token hash, `status` (`opened`, `active`, `closing`, `closed`, `expired`, `failed`), held and captured amounts, the owner markup snapshot, and the authorize and void transactions.
- `agent_tab_charges`: one row per use: amount, creator and share, memo, `call_id`, and the capture transaction that paid it (null while pending).

## The sweep

[api/cron/agent-tab-sweep.js](../api/cron/agent-tab-sweep.js), every 5 minutes, behind the shared cron secret ([docs/ops/cron-auth.md](./ops/cron-auth.md)). Each run handles up to 25 tabs: it settles tabs whose pending uses reach the threshold, settles and voids tabs within 10 minutes of expiry, finishes tabs left `closing`, and marks tabs nobody signed (or that hold nothing after expiry) `expired`. One failing tab never stops the rest, and each tab gets one JSON log line (`agent_tab.sweep`). It is an essential cron ([api/_lib/cron-profile.js](../api/_lib/cron-profile.js)) and does nothing, not even a query, while Agent Tab is off. **No cron runs in production yet** ([docs/ops/oracle-production.md](./ops/oracle-production.md)), so until the scheduler tick is scheduled, tabs settle and void only when visitors close them.

## Switching it on

| Env | Default | What it is |
|---|---|---|
| `AGENT_TAB_OPERATOR_KEY` | none (off) | Private key of the operator wallet. It pays gas and names fee receivers; it never holds visitors' money |
| `AGENT_TAB_TREASURY` | none (off) | Address that receives the platform's part of each payout |
| `AGENT_TAB_CHAIN_ID` | `84532` | Base Sepolia. Set `8453` for Base |
| `AGENT_TAB_RPC_URL` | `https://sepolia.base.org` or `https://mainnet.base.org` | Chain RPC |
| `AGENT_TAB_MAX_FEE_BPS` | `8000` | Most a creator or owner fee can take from one payout, as signed by the visitor |
| `AGENT_TAB_SETTLE_THRESHOLD_USD` | `0.50` | Pending total that triggers a payout on the next sweep |
| `AGENT_TAB_MIN_USD`, `AGENT_TAB_MAX_USD` | `0.50`, `50` | Allowed ceiling per tab |

Owner steps, in order:

1. Create a new operator key and fund it with about $5 of ETH on Base for gas (about 161k gas to hold a tab, 69k to 158k per payout).
2. Choose the treasury address.
3. Apply the migration on production and deploy ([docs/ops/oracle-production.md](./ops/oracle-production.md)).
4. Set the env above, with `AGENT_TAB_CHAIN_ID=8453`.
5. Schedule the cron tick so the sweep runs.

## Run it locally against a fork

`scripts/agent-tab-routes-fork-run.mjs` drives open, activate (a forged signature refused first), three charges plus a six-way race for the last of a tab, the sweep through the cron route, and close, all through `server/index.mjs` against a local fork of Base mainnet, and checks every balance. Use fresh keys only (`generatePrivateKey()`), never anvil's default accounts. You need a throwaway Postgres behind the local Neon HTTP proxy, set up as in [scripts/use-local-neon.mjs](../scripts/use-local-neon.mjs), with the migration applied and an `agent_identities` table.

```bash
anvil --fork-url https://base-rpc.publicnode.com --port 8547
export AGENT_TAB_OPERATOR_KEY=<fresh key> AGENT_TAB_TREASURY=<fresh address> CRON_SECRET=<random>
export AGENT_TAB_CHAIN_ID=8453 AGENT_TAB_RPC_URL=http://127.0.0.1:8547 AGENT_TAB_SETTLE_THRESHOLD_USD=0.30
export DATABASE_URL=<local proxy url>
PORT=5553 node --import ./scripts/use-local-neon.mjs server/index.mjs &
API=http://127.0.0.1:5553 RPC=http://127.0.0.1:8547 node --import ./scripts/use-local-neon.mjs scripts/agent-tab-routes-fork-run.mjs
```

On 2026-12-20 (fork block 72,752,042) it ended with the payer at $4.56 of $5.00 (exactly the $0.44 used), creator A paid $0.098 (70% of $0.14), creator B $0.20 (80% of $0.25, capped from 95% by the signed terms), the treasury $0.142, three payouts and one void, no gas spent by the payer, and five of six racing $0.30 charges accepted against $1.56 left.

### On Base Sepolia

`npm run agent-tab:sepolia` ([scripts/agent-tab-sepolia-run.mjs](../scripts/agent-tab-sepolia-run.mjs)) runs the same checks on Base Sepolia with real signatures and blocks: hold, replay refused, three payouts to two creators and the treasury, fee and over-capture refused, void, a refund from the operator float, and a payer reclaim on a 120 s tab once the chain's clock passes it. Its five fresh keys stay in `~/.config/three-ws/agent-tab/sepolia.json` (mode 600). It asks the CDP faucet when `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set; otherwise it prints the addresses to fund and exits 2. With `API` and a local `DATABASE_URL` it also drives `/api/tab/*` on a server started with the same operator and treasury. `RPC=<anvil fork of Base Sepolia> FORK_FUND=1` rehearses it locally; that rehearsal passed on 2026-12-20, and the live run waits on test funds ([plan](./partners/coinbase-agentic-finance-plan.md#agent-tab-status)).

Offline tests: [tests/agent-tab.test.js](../tests/agent-tab.test.js) (the escrow and meter helpers) and [tests/agent-tab-service.test.js](../tests/agent-tab-service.test.js) (the whole lifecycle on an in-process Postgres). Background and the original fork test: [docs/partners/coinbase-agentic-finance-plan.md](./partners/coinbase-agentic-finance-plan.md#agent-tab-status).

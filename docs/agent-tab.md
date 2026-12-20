# Agent Tab

A visitor signs once, without paying gas, for a ceiling such as $2 in USDC on Base. three.ws holds that money in Base's audited AuthCaptureEscrow contract, charges each use against it, pays the creators involved at every settlement, and sends the rest back to the visitor when the tab closes. If three.ws disappears, the visitor takes the money back from the escrow without us.

**Solana first.** On three.ws, visitors and owners pay with prepaid credits and Solana wallets ([AI charges](./ai-charges.md)), and nothing here changes that rail. Agent Tab is an extra Base leg for visitors who already hold USDC on Base.

**Status (2026-12-20):** built and tested, **off** until the operator switches it on. Every `/api/tab/*` route answers `503 agent_tab_not_configured` until `AGENT_TAB_OPERATOR_KEY` and `AGENT_TAB_TREASURY` are set. It passed end to end through the HTTP routes on a local fork of Base mainnet against the real escrow and USDC contracts ([run it yourself](#run-it-locally-against-a-fork)).

## For visitors

### In an `<agent-3d>` embed

When the site that embeds an agent adds `tab="on"`, the chat shows a small "Pay for your replies with a tab" bar above the message box:

```html
<agent-3d agent-id="<agent uuid>" tab="on"></agent-3d>
<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
```

1. Pick a ceiling: $1, $2, $5, or Other (any amount between the server's minimum and maximum, $0.50 to $50 by default). The bar says the chain, that unused money comes back on close or after 24 hours, and the owner's markup if the agent has one.
2. Open a tab. Your wallet is asked for your address, to switch to Base Sepolia or Base (added for you if it is missing), and for one signature. It is a signature, not a transaction: you pay no gas.
3. three.ws moves the ceiling into the escrow, and the bar shows "Tab: $1.00 left of $1.00" with a meter and a link to the hold transaction.
4. Chat. Each request carries your tab, and the balance left is read back after each reply. A reply on a free model costs the tab nothing.
5. Close tab returns everything you did not use to your wallet and shows the refund transaction. If the tab runs too low for another reply, the bar says "Tab used up" and offers Close and Open again; replies meanwhile follow the agent's usual rules.

The tab id and its token stay in this browser tab's session storage, so a reload keeps your tab and closing the browser tab forgets the token (you can still reclaim the money, below). With no browser wallet the bar says what you need and the agent keeps chatting as usual. When the operator has Agent Tab switched off, no bar is drawn at all.

The control is [src/agent-tab/tab-control.js](../src/agent-tab/tab-control.js), loaded only when `tab="on"`; it hands the element a fetch that adds `x-agent-tab` to every chat request. `GET /api/tab/open?agent_id=<id>` is what it reads first: `{ chain_id, chain_name, usdc, explorer, min_usd, max_usd, max_uses, markup_bps, hours }` (`max_uses` is null when tabs have no use limit), or `503 agent_tab_not_configured`. When a tab has a use limit the bar shows the replies left and, once they are used, says so and offers Close or Open again.

Try it by hand: `public/agent-3d-tab-harness.html?agent=<agent id>&brain=<the agent's paid embed model>` on a dev server that proxies to an API with Agent Tab configured. The end to end test, [tests/e2e/agent-3d-agent-tab.spec.js](../tests/e2e/agent-3d-agent-tab.spec.js), drives that page with a test wallet (a fresh key answering over an injected EIP-1193 provider) against a server on a Base Sepolia fork; its header says how to run it.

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

### What a visitor's reply costs

A visitor's tab pays for their replies on your agent's own model, on the agent page chat (`/api/chat`), agent questions (`/api/agent-ask`) and site embeds (`/api/llm/anthropic`, what `<agent-3d>` uses). Each reply is priced exactly as a credit charge ([AI charges](./ai-charges.md#who-pays-when-an-agent-uses-its-own-model): same rules, same margin, never more than the model picked), your markup is added, and the total is recorded on the tab in USDC units, rounded up to the unit. Your credits are never held and your visitor budget is never touched for a reply a tab pays. A signed-out visitor holding a tab gets your agent's own model instead of the free tier.

Before the reply starts, the server checks that the tab can cover the expected price. If it cannot, the reply falls back to the usual owner rules (your visitor budget, else a free model), and the response says why in `x-agent-tab-status`:

| `x-agent-tab-status` | Meaning |
|---|---|
| `billing` | The tab pays for this reply (`x-agent-tab-remaining` is what was left before it) |
| `exhausted` | Too little left on the tab; the owner rules answered |
| `inactive` | Not an open tab for this agent (wrong token, closed, expired, or within 10 minutes of expiry) |
| `off` | Agent Tab is not switched on for this server |
| `unused` | The reply costs nothing (a free model), so the tab is not charged |

`/api/chat` also puts the outcome in its final `done` event as `tab` (`status`, `charged_usd`, `remaining_usd`).

### Owner markup

Set it at [/spend](https://three.ws/spend): each agent card has a "Visitors who pay with a tab" block with the markup in percent and an optional payout address, a live preview of what one example message costs a visitor, what you get and what three.ws keeps, and the address that will be paid. With no EVM address it says "Add an EVM payout address to earn a markup". From code, `PATCH /api/agents/:id` with `{ "tabMarkup": { "markup_bps": 2500, "payout_address": "0x..." } }` (or `null` to clear it); the address is checksummed, `markup_bps` must be a whole number from 0 to 10000, and an API key needs the spend scope to change it. `meta.tab` is never written by a plain `meta` merge.

It is stored as `meta.tab.markup_bps` on your agent (0 to 10000, so 2500 is 25%) and, optionally, `meta.tab.payout_address`. A visitor paying with a tab then pays the price times (1 + markup). Your markup reaches you as the escrow's fee leg on each payout, to `meta.tab.payout_address` or else the first `0x` address among your payout wallets ([api/_lib/agent-payout-wallets.js](../api/_lib/agent-payout-wallets.js)). With no EVM payout address the markup is not applied, so a visitor is never charged for money nobody would receive.

The markup and payout address are copied onto each tab when it opens (`markup_bps`, `owner_payout`), so changing them later never changes a tab a visitor already signed. The share of each charge that pays the markup is `floor(markup_bps * 10000 / (10000 + markup_bps))` (25% markup: 20% of the charge), which always fits under the signed 80% cap.

Worked example at a 25% markup: a reply we price at $0.000308 costs the visitor $0.000385 (385 USDC units, rounded up). At payout the owner gets the fee, floor(385 x 20%) = 77 units, and the treasury 308, exactly our price. Rounding always favors the platform price: the owner's share is floored, so three.ws never keeps less than its own price and the visitor never pays more than one unit above price x (1 + markup).

### Creator shares

A charge can name a creator (the avatar's maker, a skill author, a voice creator) and a share in basis points. The share is capped at the `maxFeeBps` the visitor signed. At payout, charges are grouped by creator: each creator gets one escrow capture whose fee is the sum of their per-charge shares, floored per charge; charges with no creator form one capture with no fee. Everything that is not a fee goes to the treasury.

## The demo page

[/agent-tab](https://three.ws/agent-tab) ([pages/agent-tab.html](../pages/agent-tab.html), [src/agent-tab-page.js](../src/agent-tab-page.js), helpers in [src/agent-tab-page-core.js](../src/agent-tab-page-core.js)) shows the whole tab on Base Sepolia in four steps: connect a wallet, sign once for $0.50, $1 or $2 of test USDC, chat with the "Tab" agent and its avatar, then close and get the rest back. Beside the chat, "Your tab" shows what is held, spent and left and each reply with its price, and "Payouts" shows the hold, every payout split into its two legs (the treasury and the owner's markup) and the return, each with its Basescan link. "Pay out now" settles the pending replies without closing. The page reads `GET /api/tab/config`, so it says when Agent Tab is off and needs nothing in the bundle. A visitor needs a browser wallet (Coinbase Wallet is preferred when several are installed) and test USDC from the [CDP faucet](https://portal.cdp.coinbase.com/products/faucet) or the [Circle faucet](https://faucet.circle.com); the page links both when the balance is short.

To switch it on for a server already running Agent Tab on Base Sepolia (`AGENT_TAB_CHAIN_ID=84532`, an operator with a little Sepolia ETH, a model key such as `OPENROUTER_API_KEY`, since each reply is a real model call):

```bash
node scripts/agent-tab-demo-agent.mjs --owner <owner email or user id> --payout <owner address>
# then set the printed AGENT_TAB_DEMO_AGENT_ID on the server
```

The script creates (or updates) a published agent named "Tab" on `anthropic/claude-haiku-4.5` with a 20% markup to `--payout`; without `--payout` it makes a fresh payout key in `~/.config/three-ws/agent-tab/demo-payout.json` (mode 600). On a testnet each tab is capped at $2 and 20 replies (`AGENT_TAB_MAX_USD`, `AGENT_TAB_MAX_CHARGES`), because visitors pay test money for real model calls.

`npm run test:agent-tab:e2e` ([scripts/agent-tab-demo-e2e.mjs](../scripts/agent-tab-demo-e2e.mjs)) drives the page in Chromium ([tests/e2e/agent-tab-demo.spec.js](../tests/e2e/agent-tab-demo.spec.js)) against a local anvil fork of Base Sepolia, the real escrow and USDC contracts, `server/index.mjs` and Vite, with fresh keys. It needs a local `DATABASE_URL` and `LOCAL_NEON_PROXY` set up as in [scripts/use-local-neon.mjs](../scripts/use-local-neon.mjs), and Foundry's anvil. The wallet is a test provider that signs with viem; the OpenRouter call is answered by [tests/e2e/agent-tab-model-stand-in.mjs](../tests/e2e/agent-tab-model-stand-in.mjs) with fixed usage (1,200 tokens in, 80 out), loaded only into that test server. On 2026-12-20 it passed: a $2.00 tab, five replies at $0.002304 each ($0.00192 cost with the platform markup, plus the owner's 20%), "Pay out now" after two replies (treasury $0.003842, owner $0.000766), a second payout of three on close (treasury $0.005763, owner $0.001149), $1.98848 back to the payer, the payer's ETH balance unchanged, every amount matching the chain, no console errors and no sideways overflow at 390 px. [tests/agent-tab-page.test.js](../tests/agent-tab-page.test.js) pins the page's helpers offline.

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

`200 { tab, remaining_usd, pending_usd, charges, captures, returned_usd }`. `tab` carries `status`, `held_usd`, `captured_usd`, `pending_usd`, `remaining_usd`, `expires_at` (also `reclaim_after`), and explorer links for the authorize and void transactions. `charges` lists each use (`amount_usd`, `memo`, `status` `pending` or `paid`, `capture_tx`, `created_at`). `captures` lists each payout with both legs: `amount_usd` in total, `receiver_usd` to the treasury, `fee_usd` to `fee_receiver` (the owner or creator; `null` when nobody took a fee), and its explorer `url`. `returned_usd` is what the void sent back (zero until the tab closes).

### Pay out now

```bash
curl -s -X POST https://three.ws/api/tab/$TAB/settle -H "x-agent-tab: $TAB.$TOKEN"
```

`200 { tab, settled, captures, reason }`. Pays out every pending use at once, whatever the sweep threshold, so you can watch the money land without waiting for the cron. `settled: false` with `reason: "nothing_pending"` when there was nothing to pay.

### Config

```bash
curl -s https://three.ws/api/tab/config
```

`200 { enabled, chain_id, chain_name, testnet, explorer, usdc, escrow, operator, treasury, min_usd, max_usd, max_uses, settle_threshold_usd, demo_agent_id }`, or `{ enabled: false }` while Agent Tab is off. No token needed.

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
| 409 | `tab_use_limit` | The tab has taken as many uses as it may (`AGENT_TAB_MAX_CHARGES`); close it and open a new one |
| 502 | `settle_failed`, `void_failed` | The chain did not answer; the tab stays `closing` and the sweep finishes it |

### Server code

[api/_lib/agent-tab/service.js](../api/_lib/agent-tab/service.js) exports `agentTabConfig`, `openTab`, `activateTab`, `chargeTab`, `settleTab`, `closeTab`, `getTab`, `tabLedger`, `findActiveTab`, `parseAgentTabHeader`, `canUseTab` and `sweepTabs`. No route charges a tab directly. The chat routes read the visitor's header with `readTabHeader(req)` ([api/_lib/agent-tab/header.js](../api/_lib/agent-tab/header.js)) and pass it to `openAgentCharge` ([api/_lib/ai-billing.js](../api/_lib/ai-billing.js)), which calls `findActiveTab({ agentId, tabId, token })` before the reply and `chargeTab({ tabId, amountUnits, creator, creatorShareBps, memo, callId })` with the real usage after it (memo `<provider>/<model>`, creator the tab's `owner_payout` when it carries a markup). Other server code that bills a use does the same two calls. Amounts are USDC base units (6 decimals, $1 = 1,000,000). `callId` makes a retry free; two charges racing for the last of a tab cannot both pass, because the insert runs under a row lock and re-checks what is left.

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
| `AGENT_TAB_MIN_USD`, `AGENT_TAB_MAX_USD` | `0.50`, `50` (`2` on Base Sepolia) | Allowed ceiling per tab |
| `AGENT_TAB_MAX_CHARGES` | none (`20` on Base Sepolia) | Most uses one tab takes. On a testnet visitors pay with test USDC while each model call costs real money, so tabs there default to $2 and 20 uses |
| `AGENT_TAB_DEMO_AGENT_ID` | none | The agent the [/agent-tab](https://three.ws/agent-tab) demo talks to ([scripts/agent-tab-demo-agent.mjs](../scripts/agent-tab-demo-agent.mjs) creates it) |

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

The billing hook was proven the same way on 2026-12-20 against a fork of Base Sepolia (`AGENT_TAB_CHAIN_ID=84532`): a tab opened, signed and activated through the routes, one embed reply through `/api/llm/anthropic` with `x-agent-tab` answered with `x-agent-tab-status: billing` and recorded one `agent_tab_charges` row of 385 units (a $0.000308 reply plus a 25% markup) with the owner's address and a 2000 bps share; closing captured 385 units with a 77 unit fee to the owner and voided the rest. The same request without the header left the tab untouched.

Offline tests: [tests/ai-billing-agent-tab.test.js](../tests/ai-billing-agent-tab.test.js) (the billing hook, markup math and owner settings), [tests/agent-tab.test.js](../tests/agent-tab.test.js) (the escrow and meter helpers) and [tests/agent-tab-service.test.js](../tests/agent-tab-service.test.js) (the whole lifecycle on an in-process Postgres). Background and the original fork test: [docs/partners/coinbase-agentic-finance-plan.md](./partners/coinbase-agentic-finance-plan.md#agent-tab-status).

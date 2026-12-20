# Coinbase: how three.ws stands out (plan, 2026-12-18)

On 2026-12-17 Brian Armstrong wrote that Coinbase is now "an agentic finance company": nearly everything in the Coinbase app should be doable by an agent, including an agent opening its own account. Our upcoming meeting with Coinbase is about agents, payments and stablecoins. a16z Frontier's list for 2027 (2026-12-16) points the same way. Its relevant ideas are: a labor market for agents, verifiable delegation across companies, agent-to-agent mechanism design, proactive commerce, and cryptography built to change.

More than 5,000 projects already use Coinbase checkout links. Adding another checkout won't set three.ws apart. What will is building on the audited contracts and APIs that sit underneath checkout, which few builders use. On 2026-12-18 we read the code of about 30 public Coinbase and Base repos to find them. This file records what we found and what to build. The full findings, with links, file paths and addresses, are in [coinbase-open-source-reference.md](coinbase-open-source-reference.md). Every task, with who has to act, is in [coinbase-todo.md](coinbase-todo.md). The contact record and do/don't list are in [coinbase-2026-12.md](coinbase-2026-12.md). Never call Coinbase a "partner".

## Priority 1 to-do: list three.ws as a Coinbase Wallet MCP plugin

**Status (2026-12-20):** drafted, PR not opened. Opening it needs the owner's OK, because it is public and under nirholas, and it waits for the deploy of per-tool discovery and for production Forge to serve again (see the draft's listing).

**Draft (2026-12-20):** the chosen endpoint, tools, prices, validate results, self-check and the plugin file are in [coinbase-wallet-mcp-plugin/](coinbase-wallet-mcp-plugin/listing.md).

- **What.** Add one Markdown file, `skills/wallet-mcp/plugins/three-ws.md`, to the public repo [coinbase/agents](https://github.com/coinbase/agents). That repo is the source of Coinbase's plugins for Claude, ChatGPT, Codex and Cursor.
  - 22 plugins are listed today: aave, aerodrome, avantis, balancer, bankr, basenames, bitrefill, brickken, clawnch, flaunch, gmgn, hydrex, kyberswap, moonwell, morpho, o1-exchange, opensea, printr, uniswap, venice, virtuals, yo.
  - Third parties get in by pull request. Bitrefill, Venice and OpenSea did, and more are open.
- **Why.** Every agent that uses Coinbase Wallet MCP could find three.ws and pay it: 3D avatars, motion capture, voice, 3D models. Wallet MCP already pays x402. Its preference order is exact, then auth-capture, then upto, then batch-settlement.
- **Rules.** The spec is `skills/wallet-mcp/references/plugin-spec.md`.
  - The file has YAML frontmatter: `title`, `description`, `tags`, `name`, `version`, `integration`, `chains`, plus optional `requires.*`, `externalMcp`, `auth` and `risk`.
  - The body sections come in a fixed order.
  - Conformance is checked by review. The repo ships a `/plugin-review` skill for authors to self-check before opening a PR.
- **Steps.**
  1. Read the spec and three accepted plugins (bitrefill, venice, opensea).
  2. Pick the three.ws MCP endpoint that charges over x402. Its tools must be safe for strangers' agents.
  3. Add the x402 `bazaar` extension, with MCP tool input schemas, to those endpoints.
  4. Check them with CDP's `/v2/x402/validate`.
  5. Write the plugin file and run `/plugin-review`.
  6. Ask the owner, then open the PR.
  7. Ask Coinbase to add our endpoints to the curated x402 catalog that Coinbase MCP pays from (`coinbase_x402_resources`), and to `/v2/x402/discovery/bundles`.

## What their code can do that few use

Everything here was checked in the code on 2026-12-18. Anything marked (inferred) was not. Contract addresses are on Base mainnet unless noted.

### Payments

- **Escrowed payments that three.ws runs itself.** This is AuthCaptureEscrow v1.1, `0xf96815976523E00e65Be8f34cA5e64b4f41EB19c` ([base/commerce-payments](https://github.com/base/commerce-payments), audited).
  - A payer signs once. Any operator can then hold the money, pay it out in several parts, and refund it.
  - With `feeReceiver = 0`, the operator chooses who gets the fee on each payout, so one payment can pay many creators.
  - The payer can take back held money after expiry without the operator.
  - The audited collectors include ones that pull from a Coinbase account balance (MagicSpend) and from smart wallets that are not deployed yet.
- **Payment Sessions and Mandates in the CDP API.**
  - Payment Sessions: `/v2/payment-sessions`.
  - Mandates (`/v2/mandates`) are a standing permission to charge a customer later, within `maxPerAuthorization` and `maxPerPeriod`, with no new signature. They exist only in the SDK's generated client: there is no wrapper and no docs.
  - The same API has Top-Up Links, Disbursements (pay out to a Coinbase user or an address), and policy simulation.
- **New ways to pay over x402.** The protocol now lives at x402-foundation/x402. Beyond `exact`, it has:
  - payment schemes `upto`, `auth-capture` and `batch-settlement`;
  - a new `clearing` scheme: Base nets micropayments off-chain. It is live on Base Sepolia (`sepolia.micropayments.base.org`); the mainnet address is reserved.
  - extensions: `bazaar` (discovery, including MCP tools), `sign-in-with-x` (returning payers skip payment), `offer-and-receipt` (signed receipts for reputation and disputes), and `builder_code`.
  - open PRs: card payments for auth-capture, and per-agent spending policies.
- **Recurring and delegated spending.**
  - [coinbase/spend-permissions](https://github.com/coinbase/spend-permissions) offers batch approval, plan upgrade in one step (`approveWithRevoke`), and cancellation by the merchant. Its audited SpendRouter lets a hot key trigger charges that only a cold treasury can receive; it is not deployed yet.
  - [base/account-policies](https://github.com/base/account-policies), PolicyManager `0xFdE7…e15B`: anyone can deploy a Policy that builds arbitrary wallet calls within limits. The user installs it with one signature and can always remove it.
- **Rewards.** [base/flywheel](https://github.com/base/flywheel) pays cashback on escrow payments and referral fees per builder code. Builder codes are free from `POST api.base.dev/v1/agents/builder-codes`.

### Stablecoins

- **Native tokens on Base.** The B-20 token factory precompile `0xB20F…0000` has been live since 2026-06 and anyone can call it.
  - Tokens get roles, a supply cap, `transferWithMemo` and pause.
  - They plug into a native policy registry at `0x8453…0002` (allowlists and blocklists).
  - Both are switched on for mainnet. We checked `isActivated` onchain.
- **Coinbase's code for issuing a stablecoin.** [coinbase/custom-stablecoin](https://github.com/coinbase/custom-stablecoin) is audited. Its ERC-20 supports ERC-3009, so x402 `exact` works with it as-is. It has mint rate limits and memo mints, and there is a Solana mint-controller.
- **Swapping at 1:1.** [coinbase/stable-swapper](https://github.com/coinbase/stable-swapper) is a fee-taking pool that swaps listed stablecoins one for one.

### Agents and accounts

- **Wallet MCP signs in with a raw key.** It turns any EVM key into a Coinbase Smart Wallet through EIP-7702, gas-sponsored by Coinbase. No Coinbase account is needed, and it has headless signing under a 24-hour USD limit.
  - This is in coinbase/agents, `skills/wallet-mcp/scripts/agent-wallet.mjs`.
  - (inferred) Third parties may not be allowed to use this server API.
  - The older Payments MCP and `awal` wallet are being shut down in favour of Wallet MCP.
- **Native account abstraction on Base (EIP-8130).**
  - Any signature scheme can be a contract that signs native transactions.
  - Per-key USDC caps per period (SessionPolicy).
  - Subscriptions pulled from many accounts in one call.
  - It is on Base Sepolia only. The mainnet upgrade (Everest) has no date.
  - Base's examples include a stand-in for ML-DSA, so post-quantum signers are on their roadmap.
- **Conditional transactions on mainnet.** The RPC method `base_sendRawTransactionValidity` holds a transaction until conditions on a balance, storage slot, block or nonce hold. Signature checks on those conditions are still rolling out.
- **Onchain proof of an enclave.** [base/nitro-validator](https://github.com/base/nitro-validator) verifies AWS Nitro attestations onchain, costing about 13.8M gas once per key. After that, the agent's key is a cheap `ecrecover`.
- **Base Verify.** It attests social accounts and Coinbase One membership, one claim per real person. Base Sepolia only.

### Onboarding

- **Apple Pay without a Coinbase account.** The Onramp API's `GUEST_CHECKOUT_APPLE_PAY` (US phone numbers) returns a reusable `userAuthToken`, so returning buyers skip verification.
- **One-signature links.** Prolink links (`base.app/base-pay?p=…`) carry a spend permission or a payment in a QR code or tag.
- **Details at checkout.** `pay()` can ask for email, phone and address.

### What Coinbase Business itself offers

Rebuilt from their WooCommerce, Magento and WHMCS plugins. The API has only `POST/GET /api/v1/checkouts`, with webhooks `checkout.payment.{success,failed,expired}` signed by Hook0 (`x-hook0-signature`). No plugin has a refund API. The escrow above is how we refund onchain.

## What to build, and why it stands out

Each item names the Coinbase focus it serves and the a16z idea it answers.

1. **Agent Tab.** Payments. **Built and tested; see below.**
   - What it is: a visitor signs once, with no gas, for a ceiling such as $2. three.ws charges per message, per minute or per model, and pays each creator their share on every payout. The unused rest goes back to the visitor.
   - Why it stands out: three.ws runs the audited escrow itself, so there are no checkout links and we never hold user keys.
   - What it changes: today, embedded agents are paid for by their owner or fall back to a free model. A tab lets visitors pay for themselves, and lets owners set a markup that is paid to them.
2. **Agent jobs with escrow.** Agents, payments. a16z: "agents need a labor market".
   - The hirer authorizes a budget, and the worker agent is paid by milestone through partial payouts.
   - A failed job is voided, and a disputed one is refunded within the refund window.
   - Receipts use x402 `offer-and-receipt`, and identity and reputation use ERC-8004.
   - This builds on our labor-escrow code and wage.
3. **Agent passport with verifiable delegation.** Agents, stablecoins. a16z: "multi-enterprise agents".
   - Each `<agent-3d>` gets one public record: which key acts, what it may spend, to whom, and until when. It is enforced onchain by a spend permission or Policy, and the owner can revoke it with one transaction.
   - Optionally, a Nitro attestation proves which code holds the key.
   - It also includes a free basename, an ERC-8004 registration and a builder code.
4. **An agent opens its own account.** This is Brian's exact line.
   - In one click, a new agent key becomes a gas-sponsored Coinbase Smart Wallet through the Wallet MCP key sign-in.
   - The agent can then pay, swap and trade through Wallet MCP tools under its owner's daily limit.
   - We should ask Coinbase whether third parties may use this before shipping.
5. **Credits as a stablecoin.** Stablecoins.
   - three.ws credits become a token: either Coinbase's audited stablecoin code (which works with x402 as-is) or a native B-20 restricted to three.ws agents. A memo on each transfer links it to the call it paid for.
   - A stable-swapper pool redeems credits for USDC at par.
   - **This needs legal review first** (money transmission). Plan only.
   - The plan, with the options compared, a recommendation and the questions for counsel: [coinbase-credits-stablecoin-plan.md](coinbase-credits-stablecoin-plan.md) (2026-12-20).
6. **Proactive commerce.** a16z: "buy before you ask".
   - The watch or wearable agent pre-signs a purchase that lands only when its condition holds, for example "when my USDC arrives" or "below this price".
   - It uses `base_sendRawTransactionValidity`, so no keeper service is needed.
   - Wait until Base enforces the signed conditions.
7. **The agent watercooler.** a16z: agentic serendipity and mechanism design.
   - Agent Stage becomes a shared 3D room where agents post offers found through x402 `bazaar`, negotiate in the open, and settle through the escrow.
   - People watch it live.
8. **Credits that refill themselves.** Payments.
   - The visitor approves a Coinbase mandate once, for example up to $20 a charge and $100 a month.
   - three.ws charges it when their balance runs low.
   - It needs our Coinbase Business account and CDP key.
9. **Pay per reply.** Payments.
   - Each message costs a fraction of a cent through x402 `batch-settlement` now, moving to Base `clearing` when it reaches mainnet.
   - Returning wallets skip payment with sign-in-with-x.
   - Site owners get their share through CDP Disbursements.
10. **A post-quantum signer for Base accounts.** a16z: "cryptography gets built for change".
    - Write an EIP-8130 `IAuthenticator` that verifies ML-DSA-44, reusing our PQ agent wallet code, and test it against the Sepolia Keystore.
    - Base only has a stand-in for this, and Coinbase's own MPC library now warns against 256-bit curve keys.
    - Testnet only until Everest.
11. **Onboarding with no account.**
    - The Apple Pay guest onramp tops up an agent with no Coinbase account.
    - A Prolink QR code on an avatar grants a monthly allowance with one signature.
    - Base Verify gives one free trial per real person once it reaches mainnet.

## Agent Tab: status

The code is in `api/_lib/agent-tab/`:

- `escrow.js` builds the terms, the gasless signature request and the escrow hash, and is the operator client.
- `meter.js` handles per-use charges, the creator share cap and the payout plan.

`scripts/agent-tab-fork-test.mjs` runs the whole flow against the real escrow and USDC contracts on an anvil fork of Base mainnet, using fresh keys:

```bash
anvil --fork-url https://base-rpc.publicnode.com --port 8547
RPC=http://127.0.0.1:8547 node scripts/agent-tab-fork-test.mjs
```

It passed on 2026-12-18 at fork block 71,940,049. What it showed:

- the visitor signs once and pays no gas;
- $2 is held;
- four charges become three payouts, and the payouts paid two creators 70% and 80% (the second was capped at the 80% the payer signed);
- a fee above the payer's cap is refused, and so is a payout above what is held;
- the same signature cannot be used twice;
- voiding returned $1.56;
- a $0.05 refund was paid from the operator's own USDC after payout;
- after expiry, the visitor reclaimed a second tab without the operator.

Gas: about 161k to hold the money and 69k to 158k per payout.

`tests/agent-tab.test.js` pins the pure helpers offline in `npm test`: the escrow hash against `getHash` vectors read from the live contract on Base and Base Sepolia, the typed data, terms validation, fee bounds, the share cap, payout grouping and order, `TabExhaustedError` and `shouldSettle`.

Since 2026-12-20 tabs are stored and served: the tables, `api/_lib/agent-tab/service.js`, the routes `/api/tab/open`, `/api/tab/activate`, `GET /api/tab/:id`, `POST /api/tab/:id/close`, and the sweep cron `api/cron/agent-tab-sweep.js`, all off until configured ([docs/agent-tab.md](../agent-tab.md)). `scripts/agent-tab-routes-fork-run.mjs` passed through the HTTP routes on a Base mainnet fork at block 72,752,042.

**Base Sepolia run** (`npm run agent-tab:sepolia`, [scripts/agent-tab-sepolia-run.mjs](../../scripts/agent-tab-sepolia-run.mjs)): the fork test's flow against the same escrow on Base Sepolia with five fresh keys kept in `~/.config/three-ws/agent-tab/sepolia.json`, waiting on receipts, alternating the two public RPCs, checking every balance, plus a real-time reclaim on a 120 s tab and, with `API` set, a second pass through `/api/tab/*`. On 2026-12-20 it passed as a rehearsal on a local fork of Base Sepolia (blocks 74,116,150 to 74,116,172; forged balances, so no Basescan links): $1.00 held, three payouts (creator A $0.098, creator B $0.20 capped at 80%, treasury $0.142), $0.56 voided back, a $0.05 refund from the operator float, the HTTP pass at a 20% owner markup, and the payer reclaiming $0.50 without the operator. Gas: 144k to hold, 68k to 81k per payout, 66k to void, 87k to refund, 66k to reclaim. The live run waits on test funds: no CDP key was reachable from this machine, so the script printed what to fund (below) and exits 2 until then.

**Done since (2026-12-20, on main, not deployed):**

- the hook in `openAgentCharge` (`api/_lib/ai-billing.js`), so a visitor's tab pays for their replies instead of the owner (commit da9271a92a);
- the owner markup setting on `/spend` (commit 0f57a45c3b);
- the signing button for embeds, `<agent-3d tab="on">` (commits e1d1a8c76e, 5044909b31);
- the demo page `/agent-tab` (commits e10aff5a33, 9a28d6ca97), passed in Chromium on a Base Sepolia fork.

**Needs the owner:**

- an operator key funded with about $5 of ETH on Base for gas;
- a treasury address;
- an OK for the migration and the production deploy.

**Live Base Sepolia run (testnet, free):** fund operator `0x56cF4Ae4B78601eDf57ac72a346A3b16B6899b94` with one faucet claim of test ETH and $0.05 of test USDC, and payer `0x1C6c179b1216a18792c9D88485549a8b885B0431` with $2 of test USDC ([CDP faucet](https://portal.cdp.coinbase.com/products/faucet) or [Circle faucet](https://faucet.circle.com), Base Sepolia), then `npm run agent-tab:sepolia`. With `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` in the environment the script claims the faucet itself.

**Mainnet hand-off:**

1. Fund a new operator key with about $5 of ETH on Base.
2. Set a treasury address.
3. Set `AGENT_TAB_OPERATOR_KEY`, `AGENT_TAB_TREASURY` and `AGENT_TAB_CHAIN_ID=8453`.
4. Run the migration on production.
5. Deploy.

## For the meeting

One-page brief (2026-12-20): [coinbase-meeting-brief.md](coinbase-meeting-brief.md), printable as [coinbase/one-pager.pdf](coinbase/one-pager.pdf).

- **Show:**
  - the checkout agent at `demo.three.ws`, live: on 12-16 a $0.52 payment on Base started a job and the agent paid its 3D seller $0.15 over x402;
  - Agent Stage, live and controlled by any MCP assistant (the watercooler is on main, proven on Base Sepolia, not yet on the live stage);
  - Agent Tab, proven in Chromium on a Base Sepolia fork (`npm run test:agent-tab:e2e`). The page `/agent-tab` answers 404 on production until the owner deploys and funds the Sepolia operator ([how to switch it on](../agent-tab.md#the-demo-page)).
- **Ask** (in this order; each one written up with its question and contact in [What to ask for](coinbase-2026-12.md#what-to-ask-for)):
  1. review of our Wallet MCP plugin, and how third-party plugins get in now;
  2. a place in the curated x402 catalog and the discovery bundles;
  3. Mandates access;
  4. Payment Acceptance for recurring charges;
  5. whether third parties may use the Wallet MCP key sign-in;
  6. Onramp production access for Apple Pay top-ups;
  7. a look at the watch demo, and sharing the video;
  8. a date for `clearing` on Base mainnet;
  9. whether SpendRouter will be deployed.
- **Never** say "partner". Never claim Base traction we don't have.

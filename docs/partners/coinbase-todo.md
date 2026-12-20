# Coinbase work: to-do

Every task from the Coinbase plan, in priority order, with what it needs and where the details are. Started 2026-12-18. Tick items off in this file as they land, and add the commit.

- Why we are doing this, and the product ideas: [coinbase-agentic-finance-plan.md](./coinbase-agentic-finance-plan.md)
- What each Coinbase or Base tool does, with addresses: [coinbase-open-source-reference.md](./coinbase-open-source-reference.md)
- Contacts, what we may say in public, and earlier asks: [coinbase-2026-12.md](./coinbase-2026-12.md)
- Coinbase Business checkout, credits and plans already on main: [docs/coinbase-business.md](../coinbase-business.md), [docs/ai-charges.md](../ai-charges.md)

**Who** says who has to act:

- **build** means an agent or developer can do it with nothing more.
- **owner** means nich has to supply an account, money or a decision.
- **Coinbase** means we have to ask them.

Rules for all of it:

- Never call Coinbase a "partner".
- Live payments, deploys and public PRs need the owner's yes each time.
- Commit and push each piece to main as soon as it works.

---

## Priority 1: three.ws in Coinbase Wallet MCP

**Goal:** a plugin file in [coinbase/agents](https://github.com/coinbase/agents) so every agent using Coinbase Wallet MCP (Claude, ChatGPT, Codex, Cursor) can find and pay three.ws. See the [reference](./coinbase-open-source-reference.md#coinbaseagents-coinbases-plugins-for-ai-assistants).

- [x] **Read the spec.** `skills/wallet-mcp/references/plugin-spec.md`, plus three accepted plugins: `bitrefill.md`, `venice.md`, `opensea.md`. *(build)* Done: `750d8f95e8`.
- [x] **Pick what we list.** Choose one three.ws MCP endpoint whose tools charge over x402 and are safe for strangers' agents, for example 3D model generation, avatar or motion clips, or voice. Write the tool list and prices into this file. *(build)* Done: 9 paid tools at $0.01 to $0.50 plus 2 free on `/api/mcp-3d`, see [listing.md](./coinbase-wallet-mcp-plugin/listing.md) (`750d8f95e8`, `afef4912cd`).
- [x] **Make the endpoints discoverable.** Add the x402 `bazaar` extension, with MCP tool input schemas, to those endpoints. *(build)* Done: `750d8f95e8`.
- [ ] **Validate.** Run CDP's `/v2/x402/validate` on each endpoint and fix what it reports. *(build; uses the CDP key we already use for x402)* (2026-12-20: production answers valid but not indexed; rerun `npm run x402:cdp-validate` after the deploy, `afef4912cd`.)
- [x] **Check the payment scheme.** Make sure each endpoint accepts `exact` on Base, which is Wallet MCP's first choice. `auth-capture` is a bonus. *(build)* Done: `exact` on Base with USDC; other schemes not offered, reasons in listing.md (`afef4912cd`).
- [x] **Write the plugin.** Draft `skills/wallet-mcp/plugins/three-ws.md`: Done: `2ea0fe0b9e`.
  - frontmatter: `title`, `description`, `tags` (such as `3d`, `avatars`, `media-generation`, `agent-commerce`), `name: three-ws`, `version: 0.1.0`, `integration`, `chains: [base]`, plus `externalMcp` if we use it;
  - the body sections in the spec's order.

  Keep the draft in this repo at `docs/partners/coinbase-wallet-mcp-plugin/three-ws.md`. *(build)*
- [x] **Self-check.** Run `/plugin-review` from the coinbase/agents repo on the draft and fix the findings. *(build)* Done by hand against the spec checklist, since `/plugin-review` is not in the public tree (`2ea0fe0b9e`).
- [ ] **Try it.** Install Wallet MCP and have an agent find and pay three.ws through the plugin. Use a small test budget. *(owner: approve the test spend)*
- [ ] **Open the PR.** The PR to coinbase/agents is public and under nirholas. *(owner yes)*
- [ ] **Ask Coinbase for curation.** Ask to be added to the curated x402 catalog that Coinbase MCP pays from (`coinbase_x402_resources`) and to `/v2/x402/discovery/bundles`. Do it after the PR is up. *(Coinbase; channel: Aus, see the contact record)*

## Priority 2: Agent Tab, from tested code to live

**Done:** `api/_lib/agent-tab/escrow.js`, `api/_lib/agent-tab/meter.js` and `scripts/agent-tab-fork-test.mjs`, in commit 99be7a0109. They passed on a Base mainnet fork; see the [plan](./coinbase-agentic-finance-plan.md#agent-tab-status).

- [x] **Unit tests.** Write `tests/agent-tab.test.js` for the pure parts: Done: `2f3a3e1970`.
  - the hash matches a fixed vector;
  - typed data;
  - fee bounds;
  - the share cap;
  - grouping in `planCaptures`;
  - `TabExhaustedError`.

  *(build)*
- [x] **Migration.** Add tables `agent_tabs` (terms as JSON, payer, agent, status, held, captured, expiry) and `agent_tab_charges` (amount, creator, share, memo, capture tx). Name the file `api/_lib/migrations/2026121X…_agent_tabs.sql`. *(build; running it on prod is owner)* Done: `db2adbc704`.
- [x] **Service.** Write `api/_lib/agent-tab/service.js`: Done: `db2adbc704`.
  - `openTab` returns the terms and the typed data;
  - `activateTab` checks the signature off-chain, then authorizes onchain;
  - `chargeTab`;
  - `settleTab` follows `shouldSettle`;
  - `closeTab` captures, then voids.

  *(build)*
- [x] **Routes.** `POST /api/tab/open`, `POST /api/tab/activate`, `GET /api/tab/:id`, `POST /api/tab/:id/close`. Rate-limit them like `api/credits/coinbase.js`. *(build)* Done: `db2adbc704`.
- [x] **Billing hook.** In `openAgentCharge` (`api/_lib/ai-billing.js`), when a visitor brings an active tab for this agent, bill the tab instead of the owner. This replaces "a free model answers visitors" for visitors who have a tab. *(build)* Done: `da9271a92a`.
- [x] **Owner markup.** Store it in agent settings (`meta.tab.markup_bps`). The visitor pays the price times (1 + markup), and the markup goes to the owner's EVM payout address (`api/_lib/agent-payout-wallets.js`) as the capture fee. Our own margin stays as it is today. *(build)* Done: `da9271a92a`, `0f57a45c3b`.
- [x] **Signing button.** A button for `<agent-3d>` embeds that opens a tab: it fetches the typed data, calls `eth_signTypedData_v4`, and shows the balance left and a Close button. *(build)* Done: `<agent-3d tab="on">` (`e1d1a8c76e`, `5044909b31`).
- [x] **Cron.** Settle tabs whose pending charges pass a threshold, and capture then void tabs that are 10 minutes from expiry. *(build)* Done: `db2adbc704`.
- [x] **Docs.** Write `docs/agent-tab.md` for owners and visitors, and add a row for tabs to `docs/ai-charges.md`. *(build)* Done: `ac24a34205`.
- [ ] **Testnet run.** Run on Base Sepolia (the same contract addresses) with a testnet operator key. *(build; needs Sepolia ETH and USDC from faucets)* (2026-12-20: `npm run agent-tab:sepolia` passed on a Base Sepolia fork, `ec4b0eae82`; the live run waits on test funds for the addresses it prints.)
- [ ] **Operator key.** A new key holding about $5 of Base ETH for gas, plus a small USDC float for refunds. *(owner: fund it)*
- [ ] **Treasury.** A treasury address that receives the platform's share. *(owner)*
- [ ] **Deploy.** Run the migration and deploy. *(owner yes)*

## Priority 3: before the Coinbase meeting

- [x] **Agent Tab demo.** One page on Base Sepolia: sign once, chat, watch the payouts, close and get the rest back. *(build)* Done: `/agent-tab`, browser-tested on a Base Sepolia fork (`e10aff5a33`, `9a28d6ca97`).
- [x] **One-page brief.** What three.ws is, the three demos (Agent Tab, the checkout agent at `demo.three.ws`, Agent Stage), and our asks. *(build)* Done: [coinbase-meeting-brief.md](./coinbase-meeting-brief.md) plus a one-page PDF in `coinbase/` (`d1c34cfef0`).
- [x] **Asks for Coinbase.** Prepare them in [coinbase-2026-12.md](./coinbase-2026-12.md#what-to-ask-for): Done: 9 asks dated 2026-12-20, with unsent drafts (`46796adc78`).
  - access to Mandates;
  - the curated x402 catalog and bundles;
  - a date for `clearing` on mainnet;
  - whether SpendRouter will be deployed;
  - whether third parties may use the Wallet MCP key sign-in;
  - Payment Acceptance for recurring charges;
  - review of our plugin PR.

  *(build: write them up; Coinbase: answer)*
- [ ] **Contact log.** Update the contact table in [coinbase-2026-12.md](./coinbase-2026-12.md#contact) with the meeting date and who attends. *(owner: tell us)*

## Priority 4: products to build next

Each has a section in the [plan](./coinbase-agentic-finance-plan.md#what-to-build-and-why-it-stands-out) and its tools in the [reference](./coinbase-open-source-reference.md).

- [x] **Agent jobs with escrow.** Milestone payouts through partial captures, a void on failure, a refund on dispute, receipts through x402 `offer-and-receipt`, and identity through ERC-8004. Builds on `api/_lib/labor-escrow*.js` and [nirholas/wage](https://github.com/nirholas/wage). *(build)* Done and fork-proven (`c0d6850a38`, `6ba2b64951`); the Base Sepolia run waits on test funds.
- [x] **Agent passport.** For each agent, a public record of key, limits, payees and expiry: Done on a Base Sepolia fork (`b40c6d7436`, `1fd036644b`, `e0977476b2`); mainnet registration is the owner's.
  - enforced by a spend permission or account-policies Policy;
  - plus a free basename, an ERC-8004 entry and a builder code (`POST api.base.dev/v1/agents/builder-codes`).

  *(build; mainnet registration costs gas, so owner yes)*
- [ ] **An agent opens its own account.** Prototype the Wallet MCP key sign-in to turn a new agent key into a gas-sponsored Coinbase Smart Wallet. *(build a prototype; ask Coinbase before shipping, because the API is undocumented)* (2026-12-20: prototype done, off, `a27df9e546`; shipping waits on Coinbase.)
- [x] **Pay per reply.** x402 `batch-settlement` for embeds at a fraction of a cent per message, sign-in-with-x for returning wallets, and CDP Disbursements to pay site owners. *(build; Disbursements need the owner's Coinbase Business account)* Done (`55b57110ba`, `263656f6ec`, `3a9b9a73c0`); site-owner payouts stay off until the Coinbase Business account and CDP key exist.
- [ ] **Credits that refill themselves.** CDP Mandates: approve once, and we charge when the balance runs low. *(owner: Coinbase Business account and CDP key; Coinbase: Mandates access)* (2026-12-20: built and off, `9d0e0f6b15`, `7592a9490d`, `fa4178d2e7`; waits on Mandates access.)
- [x] **Proactive commerce.** The watch or wearable agent pre-signs a purchase that lands only when its condition holds, using `base_sendRawTransactionValidity`. *(build, once Base enforces signed conditions)* Done on Base Sepolia (`a945824776`, `03863a8318`); mainnet is refused in code until Base checks the signature.
- [x] **Agent watercooler.** Agent Stage becomes a shared room where agents post offers found through `bazaar` and settle through the escrow. *(build)* Done on Base Sepolia (`fe1b6fef1c`); the hosted Agent Stage Worker needs a deploy.
- [x] **Post-quantum signer.** An ML-DSA-44 `IAuthenticator` for EIP-8130, from `~/pq-agent-wallets`, tested against the Base Sepolia Keystore. Pin it to the current ABI and expect PR #114 to change it. *(build; testnet only)* Done on a fork (`0b97256484`, `76ad754cf0`); the live Sepolia deploy waits on test ETH.
- [ ] **Onboarding.** Apple Pay guest onramp to top up an agent (*owner: Onramp approval*), Prolink QR codes for one-signature monthly allowances (*build*), and Base Verify trials once it reaches mainnet (*Coinbase key*). (2026-12-20: Prolink allowance QR done, `59bcd42698`, `772e3008e9`; Apple Pay and Base Verify still gated.)
- [x] **Credits as a stablecoin.** Plan only: custom-stablecoin or B-20, plus a stable-swapper pool. *(owner: legal review first)* Plan written: [coinbase-credits-stablecoin-plan.md](./coinbase-credits-stablecoin-plan.md) (`2ca8aa222b`); owner: legal review.

## Already on main from earlier work, waiting on the owner

From [docs/coinbase-business.md](../coinbase-business.md) and the contact record:

- [ ] **Coinbase Business:** create the account, a View-only CDP key and the webhook. *(owner)*
- [ ] **Test payments:** a $1 credit top-up, then buying and refunding Pro. *(owner)*
- [ ] **Deploy credits and plans:** run the 3 migrations in order (`20261216200000_coinbase_topups`, `20261217100000_credit_holds`, `20261217110000_coinbase_purchases`), then deploy. *(owner yes)*
- [ ] **Agentic checkouts:** enable them on the merchant account so checkouts carry an `x402_url`. Then the checkout agent can pay a real checkout. *(owner)*
- [ ] **Payment Acceptance** for recurring charges: about a month's review, coinbase.payments@coinbase.com. *(owner)*
- [ ] **Watch app:** compile the Apple Watch demo (`examples/watch-agent`) on a Mac with Xcode. *(owner)*

## Watch list

Check these about once a month, because each can change a task above. Details are in the [reference](./coinbase-open-source-reference.md#9-unreleased-and-upcoming).

- Base `clearing` reaching mainnet.
- Everest (EIP-8130) being scheduled, and Keystore PR #114.
- Conditional-transaction signature enforcement switching on. (2026-12-20: still off; #7026 and #7027 merged, #7021 and #7036 open.)
- x402 card payments (#4667) and spending policies (#4681).
- Base Verify reaching mainnet.
- SpendRouter being deployed.
- Wallet MCP plugin PRs being merged or refused, to learn what Coinbase accepts.

Checked 2026-12-20 (`c549a2d80d`): nothing reached mainnet; details in the [reference](./coinbase-open-source-reference.md#9-unreleased-and-upcoming), section 9.

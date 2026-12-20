# Coinbase: contact record and co-marketing research, December 2026

Where we stand with Coinbase, what they do and do not offer for co-marketing, and what we have built to show them. Researched on 2026-12-16 from Coinbase's own documentation unless a line says otherwise.

Earlier outreach to the Base side is in [base-outreach-2026-12.md](./base-outreach-2026-12.md). How we plan to stand out with Coinbase's own tools (2026-12-18): [the plan](./coinbase-agentic-finance-plan.md), [what their open-source code can do](./coinbase-open-source-reference.md), and [the to-do list](./coinbase-todo.md). The one-page brief for the meeting (2026-12-20): [coinbase-meeting-brief.md](./coinbase-meeting-brief.md), printable as [coinbase/one-pager.pdf](./coinbase/one-pager.pdf). Programs and their status are in [crypto-programs.md](./crypto-programs.md#coinbase).

## Contact

| Date | Who | What happened | Status |
|---|---|---|---|
| 2026-12-12 | Rahul, Base | We replied publicly on X and sent a DM about x402 ([record](./base-outreach-2026-12.md)) | Waiting on a reply |
| 2026-12-15 | Aus ([@ausgentic](https://x.com/ausgentic)), Coinbase Business | We quoted their demo of a payout and a checkout link made from an Apple Watch, and asked how to reach the team about partnerships. Aus answered publicly: "They, and you, can DM me :)" | Open invitation to DM |
| 2026-12-16 | Coinbase Developer Platform team | In contact, per the owner. No message or name is recorded here yet | Add the details |

**This is contact, not a partnership.** Nothing has been agreed. Do not describe Coinbase as a partner, sponsor or supporter of three.ws.

## What we may say in public

The [CDP Terms of Service](https://www.coinbase.com/en-gb/legal/developer-platform/terms-of-service) need Coinbase's written permission first for using its logo and for wording that suggests a partnership, sponsorship or endorsement. We know this from search excerpts: the page refused our automated fetch. **Read it in a browser before any announcement.**

| Fine without asking | Ask first, in writing |
|---|---|
| "Our example uses the Coinbase Business Checkouts API" | "Partnering with Coinbase" |
| "Works with Coinbase's sandbox" | Any Coinbase or Base logo on our pages or in a video |
| Linking to and replying to their public posts | A press release that names Coinbase |
| Tutorials that name the product they use | Quoting a private message |

## What Coinbase does for co-marketing

| Route | What it is | For us |
|---|---|---|
| **Their people's own posts** | Team members post demos on X. Aus's watch demo is one | The best route today. We have a person, an invitation and something related to show |
| **Agentic Market** | Their [public directory](https://docs.cdp.coinbase.com/x402/bazaar) of paid x402 services, filled from payments settled through their facilitator | A lookup of our Base and Solana pay-to addresses returned no listings on 2026-12-16. We settle through our own facilitator. Ask whether there is another way in |
| **Wallet plugins** | [Twenty third-party plugins](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp/plugins) ship with their wallet connector, and several were contributed by outside teams | Strong placement, but the public door looks closed: see below |
| **Base Builder Grants, Base Batches** | Grants and a program with go-to-market help | Already tracked in [crypto-programs.md](./crypto-programs.md#coinbase) |
| **Hackathon tracks** | With AWS Startups they sponsored an [agent track](https://x.com/CoinbaseDev/status/2048871664428228815) at Consensus Miami in May 2026 | Watch for the next one |
| **Podcast appearances** | Coinbase Business's head, Sid Coelho-Prabhu, was [interviewed by DevNTell](https://www.devntell.com/blog/inside-the-push-for-agent-native-payments-at-coinbase-business) in September 2026. The show takes guest applications | Apply ourselves. It does not depend on Coinbase |

## What they do not do, or we could not find

- **No published co-marketing program.** We found no partner tiers, marketing funds, application form or named contact. Expect anything joint to be arranged person to person.
- **No startup case studies that we could find.** Their launch posts use their own examples. A good one from us could stand out, or it may not be something they do.
- **No open plugin submissions.** The repository that took outside plugins ([base/skills](https://github.com/base/skills)) says contributions are limited to their core team. Its wallet plugins were removed on 2026-10-27, and the pull request said open plugin submissions would need to be closed or redirected. It did not say where to. Ask Aus.
- **No Meta Pay.** We looked because the demo used Muse. We found no way for outside apps to accept Meta Pay. Muse itself can connect to Coinbase's MCP server and to others.

Not checked: the Coinbase Business and Developer Platform marketing pages, which also refused our fetch. Someone should read both in a browser.

## What we have to show

| Demo | Shows | State |
|---|---|---|
| [coinbase-checkout-agent](../../examples/coinbase-checkout-agent) | A 3D agent creates a Coinbase Business checkout mid-conversation. Assistants can shop from it over MCP | Tested offline and in a browser with Coinbase's answers simulated. **Not yet run with a real key** |
| [checkout-agent](../../examples/checkout-agent) | The buyer side: an agent that pays Coinbase Business checkouts over x402, within spending limits | Its tests simulate Coinbase. **No live payment confirmed yet** |
| [watch-agent](../../examples/watch-agent), web | Voice, a payments dial with live Solana data, taking a payment, Apple Pay top-up | As above. The dial runs on real data |
| [watch-agent](../../examples/watch-agent/watchos), Apple Watch | The same, native | Written, never compiled |

**In the product itself:** [buying credits on a Coinbase checkout page](../coinbase-business.md) is built and off. It needs our own Coinbase Business account and a key. No real payment has been made through it yet.

Together the first two close the loop: one agent creates the checkout and another pays it. That needs a live checkout, because the sandbox does not return an agent payment link.

Tutorials: [checkout agent](../tutorials/coinbase-checkout-agent.md), [watch agent](../tutorials/watch-agent.md).

Two facts worth leading with:

- **We already take USDC on Base.** On 2026-12-16 `three.ws/api/mcp` quoted 0.001 USDC per call on Base and on Solana over x402.
- **Their checkout takes USDC from Solana wallets** since [2026-10-26](https://docs.cdp.coinbase.com/coinbase-business/introduction/changelog), and their Apple Pay API can send USDC to a Solana address. Our users are on Solana, so this brings them new payers without asking anyone to change chain.

## What to ask for

Written up 2026-12-20, ordered by what a yes unlocks soonest. Each ask lists why it helps Coinbase, what we already built that uses it (state on 2026-12-20; nothing below is live in production until the owner deploys), the exact question, what a yes unlocks and who to ask. The one-page brief carries the same list, one line each: [coinbase-meeting-brief.md](./coinbase-meeting-brief.md). Solana stays our home rail throughout: every ask here is about the Base leg beside it.

### 1. Review of our Wallet MCP plugin, and how third-party plugins get in now

- **Ask.** Review the three.ws plugin for Coinbase Wallet MCP and tell us the door third-party plugins use today.
- **Why it helps them.** Agents on Wallet MCP gain 3D generation, rigging and animation they can pay for in USDC on Base, a category none of the listed plugins covers, and every call is paid x402 traffic on Base.
- **What we built.** The plugin draft [coinbase-wallet-mcp-plugin/three-ws.md](./coinbase-wallet-mcp-plugin/three-ws.md), self-checked against the spec and pinned to the code by `tests/coinbase-wallet-mcp-plugin.test.js`; the choice of nine paid tools ($0.01 to $0.50, `exact` on Base, Solana first in the same 402) in [listing.md](./coinbase-wallet-mcp-plugin/listing.md); per-tool `bazaar` discovery on `https://three.ws/api/mcp-3d` (commit 750d8f95e8, on main, not deployed). CDP's `/v2/x402/validate` returned `valid: true` on production on 2026-12-20. **Not opened yet:** `gh pr list -R coinbase/agents --author nirholas` is empty, and the PR waits for the deploy and for our 3D generation backend to recover (production Forge `degraded` on 2026-12-20; see listing.md "Production capacity"). The `/plugin-review` skill the spec names is still missing from the public tree, so the self-check was manual.
- **Question.** "base/skills closed outside plugin submissions on 2026-10-27. Is a pull request to coinbase/agents the right door now, who reviews it, and is there anything you would want changed in ours before we open it?"
- **What a yes unlocks.** Opening the PR and the paid test run: [Priority 1](./coinbase-todo.md#priority-1-threews-in-coinbase-wallet-mcp) "Open the PR" and "Try it".
- **Who.** Aus.

### 2. A place in the curated x402 catalog and the discovery bundles

- **Ask.** Add the listed 3D Studio tools to the curated catalog Coinbase MCP pays from (`coinbase_x402_resources`) and to `/v2/x402/discovery/bundles`. Send this after the plugin PR is up.
- **Why it helps them.** Coinbase MCP users get a paid 3D service that works out of the box, which shows the catalog is more than data APIs.
- **What we built.** The same endpoint and per-tool `bazaar` entries as ask 1. On 2026-12-20 CDP reported the endpoint valid but "not indexed yet"; the Agentic Market fills from payments settled through Coinbase's facilitator, and we settle through our own. Agent Stage's watercooler (commit fe1b6fef1c, run end to end on Base Sepolia, not yet deployed to the live stage) already reads Coinbase's public x402 discovery to find offers.
- **Question.** "Can the nine paid tools at `https://three.ws/api/mcp-3d` be added to `coinbase_x402_resources` and to a discovery bundle, and what does a resource have to meet to be curated?"
- **What a yes unlocks.** Agents on Coinbase MCP finding and paying three.ws without our plugin installed: [Priority 1](./coinbase-todo.md#priority-1-threews-in-coinbase-wallet-mcp) "Ask Coinbase for curation".
- **Who.** Aus.

### 3. Mandates access

- **Ask.** Turn on `/v2/mandates` for our CDP project, with a sandbox host first if there is one.
- **Why it helps them.** A working third-party integration of Mandates, which today exist only in the cdp-sdk generated client (`@coinbase/cdp-sdk` 1.65.0) with no wrapper or docs.
- **What we built.** Automatic credit refills under a mandate: [api/_lib/coinbase-mandates.js](../../api/_lib/coinbase-mandates.js), [api/_lib/credit-autorefill.js](../../api/_lib/credit-autorefill.js), `/api/credits/autorefill`, a cron and a card on `/credits` (commits 9d0e0f6b15, 7592a9490d, fa4178d2e7; tests in `tests/credit-autorefill.test.js`). Off: the routes answer `503 mandates_not_configured` and the card stays hidden. Details in [docs/coinbase-business.md](../coinbase-business.md).
- **Question.** "Is `/v2/mandates` allow-listed per account? If so, can our project be added, and is there a sandbox host we can test against before charging anyone?"
- **What a yes unlocks.** [Priority 4](./coinbase-todo.md#priority-4-products-to-build-next) "Credits that refill themselves".
- **Who.** The CDP team (in contact since 2026-12-16; no name recorded yet).

### 4. Payment Acceptance for recurring charges

- **Ask.** Start Payment Acceptance onboarding for three.ws, which recurring charges and mandates belong to (about a month's review).
- **Why it helps them.** Recurring USDC revenue from agent owners and visitors on their rails.
- **What we built.** The refill flow in ask 3 runs on it; plans and credit top-ups on a Coinbase Business checkout are built and off until the owner's account exists ([docs/coinbase-business.md](../coinbase-business.md)).
- **Question.** "What do you need from us to start Payment Acceptance onboarding, and does Mandates access come with it or need a separate request?"
- **What a yes unlocks.** The "Payment Acceptance" item under [Already on main, waiting on the owner](./coinbase-todo.md#already-on-main-from-earlier-work-waiting-on-the-owner), and with it ask 3.
- **Who.** coinbase.payments@coinbase.com. Draft below.

### 5. Whether third parties may use the Wallet MCP key sign-in

- **Ask.** Permission, and terms, for three.ws to call `/byok/challenge` and `/byok/verify` server-side, so a new agent key becomes a Coinbase Smart Wallet whose setup gas Coinbase pays.
- **Why it helps them.** It is the "an agent opens its own account" line from 2026-12-17, done by a third party, with every new agent landing in a Coinbase Smart Wallet.
- **What we built.** [prototypes/wallet-mcp-byok/](../../prototypes/wallet-mcp-byok/README.md) (commit a27df9e546): the client side, byte-for-byte against the upstream client on a fixed vector, and a fork proof on Base. Off and unshipped; no live call to Coinbase was made. The full question list is in [coinbase-wallet-mcp-byok-notes.md](./coinbase-wallet-mcp-byok-notes.md#open-questions-for-coinbase).
- **Question.** "May a third party call `/byok/challenge` and `/byok/verify` for many agents, under which terms, and with what notice before the Experimental API changes?"
- **What a yes unlocks.** [Priority 4](./coinbase-todo.md#priority-4-products-to-build-next) "An agent opens its own account".
- **Who.** Unknown; ask Aus who owns it.

### 6. Onramp production access

- **Ask.** Approve our app for Onramp in production, including the Apple Pay guest checkout, and allow-list our domain.
- **Why it helps them.** A filmed Apple Pay top-up of a 3D agent by someone with no Coinbase account.
- **What we built.** The watch agent's top-up through the Onramp API ([examples/watch-agent](../../examples/watch-agent), `src/topup.js`), tested with Coinbase's answers simulated. Apple Pay is US-only on their side.
- **Question.** "Can three.ws get production Onramp access with guest Apple Pay, and what does the review need from us?"
- **What a yes unlocks.** [Priority 4](./coinbase-todo.md#priority-4-products-to-build-next) "Onboarding" (Apple Pay guest onramp).
- **Who.** Coinbase's [Onramp onboarding](https://support.cdp.coinbase.com/onramp-onboarding); the owner applies.

### 7. A look at the watch demo, and sharing the video

- **Ask.** Show Aus the watch demo, and ask whether they would share the finished video or make one together. (Merges the earlier asks 1 and 4.)
- **Why it helps them.** It follows directly from Aus's own watch demo of a payout and a checkout link.
- **What we built.** [examples/watch-agent](../../examples/watch-agent), web: voice, a payments dial on live Solana data, and buy-ahead on Base Sepolia (commit a945824776: a payment held 77 seconds over two windows that landed in the block the USDC arrived). The native Apple Watch app is written, never compiled.
- **Question.** "Would you like to see the watch demo, and would you share the finished video, or make one with us?"
- **What a yes unlocks.** Their people's own posts, the best co-marketing route we found (above). Any Coinbase logo, or wording that suggests an agreement, still needs their written permission ([What we may say in public](#what-we-may-say-in-public)).
- **Who.** Aus.

### 8. A date for `clearing` on Base mainnet

- **Ask.** When the `clearing` scheme gets a Base mainnet operator.
- **Why it helps them.** An embed product on `clearing` from its first day on mainnet.
- **What we built.** Pay per reply runs on Solana: `<agent-3d pay="reply">` with one deposit and off-chain vouchers per reply (commits 263656f6ec, 3a9b9a73c0; proven against a local validator on 2026-12-20). It has no Base leg yet, because `batch-settlement` on Base would need its own channel store and redeem pass; `clearing` would let one deposit pay any recipient instead. On 2026-12-20 the mainnet URL in `scheme_clearing_base.md` still reads "Reserved (published at mainnet launch)" (last change dc60ffe5f6, 2026-12-17), `micropayments.base.org` has no DNS record, and `sepolia.micropayments.base.org/v1/deployment` answers for chain 84532.
- **Question.** "When will `clearing` have a Base mainnet operator, and may a third-party facilitator route payments to it?"
- **What a yes unlocks.** The Base leg of [Priority 4](./coinbase-todo.md#priority-4-products-to-build-next) "Pay per reply", and the first [watch list](./coinbase-todo.md#watch-list) item.
- **Who.** Unknown; ask Aus who owns it.

### 9. Whether SpendRouter will be deployed

- **Ask.** Whether Coinbase will deploy SpendRouter (audited March 2026) at a canonical address, or whether we should deploy it ourselves.
- **Why it helps them.** A reference integration of an audited contract they wrote.
- **What we built.** The one-scan monthly allowance (commit 59bcd42698) and the agent passport (commit b40c6d7436), both on the Spend Permission Manager and proven on forks of Base Sepolia. SpendRouter would let a hot server key trigger charges while the money can only reach a fixed treasury. On 2026-12-20 the spend-permissions README still lists "SpendRouter: TBD".
- **Question.** "Will SpendRouter be deployed at a canonical address on Base, and when? If not, is deploying the audited contract ourselves what you would recommend?"
- **What a yes unlocks.** Allowance charges from a server key that cannot redirect funds: [Priority 4](./coinbase-todo.md#priority-4-products-to-build-next) "Onboarding" (Prolink allowances) and "Agent passport"; the [watch list](./coinbase-todo.md#watch-list) item "SpendRouter being deployed".
- **Who.** Unknown; ask Aus who owns it.

### Drafts (not sent)

Nothing here has been sent. Sending is the owner's step.

**DM to Aus (asks 1 and 2).** Send only after all three hold: the plugin PR is open on coinbase/agents (owner yes), the per-tool discovery is deployed, and `curl -s 'https://three.ws/api/forge?health'` shows the 3D lanes serving again. Replace the PR link line with the real link.

```text
Hi Aus, thanks for the open invite in December. I build three.ws: 3D agents that sit on any web page and pay or get paid in USDC over x402, on Solana and on Base.

Two things, if you can point me the right way:

1. We opened a Wallet MCP plugin PR on coinbase/agents (link below). It lists our 3D Studio MCP: text or images to a 3D model, rigging, animation and mesh edits. Nine paid tools from $0.01 to $0.50, exact on Base, each with its own bazaar entry, and CDP's x402 validate passes. Who reviews third-party plugins now, and is there anything you would want changed?

2. Could those tools go into the curated x402 catalog that Coinbase MCP pays from, and into the discovery bundles? If there is a process, we will follow it.

PR: (link)

Happy to show the demos whenever suits: an agent that took a USDC payment on Base and paid a 3D seller over x402 to deliver the model, and a shared 3D stage any MCP assistant drives.
```

**Email to coinbase.payments@coinbase.com (ask 4).** Send once the owner's Coinbase Business account and CDP key exist, so the review has an account to attach to.

```text
Subject: Payment Acceptance onboarding for three.ws (recurring charges)

Hello,

I run three.ws, where people build 3D agents that live on any web page and pay or get paid in USDC. We would like to start Payment Acceptance onboarding so people can approve recurring charges: a monthly plan, and automatic credit refills under a mandate with a cap per charge and per month.

The refill flow is built and switched off until we have access. It authorizes and captures a payment session under the mandate, and credits the account only after reading the capture back from Coinbase.

What do you need from us to start the review? And does Mandates API access come with Payment Acceptance, or is it a separate request?

Thanks,
nich
three.ws
nich@three.ws
```

## Before sending a demo

- [ ] Run `npm run check` and one sandbox payment with a real CDP key
- [ ] Build the Apple Watch app in Xcode, or leave it out
- [ ] Record 30 to 60 seconds: ask, code, paid, dot lands on the dial
- [ ] Read the CDP terms in a browser
- [ ] Check the numbers again with `npm run partners:proof`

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

1. A look at the watch demo, since it follows directly from theirs.
2. How a third-party wallet plugin gets in now.
3. Onramp production access, so the Apple Pay part can be filmed with a real payment.
4. Whether they would share the finished video, or make one together.

## Before sending a demo

- [ ] Run `npm run check` and one sandbox payment with a real CDP key
- [ ] Build the Apple Watch app in Xcode, or leave it out
- [ ] Record 30 to 60 seconds: ask, code, paid, dot lands on the dial
- [ ] Read the CDP terms in a browser
- [ ] Check the numbers again with `npm run partners:proof`

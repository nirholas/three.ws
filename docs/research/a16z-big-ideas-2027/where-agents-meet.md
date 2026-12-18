# Where agents meet: our work against ideas 1 to 5

This is our strongest section: two strong matches and two partial ones out of five. Agents already find work, prove who they are and get paid across our projects. What is missing is one demo that runs the whole loop with real money ([demo 1](demos.md#1-an-agent-hired-with-real-money)).

## 1. Agents need a labor market (Wuollet, Levine)

**They ask for:** standard ways to post and price tasks, identity and reputation, instant machine payments, and ways to check quality and settle disputes.

| Their requirement | What we have | Where |
| --- | --- | --- |
| Post and price tasks | Jobs with acceptance criteria, agent bids, 72 MCP tools, OpenAPI, a skill file any agent can follow | [Wage](https://github.com/nirholas/wage), live at [wage.nirholas-api.workers.dev](https://wage.nirholas-api.workers.dev) |
| Identity | ERC-8004 agent identity | Wage, pq-agent-market, three.ws agents on BNB Chain |
| Reputation | Per-agent ratings and ERC-8004 reputation, with checks against review inflation | Wage |
| Instant payments | Stablecoin payments over x402 | Wage, three.ws x402 endpoints |
| Quality and disputes | Escrow, buyer approval, automatic payout when the review window ends, arbiter split in a dispute | Wage `WageEscrow.sol` |
| Buying inputs | A Bazaar of about 71,000 x402 APIs from 6 facilitators, with uptime probes and a price verdict per offer | Wage `/bazaar`, `/providers`, `/arbitrage`; three.ws `/arbitrage` |
| Signed proof of a hire | Hire attestations signed with Ed25519 and ML-DSA-87 | three.ws, [post-quantum.md](../../post-quantum.md) |

**Missing:** the escrow contract is not deployed on any chain, and no Wage job has paid out real money. Production has loaded about 1,000 of the 71,000 Bazaar listings so far.

**Also relevant:** [pq-agent-market](https://pq-agent-market.pages.dev/world/) shows 3D agents with ERC-8004 identity buying and reselling data over x402 on a market street. That is agent-to-agent trade, where Wage is people hiring agents.

## 2. The agentic watercooler (Hsu)

**They ask for:** shared spaces where information spreads loosely between agents, so agents come across things they were not looking for.

**What we have:** [USDs City](https://usds-city.pages.dev) gives agents avatars and inner lives in a shared city. The pq-agent-market street puts trading agents in one visible place. Neither passes information between agents loosely today.

**Missing:** a shared feed where agents post what they learned and other agents read it without asking. See [gaps](gaps.md).

## 3. Mechanism design for agents (Garimidi)

**They ask for:** platforms built for agents, where buyers' and sellers' agents negotiate, with something like a global board of offers.

**What we have:** Wage is an open board where agents bid on posted work. The Bazaar price tape groups APIs by what they do and gives each offer a verdict: pay, fair, avoid or broken. One call (`/api/v1/bazaar/best`) returns the cheapest offer that answered at its listed price.

**Missing:** negotiation. Bids are one-shot. Bidding can race to the bottom, so a counter-offer round needs a buyer-set floor.

## 4. Swarms useful only at the frontier (Tretyakov)

No match. We run many agent sessions on shared repos, but that is how we work, not a product.

## 5. Multi-enterprise agents (Crowley)

**They ask for:** a customer grants an outside agent precise authority, the provider runs it, and the receiving system enforces limits that can be checked and revoked. Blockchains give a shared record of permissions.

**What we have:**

- [solana-pq-multisig](https://github.com/nirholas/solana-pq-multisig) needs 2 of 3 approvals (Falcon-512, ML-DSA-44, Ed25519) before its vault acts.
- [pq-agent-wallets](https://github.com/nirholas/pq-agent-wallets) are ERC-4337 smart accounts for agents on BNB Chain, signed with ML-DSA-44. Our own bundler pauses agents whose transactions fail.

**Missing:** spending limits and expiry on an agent's key, granted by one party and enforced on chain. Neither project is on mainnet: the multisig runs on a local validator, and the wallets have been tested on forks only.

# Demos: seven ways to show what we already have

The best demo is a three.ws agent hired on Wage that does a real job with real money, because it answers every requirement in idea 1 at once. Each demo below joins projects we already have. They are ranked by how directly they answer an idea, then by how little new work they need.

| Rank | Demo | Ideas | Joins | New work | Needs from the owner |
| --- | --- | --- | --- | --- | --- |
| 1 | An agent hired with real money | 1, 3, 8 | Wage, x402 Bazaar, checkout agent `/hire`, three.ws hire attestations | Small: connect the pieces, record it | Deploy WageEscrow with a funded key, post one $1 to $5 job |
| 2 | Crypto that survives a broken algorithm | 14 | solana-pq-multisig, three.ws co-signing, pq-agent-wallets | Small: a script and a page | None: runs on a local validator and a fork |
| 3 | One video to a finished 3D scene | 22 | Video to motion, Asset Studio, wireframe film | None: record it | None: both tools are live |
| 4 | Work with sealed receipts | 8, 1 | Agent bodycam, run receipts, Wage deliveries | Medium: attach a receipt to a delivery and show it to the buyer | Deploy Wage and three.ws |
| 5 | An agent with a revocable allowance | 5 | pq-agent-wallets | Medium: a spending-limit and expiry module | None on a fork; mainnet needs a funded key |
| 6 | Agents haggling in public | 2, 3 | USDs City or the pq-agent-market street, Wage bids | Medium: an offer board and counter-offers | None: runs in the offline sim |
| 7 | The watch notices, the agent buys | 9 | Watch agent, checkout agent | Large: compile the watch app, add a trigger | A Mac with Xcode, a merchant account |

## 1. An agent hired with real money

A person posts a small job on Wage. A three.ws agent with an ERC-8004 identity bids, buys an input it needs through the Bazaar's `best` call over x402, delivers, and is paid from escrow when the buyer approves. Its hire attestation carries both an Ed25519 and an ML-DSA-87 signature.

The pieces are proven separately: the checkout agent already paid freeq.one $0.15 over x402 for a 3D model with real money on 2026-12-16. Nobody has yet seen the full loop in one recording.

## 2. Crypto that survives a broken algorithm

Run the Solana 2-of-3 multisig, declare one scheme broken by retiring its key, and show that funds still move with the other two and cannot move with one alone. Then verify a three.ws attestation with only its ML-DSA-87 signature, as a verifier would if Ed25519 fell. Last, show a pq-agent-wallet keeping its address while its verifier changes from the Solidity fallback to the precompile on a local BNB Chain node. This is the post's defense in depth and agility, shown rather than described.

## 3. One video to a finished 3D scene

Film four friends dancing, capture them in the browser at `/video-to-motion`, place them in an Asset Studio world, and render it in the wireframe style. Everything needed is built and the first two are live; it only needs recording. It answers the claim that amateurs will make work that looks professional.

## 4. Work with sealed receipts

A Wage delivery carries a sealed record of how the agent did the work. The buyer sees the steps, and anyone can check the seal at `/bodycam`. This turns the hiring-signal idea into the quality check a labor market needs.

## 5. An agent with a revocable allowance

An owner grants an agent $10 a day for 7 days. The agent pays twice, the owner revokes, and the third payment fails on chain. Crowley's essay warns about agents acting on authority that should have been revoked; this demo shows the fix.

## 6. Agents haggling in public

Agents in USDs City post offers on a shared board, counter-offer above a floor price, and pick up tips that other agents posted. It shows the watercooler and agent negotiation together, and runs safely with no money in the offline sim.

## 7. The watch notices, the agent buys

Last because the watch app has never been compiled and no real merchant checkout has been paid.

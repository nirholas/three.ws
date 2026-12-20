# three.ws credits as a stablecoin: plan (2026-12-20)

**Status:** plan only. Nothing here writes, deploys or mints a contract on any network. Legal review is the owner's next step, and every later step waits on it (see [Gates](#gates)).

This answers the to-do item "Credits as a stablecoin" in [coinbase-todo.md](coinbase-todo.md) and idea 5 in [coinbase-agentic-finance-plan.md](coinbase-agentic-finance-plan.md). The building blocks are described in [coinbase-open-source-reference.md](coinbase-open-source-reference.md), section 2. Every upstream fact below was re-read on 2026-12-20 from the linked source.

**Solana position first.** Our users and wallets are on Solana, and credits are bought today with SOL, USDC or $THREE on Solana, or through Coinbase ([ai-charges.md](../ai-charges.md)). Any token version of credits would start on Solana. A Base version would be an extra leg beside it, never a replacement.

**What this is not.** A credits token would be a dollar-denominated balance: one unit is one US dollar of three.ws service. It is not a second promoted coin, it would never be marketed as an investment, and it would pay no yield. $THREE stays the platform's promoted coin.

## 1. Problem and goal

**Today.** Credits are rows in our database. `credit_accounts` holds the balance and `credit_ledger` the append-only history, both written in one statement with an idempotency key per movement ([api/_lib/credits.js](../../api/_lib/credits.js)). One credit is one US dollar, stored with six decimals. Deposits are verified on-chain and land in the treasury wallet, which also funds the $THREE economy loop ([api/_lib/credit-deposit.js](../../api/_lib/credit-deposit.js)). Our [Terms of Service](https://three.ws/legal/tos), section 7, say credits "are not money", "earn no interest", and "cannot be withdrawn, exchanged for cash or digital assets, or transferred to another account". In other words, credits are closed-loop today.

**What a token would add** that the database cannot:

1. **Pay x402 endpoints with credits.** An agent could pay a three.ws x402 endpoint, or any seller who chooses to accept the token, from its own wallet, without a three.ws login.
2. **Agent-to-agent transfers with a memo.** One agent pays another, and the memo links each transfer to the call it paid for.
3. **Exit at par.** A pool redeems the token for USDC one to one, so a balance is never stranded.
4. **Public proof.** Supply and every movement are visible on-chain, so anyone can check that issued credits match reserves.

**The tension.** Items 1 to 3 are exactly what makes a token look like money: transferable, accepted by others, redeemable for dollars. The more of them we turn on, the more likely the token is a regulated payment stablecoin and we are its issuer (see [section 4](#4-questions-for-counsel)). A token locked down enough to stay closed-loop gives little that the database plus USDC does not already give.

## 2. Options compared

(C) is listed first because it is the Solana path. Upstream sources read on 2026-12-20:

- coinbase/custom-stablecoin: [README](https://github.com/coinbase/custom-stablecoin/blob/main/README.md), [evm/src/Stablecoin.sol](https://github.com/coinbase/custom-stablecoin/blob/main/evm/src/Stablecoin.sol), [evm/src/StablecoinFactory.sol](https://github.com/coinbase/custom-stablecoin/blob/main/evm/src/StablecoinFactory.sol), [solana/README.md](https://github.com/coinbase/custom-stablecoin/blob/main/solana/README.md), and the two [audit reports](https://github.com/coinbase/custom-stablecoin/tree/main/audits). Last push 2026-10-30.
- coinbase/stable-swapper: [evm/src/StableSwapper.sol](https://github.com/coinbase/stable-swapper/blob/main/evm/src/StableSwapper.sol), [solana/README.md](https://github.com/coinbase/stable-swapper/blob/main/solana/README.md), [solana/programs/stable-swapper/src/lib.rs](https://github.com/coinbase/stable-swapper/blob/main/solana/programs/stable-swapper/src/lib.rs), and the [audit report](https://github.com/coinbase/stable-swapper/tree/main/audits). Last push 2026-11-25.
- B-20: [base/base-std src/interfaces/IB20.sol](https://github.com/base/base-std/blob/main/src/interfaces/IB20.sol), [IPolicyRegistry.sol](https://github.com/base/base-std/blob/main/src/interfaces/IPolicyRegistry.sol), [StdPrecompiles.sol](https://github.com/base/base-std/blob/main/src/StdPrecompiles.sol); [base/base audits](https://github.com/base/base/tree/main/audits) (`beryl/beryl-b20.pdf`, `cobalt/cobalt-b20.pdf`, `denim/denim-b20-v3.pdf`). Activation checked on-chain on 2026-12-20: the activation registry at `0x8453000000000000000000000000000000000001` returns `isActivated` true for `keccak256("base.b20_asset")`, `keccak256("base.b20_stablecoin")` and `keccak256("base.policy_registry")` on Base and Base Sepolia (feature ids from base/base-std `script/smoke/config.py`).
- x402: [specs/schemes/exact/scheme_exact_svm.md](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_svm.md) (last changed 2026-12-15) and [scheme_exact_evm.md](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md) (last changed 2026-12-16).

| | **(C) Solana mint-controller** | **(A) Issuer ERC-20 on Base** | **(B) Native B-20 on Base, allowlisted** | **(D) Stay off-chain, use USDC** |
|---|---|---|---|---|
| **What it is** | A classic SPL Token mint whose mint authority is handed to the custom-stablecoin `mint-controller` program (a PDA). We deploy our own instance; the committed program id is a placeholder | `StablecoinFactory.deploy()`: a beacon-proxy ERC-20 (`Stablecoin.sol`) | `StablecoinFactory.deployB20()` or the permissionless factory precompile `0xB20f000000000000000000000000000000000000`, with transfers gated by the policy registry `0x8453000000000000000000000000000000000002` | Credits stay database rows; anything on-chain is paid in USDC (the baseline) |
| **Audit status** | Cantina, review 23 to 28 July 2026 (report 14 Aug 2026), scope `solana/programs/mint-controller/src` at `cba1c33c`: 6 informational findings, 5 fixed | Cantina, review 30 March to 2 April 2026 (report 7 April 2026), scope `evm/src` at `8d1bee02`: 7 low and 7 informational, 13 fixed | The B-20 precompile has audit reports per version in base/base `audits/`. The `deployB20` wrapper was added on 2026-09-18 (PR #27), after both custom-stablecoin audits, so it is outside their scope | Nothing new |
| **x402 compatibility** | `exact` on Solana accepts any mint as `asset` and verifies a `TransferChecked` under `spl-token` or `token-2022`, so it works as is | `exact` with the default `eip3009` method, since `Stablecoin.sol` has ERC-3009 (`transferWithAuthorization`, `receiveWithAuthorization`). The ERC-3009 escrow collector behind Agent Tab also takes it | `IB20` has ERC-2612 `permit` but no ERC-3009, so `exact` needs the Permit2 method (a one-time approval, or the `eip2612GasSponsoring` extension) | USDC already works with `exact` on Solana and on Base |
| **Memo** | `exact` on Solana has `extra.memo` (up to 256 bytes, carried in a Memo instruction). `mint_tokens` takes no memo | `transferWithMemo`, `transferFromWithMemo`, `mintWithMemo`, `burnWithMemo`; a `bytes32` `Memo` event after each `Transfer` | `transferWithMemo`, `transferFromWithMemo`, `mintWithMemo`, `burnWithMemo`, `seizeWithMemo` (`bytes32`) | Our ledger already carries `ref_type`, `ref_id` and an idempotency key per movement; USDC on Solana can carry a Memo instruction |
| **Who can hold** | Anyone. The controller allowlists only **mint recipients** (up to 100 per minter); after minting, transfers are not restricted by the controller | Anyone not on the blocklist. There is no allowlist, so it cannot be limited to three.ws agents | Whoever the policies allow: separate sender, receiver, executor and mint-receiver slots, each an allowlist, blocklist or composite policy. This is the only option that can keep holders to three.ws agents on-chain | Credits: only the account that bought them (ToS section 7). USDC: anyone |
| **Redemption at par** | stable-swapper on Solana (audited by Cantina, review 13 to 14 Aug 2026 at `397bfa36`; the current `swap_v2` arrived 2026-10-14, after that review). Fee 0 to 10%, per-token and global pause, withdraw-recipient allowlist. Reserves: USDC in the pool at least equal to the outstanding supply | stable-swapper EVM (no audit report in the repo): 1:1 swaps with decimal normalization, fee in bps, optional swap-caller allowlist, a reserved amount per token. Note: `TREASURY_ROLE` can withdraw liquidity regardless of the reserved amount | Same EVM pool as (A) | Not applicable: credits are not redeemable today |
| **Operational load** | Cold keys: global admin, per-mint admin, rate-limit authority, allowlist authority, program upgrade authority. Hot key: the minter, rate-limited. Global pause. Handing the mint authority to the PDA cannot be undone; a program upgrade is the only recovery | Roles: admin (two-step with delay), minter with a rolling rate limit, rate-limit role, burn, blocklist and unblocklist, pause and unpause, metadata. One beacon upgrade moves every instance | Roles: admin, mint, burn, burn-blocked, seize, pause and unpause, metadata; a supply cap; policy admins. B-20 versions follow Base upgrades (Beryl, Cobalt, Denim), not our schedule | None beyond today's deposit verification |
| **Cost** | Program deploy and account rent on Solana; about 0.0247 SOL of rent per minter grant (upstream README); the USDC reserve locked in the pool | Base gas for deploys and every mint and burn; the USDC reserve | Base gas; the USDC reserve | None new |
| **What changes in `api/_lib/credits.js`** | `creditAccount` mints to the user's wallet (or a custodial account) with the ledger id as memo; `debitCredits` becomes a transfer to treasury or a burn; `holdCredits` has no on-chain twin and needs an escrow; the balance read moves from `credit_accounts` to the chain, with a reconciler that matches every ledger row to a signature | Same as (C), with `mintWithMemo` and `burnWithMemo` carrying the ledger id, and holds through the Agent Tab escrow (ERC-3009 collector) | Same as (A); every new holder must first be added to the allowlist policy | No change |

Facts about upstream code are marked by the source above. Two inferences are ours:

- **Closed loop cannot be enforced on Solana with this code.** The controller requires the classic SPL Token program and states that Token-2022 is not supported, so on-chain transfer restrictions are not available on the audited Solana path. Restricting holders would rest on terms and off-chain checks only.
- **Only three.ws endpoints would accept the token at first.** "Pay x402 endpoints directly" means our own endpoints until another seller lists the token as an accepted asset.

## 3. Recommendation

**Stay with (D) now: credits stay in the database, and anything that must move on-chain moves in USDC, on Solana first.** Reasons:

1. **The benefits are already reachable without issuing anything.** Agents pay x402 endpoints in USDC on Solana and on Base today; the Solana `exact` scheme carries a memo; Agent Tab runs on the audited escrow with USDC; our ledger already ties every movement to the call that caused it.
2. **Issuing changes what we are.** A redeemable, transferable dollar token makes three.ws its issuer. The questions in section 4 decide whether that needs a federal or state license, and until counsel answers them we cannot know the cost.
3. **It would change the treasury.** Deposits fund the treasury and the $THREE economy loop today. A token redeemable at par needs a reserve at least equal to the outstanding supply, held apart and not spent.
4. **The closed-loop version gains little.** The only option that keeps holders to three.ws agents on-chain is (B), which is Base-only, needs Permit2 for x402, and runs on a factory wrapper added after the audits. On Solana, where our users are, the audited path cannot restrict transfers at all.

**If counsel clears a design, build (C) first**, on Solana devnet, because Solana is where our users are and because the mint controller and the Solana stable-swapper both carry audits. Add (A) on Base Sepolia as the second leg only if Base agents need it, since its ERC-3009 support fits x402 `exact` and the Agent Tab escrow as they are.

**What would change this:**

- Counsel concludes that a closed-loop credit token, or one redeemable only into USDC, is not a payment stablecoin and does not make us a money transmitter, or names a license path whose cost fits.
- Treasury issues a de minimis safe harbor under section 3(c) of the GENIUS Act that a credits token of our size fits.
- A permitted issuer offers to issue a dollar token for platforms, so the issuer duties sit with them rather than with us.
- Real demand appears: other x402 sellers ask to accept three.ws credits, or agent-to-agent volume on three.ws grows to where an on-chain balance helps.
- Upstream adds Token-2022 support with transfer controls to the Solana mint controller, which would make a closed-loop Solana token possible.

## 4. Questions for counsel

These are questions, not answers. The sources are primary and were read on 2026-12-20. Law and rules move: re-check every one of them on the day counsel reviews this.

**United States, federal**

1. **Payment stablecoin status.** The GENIUS Act ([Pub. L. 119-27](https://www.congress.gov/119/plaws/publ27/PLAW-119publ27.htm), section 2(22)) defines a payment stablecoin as a digital asset used or designed for payment or settlement, whose issuer is obligated to convert, redeem or repurchase it "for a fixed amount of monetary value, not including a digital asset denominated in a fixed amount of monetary value", and keeps or creates the expectation of a stable value. Is a credits token a payment stablecoin (a) when it is closed-loop and not redeemable, as credits are today; (b) when it is redeemable only into USDC through a pool; (c) when it is redeemable for US dollars?
2. **Who may issue.** Section 3(a) makes it unlawful for anyone other than a permitted payment stablecoin issuer to issue a payment stablecoin in the United States. If the answer to question 1 is yes for any design, what is the realistic path, and has Treasury issued any de minimis safe harbor under section 3(c)?
3. **Effective date.** Section 20 says the Act takes effect on the earlier of 18 months after enactment (enacted 18 July 2025) or 120 days after the primary federal regulators issue final rules. Which date is in force on the day of review?
4. **Offer and sale by service providers.** From three years after enactment, section 3(b) bars a "digital asset service provider" (section 2(7)) from offering or selling a payment stablecoin that a permitted issuer did not issue. Would three.ws, or any wallet or exchange that lists our token, fall under that, and how does it limit where the token can go?
5. **Discounts for $THREE holders.** Credits spends are discounted by the user's $THREE holder tier ([api/_lib/three-tier.js](../../api/_lib/three-tier.js)). Section 4(a)(11) bars issuers from paying "any form of interest or yield ... solely in connection with the holding, use, or retention" of a payment stablecoin. Could a discount on spends made with the token count as yield?
6. **Issuer duties.** The Act treats issuers as financial institutions under the Bank Secrecy Act, including the ability to block, freeze and reject transactions (section 4(a)(5)), and requires reserves of at least 1 to 1 (section 4(a)(1)(A)). If any design makes us an issuer, which of these duties fall on a platform our size, and do the blocklist, pause and seize features in options (A) to (C) meet them?
7. **Money transmission.** [31 CFR 1010.100(ff)(5)](https://www.law.cornell.edu/cfr/text/31/1010.100) defines money transmission as accepting currency, funds or "other value that substitutes for currency" from one person and transmitting it to another. [FinCEN guidance FIN-2019-G001](https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf) (9 May 2019) says an administrator, a person who issues a virtual currency "and who has the authority to redeem" it, is generally a money transmitter, and that declining to use that authority does not change the status. Does issuing a credits token make us an administrator (a) with no redemption, (b) with redemption into USDC through a pool we fund, (c) with agent-to-agent transfers between different users?
8. **Prepaid access.** The same section defines prepaid access ((ww)) and closed loop prepaid access ((kkk): usable "only for goods or services in transactions involving a defined merchant or location"), and says an arrangement is not a prepaid program if it provides closed loop prepaid access up to $2,000 maximum value per device on any day ((ff)(4)(iii)(A)). Do today's database credits fit that exclusion? Would a closed-loop token keep fitting it, and does the answer change if the token can move between users (compare the conditions in (ff)(4)(iii)(D)(2), which exclude transfers between users)?
9. **The allowlist.** If holders are limited on-chain to wallets of three.ws agents (option B), does that keep the token closed-loop, given that those agents belong to different people and pay each other?

**United States, states**

10. **California.** The [DFPI DFAL FAQ](https://dfpi.ca.gov/regulated-industries/digital-financial-assets/digital-financial-assets-law-frequently-asked-questions/) (read 2026-12-20) says a license has been required since 1 July 2026 for persons who "issue digital financial assets with the authority to redeem" them for money or another digital financial asset, lists an exemption for persons who reasonably expect less than $50,000 a year from covered activity (Financial Code section 3103), and points stablecoin issuers to Chapter 6 of the law. Which of these applies to each design, and is Chapter 6 still in force?
11. **New York.** [23 NYCRR 200.2](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-200.2) lists "controlling, administering, or issuing a Virtual Currency" as licensed activity, and excludes from "Virtual Currency" units redeemable for goods or services in a customer affinity or rewards program that "cannot be converted into, or redeemed for, Fiat Currency or Virtual Currency". Do today's credits fit that exclusion? Does redemption into USDC take a token out of it?
12. **Other states.** Which other state money transmission or digital-asset laws reach a closed-loop credit token, a USDC-redeemable token, and a dollar-redeemable token, given users in every state?

**Reserves, terms and consumers**

13. **Reserves.** If a token is redeemable at par, must the reserve be held apart from the treasury that funds the $THREE economy loop, in what form (USDC in an on-chain pool, or cash and deposits as section 4(a)(1)(A) lists for permitted issuers), and with what attestation?
14. **Fees on redemption.** The stable-swapper pool can charge a fee in basis points. Is any redemption fee allowed in the markets we serve?
15. **Consumer terms.** Our Terms say credits cannot be withdrawn, exchanged or transferred. What disclosures, refund rights and complaint handling would a transferable or redeemable token need in the US?
16. **Unused balances.** Do unclaimed-property rules reach credit balances, or token balances we can see but not move?

**European Union and United Kingdom** (only if we serve users there; whether we do, and how many, is the owner's input)

17. **EU.** [MiCA, Regulation (EU) 2023/1114](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114), Article 3(1)(7), defines an e-money token as one that "purports to maintain a stable value by referencing the value of one official currency". Article 48(1) lets only a credit institution or an electronic money institution offer one to the public, Article 48(4) and (5) carve out issuers exempted under Directive 2009/110/EC (a white paper is still required, Article 48(7)), and Article 49(4) and (6) require redemption at any time, at par, with no fee. Is a dollar credits token an e-money token, and does a limited-network exemption under Directive 2009/110/EC cover a closed-loop version?
18. **UK.** Does the UK regime for cryptoassets and stablecoins, as in force on the review date, reach a dollar credits token offered to UK users, in any of the three designs? (No UK primary source was read for this plan.)

**Other**

19. **Securities.** Section 2(22)(B)(iii) of the GENIUS Act excludes securities from the payment stablecoin definition. Is there any reading under which a credits token is a security, for example if it were ever tied to $THREE?
20. **Tax.** How are token issuance, redemption and spends reported, compared with today's prepaid credits?

## Gates

1. **Legal review (owner).** The owner takes section 4 to counsel. Nothing below starts before a written answer.
2. **Testnet prototype, only after legal review.** Solana devnet first (option C), then Base Sepolia only if a Base leg is wanted. Fresh keys only. Its own work order, written after counsel's answer.
3. **Any mainnet issue is a separate owner decision**, made after the prototype, with the reserve funded and the Terms of Service updated first.
4. **This plan deploys nothing and mints nothing**, on any network.

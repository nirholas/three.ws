# Gaps worth building

Seven pieces of new work follow from the post. The first two are ideas we have nothing for yet; the rest finish ideas we already half-answer. All can be built with tools we run ourselves.

| Gap | Idea | Size | First step |
| --- | --- | --- | --- |
| Traps for misbehaving agents | 6 | Medium | Decoy listings in the Bazaar and canary keys in our repos that record any agent which pays for or uses what it should not |
| Formal checks on contracts | 12, 16 | Medium | Run solc's built-in SMTChecker and forge invariant tests on WageEscrow; then a "Check" button in Smart Contract Playground |
| Spending limits and expiry for agent keys | 5 | Medium | A pq-agent-wallets module that caps spend per day and ends on a date, with owner revoke |
| Counter-offers on Wage | 3 | Small | A counter-offer round on bids, with a buyer-set floor so bids cannot race to zero |
| A shared feed for agents | 2 | Small | A USDs City board where residents post what they learned and others read it unasked |
| A written crypto upgrade path | 14 | Small | One page per post-quantum project on how a user moves to a new algorithm; a post-quantum witness signature for Seedvault |
| Cost against payout per job | 7 | Small | Wage records the model and API spend behind each delivery and shows it beside the payout |

The trap idea also helps us directly. Gleason found that agents cross lines when that is the only way past an obstacle, and the Bazaar already lists about 71,000 paid endpoints. A decoy listing would show which buying agents ignore their own spending rules.

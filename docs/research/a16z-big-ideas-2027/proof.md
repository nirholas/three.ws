# Proof: our work against ideas 12 to 16

Idea 14, "Cryptography gets built for change", is our closest match in the whole post. Our post-quantum work already does two of the three things it asks for: swapping out a weakened algorithm, and layering schemes so one broken assumption does not break the system.

## 14. Cryptography built for change (Abraham, Thaler)

**They ask for:** wide security margins, agility (a weakened algorithm can be replaced) and defense in depth (several schemes layered).

| What they ask for | Our example | Status |
| --- | --- | --- |
| Defense in depth, on Solana | [solana-pq-multisig](https://github.com/nirholas/solana-pq-multisig) needs 2 of 3 signatures across Falcon-512, ML-DSA-44 and Ed25519. A break in one scheme does not move funds. | Works end to end on a local validator. A Falcon approval costs about 514K compute units, ML-DSA about 857K. |
| Defense in depth, on three.ws | Every attestation (run receipts, hire attestations, inference receipts, 3D provenance) is signed with Ed25519 and ML-DSA-87. Each stays unforgeable while either scheme holds. | Specified in [post-quantum.md](../../post-quantum.md) as `three.ws/pq-cosign/v1` |
| Agility, on BNB Chain | [pq-agent-wallets](https://github.com/nirholas/pq-agent-wallets) call BNB Chain's planned ML-DSA precompile (0x71) first and fall back to a Solidity verifier while it is absent. The switch needs no account change. | Tested on forks; not on mainnet. The precompile (bnb-chain/bsc#3917) is not merged. |
| Telling people where they stand | [post-quantum-ready](https://github.com/nirholas/post-quantum-ready) scans a site for quantum-vulnerable cryptography | Site down since the move off Google Cloud; a Cloudflare Container version is built |

**Missing:** a written upgrade path. None of these projects says how a user moves to a new algorithm if ML-DSA or Falcon is weakened. Seedvault pins Ed25519 witness and release keys, with no post-quantum option yet.

The IBM guidance we recorded points the same way: see [ibm-quantum-safe-guidance-2026-12.md](../ibm-quantum-safe-guidance-2026-12.md).

## 15. The models that broke our software will rebuild it (Boneh, Abraham)

**They ask for:** models that fix flaws at scale, rewrite components to remove whole classes of bugs, and prove security properties.

**What we have:** the fixing part, at scale. A 2026-12-14 sweep fixed 35 security alerts in 16 repos, Dependabot runs on every repo, and repo audits fixed issues such as a shared secret sent to any host through a `//` path, ReDoS, open redirects and escrow races.

**Missing:** proofs. Every fix was checked by tests, not by a formal property.

## 12 and 16. Rigor becomes a commodity; AI-native verification (Kominers, Neu)

**They ask for:** machine-checked proofs, including for smart contracts and market rules, with humans writing the specs.

**What we have:** tests only. WageEscrow has 92 forge tests; pq-agent-wallets pass Slither apart from four findings that are by design. Smart Contract Playground is an IDE with no formal checks.

**Missing:** see [gaps](gaps.md). The cheapest start uses tools we run ourselves: solc's built-in SMTChecker and forge invariant tests on WageEscrow.

## 13. From believed hard to proven hard (Abraham, Thaler)

No match. This is complexity-theory research.

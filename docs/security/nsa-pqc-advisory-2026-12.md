# NSA post-quantum advisory (December 2026): sources and what they mean for three.ws

Collected 2026-12-03. Every link below was opened on that date unless it is
marked otherwise. The NSA site (`nsa.gov`, `media.defense.gov`) returns HTTP 403
to automated fetches, so the NSA press release and advisory text were read from
copies pasted into the session, and the advisory PDF link is recorded as given.

Companion documents in this repo:

- [crypto-inventory.md](crypto-inventory.md): step 1 of the advisory applied to
  three.ws (what cryptography runs where, and its status).
- [../post-quantum.md](../post-quantum.md): the `three.ws/pq-cosign/v1`
  ML-DSA-87 co-signature on every platform attestation.

## 1. What happened

On 2026-12-02 three US documents came out together:

1. **NSA press release**, "NSA Advises Immediate Transition to Post-Quantum
   Cryptography to Protect National Security Systems". It tells owners,
   operators and vendors of National Security Systems (NSS) to accelerate the
   move to post-quantum cryptography (PQC) immediately. The trigger: "Frontier
   SI companies have engaged with the U.S. government to responsibly disclose
   recent discoveries that impact the security of some cryptographic systems
   currently in use." It names no company and no algorithm.
   https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/
2. **NSA Cybersecurity Advisory PP-26-4956**, "Immediate Actions to Push Toward
   Post-Quantum" (7 pages, Ver 1.0, December 2026). Six ordered actions,
   summarised in section 2 below. It sets no new deadline.
   https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF
3. **Joint statement from ONCD, NSA and CISA**, "Joint Statement on Recent
   Advances in Cryptographic and Cybersecurity Capabilities". Key line: "Our
   current assessment, in consultation with these technology companies, is that
   recent SI advances do not present an immediate and widespread threat to that
   cryptography." It ties the push to Executive Order 14412.
   https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities

Same day, eight companies including Anthropic published a joint statement
backing the US guidance:
https://www.anthropic.com/news/joint-statement-post-quantum-cryptography

The NSA press release also points to its **Post-Quantum Cryptography Resource
Hub** (https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/,
not readable by automated fetch).

## 2. The advisory's six actions (PP-26-4956)

Ordered "to emphasize quick wins with the broadest reach first":

1. **Inventory where cryptography is used.** TLS, IPsec, SSH, PKI, code
   signing, Wi-Fi, identity credentials. Record the algorithm per system and
   flag anything outside CNSA 2.0 or CNSA 1.0, naming "DSA, elliptic curves
   other than P-384 or P-521 for ECDH or ECDSA, EdDSA, deprecated
   Diffie-Hellman groups, pairing-based cryptography."
2. **Move TLS to 1.3 with approved profiles.** Enable PQC where available;
   hybrid key exchange per RFC 10024 is explicitly allowed. Remove weaker
   curves and deprecated DH groups. TLS 1.2 with CNSA 1.0 where 1.3 is
   impossible.
3. **Stand up PQC certificate authorities and roots of trust.** Interim roots at
   RSA-3072 (2048 for legacy) or P-384.
4. **Replace certificates, PKI and code signing.** Reissue certificates on
   deprecated algorithms, re-sign software and firmware, remove old trust
   anchors, track owners.
5. **Update software and firmware to enable PQC**, then configure products to
   use only the approved profile ("Do not leave non-PQC defaults in place").
6. **Triage what cannot be upgraded.** Mitigation plan per system, isolation,
   and live traffic detection for residual weak cryptography.

Appendix algorithms:

- **CNSA 2.0** (CNSSP 15, March 2025): AES-256, ML-KEM-1024 (FIPS 203),
  ML-DSA-87 (FIPS 204), SHA-384/512; LMS and XMSS for firmware and software
  signing (SP 800-208); SHA3-384/512 for internal hardware integrity only.
- **CNSA 1.0** (CNSSP 15, October 2016), the interim fallback: AES-256, ECDH
  and ECDSA on P-384, SHA-384, DH and RSA at 3072 bits or more.

## 3. How to read it: the expert analysis

The documents name no broken algorithm, so the reading matters.

- **Filippo Valsorda, "What to Make of the NSA Advisory" (2026-12-02, marked
  hastily drafted).** Reads the advisory's exclusion of every curve except
  P-384 and P-521 as calling out P-256 and Curve25519 (X25519 and Ed25519).
  Because the trigger is AI-disclosed discoveries with no mention of a quantum
  computer, he concludes "this is a classical attack." His summary: 256-bit
  curves "are likely broken or significantly weaker than we thought"; RSA and
  P-384 "might be fine as an interim solution"; "ML-DSA and ML-KEM are doing
  fine and it's what we need to move to ASAP." Recommends X25519MLKEM768 for TLS,
  ML-DSA for private PKI, and OpenSSH 10.6 with `ssh-mldsa44-ed25519` keys.
  https://words.filippo.io/nsa-advisory/
- **VentureBeat (Louis Columbus, 2026-12-02).** Reports Valsorda's reading,
  notes NSA has not confirmed it, and confirms the advisory "sets no new
  deadline."
  https://venturebeat.com/security/nsa-cites-ai-discoveries-in-encryption-warning-as-a-cryptographer-says-the-threat-may-not-require-quantum-computers
- **Bitsight (2026-12-03), the cautious counter-reading.** Calls the advisory's
  list of non-approved algorithms "a checklist for the inventory, not a claim
  that any of them are broken." Practical advice: CBOM-style inventory, TLS 1.3
  with X25519MLKEM768, private PKI and code signing first, vendor roadmaps.
  https://www.bitsight.com/blog/what-the-nsa-post-quantum-pqc-advisory-means-for-security-teams

Both readings lead to the same actions; they differ on urgency for signatures
and classical-only key exchange on 256-bit curves. Section 6 plans for the
stricter one.

## 4. The lattice research behind part of the news

Anthropic released four lattice-cryptography papers on 2026-11-30, found by an
internal Claude research model. None of the government documents names
Anthropic, and the link between this research and the "discoveries" in the NSA
release is not established.

- **Cryptography Incident Review Group (CIRG), "Initial Assessment of
  Anthropic's Findings on Lattice Cryptography" (2026-11-30).** The lead result
  is "a quantum, quasi-polynomial-time algorithm for attacking certain
  module-lattice problems." Against ML-KEM and ML-DSA it "requires vastly more
  computation than the best previously known attacks" (2^1000 quantum operations
  is "far below its cost" for ML-KEM-512 and ML-DSA-44). No classical
  improvement on any mainstream lattice scheme. Expects the attack to be
  improved. Recommends continuing the PQC transition, choosing the highest
  security level, using hybrids, and designing for crypto-agility. It does not
  mention elliptic curves or RSA. https://cirg.org/statements/1/
- Lean 4 formalization of the results, as linked by CIRG:
  https://github.com/anthropics/formal-math/tree/main/lattices
- Secondary coverage: Quantum Computing Report
  (https://quantumcomputingreport.com/anthropic-publishes-ai-discovered-quasi-polynomial-quantum-algorithm-for-structured-lattices/),
  The Record (https://therecord.media/anthropic-quantum-cryptographic-attack-not-a-threat).

Takeaway for us: ML-DSA-87 and ML-KEM remain the target. Prefer the highest
parameter set (we already use ML-DSA-87) and keep hybrids.

## 5. Standards, policy and timelines

US policy:

- **Executive Order 14412**, "Securing the Nation Against Advanced
  Cryptographic Attacks", signed 2026-06-22, 91 FR 38483. Federal high-value
  assets and high-impact systems move to PQC key establishment by
  **2030-12-31** and PQC signatures by **2031-12-31**. CISA publishes minimum
  elements of a cryptographic bill of materials within 270 days (about
  2027-03-19). FAR rule requiring covered contractors to use FIPS (including PQC
  FIPS) by 2030-12-31.
  https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/
- **NIST IR 8547 (final, October 2026)**, "Transition to Post-Quantum
  Cryptography Standards". NIST will "deprecate and ultimately remove
  quantum-vulnerable algorithms from its standards by 2035, with high-risk
  systems transitioning much earlier." Per-algorithm dates are in the PDF.
  https://csrc.nist.gov/pubs/ir/8547/final
- **CISA, NSA and NIST, "Quantum-Readiness: Migration to Post-Quantum
  Cryptography" (2023-08-21)**: roadmap, inventory, vendor engagement.
  https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography
- **NSA CNSA 2.0 FAQ** (cited by the advisory):
  https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF
  (not readable by automated fetch).

Algorithm standards (NIST):

- FIPS 203, ML-KEM (2024-08-13): https://csrc.nist.gov/pubs/fips/203/final
- FIPS 204, ML-DSA (2024-08-13): https://csrc.nist.gov/pubs/fips/204/final
- FIPS 205, SLH-DSA (2024-08-13): https://csrc.nist.gov/pubs/fips/205/final
- SP 800-208, LMS and XMSS (2020-10): https://csrc.nist.gov/pubs/sp/800/208/final
- NIST PQC project news (HQC selected 2025-03; additional signatures round 3
  2026-05): https://csrc.nist.gov/projects/post-quantum-cryptography

Protocols (IETF):

- **RFC 10024**, "Post-Quantum Traditional (PQ/T) Hybrid Key Agreement
  Mechanisms for TLS 1.3" (Proposed Standard, August 2026). Groups:
  X25519MLKEM768 (0x11EC, recommended), SecP256r1MLKEM768 (0x11EB),
  SecP384r1MLKEM1024 (0x11ED, the CNSA 2.0 strength).
  https://datatracker.ietf.org/doc/rfc10024/
- **draft-becker-cnsa2-tlsprofile**, CNSA 2.0 profile for TLS 1.3, as cited by
  the advisory. The datatracker URL returned 404 on 2026-12-03 (renamed or
  adopted); search the datatracker for "CNSA 2.0 TLS".

Allied guidance:

- **ASD's ACSC, CISA and NSA, "Post-quantum questions to ask your vendors"**
  (ASD first published 2026-07-16; joint version November 2026). Vendor-neutral
  questions organised by ASD's LATICE phases.
  https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors
  (full PDF: https://www.cyber.gov.au/sites/default/files/2026-11/Post-quantum%20questions%20to%20ask%20your%20vendors%20%28November-2026%29.pdf)
- **UK NCSC, "NCSC advises urgent action on migration to post-quantum
  cryptography" (2026-12-02).** Backs the NSA advisory and keeps the UK
  timeline: highest-priority actions done "by 1st January 2031" (the wider NCSC
  timeline is discovery and planning by 2028, full migration by 2035).
  https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography

## 6. What it means for three.ws

three.ws is not an NSS, so CNSA 2.0 is a reference point. Measured against the
advisory, and planning for the stricter (Valsorda) reading in which 256-bit
curves face a classical attack:

Already in line:

- Action 1: [crypto-inventory.md](crypto-inventory.md) exists and is
  re-measured by `npm run check:tls` and `npm run check:dns`.
- Action 2: the public edge negotiates **X25519MLKEM768** on TLS 1.3, and Node 24
  offers it first on every outbound call. A hybrid stays secure while ML-KEM
  holds, whatever happens to X25519.
- Action 4 (signing): hosted CLI scripts carry an **ML-DSA-87** signature, and
  every platform attestation gets an ML-DSA-87 co-signature
  (`three.ws/pq-cosign/v1`). Under the stricter reading this is what keeps
  today's receipts and credentials unforgeable once Ed25519 falls.
- Action 6 (detection): `check:tls` fails on legacy protocols, CBC suites, or a
  TLS 1.3 handshake that does not land on X25519MLKEM768; it runs in the deep
  production sweep.

Exposed if 256-bit curves fall classically (the stricter reading):

- **The attestation rollout is the urgent one.** Until the `pq-attest-seed` is
  bound and `PQ_COSIGN_REQUIRED=1` is set, attestations are Ed25519-only.
  `npm run pq:attest-key -- status` names the next step.
- **Classical-only TLS fallback** (X25519, P-256) serves clients that do not
  speak ML-KEM. Those sessions would lose confidentiality. Not ours to drop
  without breaking old clients; Google Front End also does not yet offer
  SecP384r1MLKEM1024.
- **P-256 and Ed25519 signatures we control:** Persona OIDC tokens (ES256),
  x402 offer receipts and did:web (EdDSA), DNSSEC (algorithm 13, P-256). The
  inventory treats these as a planned migration on a quantum-only threat model;
  under a classical break they become near-term. Interim per the advisory:
  P-384 (ES384, DNSSEC algorithm 14) until ML-DSA is accepted by relying parties
  and registries.
- **Solana and EVM wallet keys** (Ed25519, secp256k1) are chain-level and stay
  the largest exposure; only protocol changes fix them. The export seal and
  vanity sealed envelope (P-256 and X25519) carry those same keys, so the
  inventory's reasoning for not upgrading them still holds.

Not affected: AES-256-GCM data at rest, HMAC-SHA256 sessions and webhooks,
bcrypt, SHA-256 and up.

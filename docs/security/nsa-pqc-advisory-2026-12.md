# NSA post-quantum advisory (December 2026): sources and what they mean for three.ws

Collected 2026-12-03. Every link below was opened on that date unless it is
marked otherwise. The NSA site (`nsa.gov`, `media.defense.gov`) returns HTTP 403
to automated fetches, and `cnss.gov` needs a DoD root certificate that public
trust stores do not carry. Documents on those sites were read from copies the
owner supplied on 2026-12-03:

- NSA press release, advisory PP-26-4956 (full text, including the header),
  and the NSA PQC Resource Hub page: pasted text.
- NSA CNSA 2.0 FAQ v2.2: PDF.
- CNSS policies page: pasted text.
- NIST IR 8547 (final): PDF, cross-checked against the NIST landing page.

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
Hub** (https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/).
The hub restates that CNSA 2.0 is the NSS algorithm suite under CNSSP 15
(released 2025-03-04), points to the CNSA 2.0 FAQ for timelines, and says NSA
does not recommend quantum key distribution or other "quantum cryptography" for
NSS. The hub itself states no dates; the 2027 and 2030 dates quoted in press
coverage come from the FAQ (section 5).

## 2. The advisory's six actions (PP-26-4956)

Header as printed: "PP-26- 4956 | December 2026 Ver 1.0". The purpose line says
NSA issues it as part of its "cybersecurity and super intelligence (SI)
missions", the same "SI" wording as the press release. One citation is
inconsistent: reference [3] is titled "Strategy for Migrating to Automated PQC
Discovery and Inventory Tools", but its URL is the 2023 CISA/NSA/NIST
"Quantum-Readiness" factsheet listed in section 5.

The actions are ordered "to emphasize quick wins with the broadest reach first":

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
  Cryptography Standards", approved 2026-10-21, doi 10.6028/NIST.IR.8547. NIST
  will "deprecate and ultimately remove quantum-vulnerable algorithms from its
  standards by 2035, with high-risk systems transitioning much earlier."
  https://csrc.nist.gov/pubs/ir/8547/final
  - **Signatures:** ECDSA (112 bits of security or more), EdDSA (128 or more)
    and RSA (112 or more) are deprecated after 2030 and disallowed after 2035.
  - **Key establishment:** finite-field and elliptic-curve DH and MQV, and RSA
    key transport, follow the same 2030 deprecation and 2035 disallowance. This
    replaces the earlier SP 800-57 plan to disallow 112-bit public-key schemes
    on 2031-01-01.
  - **Symmetric and hashes:** 112-bit symmetric standards are disallowed in
    2030, and SHA-1 is disallowed in FIPS modules after 2030.
  - **Defaults:** ML-KEM-768 is the recommended general-purpose parameter set.
    ML-DSA-87 is security category 5. HQC and FN-DSA (FALCON) FIPS are in
    development.
  - **Hybrids:** hybrid key establishment is FIPS-validatable when one
    component is approved (SP 800-56C, SP 800-227). Dual signatures are
    accommodated when one component is approved.
  - **Related federal dates:** OMB M-26-15 (2026-06-24) sets the 2030 and 2031
    high-value-asset deadlines. EO 14306 with M-26-15 requires TLS 1.3 support
    by 2030-01-02. The next SP 800-52 revision will cover hybrid key exchange.
    NIST's NCCoE runs a migration practice-guide project.
- **CISA, NSA and NIST, "Quantum-Readiness: Migration to Post-Quantum
  Cryptography" (2023-08-21)**: roadmap, inventory, vendor engagement.
  https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography
- **NSA, "The Commercial National Security Algorithm Suite 2.0 and Quantum
  Computing FAQ", v2.2** (U/OO/6072712-26, PP-26-3194, October 2026), the FAQ
  the advisory and the hub cite:
  https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF
  - **Timeline.** From 2027-01-01, CNSA 2.0 is required in all new NSS
    acquisitions, and new deployments are expected to comply. During 2027 NIAP
    stops accepting products that have not begun the transition, and no new NSS
    product should ship a burned-in root of trust that is not
    quantum-resistant. From late 2027 NIAP begins archiving partially
    quantum-resistant and quantum-vulnerable certificates. By 2030-12-31,
    equipment that cannot support CNSA 2.0 is phased out and encryption is
    quantum-resistant by default. From 2031-12-31, CNSA 2.0 is mandated. The
    overall goal is NSM-10's 2035 target. In October, two months before the
    advisory, the FAQ said NSA did "not anticipate any changes" to these
    timelines. Unlike earlier versions, v2.2 has no per-category table.
  - **Signing.** For firmware and software signing, LMS with SHA-256/192 is
    preferred; the multi-tree variants HSS and XMSS^MT are not allowed.
    SLH-DSA is not approved for NSS. ML-DSA is approved for software signing
    (for example distributed signing), while LMS and XMSS are urged now for
    firmware.
  - **ML-DSA details.** HashML-DSA is not allowed. Pre-hashing goes through
    the "external mu" mode defined in the IETF "CNSA 2.0 Profile for
    Certificates and CRLs" draft. FN-DSA will not be added, nor anything from
    NIST's additional-signature on-ramp.
  - **Hashes and KDFs.** SHA-3 is allowed only for internal hardware integrity.
    SHA-256 and SHA-3 are not allowed as the PRF in DRBGs or key derivation
    within CNSA 2.0 (SHA-384/512 are).
  - **Hybrids and PKI.** Hybrid key establishment is not required, and only
    NSA-identified hybrids count as compliant (the IKEv2 example combines CNSA
    1.0 key establishment with ML-KEM-1024). For PKI, NSA wants a parallel PKI
    rather than composite certificates.
  - **Interim and legacy.** P-384 and RSA-3072 are the interim algorithms.
    Smaller curves have been deprecated in NSS since 2016, and the 2025 CNSSP 15
    revoked the remaining exemptions (eight years of waivers ended).
  - **Out of scope.** Cryptocurrencies are not NSS, and their communities make
    their own determinations. There is no generally approved solution yet for
    blockchains or threshold signatures.
  - Also cites NSPM-12 (2026-06-12). The FAQ refers to "NISTIR 8647", a typo
    for NIST IR 8547.
- **CNSS Policy 15**, "Use of Public Standards for Secure Information Sharing",
  2025-03-04 (prior version 2016-10-20), which makes CNSA 2.0 binding for NSS;
  and **CNSS Policy 11** (acquisition of IA products), also 2025-03-04. Both are
  on https://www.cnss.gov/CNSS/issuances/Policies.cfm, which needs a DoD root
  certificate to load.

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
- **draft-becker-cnsa2-tls-profile**, "Commercial National Security Algorithm
  (CNSA) Suite 2.0 Profile for TLS 1.3", latest revision -06. The advisory
  spells it "tlsprofile" without the hyphen, which is why its link 404s (and
  why a datatracker search for "cnsa" can miss it). Individual submission with
  no IETF standing. Requires ML-KEM-1024 for key establishment and ML-DSA-87
  for signatures, with TLS 1.3 only; -06 adds a DTLS 1.3 section using
  ML-KEM-1024 (codepoint 0x0202). Note this is pure ML-KEM-1024, not the
  SecP384r1MLKEM1024 hybrid.
  https://datatracker.ietf.org/doc/draft-becker-cnsa2-tls-profile/
  Sibling profiles: SSH (https://datatracker.ietf.org/doc/draft-becker-cnsa2-ssh-profile/)
  and IPsec (https://datatracker.ietf.org/doc/draft-guthrie-cnsa2-ipsec-profile/,
  extra IKE_INTERMEDIATE exchange with ML-KEM-1024). The CNSA 1.0 profile for
  TLS and DTLS is RFC 9151.

Allied guidance:

- **ASD's ACSC, CISA and NSA, "Post-quantum questions to ask your vendors"**
  (ASD first published 2026-07-16; joint version November 2026). Vendor-neutral
  questions organised by ASD's LATICE phases.
  https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors
  (full PDF: https://www.cyber.gov.au/sites/default/files/2026-11/Post-quantum%20questions%20to%20ask%20your%20vendors%20%28November-2026%29.pdf;
  NSA's copy, dated 2026-11-04: https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF)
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
  holds, whatever happens to X25519. Since 2026-12-05 the edge also refuses
  TLS 1.0, 1.1 and CBC suites (SSL policy `three-ws-tls`), and every Node
  container runs a version that negotiates ML-KEM. The GPU workers' Python
  TLS is still classical; the inventory explains why it waits.
- Action 4 (signing): hosted CLI scripts carry an **ML-DSA-87** signature, and
  every platform attestation gets an ML-DSA-87 co-signature
  (`three.ws/pq-cosign/v1`). Under the stricter reading this is what keeps
  today's receipts and credentials unforgeable once Ed25519 falls.
- Action 6 (detection): `check:tls` fails on legacy protocols, CBC suites, or a
  TLS 1.3 handshake that does not land on X25519MLKEM768; it runs in the deep
  production sweep. `check:rules` refuses any commit that weakens
  post-quantum protection unless the line carries a documented `pq-allow`
  reason, which is the commit-time version of the downgrade review the
  advisory asks for. `npm run pq:scan` gives the whole-tree view.
- NIST IR 8547 names ML-KEM-768 as the general-purpose default and makes
  hybrids FIPS-validatable, which is exactly X25519MLKEM768. Its acceptance of
  dual signatures with one approved component matches `pq-cosign` (Ed25519
  plus ML-DSA-87). NSA's preference for a parallel PKI over composite
  certificates is about X.509 hierarchies; `pq-cosign` is a detached
  co-signature, not a composite certificate, so it does not conflict.

Exposed if 256-bit curves fall classically (the stricter reading):

- **The attestation rollout is the urgent one.** Until the `pq-attest-seed` is
  bound and `PQ_COSIGN_REQUIRED=1` is set, attestations are Ed25519-only. The
  key exists and is pinned in the repository (2026-12-04); what remains is a
  deploy, then bind, backfill and require. `npm run pq:attest-key -- status`
  names the next step.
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
  vanity sealed envelope and sealed drops (P-256 and X25519) carry those same
  keys, so the inventory's reasoning for not upgrading them still holds. The
  paid 3D vault wraps content keys to buyers' wallet keys and inherits the same
  exposure for the models it protects.

Not affected: AES-256-GCM data at rest, HMAC-SHA256 sessions and webhooks,
bcrypt, SHA-256 and up.

For reference only (three.ws is not an NSS): CNSA 2.0 itself would not accept
HKDF-SHA256 or HMAC-SHA256 as a KDF or PRF (it wants SHA-384/512), would want
ML-KEM-1024 rather than 768, and does not approve SLH-DSA. NIST accepts all of
these through 2035. The FAQ's answer that cryptocurrencies are not NSS, and
that blockchains and threshold signatures have no approved post-quantum
solution yet, confirms the wallet-key exposure above can only be closed by the
chains themselves.

Still unresolved: Anthropic's own write-up of the 2026-11-30 lattice papers.
Section 4 relies on the CIRG assessment, the linked GitHub formalization and
secondary coverage.

## 7. Guidance since 2026-12-03, and where three.ws stands against all of it

Collected 2026-12-10. Each source was opened on that date.

### What the agencies said after the advisory

- **ONCD, NSA and CISA joint statement, 2026-12-02**
  ([Encryption-Statement.pdf](https://www.whitehouse.gov/wp-content/uploads/2026/12/Encryption-Statement.pdf)).
  Frontier models found weaknesses in some cryptography in use. The threat is
  not immediate, but upgrades should move expeditiously under
  [EO 14412](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/).
  It adds no action beyond the six in PP-26-4956 (section 2).
- **NIST statement, 2026-12-03**
  ([nist.gov](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security)).
  NIST stays confident in FIPS 203, 204 and 205. It will publish a revised,
  more aggressive deprecation timeline for classical public-key algorithms
  than [IR 8547](https://csrc.nist.gov/pubs/ir/8547/final) (2030 deprecate, 2035
  disallow). Prioritize high-risk systems now rather than wait for it.
- **Anthropic and OpenAI joint statement, 2026-12-05**
  ([anthropic.com](https://www.anthropic.com/news/joint-statement-cryptography)).
  The findings do not affect the NIST PQC standards. Both companies move their
  own migration to the first half of 2027.
- **CISA product categories list**
  ([cisa.gov](https://www.cisa.gov/resources-tools/resources/product-categories-technologies-use-post-quantum-cryptography-standards)).
  PQC is widely available in cloud PaaS and IaaS, browsers, web servers,
  messaging and full-disk encryption. In those categories, buy only products
  that already support it.
- **NIST SP 800-227 (final)**
  ([PDF](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-227.pdf)).
  How to use a KEM: hybrid combiners, key confirmation, and keeping the shared
  secret out of logs and reuse.
- **EU Coordinated Implementation Roadmap**
  ([digital-strategy.ec.europa.eu](https://digital-strategy.ec.europa.eu/en/library/coordinated-implementation-roadmap-transition-post-quantum-cryptography)).
  Start by 2026-12-31. High-risk systems migrate by 2030-12-31; after that,
  classical public-key cryptography must not be used on its own for high-risk
  uses. Everything feasible migrates by 2035.
- **Germany, BSI TR-02102-1 (2026-01)**
  ([bsi.bund.de](https://www.bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Informationen-und-Empfehlungen/Quantentechnologien-und-Post-Quanten-Kryptografie/quantentechnologien-und-post-quanten-kryptografie_node.html)).
  Hybrid ML-KEM-768 or ML-KEM-1024 for key exchange. Classic McEliece has been
  advised against since 2026-10-01. France's ANSSI requires hybrids and extends
  that to signatures. A joint statement by 21 European states strongly
  recommends hybrids and sets end of 2030 for the most sensitive uses
  (secondary coverage; no primary copy opened).
- **Canada, ITSM.40.001**
  ([cyber.gc.ca](https://www.cyber.gc.ca/sites/default/files/itsm.40.001-e.pdf)).
  High-priority systems by end of 2031, everything by 2035. A system counts as
  migrated only once the classical algorithms are switched off, not when PQC
  is merely added beside them.
- **UK NCSC**
  ([ncsc.gov.uk](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography)).
  Urgent action; discovery and planning first.
- **Not quantum, but in the same review: CISA BOD 18-01.** Mail domains publish
  SPF and DMARC at `p=reject`; web hosts send HSTS. Cheap, and its absence is
  what lets someone spoof `@three.ws` mail today.

### Requirement to status

Status as of 2026-12-10. "Done" means live in production and checked, not
merely merged.

| Requirement (source) | three.ws status |
|---|---|
| Inventory every use of cryptography (NSA 1, CISA, EU, NCSC, Canada) | **Done.** [crypto-inventory.md](crypto-inventory.md), kept true by `pq-scan` inside `check:rules`. |
| Hybrid ML-KEM key exchange on public TLS (NSA 2, BSI, ANSSI, EU, CISA) | **Done.** The edge lands on X25519MLKEM768 with TLS 1.2 minimum; `npm run check:tls`. ML-KEM-1024 waits on Google Front End offering it. |
| Hybrid ML-KEM on outbound service TLS | **Done** for Node services (Node 24, OpenSSL 3.5). **Open** for 27 Python GPU worker images (OpenSSL 3.0). The TRELLIS lane is protected; each other lane needs re-measuring after a base image swap. |
| PQ signatures on what we sign (NSA 3, ANSSI hybrid signatures) | **Done** for platform attestations (ML-DSA-87 co-sign, required since 2026-12-09) and hosted CLI scripts. **Built, live on the next deploy:** stored x402 receipts carry an ML-DSA-87 co-signature (purpose `x402-receipt`), `did.json` publishes the ML-DSA-87 keys, and inference-node operators hold their own ML-DSA-87 key and co-sign every work receipt (required once a node registers it). The header copy of an x402 receipt stays classical; a PQ signature does not fit in a header. **Open:** Persona OIDC ES256 (relying parties cannot verify ML-DSA yet; ES384 is the interim). |
| Protect data at rest and keys in hardware (NSA 4, CNSA 2.0 AES-256) | **Done** for AES-256-GCM everywhere. Custodial wallet secrets: Cloud KMS HSM envelopes; new writes are still opt-in (see `docs/ops/wallet-kms.md`). |
| Never downgrade (NSA 5, Canada "switch off") | **Done** as a guard: `check:rules` refuses a commit that adds a classical-only primitive, drops a hybrid group or moves a container to a runtime without ML-KEM. Classical algorithms stay on beside PQ where the chain or the client requires them (Solana and EVM keys, old TLS clients), so by Canada's definition those parts are not yet migrated. |
| Buy PQC-capable only (CISA list, NSA 6) | **Done** for current vendors: Google Front End, Cloud KMS, Node 24, Caddy 2.11, OpenSSH 9.6 all negotiate PQ. New vendors are checked against the CISA list before adoption. |
| High-risk systems first, by 2030 (EU, NIST) | Highest-risk channels (edge TLS, the devbox editor and SSH, attestations, custody) are done or in their last step. Wallet keys can only move when the chains do. |
| DMARC `p=reject`, SPF, CAA, HSTS preload (BOD 18-01) | **Open, owner action.** `three.ws` publishes no SPF, DMARC, CAA, MTA-STS or TLS-RPT. The plan is in `docs/ops/dns-plans/three.ws.hardening.json` (apply with `scripts/namecheap-dns.mjs`, DMARC at `p=none` first). HSTS already sends `includeSubDomains; preload`, but the domain has not been submitted to the preload list. |

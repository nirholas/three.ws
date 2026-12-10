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

## 8. Browser, standards, industry and further agency guidance (collected 2026-12-10)

Section 7 covers the agencies' direct responses to the advisory. This section
covers everything else credible that landed in 2025 and 2026: browser root
programs and CAs (which set the only hard dates), IETF standards, further
agency texts, and what the large platform vendors did. "Verified" sources were
opened on 2026-12-10; "secondary" means only coverage or search results were
reachable. Every item ends in what it means here.

### Hard dates from browsers and CAs

- **Chrome distrusts chains through an ECDSA P-256 CA from 2027-03-15**
  ([blog.google](https://blog.google/security/keeping-https-connections-safe-in-chrome/),
  2026-12-03, verified). Edge and WebView2 follow on the same date
  ([blogs.windows.com](https://blogs.windows.com/msedgedev/2026/12/04/post-quantum-certificate-changes-coming-to-microsoft-edge/),
  2026-12-04, verified); Windows reportedly removes P-256 roots on 2027-02-23
  (secondary). Apple follows on the same date for every iOS and macOS client,
  apps included: Apple Root Program policy v2.1
  ([github.com/apple/apple-root-program](https://github.com/apple/apple-root-program/commit/cd39a393402bfaab4c14a982fffab7a03e223b62),
  2026-12-10, verified) bans P-256 subordinate CAs now, bans a P-256 CA key
  signing subscriber certificates from 2027-01-15, and blocks every P-256 CA
  certificate in its store on 2027-03-15 whatever the leaf key. A P-256 leaf
  is still allowed. Google Trust Services changed its
  issuing-CA defaults to match
  ([developers.google.com](https://developers.google.com/public-key-infrastructure/updates/december2026-issuing-ca-defaults)).
  **Here:** three.ws and www chain through RSA `WR3` to `GTS Root R1`, so they
  pass on Chrome, Edge and Apple alike. `npm run check:tls` now fails any served chain with a P-256 CA, so a
  re-issue onto a P-256 intermediate is caught by the deep sweep the day it
  happens. No code pins an intermediate.
- **Chrome Quantum-resistant Root Program**
  ([policy](https://googlechrome.github.io/chromerootprogram/cqrp/policy/),
  secondary). Chrome will not add PQ X.509 to its main store; a separate store
  holds Merkle Tree Certificate CAs, rollout targeted for Q3 2027, issued over
  ACME with ARI. **Here:** keep Google-managed certificates (automated); never
  buy long-lived PQ X.509 for public TLS.
- **Shorter certificate lifetimes: CA/Browser Forum SC-081v3**
  ([cabforum.org](https://cabforum.org/working-groups/server/ballots/)): 200
  days now, 100 days from 2027-03-15, 47 days from 2029-03-15. Let's Encrypt
  moves to 64-day certificates from 2027-02-10
  ([letsencrypt.org](https://letsencrypt.org/2026/10/07/64-day-certs)) and
  recommends P-384 or RSA-3072 keys
  ([letsencrypt.org](https://letsencrypt.org/2026/12/03/crypto-algorithms),
  2026-12-03, verified). **Here:** the edge uses Google-managed certificates,
  renewed automatically about 30 days out; `check:tls` warns under 21 days.
  The devbox Caddy host renews through ACME on its own, but its project
  (`three-ws`) has had no billing since 2026-12-07, so its chain could not be
  probed today.
- **Mozilla** ([blog.mozilla.org](https://blog.mozilla.org/en/mozilla/post-quantum-transition/),
  2026-12-03, verified): 52 percent of Firefox handshakes are already hybrid
  PQ; no hard date. **Here:** nothing new; the edge negotiates the same group.

### IETF standards now published

- **RFC 10024** (August 2026): the hybrid TLS groups X25519MLKEM768,
  SecP256r1MLKEM768 and SecP384r1MLKEM1024. **RFC 9846** (July 2026) replaces
  RFC 8446 as TLS 1.3. **Here:** the edge already lands on X25519MLKEM768.
- **RFC 9964** (May 2026): ML-DSA in JOSE and COSE. Key type `AKP`, algorithm
  names `ML-DSA-44/65/87`, the private key is the 32-byte seed only, and
  signing uses the empty context. **Here:** checked on 2026-12-10. The
  `did.json` ML-DSA-87 JWK is `{kty:"AKP", alg:"ML-DSA-87", pub}`,
  `PQ_ATTEST_SEED` is a 32-byte seed, and `src/shared/pq-cosign.js` signs with
  the empty context. All three match.
- **RFC 9881 and 9882** (October 2025): ML-DSA in X.509 and CMS. **RFC 10042**
  (August 2026): hybrid ML-KEM for SSH. **Here:** use them if keys are ever
  published in certificate form. OpenSSH already negotiates
  `mlkem768x25519-sha256` by default.

### Further agency texts

- **NIST will revise SP 800-52 (TLS)**
  ([csrc.nist.gov](https://csrc.nist.gov/News/2026/nist-will-revise-tls-guidelines),
  2026-11-19, verified). TLS 1.2 becomes optional, and RSA key exchange,
  static DH and SHA-1 suites are deprecated. AEAD only, PQC added.
  **Here:** already met. The `RESTRICTED` profile is ECDHE with AEAD only.
- **NIST's revised deprecation timeline**, promised in its 2026-12-03 statement,
  was not published as of 2026-12-10. **Here:** re-run `pq-scan` and this table
  when it lands. [IR 8547](https://csrc.nist.gov/pubs/ir/8547/final) (deprecate
  2030, disallow 2035) stays the baseline.
- **OMB M-26-15** (2026-06-24, PDF unread, secondary): agencies on TLS 1.3 by
  2030, key establishment migrated by end 2030, signatures by end 2031, all by
  2035. It asks for an automated inventory feeding a central CBOM. **EO 14412**
  follow-ons: a FAR rule on contractor FIPS compliance due about 2026-12-19,
  and CISA/NIST CBOM minimum elements due about 2027-03-19 (secondary).
  **Here:** a CycloneDX CBOM now sits beside the inventory
  ([cbom-2026-12.cdx.json](cbom-2026-12.cdx.json)).
- **CISA, NSA and FBI, 2026 Minimum Elements for an SBOM**
  ([cisa.gov](https://www.cisa.gov/resources-tools/resources/2026-minimum-elements-software-bill-materials-sbom),
  2026-07-29, verified). **Here:** the CBOM covers cryptography only. An SBOM
  per container is the matching ask, and is not built yet.
- **UK NCSC, "Using TLS to protect data" v1.2**
  ([ncsc.gov.uk](https://www.ncsc.gov.uk/guidance/using-tls-to-protect-data),
  2026-12-02, verified). It recommends hybrid X25519MLKEM768 and keeping
  ECDSA or RSA certificates until PQ authentication is standardised.
  **Here:** met.
- **ENISA, impact of AI on PQC**
  ([enisa.europa.eu](https://www.enisa.europa.eu/news/impact-of-ai-on-post-quantum-cryptography),
  2026-12-07, verified): crypto-agility, hybrids and a CBOM. **EUCC Agreed
  Cryptographic Mechanisms v3** (2026-12-03): ML-KEM only in hybrid, and RSA
  from 3000 bits (secondary). **Here:** hybrids and the CBOM are met. RSA
  appears only as the Google-chosen RSA-2048 edge leaf.
- **Australia, ASD ISM December 2026** (secondary). New products should support
  ML-DSA-87, ML-KEM-1024, SHA-384 and AES-256 by 2030, with a transition plan
  by end 2026. **Here:** ML-DSA-87 and AES-256-GCM are already the choices.
  ML-KEM-1024 on the edge waits on Google Front End.
- **Canada, ITSP.40.111 v5**
  ([cyber.gc.ca](https://www.cyber.gc.ca/en/guidance/cryptographic-algorithms-unclassified-protected-protected-b-information-itsp40111),
  effective 2026-05-29, verified). RSA must be 3072 bits or more by end 2030.
  EdDSA and ECDSA without a PQ companion should be phased out by end 2035;
  it is the first national text that names EdDSA. **Here:** Solana Ed25519
  wallet keys are recorded as an accepted risk with a 2035 horizon. Every
  platform attestation already carries an ML-DSA-87 companion.
- **NIST SP 800-63-4** ([pages.nist.gov](https://pages.nist.gov/800-63-4),
  July 2025, verified): syncable passkeys count as phishing-resistant.
  **NIST SP 800-108 Rev 1** draft (key derivation) takes comments until
  2026-12-18.

### What the platform vendors did

- **Node.js security release, 2026-12-07**
  ([nodejs.org](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)):
  24.24.0, 22.24.0 and 26.15.0 fix HIGH-severity issues in `createPublicKey`,
  `verify`, `encapsulate` and TLS. **Here:** every Dockerfile uses a floating
  `node:24-*` or `node:22-*` tag, so the next build picks up the fix. Images
  built before 2026-12-07 keep the old runtime until they are rebuilt.
- **Google Cloud.** Cloud KMS ML-DSA signing is GA at SOFTWARE protection
  only, with HSM-backed PQ planned for 2028
  ([release notes](https://docs.cloud.google.com/kms/docs/release-notes),
  [roadmap](https://cloud.google.com/blog/products/identity-security/pqc-in-plaintext-google-clouds-post-quantum-cryptography-roadmap)).
  ML-KEM and X-Wing KEMs are also available. Load balancer SSL policies
  gained a post-quantum key exchange field (`DEFAULT`, `ENABLED`,
  `DEFERRED`; [docs](https://docs.cloud.google.com/load-balancing/docs/ssl-policies-concepts)).
  **Here:**
  - `three-ws-tls` is now pinned to `ENABLED` (2026-12-10), and
    `scripts/gcp/tls-policy.sh` sets it on every run.
  - The ML-DSA-87 attestation seed stays in Secret Manager for now. A
    SOFTWARE-level KMS key adds no hardware boundary, and moving it would
    make 15 synchronous signing sites asynchronous. Revisit when HSM-backed
    ML-DSA ships.
- **Cloudflare**
  ([pq is still safe](https://blog.cloudflare.com/pq-is-still-safe/),
  [automatic origin key exchange](https://blog.cloudflare.com/automatic-key-exchange-for-origins/),
  [PQ origin authentication](https://blog.cloudflare.com/post-quantum-authentication-to-origins/),
  [Project Quantum Leap](https://blog.cloudflare.com/project-quantum-leap/)).
  Cloudflare now uses hybrid PQ to origins automatically, and Workers expose
  ML-KEM and ML-DSA. **Here:** three.ws does not sit behind Cloudflare.
  Sperax's `app.sperax.io` does, and its chain is the one that fails the
  2027-03-15 check.
- **AWS** KMS ML-KEM is GA in HSM
  ([aws.amazon.com](https://aws.amazon.com/about-aws/whats-new/2026/10/kms-ml-kem-post-quantum/)).
  **Microsoft** set a 2029 internal target, and its PQC APIs are GA
  ([microsoft.com](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/)).
  **Apple** OS 26 negotiates hybrid PQ TLS by default
  ([WWDC25](https://developer.apple.com/videos/play/wwdc2025/314/)).
  **Meta** published a migration-levels framework
  ([engineering.fb.com](https://engineering.fb.com/2026/04/16/security/post-quantum-cryptography-migration-at-meta-framework-lessons-and-takeaways/)).
  **Vercel** serves inbound PQ and is moving to Node 24
  ([vercel.com](https://vercel.com/blog/vercels-response-to-the-nsa-guidance-on-post-quantum-cryptography)).
  **Here:** context. The Meta levels map onto the "Done, Built, Open" wording in
  section 7.
- **Joint industry statement**, 2026-12-02
  ([openai.com](https://openai.com/index/joint-statement-post-quantum-cryptography/)).
  The Anthropic and OpenAI statement of 2026-12-05 (section 7) builds on it.
- **GitHub drops `ssh-rsa` (SHA-1) signatures and DH-GEX on 2027-01-13**
  ([changelog](https://blog.github.com/changelog/2026-09-22-security-improvements-for-ssh/)).
  **Here:** no impact. The `threews` remote is HTTPS, and the workstation's
  RSA-3072 key signs with `rsa-sha2-512`.
- **Runtimes for the Python GPU workers.** Ubuntu 26.04 ships OpenSSL 3.5
  ([ubuntu.com](https://ubuntu.com/blog/ubuntu-post-quantum-cryptography)),
  `nvidia/cuda:*-ubuntu26.04` images exist, and Python `cryptography` 48 adds
  ML-KEM and ML-DSA
  ([Trail of Bits](https://blog.trailofbits.com/2026/06/30/shipping-post-quantum-cryptography-to-python/)).
  **Here:** this is the path to close the "outbound service TLS" row for the
  GPU images. It is one lane at a time: re-measure each lane after its base
  image swap, and leave the protected TRELLIS lane untouched.
- **Solana** (home chain). The Solana Foundation set a target of 2027-03-31
  for PQ recovery keys, and a Falcon signature proposal (SIMD-0461) is open
  ([solana.com](https://solana.com/news/solana-is-going-post-quantum)).
  Winternitz one-time-signature vault programs already run on mainnet.
  **Here:** custodial agent wallets move to a PQ account type when one lands.
  Until then, the HSM envelope and spend limits are the mitigation.

### Requirement to status (additions)

| Requirement (source) | three.ws status |
|---|---|
| No P-256 CA in any served chain by 2027-03-15 (Chrome, Edge, Apple) | **Done.** RSA `WR3` > `GTS Root R1`; `check:tls` fails a P-256 CA from now on. |
| Hybrid key exchange pinned on, not left to the vendor default (NSA 2, Google LB) | **Done.** `three-ws-tls` `postQuantumKeyExchange: ENABLED`, set 2026-12-10. |
| Automated renewal ahead of 100-day and 47-day certificates (CA/B SC-081v3) | **Done** for the edge (Google-managed). The devbox could not be checked (project billing ended). |
| ML-DSA encodings per RFC 9964 | **Done**, checked 2026-12-10. |
| CBOM (EO 14412, OMB M-26-15, ENISA, CERT-In) | **Done.** [cbom-2026-12.cdx.json](cbom-2026-12.cdx.json). An SBOM per container (CISA 2026 minimum elements) is **open**. |
| Patched crypto runtime (Node 2026-12-07 release) | **Built, live on the next deploy.** Floating tags pick up 24.24.0 and 22.24.0 at build. |
| TLS 1.2 AEAD only, no RSA key exchange (NIST SP 800-52 revision, NCSC) | **Done.** `RESTRICTED` profile. |
| Ed25519 without a PQ companion phased out by 2035 (Canada ITSP.40.111 v5) | **Accepted risk** for Solana wallet keys until the chain has a PQ account type. Attestations already carry ML-DSA-87. |
| PQ signatures in HSM (NSA 4) | **Open, vendor.** Cloud KMS HSM ML-DSA is planned for 2028; the seed stays in Secret Manager until then. |

---
title: "Post-quantum cryptography in production: mapping a live platform to IBM's three quantum-safe waves"
venue: IBM Community, Three.ws User Group (blog post)
account: nich (nich8)
description: "A complete, source-linked field guide to post-quantum cryptography in December 2026: the threat, the NIST and CNSA 2.0 rulebook, every government and big-tech deadline, IBM's three-wave plan and Quantum Safe tooling, the open scanner landscape, and one production platform's migration wave by wave, with commands any reader can run and a plain list of what is still classical."
status: draft
url:
meta_title: "Post-quantum cryptography in production: IBM's three waves"
meta_description: "A live platform mapped to IBM's quantum-safe waves and every 2026 government and big-tech PQC deadline, with runnable checks, tools and the gaps left."
keywords:
  - post-quantum cryptography
  - PQC migration
  - quantum-safe
  - IBM Quantum Safe
  - ML-KEM
  - ML-DSA-87
  - X25519MLKEM768
  - hybrid TLS
  - CNSA 2.0
  - NIST IR 8547
  - FIPS 203
  - FIPS 204
  - cryptographic bill of materials
  - CBOM
  - CBOMkit
  - crypto-agility
  - harvest now decrypt later
  - hardware security module
  - Cloud KMS
  - Chrome P-256 CA
tags: post-quantum cryptography, quantum-safe, PQC, ML-KEM, ML-DSA, CBOM, crypto-agility, IBM Quantum Safe, TLS 1.3, security
featured_image: "docs/media/ibm-x-threews-lockup.png (2400x1200 PNG, IBM 8-bar x three.ws lockup on white, logos only; upload it in the Featured Image field)"
canonical:
framing_notes: |
  Tutorial-shaped, not promotional: every claim comes with a command the reader can
  run, and the gaps section is as specific as the wins. It answers IBM's own December
  2026 guidance (the CISO's three waves, Vadim Lyubashevsky's four recommendations,
  the IBM Research "visibility, vendor accountability, staged deployment" playbook)
  point by point, and quotes IBM only from public pages, word for word. The owner
  asked on 2026-12-10 for the longest, most complete version: everything quantum and
  cryptography the team works on, every source, every partner, every link.

  Affiliation: three.ws is an IBM Business Partner. Nothing here is an IBM product, an
  IBM review, or a partnership deliverable, and the post must not imply IBM checked or
  endorses any of it. IBM Quantum Safe, CBOMkit and IBM's guidance are cited as public
  work we learned from and, in CBOMkit's case, ran. The partner section carries the
  same disclaimer for every company.

  Excluded on purpose (IBM Community rule, see docs/ops/seo-keyword-plan.md): payments,
  tokens, payment rails, chain-specific infrastructure partners, and wallets beyond the
  honest gap lines. Those belong on three.ws/blog. Purposes that exist only for
  payment or token features (payment receipts, address-grinding proofs) are described
  generically or left out.

  Numbers are as of 10 December 2026 and were re-measured that day: `npm run check:tls`
  passed for three.ws and www.three.ws, `npm run pq:backfill -- --prod-env --check`
  reported 0 outstanding with 13,932 provenance credentials already co-signed, the
  live key document read `"required": true` with the two keys named below, the
  installer's ML-DSA-87 signature verified, and CBOMkit-theia (commit 387eaa419b7c)
  produced the CBOM shown in step 2. Older material quotes 20,734 provenance records;
  it was counted before the GCS fallback bucket was drained into R2 on 2026-12-09, so
  it most likely counted credentials held in both stores twice. Use 13,932.

  Built but not live on 2026-12-10 (the live key document shows no operator purposes
  and did.json lists only the EdDSA key): operator-held ML-DSA-87 keys for inference
  nodes (2fc441f897), ML-DSA keys in the DID document, and co-signatures on stored
  payment receipts. The post says "goes live with our next deploy" for each. If a
  deploy lands before posting, re-check with
  `curl -s https://three.ws/.well-known/three-ws-pq-keys | jq .operatorPurposes` and
  `curl -s https://three.ws/.well-known/did.json | jq '.verificationMethod[].publicKeyJwk.kty'`
  and change the wording to "live".

  Outside sources (governments and big tech) were each opened on their primary page
  on 2026-12-10, and every quotation is verbatim from that page. IBM Docs pages for
  Quantum Safe Explorer and Guardium Cryptography Manager are blocked from our network,
  so those two products are described at the level IBM's public product pages and
  announcement support, with no version-specific detail. Left out because only
  secondary coverage was found: Windows build and KB details, the date AWS KMS added
  ML-DSA, F5 and origin-support statistics, the FBI's 4 December remarks, the FAR rule
  due date, Microsoft's earlier target year, and the 21-state European statement. NIST's
  revised deprecation timeline was announced on 2026-12-03 but not yet published; if
  it lands before posting, update the NIST bullet, the table row and the FAQ.

  Posting: upload docs/media/ibm-x-threews-lockup.png as the Featured Image (IBM asks for landscape, at least 1200x600, no text; this is the group's existing co-branded lockup, and the IBM mark must not be redrawn, per marketing/ibm-partner-plus/badge-usage.md). Meta Title and Meta Description from the
  fields above; tags from the tags field. Canonical blank (original post). Do not add
  the docs/ibm-community.md catalog entry until it is live.
---

# Post-quantum cryptography in production: mapping a live platform to IBM's three quantum-safe waves

_Posted in the [Three.ws User Group](https://community.ibm.com/community/user/groups/community-home?communitykey=e71510cc-d953-408f-9a1c-019f5c0a7016) on IBM Community._

In the first ten days of December, IBM published the clearest public migration plan for post-quantum cryptography that we have read. IBM's CISO laid out [three migration waves](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients) with a target of resilience by 2029. Marc Stoecklin, Head of IBM Quantum Safe, told [IBM Think](https://www.ibm.com/think/news/ibm-advances-quantum-safe-security-nsa-post-quantum-cryptography) that "migration will be carried out in waves driven by risks and availability," and closed with "Do not wait." Vadim Lyubashevsky, one of the IBM researchers behind the lattice schemes that became ML-KEM and ML-DSA, explained [why new quantum cryptanalysis does not change the advice](https://research.ibm.com/blog/anthropic-pqc-security) and gave four recommendations. IBM Research summed up the playbook on X: "Effective PQC migration starts with visibility and vendor accountability. Audit one high-value environment and align leadership on the risk." In the same weeks, NSA, NIST and the UK's NCSC called for faster migration, on top of deadlines already set by the White House, the EU and Canada, and nine of the largest technology companies signed a joint statement backing the US guidance. Google, Microsoft, Cloudflare, Anthropic and OpenAI have pulled their own deadlines forward this year, and Apple turned hybrid key exchange on by default.

We run a production platform, three.ws, where AI agents with 3D bodies hold keys, sign records and talk to each other over the public internet. Over the last few weeks we moved its cryptography through the same three waves. This post is the long version of that story. It explains the threat in plain words, lays out the full rulebook (the NIST standards, CNSA 2.0, the executive orders and the IETF work), collects every government and big-tech deadline published in 2026 with a link to the original, summarises how independent cryptographers read December's news, and surveys IBM's quantum-safe tools and the open-source scanners that appeared around them. Then it walks through our migration wave by wave: what we changed, the command you can run to check it from your own machine, how it lines up with what governments and the big platforms now ask for, and what is still classical. It closes with an FAQ, a glossary and a numbered list of every source.

It is written for anyone planning the same migration on a smaller budget than a bank's, so the details are the point. Every command in it was run on 10 December 2026 and its real output is shown.

**The affiliation, stated exactly.** three.ws is an IBM Business Partner. Nothing below is an IBM product, an IBM review or a partnership deliverable, and IBM has not checked or endorsed any of it. We cite IBM's guidance and tools because they are public and we used them. The same applies to every other company named here, including those in the partners section near the end.

## What is in this post

1. [The threat in plain words](#the-threat-in-plain-words-record-now-decrypt-later-forge-later)
2. [Why lattices, and why IBM's name keeps coming up](#why-lattices-and-why-ibms-name-keeps-coming-up)
3. [How cryptographers read December](#how-cryptographers-read-december)
4. [The rulebook: NIST, CNSA 2.0, the executive orders and the IETF](#the-rulebook-nist-cnsa-20-the-executive-orders-and-the-ietf)
5. [The rest of the field: what governments and big tech said in 2026](#the-rest-of-the-field-what-governments-and-big-tech-said-in-2026)
6. [IBM's quantum-safe and quantum work, in one place](#ibms-quantum-safe-and-quantum-work-in-one-place)
7. [The open tooling landscape](#the-open-tooling-landscape)
8. [Step 0: visibility first](#step-0-visibility-first)
9. [Wave 1: data in transit](#wave-1-data-in-transit)
10. [Wave 2: data at rest](#wave-2-data-at-rest)
11. [Wave 3: trust and identity](#wave-3-trust-and-identity)
12. [What post-quantum costs, in bytes and milliseconds](#what-post-quantum-costs-in-bytes-and-milliseconds)
13. [Crypto-agility, made concrete](#crypto-agility-made-concrete)
14. [Automation and governance: no quiet downgrades](#automation-and-governance-no-quiet-downgrades)
15. [Step 2: a CBOM in two minutes with CBOMkit-theia](#step-2-a-cbom-in-two-minutes-with-cbomkit-theia)
16. [The NSA's six actions, and every other checklist, against one platform](#the-nsas-six-actions-and-every-other-checklist-against-one-platform)
17. [What is still classical](#what-is-still-classical)
18. [Eleven days, dated](#eleven-days-dated)
19. [What we plan next](#what-we-plan-next)
20. [If you are starting this week](#if-you-are-starting-this-week)
21. [Frequently asked questions](#frequently-asked-questions)
22. [Glossary](#glossary)
23. [The partners behind three.ws](#the-partners-behind-threews)
24. [Further reading](#further-reading)
25. [Every source, in one place](#every-source-in-one-place)

## The threat in plain words: record now, decrypt later, forge later

Two kinds of cryptography protect almost everything on the internet. **Key exchange** lets two machines agree on a secret over a channel anyone can watch, and that secret then encrypts the conversation with a fast symmetric cipher such as AES. **Signatures** let anyone check that a message came from whoever holds a particular key and was not changed on the way. Certificates, software updates, login tokens, DNSSEC and signed records are all signatures underneath.

A large enough quantum computer running Shor's algorithm would break the mathematics behind the classical forms of both: RSA, finite-field Diffie-Hellman and every elliptic curve in common use, including X25519, P-256, P-384 and Ed25519. That machine does not exist yet. IBM's own public roadmap puts its first large fault-tolerant system, Starling, in 2029, and nobody serious claims a cryptographically relevant machine exists today. But the two kinds of cryptography face that future very differently.

**Key exchange is exposed before the machine exists.** Someone can record encrypted traffic today, store it cheaply, and decrypt it in the year a quantum computer arrives. This is called harvest now, decrypt later. A recorded session is only as safe as its key exchange will be on the day it is finally attacked, which may be ten years from now. Anything that must stay secret that long (health data, legal records, credentials that are never rotated, source code, personal messages) is already at risk if it crosses the network under classical key exchange. That is why every agency puts TLS near the top of its list and why IBM's first wave is data in transit.

**Signatures fail differently: forge later.** A signature cannot be forged into the past. Once a verifier has accepted something, a later break does not change that moment. But records outlive the moment they were checked. A receipt, a credential, a firmware image or a signed manifest is evidence that someone will check again next year, and on the day a classical signature scheme falls, anyone could produce a record that looks exactly like one signed today. Only records that already carry a post-quantum signature stay distinguishable from forgeries. Worse, a signature scheme has to be replaced *before* the quantum computer exists, because trust roots, firmware keys and certificate chains take years to roll over. Google reordered its whole plan around this point in March (see "Big tech" below), and it is why we did IBM's third wave first.

**Symmetric cryptography is mostly fine.** Grover's algorithm gives a quantum computer at most a square-root speed-up against a symmetric key or a hash, so AES-256 keeps about 128 bits of security and SHA-384 keeps plenty. Practical estimates are kinder still, because Grover's algorithm parallelises badly. The work for data at rest is to remove anything weaker than 256-bit keys and to protect the keys themselves, which is exactly IBM's wave 2.

**The fix is a hybrid.** For key exchange, both sides run classical X25519 and post-quantum ML-KEM-768 at once and mix the two shared secrets, so an attacker has to break both. If ML-KEM ever had a flaw, the session would still be as safe as classical X25519. If X25519 falls to a quantum computer, ML-KEM still holds. For signatures the same idea is a co-signature: keep the classical signature every existing verifier understands, and add a post-quantum signature over the same bytes. Both constructions are explicitly recognised by NIST (see the rulebook below), so a hybrid is not a workaround. It is the recommended path while confidence in the new algorithms builds.

## Why lattices, and why IBM's name keeps coming up

ML-KEM (FIPS 203, key establishment) and ML-DSA (FIPS 204, signatures) began as CRYSTALS-Kyber and CRYSTALS-Dilithium. As [IBM's announcement of the standards](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards) puts it, they "were developed by IBM researchers in collaboration with several industry and academic partners." A third standard, SLH-DSA (FIPS 205, from SPHINCS+), is built only on hash functions and is the conservative backup for signatures. All three were published on 13 August 2024.

Both lattice schemes now ship in mainstream libraries. OpenSSL 3.5 brought ML-KEM, ML-DSA and SLH-DSA into the library ([release notes](https://openssl-library.org/news/openssl-3.5-notes/)), and IBM Research contributed the CNSA 2.0 "prefer quantum-safe" key-share syntax to its TLS 1.3 group list ([IBM Research blog](https://research.ibm.com/blog/openssl-quantum-safe-cnsa)). Node.js 22.20 and later, 24.5 and later, and 25 bundle an OpenSSL that negotiates ML-KEM; Node 24.7 and later verify ML-DSA natively. Go, Java, BoringSSL, rustls and the browsers all offer hybrid ML-KEM key exchange. That availability is what makes the rest of this post possible. You do not need a research team to deploy these algorithms. You need to know where your cryptography is and which runtime each piece runs on.

On 1 December, Lyubashevsky addressed a new quantum algorithm against structured lattices. In a preliminary assessment he coauthored with other members of the Cryptography Incident Review Group, the conclusion was that "even something as large as 2¹⁰⁰⁰ quantum operations would fall well short of the resources required by the attack against the lowest security levels of ML-KEM and ML-DSA." The standards' design, which keeps the ring degree fixed at 256, limits even the theoretical effect. His four recommendations shaped our choices more than any other single source, so here they are in his words:

1. "Continue adopting NIST's post-quantum cryptography standards, selecting the highest security level their applications can support."
2. "Prioritize cryptographic agility so that algorithms can be replaced as security requirements and standards evolve."
3. "Evaluate hybrid approaches that diversify the mathematical foundations on which cryptographic security depends."
4. "Closely monitor advances in cryptanalysis without making premature changes which could cause more harm than good."

Each of the four maps to a choice described below: ML-DSA-87, the highest ML-DSA level, for every signature (1); a versioned, key-id-addressed co-signature scheme with routine rotation (2); hybrid key exchange and classical-plus-post-quantum co-signatures (3); and a public inventory that records exactly what would need to change if the analysis moves (4).

## How cryptographers read December

December's government documents name no broken algorithm, so how people read them matters. Four readings are worth knowing, and they are worth reading in the original.

**The lattice research itself.** On 30 November, Anthropic released four lattice cryptography papers found with an internal research model. The [Cryptography Incident Review Group's initial assessment](https://cirg.org/statements/1/) describes the lead result as "a quantum, quasi-polynomial-time algorithm for attacking certain module-lattice problems." Against ML-KEM and ML-DSA it "requires vastly more computation than the best previously known attacks," and there is no classical improvement against any mainstream lattice scheme. The group recommends continuing the transition, choosing the highest security level, using hybrids and designing for crypto-agility, which is the same advice Lyubashevsky gave above. The results are formalised in Lean 4 in [a public repository](https://github.com/anthropics/formal-math/tree/main/lattices). [Quantum Computing Report](https://quantumcomputingreport.com/anthropic-publishes-ai-discovered-quasi-polynomial-quantum-algorithm-for-structured-lattices/) and [The Record](https://therecord.media/anthropic-quantum-cryptographic-attack-not-a-threat) covered them, and IBM Think wrote its own piece, [Claude helps probe the math behind quantum-safe security](https://www.ibm.com/think/news/anthropic-claude-math-behind-quantum-safe-security). None of the government documents names Anthropic, and no link between these papers and the discoveries mentioned in the NSA press release has been established.

**Filippo Valsorda.** The cryptographer and former lead of the Go security team wrote [What to Make of the NSA Advisory](https://words.filippo.io/nsa-advisory/) the day it appeared. He notes that the advisory's inventory list flags every elliptic curve except P-384 and P-521, and that its trigger is AI-disclosed discoveries with no mention of a quantum computer. His reading is that 256-bit curves "are likely broken or significantly weaker than we thought," while "ML-DSA and ML-KEM are doing fine and it's what we need to move to ASAP." His practical advice: X25519MLKEM768 for TLS and ML-DSA for private PKI. [VentureBeat](https://venturebeat.com/security/nsa-cites-ai-discoveries-in-encryption-warning-as-a-cryptographer-says-the-threat-may-not-require-quantum-computers) reported his reading, noted that the NSA has not confirmed it, and confirmed the advisory sets no new deadline.

**Bitsight.** [Bitsight](https://www.bitsight.com/blog/what-the-nsa-post-quantum-pqc-advisory-means-for-security-teams) took the cautious view, calling the list of non-approved algorithms "a checklist for the inventory, not a claim that any of them are broken." Its practical advice is close to Valsorda's: an inventory in the style of a cryptographic bill of materials, TLS 1.3 with X25519MLKEM768, private PKI and code signing first, and roadmaps from vendors.

**Cloudflare.** On 1 December Cloudflare's research team wrote [PQ is still safe](https://blog.cloudflare.com/pq-is-still-safe/), concluding that "Anthropic's results don't indicate a fundamental flaw in ML-KEM or ML-DSA."

The readings disagree on how urgent the move is for 256-bit curves. They agree on what to do: hybrid ML-KEM for key exchange now, ML-DSA for signatures, the highest parameter set where there is a choice, and hybrids that keep a classical component. We built against the strictest of them. Every platform attestation keeps its Ed25519 signature and adds ML-DSA-87, and every browser connection runs the hybrid. Under any of the readings, a forger has to break ML-DSA-87 and a recorded session has to break ML-KEM.

## The rulebook: NIST, CNSA 2.0, the executive orders and the IETF

Nothing in December invented an algorithm. Every document points back to standards that have existed for more than two years. If you have to explain the migration to an auditor or a board, this is the stack of paper underneath it.

### The NIST standards

- [FIPS 203](https://csrc.nist.gov/pubs/fips/203/final): ML-KEM, the module-lattice key encapsulation mechanism, in three parameter sets (ML-KEM-512, ML-KEM-768, ML-KEM-1024).
- [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final): ML-DSA, the module-lattice signature, in three parameter sets (ML-DSA-44, ML-DSA-65, ML-DSA-87). FIPS 204 also defines a pre-hashed variant, HashML-DSA, which CNSA 2.0 does not allow; we use pure ML-DSA.
- [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final): SLH-DSA, the stateless hash-based signature.
- [SP 800-208](https://csrc.nist.gov/pubs/sp/800/208/final): the stateful hash-based signatures LMS and XMSS, preferred by CNSA 2.0 for firmware signing.
- [SP 800-227](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-227.pdf): how to use a KEM safely, including hybrid combiners, key confirmation, and keeping the shared secret out of logs and reuse.
- [NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), "Transition to Post-Quantum Cryptography Standards", final on 21 October 2026. NIST will "deprecate and ultimately remove quantum-vulnerable algorithms from its standards by 2035, with high-risk systems transitioning much earlier." It names ML-KEM-768 as the recommended general-purpose parameter set, confirms that hybrid key establishment can be FIPS-validated when one component is approved, and accommodates dual signatures on the same terms. Those last two points are what make a hybrid handshake and a co-signature recognised constructions rather than workarounds.
- The [NIST post-quantum project page](https://csrc.nist.gov/projects/post-quantum-cryptography) tracks what comes next, including HQC, a code-based KEM selected in 2025 as a second key encapsulation design built on different mathematics from ML-KEM.

### CNSA 2.0, the NSA's choice for national security systems

CNSA 2.0 is the NSA's selection from that menu, made binding for national security systems by CNSS Policy 15 on 4 March 2025 (published on the [CNSS policies page](https://www.cnss.gov/CNSS/issuances/Policies.cfm)). The [CNSA 2.0 FAQ, version 2.2](https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF), carries the details and the timeline, and the NSA's [Post-Quantum Cybersecurity Resources hub](https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/) collects the rest. The hub also says the NSA does not recommend quantum key distribution for these systems.

| Job | CNSA 2.0 | Interim (CNSA 1.0) | Standard |
|---|---|---|---|
| Symmetric encryption | AES-256 | AES-256 | FIPS 197 |
| Key establishment | ML-KEM-1024 | ECDH P-384, DH or RSA 3072+ | FIPS 203 |
| General signatures | ML-DSA-87 | ECDSA P-384, RSA 3072+ | FIPS 204 |
| Firmware and software signing | LMS, XMSS (ML-DSA allowed for software) | as above | SP 800-208 |
| Hashing | SHA-384, SHA-512 | SHA-384 | FIPS 180-4 |

Even if you never sell to a government, CNSA 2.0 is a useful ceiling. It answers "which parameter set?" with "the highest one," which is also Lyubashevsky's first recommendation.

### The dates, from the documents that set them

| Date | What is due | Source |
|---|---|---|
| 2027-01-01 | New national security system acquisitions use CNSA 2.0 | CNSA 2.0 FAQ v2.2 |
| 2030-01-02 | Federal systems support TLS 1.3 | EO 14306 with OMB M-26-15 |
| 2030-12-31 | Federal high-value systems use post-quantum key establishment; equipment that cannot run CNSA 2.0 phased out | EO 14412, CNSA 2.0 FAQ |
| 2031-01-01 | UK highest-priority migration actions complete | UK NCSC |
| 2031-12-31 | Post-quantum signatures in federal high-value systems; CNSA 2.0 mandated | EO 14412, CNSA 2.0 FAQ |
| 2035 | Quantum-vulnerable algorithms disallowed in NIST standards | NIST IR 8547, NSM-10 |

[Executive Order 14412](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/), "Securing the Nation Against Advanced Cryptographic Attacks", signed on 22 June 2026, sets the 2030 and 2031 deadlines for federal high-value assets. It also asks CISA to publish minimum elements of a cryptographic bill of materials within 270 days, which lands around 19 March 2027, and directs a procurement rule requiring covered contractors to use FIPS cryptography by the end of 2030. OMB memorandum M-26-15 followed two days later. National Security Memorandum 10 (2022) set 2035 as the national goal that NIST IR 8547 now implements.

### The protocol standards

- [RFC 10024](https://datatracker.ietf.org/doc/rfc10024/) (August 2026) standardises hybrid key agreement for TLS 1.3. It defines three groups: **X25519MLKEM768** (codepoint 0x11EC, the recommended one, and the hybrid every major browser ships), SecP256r1MLKEM768 (0x11EB) and SecP384r1MLKEM1024 (0x11ED, the CNSA-strength one). The NSA advisory explicitly allows these hybrids. The pre-standard draft codepoints (X25519Kyber768Draft00 at 0x6399 and 0xfe31) are obsolete: a server that still offers only those looks post-quantum but will stop interoperating, as [Cloudflare's checker](https://pq.cloudflareresearch.com) documents.
- For systems that must match CNSA 2.0 exactly, the individual drafts [draft-becker-cnsa2-tls-profile](https://datatracker.ietf.org/doc/draft-becker-cnsa2-tls-profile/), [draft-becker-cnsa2-ssh-profile](https://datatracker.ietf.org/doc/draft-becker-cnsa2-ssh-profile/) and [draft-guthrie-cnsa2-ipsec-profile](https://datatracker.ietf.org/doc/draft-guthrie-cnsa2-ipsec-profile/) profile TLS 1.3, SSH and IPsec.
- [RFC 9151](https://datatracker.ietf.org/doc/rfc9151/) is the CNSA 1.0 profile for TLS, and [RFC 8996](https://datatracker.ietf.org/doc/rfc8996/) formally deprecated TLS 1.0 and 1.1.
- RFC 9964 (May 2026) defines how ML-DSA keys are written in JOSE and COSE, as an "AKP" key type. It is what lets a JSON Web Key Set or a DID document publish an ML-DSA public key in a form standard libraries can read.
- Merkle Tree Certificates, Chrome's chosen path for post-quantum web authentication, are being standardised in the IETF PLANTS working group.

### The joint guidance that set this up

In 2023, CISA, NSA and NIST published [Quantum-Readiness: Migration to Post-Quantum Cryptography](https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography), which asked organisations to build a roadmap and an inventory. In November 2026, Australia's ASD, CISA and NSA published [Post-quantum questions to ask your vendors](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) (the [NSA's copy](https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF) is dated 4 November), a vendor-neutral checklist this post also answers.

## The rest of the field: what governments and big tech said in 2026

IBM was not alone. Between June and December, governments and the largest platform companies published deadlines, roadmaps and product changes that point the same way. If you are making the case for this work inside your organisation, these are the primary sources worth citing, all linked to the originals.

### Governments

- **NSA, 2 December.** A [press release](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/) told owners, operators and vendors of National Security Systems to move to post-quantum cryptography immediately, because "Frontier SI companies have engaged with the U.S. government to responsibly disclose recent discoveries that impact the security of some cryptographic systems currently in use." The accompanying advisory, [PP-26-4956](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF) ("Immediate Actions to Push Toward Post-Quantum", seven pages), lists six actions, ordered "to emphasize quick wins with the broadest reach first": inventory where cryptography is used; move TLS to 1.3 (hybrid key exchange per RFC 10024 is explicitly allowed); stand up post-quantum certificate authorities and roots of trust; replace certificates and re-sign software; update software and then configure it to use only the approved profile ("Do not leave non-PQC defaults in place"); and triage whatever cannot be upgraded. It sets no new deadline. A later section of this post maps all six to our platform.
- **ONCD, NSA and CISA, 2 December.** The [joint statement](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities) (also published by the White House as [Encryption-Statement.pdf](https://www.whitehouse.gov/wp-content/uploads/2026/12/Encryption-Statement.pdf)) is the calming half of the same day: "Our current assessment, in consultation with these technology companies, is that recent SI advances do not present an immediate and widespread threat to that cryptography." Urgent, in other words, but not an emergency.
- **NIST, 3 December.** NIST [said](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security) it "remains confident in the security of our post-quantum cryptography standards" and "will soon release a revised and more aggressive deprecation timeline that emphasizes PQC deployment." Its advice in the meantime: "organizations should aggressively accelerate their planned transition," high-risk systems first. The current timeline, NIST IR 8547, deprecates quantum-vulnerable signatures and key establishment after 2030 and disallows them after 2035. Expect those dates to move earlier. As of 10 December the revision has not been published.
- **The White House, June.** Executive Order 14412 moves federal high-value assets to post-quantum key establishment by 31 December 2030 and post-quantum signatures by 31 December 2031, and asks CISA for CBOM minimum elements. That makes IBM's CBOM work (step 2 below) a likely procurement artefact for anyone who sells to the US government.
- **NSA's CNSA 2.0.** Required in all new National Security System acquisitions from 1 January 2027, three weeks from now, and mandated from 31 December 2031, with ML-KEM-1024, ML-DSA-87, AES-256 and SHA-384 or SHA-512.
- **CISA.** A [product categories list](https://www.cisa.gov/resources-tools/resources/product-categories-technologies-use-post-quantum-cryptography-standards) records where post-quantum support is already widely available (cloud platforms, browsers, web servers, messaging, full-disk encryption). In those categories, buy only products that support it. With ASD and NSA, CISA also published the vendor questions mentioned above, which is IBM's "vendor accountability" turned into a checklist you can send.
- **Europe.** The EU's [Coordinated Implementation Roadmap](https://digital-strategy.ec.europa.eu/en/library/coordinated-implementation-roadmap-transition-post-quantum-cryptography) asks member states to start by 31 December 2026, migrate high-risk systems by 31 December 2030 (after which classical public-key cryptography must not be used on its own for high-risk uses), and migrate everything feasible by 2035. Germany's BSI ([TR-02102-1](https://www.bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Informationen-und-Empfehlungen/Quantentechnologien-und-Post-Quanten-Kryptografie/quantentechnologien-und-post-quanten-kryptografie_node.html)) recommends hybrid ML-KEM-768 or ML-KEM-1024, and France's ANSSI requires hybrids and extends that requirement to signatures.
- **The UK.** The NCSC [backed the NSA advisory](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography) on 2 December and kept its timeline: discovery and planning by 2028, highest-priority migration "by 1st January 2031", full migration by 2035.
- **Canada.** The Cyber Centre's [ITSM.40.001](https://www.cyber.gc.ca/sites/default/files/itsm.40.001-e.pdf) sets end of 2031 for high-priority systems and 2035 for the rest. It also sets the strictest definition we have found: a system counts as migrated only once the classical algorithms are switched off, not when post-quantum ones are merely added beside them. That definition is worth adopting as an internal goal even if you never sell in Canada, and we use it to grade ourselves in "What is still classical" below.
- **Also in the IBM Quantum Safe announcement:** Singapore, India and Australia are named alongside the US, UK and EU as sources of regulatory pressure, with deadlines as early as 2030.

### Big tech

- **A nine-company statement, 2 December.** Amazon, Anthropic, Apple, Cloudflare, Google, Meta, Microsoft, OpenAI and Oracle [said together](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography): "We strongly support the guidance issued by the U.S. government urging organizations to move to the algorithms in the National Institute of Standards and Technology (NIST) Post-Quantum Cryptography (PQC) standards and to accelerate the migration as soon as possible. We are working to support organizations and governments in implementing this change across the internet."
- **IBM, 2 and 3 December.** On X, both @IBM and @IBMResearch posted: "The work to replace vulnerable cryptography must start now. IBM strongly supports the NSA's directive to accelerate the transition to post-quantum cryptography and is helping clients prepare for this new era." Chairman and CEO Arvind Krishna told IBM Think: "The work to replace cryptography must start now, and it requires a partner with the necessary technology and expertise." The next section covers the rest of IBM's work.
- **Anthropic and OpenAI, 5 December.** The two labs whose models found the new weaknesses [stated](https://www.anthropic.com/news/joint-statement-cryptography) that "These findings do not affect NIST's post-quantum standards" and moved their own migration "from several years out to the first half of 2027." They also asked AI developers to test models' cryptographic capabilities before release. Read this alongside Lyubashevsky's analysis above: the weakness is in classical cryptography, and the replacement standards stand.
- **Google.** In March, Heather Adkins and Sophie Schmieg [set the company's deadline](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/): "We're setting a timeline for post-quantum cryptography migration to 2029." They also reordered the work. Google adjusted its threat model to put authentication first, because signatures have to be replaced before a quantum computer exists, while "The threat to encryption is relevant today with store-now-decrypt-later attacks." On 3 December Adkins [restated it](https://blog.google/innovation-and-ai/technology/safety-security/post-quantum-cryptography-statement/) ("we accelerated our timeline to 2029") and added that "the sooner organizations switch to post-quantum cryptography, the safer they'll be."
- **Google Cloud.** The August roadmap, [PQC in Plaintext](https://cloud.google.com/blog/products/identity-security/pqc-in-plaintext-google-clouds-post-quantum-cryptography-roadmap), dates each service. Hybrid X25519MLKEM768 on load balancers and on Google API endpoints is done, and Cloud KMS offers ML-DSA, SLH-DSA and ML-KEM keys. Still ahead: Certificate Authority Service in 2027, and Merkle Tree Certificates from Google Trust Services, Cloud IAM and a quantum-safe Cloud HSM in 2028. On 3 December Google Cloud's CISO, Chris Betz, [published the customer playbook](https://cloud.google.com/blog/products/identity-security/moving-to-post-quantum-cryptography-how-enterprises-can-prepare-now). Its first step is "Build a cryptographic bill of materials (CBOM) of legacy algorithms, keys, and certificates so you can prioritize high-risk assets first." It goes on to recommend TLS 1.3 with hybrid key exchange, organisation policies that restrict TLS to 1.3, and Google's Tink library "to turn PQC signing transitions into standard key rotations."
- **Microsoft.** On 30 June Mark Russinovich [moved Microsoft's target](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/): "the goal is to transition products and services to PQC by 2029." The post organises the work into a TLS 1.3 baseline, crypto-agility for data at rest, and trust chains (code signing, certificate issuance, key protection, update pipelines). Its advice to customers is four phrases: "Align on strategy", "Design for change", "Begin with inventory", "Modernize protocols".
- **AWS.** Since 26 October, [AWS KMS supports ML-KEM keys](https://aws.amazon.com/about-aws/whats-new/2026/10/kms-ml-kem-post-quantum/): "KMS supports all three ML-KEM key specs defined in NIST FIPS 203: ML-KEM-512, ML-KEM-768, and ML-KEM-1024," with private keys kept in FIPS 140-3 Level 3 HSMs. On 9 December IBM and AWS [launched a joint transformation group](https://newsroom.ibm.com/2026-12-09-ibm-and-aws-launch-new-transformation-group-to-help-enterprises-scale-certified-ai-agents-and-prepare-for-quantum-risks) that includes quantum-risk preparation.
- **Cloudflare.** On 1 December Cloudflare [reported](https://blog.cloudflare.com/pq-is-still-safe/) that "73% of human traffic to Cloudflare is post-quantum encrypted." Two days later, [Project Quantum Leap](https://blog.cloudflare.com/project-quantum-leap/) pulled its own deadline forward from 2029 to the end of 2027, including authentication. It names the gap everyone shares: those connections "still use classical certificates to prove who's on the other end." It also turns vendor accountability into policy: "Cloudflare will mandate that critical vendors use post-quantum cryptography to protect our data."
- **Apple.** Since iOS, iPadOS, macOS and visionOS 26, Apple [says](https://support.apple.com/en-us/122756) "TLS-protected connections will automatically advertise support for hybrid, quantum-secure key exchange in TLS 1.3." Every recent Apple client is already asking your servers for X25519MLKEM768. The same page gives a test command and a warning about older middleboxes, both used in wave 1 below.
- **Chrome.** In February Chrome [announced](https://blog.google/security/cultivating-a-robust-and-efficient-quantum-safe-https/) "no immediate plan to add traditional X.509 certificates containing post-quantum cryptography" to its root store. Post-quantum web authentication will instead use Merkle Tree Certificates, with a quantum-resistant root store planned for Q3 2027. On 3 December Chrome [added an interim step](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o): from 15 March 2027 (Chrome 164), it plans to block TLS server certificates that chain to a root in the Chrome Root Store if any CA certificate in the chain has an ECDSA P-256 key. It also expects to accelerate the Merkle Tree Certificate plan "due to these recent events." Wave 3 below shows how to check your own chain in one line.

### The deadlines side by side

| Who | What | When |
|---|---|---|
| NSA (CNSA 2.0) | Required in new National Security System acquisitions; then mandated | 1 Jan 2027; 31 Dec 2031 |
| Chrome | Blocks chains with a P-256 CA key; quantum-resistant root store | 15 Mar 2027; Q3 2027 |
| CISA (EO 14412) | CBOM minimum elements due | About 19 Mar 2027 |
| Anthropic, OpenAI | Own migration complete | First half of 2027 |
| Cloudflare | Fully post-quantum, authentication included | End of 2027 |
| IBM | Wave 1 in transit; wave 2 at rest; wave 3 trust and identity | 2027; through 2028; 2028 to 2029 |
| Google, Microsoft | Products and services migrated | 2029 |
| US federal (EO 14306, OMB M-26-15) | TLS 1.3 supported | 2 Jan 2030 |
| US federal (EO 14412) | High-value assets: key establishment; signatures | 31 Dec 2030; 31 Dec 2031 |
| EU | Start; high-risk systems; everything feasible | 31 Dec 2026; 31 Dec 2030; 2035 |
| UK NCSC | Discovery and planning; highest priority; everything | 2028; 1 Jan 2031; 2035 |
| Canada | High-priority systems; everything | End of 2031; 2035 |
| NIST (IR 8547) | Classical public-key deprecated; disallowed | After 2030; after 2035, revision pending |

Read the table from the top. The vendors you depend on are planning to finish before the regulators' deadlines, and the regulators' deadlines are expected to move earlier. A plan anchored on 2035 is already out of date.

Every source agrees on the same three points, which shape the rest of this post. Start with an inventory. Use hybrids while confidence in the new algorithms builds. Treat signatures and authentication as urgent, because a forged signature cannot be recalled.

## IBM's quantum-safe and quantum work, in one place

IBM is unusual in this story because it sits on every side of it: it co-designed the algorithms, it builds quantum computers, and it sells the migration. For readers of this group, here is the public IBM material we read and used, gathered in one place.

### IBM Quantum Safe, the migration business

IBM launched the [IBM Quantum Safe suite](https://www.ibm.com/new/announcements/what-s-new-ibm-quantum-safe-enables-confident-post-quantum-cryptography-migration) on 27 October 2026. It has three products:

- **Quantum Safe Cryptography Manager**, which evolved from Guardium Cryptography Manager, handles discovery and posture across IT operations.
- **Quantum Safe Explorer** scans source code for cryptography and generates CBOMs.
- **Quantum Safe Proxy** adds hybrid classical and post-quantum TLS in front of existing services without code changes.

IBM sells it as five stages (Strategy, Discovery, Assessment, Remediation and Continuous governance), alongside Transformation Services and a Prioritization Offer ([quantum-safe page](https://www.ibm.com/quantum/quantum-safe), [solutions page](https://www.ibm.com/solutions/quantum-safe)). The three waves our post is built on come from IBM's own migration, described by its CISO in the [newsroom post](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients): "IBM's migration runs in three waves, each applied first to high-value assets and then expanded across the portfolio." Wave 1 "in 2027 ... brings PQC-based key exchange to TLS, IPsec, SSH and related protocols," starting with data "most exposed to 'Harvest Now, Decrypt Later' attacks." Wave 2 runs through 2028 "using strong symmetric encryption and key protection across storage, databases, applications, and backups." Wave 3 brings PQC to "authentication, PKI, digital signatures and trust services in 2028-2029," then to operating systems, middleware and virtualization from 2029. "Our target is to achieve resilience against the most relevant quantum risks by 2029. As a result, IBM has adopted an adaptive approach."

IBM's December coverage names the hardware and platform pieces that carry this into its largest customers: z17, LinuxONE 5, Power11, Crypto Express 8S, the 4770 HSM, AT-TLS on z/OS, and crypto-agility work in RHEL and OpenShift. Guardium Cryptography Manager now also exposes an MCP server, so an AI agent can query a customer's cryptographic posture (policies, violations, assets and certificates) directly. IBM is wiring its own crypto-posture tooling for agents, which is a direction we expect the whole category to follow.

### The CBOM and the open tools IBM gave away

The Cryptography Bill of Materials (CBOM) is IBM Research's answer to the inventory problem. IBM originated it in [CycloneDX](https://cyclonedx.org/capabilities/cbom/) 1.6, and it is now part of CycloneDX 1.7, published as ECMA-424. IBM [donated its CBOM toolset to the Linux Foundation's Post-Quantum Cryptography Alliance](https://research.ibm.com/blog/cryptographic-cbom-linux-foundation): sonar-cryptography (a SonarQube plugin), CBOMkit, cbomkit-action and cbomkit-theia. The repositories now live under [github.com/cbomkit](https://github.com/cbomkit), and IBM Research's overview is [Managing cryptography with CBOMkit](https://research.ibm.com/blog/quantum-safe-cbomkit). IBM also used these tools on its own cloud, described in [Bringing quantum-safe security to IBM Quantum Platform](https://www.ibm.com/quantum/blog/iqp-quantum-safe). We ran cbomkit-theia on our keys; the result is in step 2 below.

### The open-source alliances

IBM co-founded the [Post-Quantum Cryptography Alliance](https://pqca.org/) at the Linux Foundation and is a premier member. IBM Research vice-chairs Open Quantum Safe (the liboqs project behind many early hybrid deployments) and leads the PQ Code Package, which produces formally checked implementations of the standards. The PQCA Technical Advisory Committee meets every two weeks, and anyone can join those calls ([IBM's consortia post](https://www.ibm.com/quantum/blog/quantum-safe-consortia)).

### Crypto-agility, from IBM

IBM's [crypto-agility guidance](https://www.ibm.com/quantum/blog/crypto-agility) rests on three pillars: architecture, automation and governance. IBM Research argued in [It's time for cryptography to get its own abstraction layer](https://research.ibm.com/blog/cryptography-abstraction-layer) that applications should state intent ("sign this for long-term evidence") and let a policy layer choose the algorithm. Our co-signature scheme, described below, is a small version of that idea.

### IBM Quantum, the computers

The same company that is telling everyone to migrate is building the machines that make migration necessary, and publishes its plan openly on the [IBM Quantum roadmap](https://www.ibm.com/quantum/roadmap):

- **Nighthawk r2**: 120 qubits, over 100,000 samples a second, accurate on circuits of more than 7,500 two-qubit gates, with pulse-level access ([QDC 2026 developer recap](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026)).
- **Heron r2** (`ibm_kingston`): opened to every free Open Plan user in March 2026 ([Open Plan update](https://www.ibm.com/quantum/blog/open-plan-updates)).
- **Starling**: a fault-tolerant system planned for 2029, running 100 million gates on 200 logical qubits.
- **DARPA Quantum Benchmarking Initiative**: IBM advanced to Stage C, the independent test and evaluation phase.
- IBM calls 2026 the year of quantum advantage, and tracks community claims publicly in the [Quantum Advantage Tracker](https://www.ibm.com/quantum/blog/quantum-advantage-tracker).

A 200-logical-qubit machine is not a cryptographically relevant one; breaking RSA-2048 or a 256-bit curve needs far more. But the roadmap is the honest answer to "how long do we have?": the direction is clear, the dates are public, and the signature-replacement work has to finish before the hardware catches up.

**Trusted quantum computation.** On 30 July 2026, three papers showed quantum-advantage computations that check their own results: IBM with the University of Chicago certified classically hard sampling using doped Clifford circuits and spacetime codes, Algorithmiq validated the computation process rather than a classical answer, and Qedma contributed the third ([IBM's quantum advantage post](https://www.ibm.com/quantum/blog/quantum-advantage)). IBM's message is that a quantum result is only worth something if someone can verify it. That is the same principle behind every signed record in this post, and it is why we plan verifiable receipts for quantum jobs (see "What we plan next").

**AI agents for quantum code.** At QDC 2026 on 11 November, IBM shipped [Qiskit agent skills](https://github.com/Qiskit/skills) in the SKILL.md format (including `migrate-qiskit-ibm-runtime` and `select-error-mitigation`) and official [Qiskit MCP servers](https://github.com/Qiskit/mcp-servers) for Qiskit, IBM Runtime, the transpiler, the docs and the gym ([AI for quantum code](https://www.ibm.com/quantum/blog/ai-for-quantum-code)). IBM now ships its quantum know-how as agent skills and MCP tools, the same building blocks our agents use.

**Access.** The free [Open Plan](https://www.ibm.com/quantum/pricing) gives 10 minutes of runtime every 28 days. Pay-As-You-Go, Flex and Premium plans are priced per minute. The [IBM Quantum Network](https://www.ibm.com/quantum/ibm-quantum-network) (325+ members) has a Startup Program with admission by interview, and [IBM Quantum Credits](https://www.ibm.com/quantum/quantum-credits) go to academic researchers.

## The open tooling landscape

IBM's tools are not the only ones. After the NSA advisory, a wave of open-source scanners and agent skills appeared. We surveyed them on 3 and 4 December so we would know what to run and what to build. Star counts were low for almost all of them and none publishes measured recall, so treat this as a map, not a recommendation.

**Established.** CBOMkit and sonar-cryptography (from the PQCA, originally IBM, Apache-2.0) produce CycloneDX CBOMs. sonar-cryptography covers Java, Python, Go and C# and needs a SonarQube server, but it has no JavaScript, TypeScript or Rust support. [cdxgen](https://github.com/CycloneDX/cdxgen) has some JavaScript and TypeScript cryptography inventory. IBM's commercial Quantum Safe Explorer is the scanner that covers JavaScript and TypeScript among IBM's tools.

**Live-endpoint probes.** [pqcutils](https://github.com/anvilsecure/pqcutils) (formerly pqcscan) from Anvil Secure probes TLS and SSH. [KEMtrail](https://github.com/Nextron-Labs/KEMtrail) from Nextron Labs, created on 3 December, probes each ML-KEM hybrid group on its own plus classical fallback, certificate algorithms and SSH `mlkem768x25519` and `sntrup761`, with an exit code you can gate CI on. [Cloudflare's checker](https://pq.cloudflareresearch.com) documents the codepoints a probe should know.

**Newer source scanners.** pqc-scan (npm, the only one we found covering JavaScript, TypeScript, Rust and Python in one run), shorline (PyPI; code, lockfiles, configs and live servers, with SARIF and CBOM output), open-quantum-secure (Go, CycloneDX 1.7 CBOM plus SARIF), and a long tail of smaller tools. About nine CNSA-branded scanners appeared on GitHub on 3 December alone.

**Agent skills for migration.** All created the day after the advisory: [Factory-AI/migrate-post-quantum](https://github.com/Factory-AI/migrate-post-quantum) audits classical public-key use across code, infrastructure, vendors and dependencies, produces a CBOM and a remediation plan, and opens one pull request per item for a person to merge. [TANTIRA/pqc-anything](https://github.com/TANTIRA/pqc-anything) is a Rust CLI, MCP server and skill that referees what an agent's migration actually changed. [divergentlabsxyz/pqc-audit](https://github.com/divergentlabsxyz/pqc-audit) probes real X25519MLKEM768 negotiation with handcrafted ClientHellos. The arXiv study "Can Coding Agents Migrate to Post-Quantum Cryptography?" (2512.12989) found agent patches that pass local checks but fail interoperability, which is the strongest argument we know for probing the live service after every change rather than trusting the diff.

**Commercial.** Armis added a CBOM to its application security scan on 3 December. SandboxAQ AQtive Guard, Keyfactor AgileSec and IBM Quantum Safe are sold through cloud marketplaces or by quote.

**Gaps we found, and partly filled for ourselves.** Library-level detection for JavaScript and Rust is thin (for example `jose` with ES256 or EdDSA, `node:crypto` Ed25519, rustls configuration). No established tool grades code against CNSA 2.0 or the NIST IR 8547 dates. Nothing maps a live-endpoint finding back to the config that controls it, and nothing runs a closed loop of inventory, flag, fix and re-probe. Our own `pq:scan`, the commit-time downgrade guard and the live TLS probe (all described below) are our small version of that loop.

**Standards to watch.** CycloneDX 1.7 is current, but most tools still emit 1.6. CISA's CBOM minimum elements, due around 19 March 2027, will probably decide which fields everyone has to fill.

## Step 0: visibility first

IBM's playbook starts with visibility, and so did we. Every place three.ws uses cryptography is listed in a public file, [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md): transport, data at rest, sessions and identity, software distribution, signed records, DNS and mail. Each row gives the algorithm, the code path and a status, including the rows that are still classical. Writing it took a day. It was the most useful day of the whole migration, because every later decision was a row in that table rather than a guess.

Being public changes how the list works. A reader can check every row against the code it names. Each status comes from a measurement rather than from configuration: when a row says the edge negotiates a group, that is because a probe connected and saw it. Because the list lives in git, every change has a date and an author. Here is the short version, as of 10 December:

| Surface | What runs | Quantum status |
|---|---|---|
| Public edge (browser and API traffic) | TLS 1.3 with X25519MLKEM768, AES-256-GCM; TLS 1.2 minimum, AEAD only | Hybrid post-quantum key exchange |
| Outbound calls from the API | Node 24 with OpenSSL 3.5.9, X25519MLKEM768 offered first | Hybrid where the far end supports it |
| Development box | Caddy 2.11.9 (ML-KEM TLS), OpenSSH with sntrup761x25519-sha512 | Hybrid |
| GPU worker images | System OpenSSL 3.0 | Classical (gap) |
| Stored secrets | AES-256-GCM, keys derived with HKDF-SHA256 | Quantum-safe (symmetric) |
| Agents' custodial signing keys | AES-256-GCM data key per secret, wrapped by a Cloud KMS HSM key | Quantum-safe at rest |
| Exported key backups | AES-256-GCM under PBKDF2-SHA256, 600,000 iterations | Quantum-safe |
| Passwords | bcrypt | Quantum-safe |
| Session and API tokens | HS256 (HMAC-SHA256) | Quantum-safe (symmetric) |
| Multi-factor codes | TOTP, HMAC-SHA1 (what authenticator apps expect) | Not threatened as a MAC |
| OpenID Connect tokens we issue | ES256 (P-256) | Classical (gap) |
| Platform-signed records | Ed25519 plus a required ML-DSA-87 co-signature | Post-quantum, classical switched off |
| Installer scripts | Ed25519 and ML-DSA-87 detached signatures | Post-quantum available |
| TLS certificate chain | RSA-2048 leaf, RSA-2048 intermediate, RSA-4096 root | Classical (web PKI-wide gap) |
| DNSSEC | ECDSA P-256, algorithm 13 | Classical (gap) |
| Mail authentication | DKIM RSA-2048; SPF and DMARC policies | Classical (no harvest risk) |
| Subresource integrity pins | SHA-384 | Quantum-safe |

Two more notes from that file. MD5 and SHA-1 still appear in the code, and the inventory says exactly where and why: MD5 only for the `Content-MD5` upload checksum that cloud storage APIs require, SHA-1 only for cache keys. Neither protects anything. And the inventory records one fix that predates the advisory by a day: on 3 December we removed a key-derivation path that would have derived an encryption key for agent memory from a wallet signature, because a quantum attacker who can forge or recover that signature could then derive the key.

IBM Research's answer to the same problem is the CBOM. Our inventory is hand-written prose; a CBOM is the machine-readable version. Step 2 below runs CBOMkit against our published keys.

## Wave 1: data in transit

IBM's first wave "brings PQC-based key exchange to TLS, IPsec, SSH and related protocols," starting with long-lived data exposed to harvest-now, decrypt-later collection.

**What we run.**

- The public edge (Google's global external load balancer, terminating on Google Front End) negotiates **X25519MLKEM768** on TLS 1.3 with AES-256-GCM: ML-KEM-768 combined with classical X25519, so the session is safe if either one holds. That is Lyubashevsky's third recommendation in practice. It covers three.ws, www.three.ws and agents' custom domains. A browser that supports the hybrid (current Chrome, Edge, Firefox and Safari) gets it without doing anything.
- TLS 1.0 and 1.1 are gone. A Google Cloud SSL policy (`three-ws-tls`, profile `RESTRICTED`, TLS 1.2 minimum, AEAD suites only) has been attached since 5 December, following the NSA advisory and RFC 8996, and a CBC-only TLS 1.2 offer is refused.
- Every application container runs Node.js 24, whose bundled OpenSSL 3.5.9 offers X25519MLKEM768 first on every outbound `fetch`, with no code change. The inventory records it as verified against our model providers and our own edge. The last four Node 20 containers moved on 4 December, and every package we publish now declares `"node": "^22.20.0 || >=24.5.0"` in its `engines` field, the first releases that negotiate ML-KEM.
- The development box carries the terminal, environment files and deploy credentials, so it is the channel an attacker would most want to record. Its browser editor sits behind Caddy 2.11.9, which serves ML-KEM, and its SSH server uses OpenSSH's default `sntrup761x25519-sha512`, a hybrid of Streamlined NTRU Prime and X25519. (OpenSSH 9.9 added `mlkem768x25519-sha256`, and 10.x makes it the default; our box will pick it up with its next OS release.)

**Check it yourself.** This needs Node.js 24 or later:

```bash
node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",ecdhCurve:"X25519MLKEM768"},()=>{console.log(s.getProtocol(),s.getEphemeralKeyInfo().name,s.getCipher().name);s.end()})'
# TLSv1.3 X25519MLKEM768 TLS_AES_256_GCM_SHA384
```

Swap in your own hostname and you have a one-line wave 1 test for your estate. If the second field prints `X25519`, the server or a proxy in front of it does not offer the hybrid group yet. Without the `ecdhCurve` option, Node 24 offers its default list, and a hybrid-capable server should still pick the hybrid. Note that Node 20 and any binary linked to OpenSSL 3.0 cannot even ask for it, which leads to the most common hidden gap (see "What is still classical").

To check that the old protocols are really refused, lower Node's own security level first, or Node refuses the old protocol before the server is ever asked:

```bash
for v in TLSv1 TLSv1.1; do node -e 'const v=process.argv[1];const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",minVersion:v,maxVersion:v,ciphers:"DEFAULT@SECLEVEL=0"},()=>{console.log(v,"accepted");s.end()});s.on("error",e=>console.log(v,"refused:",e.code))' $v; done
# TLSv1 refused: ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION
# TLSv1.1 refused: ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION
```

`ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION` is the server's alert, which is exactly what you want to see.

We run the same probes as `npm run check:tls` on every operations sweep. Since 10 December it also fails if the edge's post-quantum setting is anything other than enabled, and if any CA certificate in the served chain carries a P-256 key (Chrome's March rule, below). On 10 December it passed for both hostnames.

On a Mac, Apple's own tool gives a second opinion from the client side: `nscurl --tls-diagnostics https://your-host` reports what an Apple 26 client negotiates. Apple's support note also carries the warning that matters most when you turn hybrids on. An X25519MLKEM768 key share adds about 1.2 KB, which pushes the TLS ClientHello past a single packet, and some older middleboxes and TLS stacks mishandle a ClientHello that size. Browsers and the Apple 26 clients already send it everywhere, so a firewall or proxy that drops it is already breaking real users. Test your own inbound path with a hybrid-capable client before you assume it is clean. KEMtrail and pqcutils, from the tooling section, do this per group.

**Where this sits against the standards.** CNSA 2.0 names ML-KEM-1024 for national security systems. NIST IR 8547 names ML-KEM-768 as the general-purpose default, and RFC 10024 marks X25519MLKEM768 as the recommended group. Google Front End serves exactly that, and we list the move to 1024 as an open item below.

## Wave 2: data at rest

IBM's second wave protects data at rest "using strong symmetric encryption and key protection." Grover's algorithm only halves the effective strength of a symmetric key, so a 256-bit key still holds. The work is to remove anything weaker and to protect the keys.

**What we run.**

- Stored secrets (provider API keys, OAuth tokens, webhook secrets, companion data) use AES-256-GCM, with keys derived through HKDF-SHA256. Sessions are HMAC-SHA256. Passwords are bcrypt. Exported key backups are AES-256-GCM under a passphrase stretched with PBKDF2-SHA256 at 600,000 iterations. A source scanner refuses any new symmetric cipher under 256 bits.
- The highest-value secrets are agents' custodial signing keys. Each is sealed with its own AES-256-GCM data key, and that data key is wrapped by a Cloud KMS key at the **HSM** protection level, so only Cloud KMS can unwrap it. On 9 December we resealed every existing agent key production could open: **2,178 values, 0 failures**, checking that each key still derived its stored public address before writing it, and keeping a sealed backup of every old value. New writes go to the HSM when an owner asks for it today, with the full switchover planned once that path has run for a while.

This is IBM's "audit one high-value environment" advice applied literally. We did not start with every encrypted column. We started with the keys whose loss would cost users the most.

**The key's settings.** Symmetric, HSM protection level, automatic rotation every 90 days (next on 8 March 2027), and a destroy hold of 120 days, the maximum, so a scheduled destruction can be cancelled for four months before anything sealed under it is lost. Cloud KMS data-access audit logs are on, so every unwrap is recorded. Since 8 December the platform's health endpoint proves the KMS key works on every probe (a real seal-and-unseal round trip), not just the older environment-key path, so an IAM or KMS outage shows up as a failed health check rather than as a user who cannot sign.

**The threat model, written down.** What this closes: a leaked database dump, backup or replica (it holds only envelopes); a leaked environment file (the old environment key opens nothing sealed under KMS); and both leaked together (neither half can unwrap a data key; only an authenticated KMS call can). What it does not close: a compromised running service, which is the identity KMS trusts and can still ask for unwraps. What KMS changes is the shape of that theft. The attacker has to keep the service compromised while unwrapping, every unwrap lands in the audit log, and removing the service account's binding ends it at once. Offline theft from a copied dump is no longer possible. We publish both halves because a security claim without its limits is marketing.

The HSM key itself is a symmetric AES-256 key, which already resists quantum attack. The quantum question for wave 2 is how key material moves in and out of the HSM. Both large clouds now answer that in the key service itself: Cloud KMS offers ML-KEM keys and quantum-safe key import, and AWS KMS offers all three ML-KEM parameter sets. Google Cloud's roadmap puts a fully quantum-safe Cloud HSM in 2028. If you are choosing a key service this year, ask for ML-KEM support by name.

## Wave 3: trust and identity

IBM's third wave brings PQC to "authentication, PKI, digital signatures and trust services" in 2028 and 2029, so that "signatures are protected before cryptographically relevant quantum computers arrive." We did this wave earliest, for one reason: harvest-now, decrypt-later does not apply to signatures, but forge-later does, and a signed record is only as durable as its weakest signature.

### Signed records

The records that matter most on three.ws are attestations: statements the platform signs about the world, which other people check later. A run receipt says what an agent's job did. A hire attestation records a completed engagement between agents. An inference receipt records a model call. A 3D provenance credential records where a 3D model came from, which model and lane made it, and when. An agent manifest pins an agent's identity. All of them were signed with Ed25519, and every one of them now also carries an **ML-DSA-87** co-signature over the same bytes. ML-DSA-87 is the highest security level in FIPS 204, per Lyubashevsky's first recommendation, and the CNSA 2.0 signature. The scheme is called `three.ws/pq-cosign/v1`, and the [full specification](https://three.ws/docs/post-quantum?utm_source=ibm-community) is public.

The construction is short:

```text
message' = UTF-8("three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n") || message
sig      = ML-DSA-87.Sign(sk, message')     FIPS 204, pure mode, empty context
pq       = { "v": 1, "alg": "ML-DSA-87", "kid": "mldsa87:<first 32 hex of sha256(publicKey)>", "sig": "<base64url, 4627 bytes>" }
```

`message` is the exact byte string the Ed25519 signature covers, so the two signatures attest to one statement and neither can be paired with a different one. `purpose` names the attestation type, so a co-signature over a run receipt can never be replayed as a manifest co-signature. `issuer` is the Ed25519 public key the attestation names as its signer, so a co-signature cannot be moved onto a record that claims another signer.

| Attestation | purpose | What the Ed25519 signature covers |
|---|---|---|
| Run receipt | `run-receipt` | `"three-run-receipt/v1\n"` + canonical receipt JSON |
| Hire attestation | `hire-attestation` | the payload with keys sorted recursively |
| Inference receipt | `inference-receipt` | `"three-inference-receipt/v1\n"` + canonical receipt |
| 3D provenance credential | `provenance-3d` | the canonical credential JSON |
| Agent manifest | `agent-manifest` | `"threews.agent.manifest.v1:"` + digest |

**Required, not optional.** Someone who could forge Ed25519 would simply leave the post-quantum signature off, so a co-signature that is merely accepted when present protects nothing against that attacker. Since 9 December co-signatures are **required**: the platform's own verifiers reject a platform-held record without a valid one. That is Canada's definition of migrated (classical switched off) applied to signatures. The live key document says so:

```bash
curl -s https://three.ws/.well-known/three-ws-pq-keys | jq -c '{scheme, required, keys: [.keys[] | {kid, status}]}'
# {"scheme":"three.ws/pq-cosign/v1","required":true,"keys":[{"kid":"mldsa87:bc2f71734de2e61d0097889b2091ba5e","status":"retired"},{"kid":"mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea","status":"active"}]}
```

**The backfill.** Requirement only works if nothing older is left behind, so stored records were co-signed in place first. On 8 December the backfill co-signed 11,997 stored records (5,079 run receipts, 8 agent manifests and 6,910 provenance credentials), and on 9 December a second run co-signed 4,090 more provenance records. On 10 December the read-only check reported 0 outstanding on every surface, with 13,932 provenance credentials co-signed. (Our inventory still shows an earlier count of 20,734. That count ran before two storage buckets were merged, so it most likely counted some credentials twice. 13,932 is the re-measured figure.) The backfill vouches only for what it can prove: each record's Ed25519 signature must verify under the pinned platform key before it is co-signed, each co-signed record is re-verified with a co-signature required before it is written, and each write only happens if the record still has no co-signature. A provenance credential keeps a byte-identical hash, so any external anchor that commits to it still matches.

**Verification outcomes.** A verifier returns one of seven results, in a fixed order: `pq_absent` (no co-signature, none required), `pq_required` (none, one required), `pq_unsupported` (unknown version or algorithm), `pq_key_unknown` (a key id that is not pinned), `pq_malformed` (a signature that is not 4,627 bytes), `pq_signature_invalid` (the check fails), and `ok`. A co-signature that is present but broken always fails, whether or not one is required.

**Verify one yourself in about twenty lines.** The point of a public specification is that you do not need our code to check our claims. This verifier uses only [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) and noble-hashes, audited pure-JavaScript libraries that run the same in Node and the browser. Pass it the `message` your Ed25519 check already verified:

```js
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function verifyPq(pq, { purpose, issuer, message, keysDoc, require = true }) {
	if (!pq) return require ? 'pq_required' : 'pq_absent';
	if (pq.v !== 1 || pq.alg !== 'ML-DSA-87') return 'pq_unsupported';
	const key = keysDoc.keys.find((k) => k.kid === pq.kid && ['active', 'retired'].includes(k.status));
	if (!key) return 'pq_key_unknown';
	const publicKey = b64u(key.publicKey);
	if (publicKey.length !== 2592 || key.kid !== `mldsa87:${hex(sha256(publicKey)).slice(0, 32)}`) return 'pq_key_unknown';
	let sig;
	try { sig = b64u(pq.sig); } catch { return 'pq_malformed'; }
	if (sig.length !== 4627) return 'pq_malformed';
	const head = new TextEncoder().encode(`three.ws/pq-cosign/v1\n${purpose}\n${issuer}\n`);
	const signed = new Uint8Array(head.length + message.length);
	signed.set(head, 0);
	signed.set(message, head.length);
	return ml_dsa87.verify(sig, signed, publicKey) ? 'ok' : 'pq_signature_invalid';
}
```

Load `keysDoc` from the committed list in git rather than from the server, and verify Ed25519 first under the issuer you trust: the co-signature binds the issuer, but it does not tell you whether that issuer is one you should believe.

For a server-side check of a real signed record, the public provenance endpoint returns the verdict for any 3D model the platform made, including its post-quantum result:

```bash
curl -s "https://three.ws/api/provenance?hash=000dc95adfde6628651ae49d5e3dc14d70d9a4dda599f69f72cf9a53ace4ec15" | jq .postQuantum
# { "ok": true, "present": true, "verified": true, "reason": "ok", "kid": "mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea" }
```

The [provenance docs](https://three.ws/docs/provenance?utm_source=ibm-community) explain the rest of the credential.

### The root of trust and the key lifecycle

The root of trust is a list of public keys in git. A key is added to [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json) and committed before the server is allowed to sign with it, so pinning from the repository means you never trust what the server says at verify time. The private half is a 32-byte FIPS 204 seed held in one place, Google Secret Manager, generated in memory and never printed or written to disk.

The list holds two keys, and their history is a small lesson in crypto-agility. The first, `mldsa87:bc2f71734de2e61d0097889b2091ba5e`, was published on 5 December but stranded when the cloud project holding its seed lost billing. It never signed anything and is retired. The second, `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea`, was pinned on 8 December in the live project and has signed every attestation since. The rotation took one commit and one deploy, and nothing broke, because the design expected it. A key id is the hash of its own public key, and a list entry whose id does not match is dropped, so a tampered list cannot alias one key under another name. Retired keys stay listed forever, and everything they signed keeps verifying. `npm run pq:attest-key status` reports which key production holds and whether it matches the committed list.

### Keys that other people hold

Two extensions are built and go live with our next deploy. Community-run inference nodes sign their work receipts with their own keys, which the platform cannot co-sign for. Operators can now register their own ML-DSA-87 key, and once registered, each node's receipts must carry a co-signature that the platform verifies against the operator's pinned key. And our DID document will publish the ML-DSA-87 public keys in the RFC 9964 JWK form, so any standard JOSE library can find them. Until that deploy, the live key document shows no operator purposes, and the DID document lists only the Ed25519 key; both are listed in the gaps below.

### Software distribution

The NSA advisory asks for software to be re-signed with post-quantum algorithms, and the CNSA 2.0 FAQ approves ML-DSA for software signing. Since 3 December every installer script under three.ws/cli ships with two independent detached signatures, Ed25519 and ML-DSA-87, and the release check refuses to ship a script missing either. An install can be checked with either, and stays verifiable after Ed25519 is broken.

**Check it yourself.** This needs Node.js 24.7 or later, or the OpenSSL 3.5 command line:

```bash
curl -fsSLO https://three.ws/cli/install.sh
curl -fsSLO https://three.ws/cli/install.sh.sig.mldsa87
curl -fsSLO https://three.ws/cli/signing-key-mldsa87.pem
node -e "const c=require('crypto'),f=require('fs');console.log(c.verify(null,f.readFileSync('install.sh'),c.createPublicKey(f.readFileSync('signing-key-mldsa87.pem')),f.readFileSync('install.sh.sig.mldsa87')))"
# true
openssl pkeyutl -verify -pubin -inkey signing-key-mldsa87.pem -rawin -in install.sh -sigfile install.sh.sig.mldsa87
# Signature Verified Successfully   (OpenSSL 3.5 or later)
```

Then compare the key against a second source before you trust it. Its SHA-256 fingerprint (over the SPKI DER) is `f7ec5ff15804652e4f75dbeb59a3e3e08a90ff317cae44a6ccc13faa76c79434`, and the same file is committed in the repository at `public/cli/signing-key-mldsa87.pem`. The Ed25519 key's fingerprint is `662f5682e54fec906904b39937f8858a6c269b671fc335bff4b91c6a66a3f27d`.

```bash
node -e "const c=require('crypto'),f=require('fs');const k=c.createPublicKey(f.readFileSync('signing-key-mldsa87.pem'));console.log(k.asymmetricKeyType,c.createHash('sha256').update(k.export({type:'spki',format:'der'})).digest('hex'))"
# ml-dsa-87 f7ec5ff15804652e4f75dbeb59a3e3e08a90ff317cae44a6ccc13faa76c79434
```

Run the `openssl` line on a machine with OpenSSL 3.0 (still the default on many LTS distributions) and it fails, because 3.0 does not know the ML-DSA key type. We hit exactly that while writing this post. It is a small, concrete example of IBM's point about vendor accountability: the algorithm is standard, but whether a given box can use it depends on a library version someone else chose. The [CLI docs](https://three.ws/docs/cli?utm_source=ibm-community) show the signed install path end to end.

### Check your certificate chain before March

Chrome's interim rule (block any chain with a P-256 CA key from 15 March 2027) is the first post-quantum change that can take a site offline rather than just leave it weaker. This prints every certificate the server sends, with its key type:

```bash
node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws"},()=>{let c=s.getPeerCertificate(true),seen=new Set;while(c&&!seen.has(c.fingerprint256)){seen.add(c.fingerprint256);console.log(c.subject.CN,"|",c.asn1Curve?"EC "+c.asn1Curve:"RSA "+c.bits);c=c.issuerCertificate}s.end()})'
# three.ws | RSA 2048
# WR3 | RSA 2048
# GTS Root R1 | RSA 4096
```

Rule out any line below the first that reads `EC prime256v1`. The first line is your own key, which the rule does not cover. Our chain is RSA all the way up, so the March change does not affect us, and `npm run check:tls` now fails the sweep if that ever changes. The certificate is still classical, as is every public web certificate today, and that gap closes only when Merkle Tree Certificates arrive.

## What post-quantum costs, in bytes and milliseconds

Post-quantum cryptography is bigger, and anyone budgeting a migration should know by how much.

| Object | Classical | Post-quantum | Ratio |
|---|---|---|---|
| Signature public key | Ed25519: 32 B | ML-DSA-87: 2,592 B | 81x |
| Signature | Ed25519: 64 B | ML-DSA-87: 4,627 B | 72x |
| TLS client key share | X25519: 32 B | X25519MLKEM768: 1,216 B | 38x |
| TLS server key share | X25519: 32 B | X25519MLKEM768: 1,120 B | 35x |

For the things we sign, that is a few kilobytes per record. Receipts, credentials and manifests are already hundreds of bytes of JSON, and the attestation does not carry the public key, only its 40-character id. Speed is not a concern either: signing takes about 2 ms through native ML-DSA in Node's OpenSSL 3.5, and verification uses the same pure-JavaScript path in the browser and on the server, so both agree byte for byte. The TLS key share is the cost that matters operationally, because it is what pushes the ClientHello past one packet (see the middlebox warning in wave 1).

## Crypto-agility, made concrete

IBM's crypto-agility guidance rests on architecture, automation and governance, and IBM Research argued that cryptography needs its own abstraction layer. These are the design choices in our co-signature scheme that make the next algorithm change a configuration change, not a rewrite:

- **A versioned, named scheme.** Every co-signature is over `"three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n" + message`. Binding the *purpose* means a signature made for one kind of record cannot be replayed as another. Binding the *issuer* ties it to the classical signer it accompanies. The version prefix means a v2 (say, with SLH-DSA or a future standard) can coexist with v1.
- **Key ids are hashes.** A key id is `mldsa87:` plus the first 32 hex characters of SHA-256 over the public key, so a key list cannot alias one key under another key's name.
- **The trust root is in git, not on the server.** Public keys are committed before the server may sign with them, and served at [/.well-known/three-ws-pq-keys](https://three.ws/.well-known/three-ws-pq-keys?utm_source=ibm-community). A verifier that pins the git copy never trusts the server at verify time.
- **Rotation is routine.** We have already rotated once under real conditions (above). Retired keys stay listed forever, so old records keep verifying.
- **Requirement is a switch with a scope.** One setting turns "accept when present" into "required", and it is scoped to records the platform itself holds, so turning it on cannot break a record a customer holds and verifies independently.
- **Failures have names.** Each of the seven verifier outcomes tells an operator what went wrong without reading code.

The complete verifier above, the specification and the full key lifecycle are in [the post-quantum guide](https://three.ws/docs/post-quantum?utm_source=ibm-community).

## Automation and governance: no quiet downgrades

A migration does not stay done on its own. A base image changes, a dependency pins an old runtime, someone sets a TLS curve list for compatibility, and a protection that was on turns off without any error, because a classical handshake still works. The NSA advisory's line for this is "Do not leave non-PQC defaults in place."

We treat that as a build failure. Since 5 December the commit guard that runs on every change (`npm run check:rules`) refuses a diff that restricts TLS to classical groups, moves a container or version pin to a runtime that cannot negotiate ML-KEM, introduces a symmetric cipher under 256 bits, or writes classical key establishment into code. A deliberate exception must carry a `pq-allow: <reason>` comment on the line and a row in the public inventory, so every exception is visible in review. This is the "automation" and "staged deployment" half of IBM Research's blueprint, sized for a small team.

The full set of checks, all runnable from the repository:

| Command | What it does | When it runs |
|---|---|---|
| `npm run check:rules` | Refuses commits that weaken post-quantum protection | Every commit |
| `npm run pq:scan` | Reads the source and sorts findings into fix, plan and chain-only | Every operations sweep, and on demand against any checkout |
| `npm run check:tls` | Probes the live edge: hybrid group on TLS 1.3, TLS 1.0 and 1.1 refused, no CBC-only suites, post-quantum setting enabled, no P-256 CA in the chain | Every operations sweep |
| `npm run check:dns` | Reads DNSSEC, CAA and mail authentication through a validating resolver | Every operations sweep |
| `npm run pq:backfill -- --check` | Counts stored records still missing a co-signature | Before and after any key change |
| `npm run pq:attest-key status` | Confirms the production signing key matches the committed list | Every key change |

The defaults are right in the first place too. The API's base image is `node:24-slim`, the side services run Node 24, and the browser-automation images bundle Node 24 with OpenSSL 3.5. A container moved back to an older runtime is refused at commit time, before it can reach a deploy. Detection measures the live service, not its configuration, which is the lesson of the arXiv agent study above: a diff that looks right can still fail on the wire.

## Step 2: a CBOM in two minutes with CBOMkit-theia

To compare our hand-written inventory with IBM's machine-readable approach, we built [CBOMkit-theia](https://github.com/cbomkit/cbomkit-theia) (Go 1.26.8 or later) and pointed it at a directory holding our two published signing keys:

```bash
git clone https://github.com/cbomkit/cbomkit-theia && cd cbomkit-theia
go build
mkdir ../keys && cp /path/to/signing-key-mldsa87.pem /path/to/signing-key.pem ../keys/
./cbomkit-theia dir ../keys > cbom.json
```

The result is a CycloneDX 1.7 CBOM with two cryptographic assets, trimmed here:

```json
{ "name": "ML-DSA-87", "type": "cryptographic-asset",
  "cryptoProperties": { "assetType": "related-crypto-material",
    "oid": "2.16.840.1.101.3.4.3.19",
    "relatedCryptoMaterialProperties": { "type": "public-key", "format": "DER", "size": 20736 } } }
{ "name": "ED25519", "type": "cryptographic-asset",
  "cryptoProperties": { "assetType": "related-crypto-material",
    "relatedCryptoMaterialProperties": { "type": "public-key", "format": "DER", "size": 256 } } }
```

It recognised the ML-DSA-87 key by its NIST OID with no configuration. (The size is in bits: 20,736 bits is the 2,592-byte public key.) A few practical notes. Theia's plugins cover certificates, secrets, OpenSSL configuration and Java security settings; the certificate plugin skips bare keys with "x509: malformed certificate", which is expected, and the key plugin picks them up. The secrets plugin is built on Gitleaks rules and records any secrets it finds in the CBOM, so scan copies of public material, or a container image, rather than a working directory with credentials in it. `--spec-version 1.6` emits the older format many tools still expect, and `--bom in.json` enriches an existing CBOM. Finally, `cbomkit-theia image <name>` scans a container image the same way, and that is where we plan to use it next: the gaps below are mostly about what is inside images.

## The NSA's six actions, and every other checklist, against one platform

Every source in this post gives a checklist. Here they are against one production platform, so you can see how they overlap. "Done" means live in production and checked on 10 December, not merely merged.

**NSA PP-26-4956, the six actions:**

| # | The advisory asks | three.ws has in place | Check it |
|---|---|---|---|
| 1 | Inventory where cryptography is used | One public file lists every surface, algorithm and status | [crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md) |
| 2 | TLS 1.3 with post-quantum key exchange | X25519MLKEM768 on TLS 1.3; TLS 1.0, 1.1 and CBC suites refused | The wave 1 probes |
| 3 | Post-quantum roots of trust | ML-DSA-87 attestation keys pinned in git before use | [pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json) |
| 4 | Re-sign software, replace PKI | ML-DSA-87 on the installers; required co-signature on every platform attestation | The wave 3 checks |
| 5 | Leave no non-PQC defaults | Node 24 with OpenSSL 3.5 everywhere; a commit guard refuses downgrades | `npm run check:rules` |
| 6 | Triage and detect | Exceptions need a written reason; TLS and DNS probed every sweep | `npm run check:tls` |

**Everyone else's first steps:**

| Requirement | Who asks | Status |
|---|---|---|
| Build an inventory or CBOM | IBM, Google Cloud, Microsoft, NSA, CISA, Bitsight | Done (prose inventory); machine-readable CBOM endpoint planned |
| Hybrid ML-KEM on TLS 1.3 | NSA, Google Cloud, BSI, Valsorda, Bitsight, IBM wave 1 | Done at the edge, outbound and on the devbox; GPU workers open |
| Restrict TLS to 1.3 | Google Cloud, OMB M-26-15 (by 2030) | Open: TLS 1.2 kept for compatibility |
| Highest parameter set | Lyubashevsky, CIRG, CNSA 2.0 | Done for signatures (ML-DSA-87); key exchange at ML-KEM-768 |
| Hybrids that keep a classical component | Lyubashevsky, CIRG, BSI, ANSSI | Done |
| Signatures and authentication first | Google, Cloudflare, Microsoft trust chains | Done for platform records and installers; web certificate waits on the PKI |
| Classical switched off | Canada ITSM.40.001, NSA action 5 | Done for platform records only |
| Strong symmetric keys and key protection | IBM wave 2, Microsoft | Done; HSM sealing for custodial keys |
| Re-sign software | NSA action 4, CNSA 2.0 | Done for installers |
| Ask vendors for roadmaps | IBM, ASD/CISA/NSA, Cloudflare | Ongoing; we also answered a large customer's post-quantum vendor questionnaire on 7 December |
| Check chains for P-256 CA keys | Chrome | Done, and guarded |
| Mail domains at DMARC `p=reject`, HSTS | CISA BOD 18-01 (not quantum, same review) | Open: SPF and DMARC published at `p=none`, enforcement staged |

## What is still classical

IBM's Stoecklin named two of the biggest software obstacles: "determining which cryptographic algorithms applications use and whether suppliers can support the newer standards." Most of our remaining gaps are the second kind. Graded against Canada's strict definition (migrated means classical is switched off), only the signed records pass today, because the platform rejects a record whose only valid signature is classical. Everything that is hybrid still accepts a classical-only peer somewhere. As of 10 December:

- **GPU worker images.** Our 3D-generation workers run on GPU base images whose system OpenSSL is 3.0, so their outbound TLS is classical. Their traffic is short-lived job data, not long-lived secrets, but it is the largest classical surface we have, and the fix is a base-image change per worker, scheduled carefully because those lanes are in production.
- **TLS 1.2 clients.** A client that cannot do TLS 1.3 still connects, over classical ECDHE. Hybrid key exchange only exists in 1.3. We keep TLS 1.2 for compatibility, which is the opposite of Google Cloud's recommendation to restrict TLS to 1.3 by policy, and it is the clearest place where classical cryptography is not yet switched off. Turning it off is a one-line policy change. What it waits on is evidence about which clients still need 1.2.
- **ML-KEM-768, not 1024.** The edge offers the level our load balancer supports. NIST IR 8547 names ML-KEM-768 as the general-purpose default, but CNSA 2.0 requires ML-KEM-1024 and Lyubashevsky's first recommendation is the highest level you can support. We will move when the edge offers SecP384r1MLKEM1024 or pure ML-KEM-1024.
- **The leaf certificate is RSA-2048.** It is a Google-managed certificate, and the public web PKI does not issue post-quantum certificates to anyone yet. Chrome has said it will not add post-quantum X.509 roots and will use Merkle Tree Certificates instead, and Google Trust Services' roadmap date for those is 2028. Key exchange is hybrid, so recorded sessions stay private. Certificate authentication is a wave 3 item for the whole web PKI, not just us, and Cloudflare's 73% figure has the same caveat.
- **DNSSEC is P-256, and our OpenID Connect tokens are ES256.** Both are signatures, so neither is harvestable, and both are waiting on what resolvers and relying parties' JOSE libraries accept. RFC 9964 is the first step for JOSE.
- **Mail.** DKIM keys are RSA-2048. Our CAA record (allowing only three named certificate authorities) is planned but not yet applied, and DMARC is published at `p=none` with enforcement staged. None of these is a quantum exposure, but CISA's BOD 18-01 asks for DMARC `p=reject`, and the same review surfaced them.
- **Node-operator receipts are Ed25519 only, for now.** Operator-held ML-DSA-87 keys are built and go live with our next deploy; after that, each node's receipts must carry a co-signature once its operator upgrades and registers the key.
- **The DID document lists only the Ed25519 key, for now.** The ML-DSA-87 keys in RFC 9964 form go live with the same deploy.
- **Multi-factor codes use HMAC-SHA1.** Authenticator apps expect it, and HMAC-SHA1 is not broken as a MAC; we list it so nobody has to wonder.
- **Signatures fixed by external protocols.** Some keys sign in formats defined by other systems (Google service-account assertions in RS256, Apple push tokens in ES256, and blockchain transactions in whatever their chain specifies). We cannot change those, and one encrypted-delivery path that wraps content keys to a buyer's blockchain key inherits that limit.

Every one of these is a row in the public inventory with its reason and its exit condition. We would rather show the list than claim a finish line nobody has reached.

## Eleven days, dated

All of this happened in public, with an entry in the [changelog](https://three.ws/changelog?utm_source=ibm-community) for each step.

- **30 November.** Anthropic's lattice papers and the CIRG assessment are published.
- **1 December.** Lyubashevsky's IBM Research analysis; Cloudflare's "PQ is still safe".
- **2 December.** The NSA advisory and press release, the ONCD, NSA and CISA joint statement, the nine-company statement, and the UK NCSC guidance. The same day, three.ws ships hardware security module sealing for custodial agent keys.
- **3 December.** NIST's statement, Google's restatement, Google Cloud's playbook, Cloudflare's Project Quantum Leap and Chrome's P-256 announcement. At three.ws: ML-DSA-87 signatures on the installers; the co-signature scheme lands in code with its public specification; the TLS and DNS checks join every production sweep; the cryptography inventory is published; the wallet-signature key derivation for agent memory is removed.
- **4 December.** The post-quantum source scanner ships; the last Node 20 containers move to Node 24; we survey the post-quantum agent skills published the day before.
- **5 December.** TLS 1.0, TLS 1.1 and CBC suites refused at the edge; the commit-time downgrade guard goes live; the first ML-DSA-87 attestation key is published.
- **5 December (industry).** Anthropic and OpenAI move their own migration to the first half of 2027.
- **7 December.** We answer a large customer's post-quantum vendor questionnaire, using the inventory as the evidence.
- **8 December.** The stranded key is retired and a new ML-DSA-87 key pinned in the live project; every new attestation is co-signed; 11,997 stored records are co-signed in place; the health probe starts proving the KMS key on every check.
- **9 December.** The co-signature becomes required; 4,090 more provenance records are co-signed with 0 outstanding; 2,178 values are resealed under the HSM key with 0 failures. IBM and AWS launch their transformation group; IBM Research's PQC webcast.
- **10 December.** `check:tls` learns Chrome's P-256 rule and pins the edge's post-quantum setting; every published package declares an ML-KEM-capable Node engine; operator ML-DSA-87 keys are built; CBOMkit-theia run; this post.

## What we plan next

- **Close the classical rows in order of exposure:** GPU worker base images first, then TLS 1.3-only once client evidence allows it, then ML-KEM-1024 at the edge when the load balancer offers it.
- **A machine-readable CBOM endpoint.** Publish a CycloneDX 1.7 CBOM generated from the inventory, next to the prose version, and say plainly that we generated it. Then compare it with what CBOMkit-theia finds in our container images, and with IBM Quantum Safe Explorer if IBM is ever willing to run it on our repository, since an independently produced CBOM is a stronger artefact than our own.
- **Verifiable receipts for quantum jobs.** IBM's trusted quantum computation work and our signed receipts share one idea: a result is only worth something if it can be checked. We plan a Qiskit skill for our agents on the free Open Plan, where each quantum job returns a receipt co-signed with ML-DSA-87.
- **Join the PQCA Technical Advisory Committee calls**, which are open to anyone, and contribute what we have learned about JavaScript and Node detection gaps.
- **Turn on mail enforcement** (CAA applied, DMARC staged to `p=reject`) so the BOD 18-01 rows close too.
- **Update this post** when NIST publishes its revised timeline, and when the next deploy turns the operator and DID document keys live.

## If you are starting this week

The order that worked for us, mapped to IBM's guidance and to the first steps every agency above lists:

1. **Write the inventory** (visibility). A table is enough to start. Turn it into a CBOM with CBOMkit when you want it machine-readable.
2. **Run the one-line TLS probe** against every hostname you own (wave 1). Upgrading the runtime behind a hostname is usually a smaller job than it looks. Check outbound calls too: any binary on OpenSSL 3.0 or Node 20 cannot ask for ML-KEM.
3. **Pick one high-value secret store and put it behind an HSM** (wave 2, "audit one high-value environment"). Write down what it closes and what it does not.
4. **Co-sign before you replace** (wave 3, hybrid). Adding ML-DSA beside an existing signature breaks no verifier, and you can require it once nothing is left to backfill.
5. **Make downgrades fail the build** (agility and governance), so the work stays done, and probe the live service rather than trusting the configuration.
6. **Send your vendors the questions** (vendor accountability). The ASD, CISA and NSA [vendor questions](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) are ready to forward, and CISA's product categories list tells you where "not yet" is no longer an acceptable answer. Cloudflare has said it will require post-quantum protection from its critical vendors, and more buyers will follow. Expect to be asked the same questions yourself.

And check your certificate chain for P-256 CA keys before 15 March 2027. It is the only item on this list with a hard external date close enough to break something.

## Frequently asked questions

**What is post-quantum cryptography?**
Public-key cryptography designed to resist attack by a large quantum computer as well as classical computers. The NIST standards are ML-KEM (FIPS 203) for key establishment and ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) for signatures. It runs on ordinary computers; you do not need quantum hardware to use it.

**Is it different from quantum cryptography or quantum key distribution?**
Yes. Quantum key distribution uses quantum physics and special hardware to exchange keys. Post-quantum cryptography is ordinary software. The NSA's resource hub says it does not recommend quantum key distribution for national security systems.

**Did the December lattice research break ML-KEM or ML-DSA?**
No. IBM's Lyubashevsky, the Cryptography Incident Review Group, NIST, Cloudflare, and Anthropic and OpenAI themselves all concluded that the NIST standards stand. The new algorithm needs vastly more computation than earlier attacks against the standardised parameter sets.

**Then why the urgency?**
Two reasons. Recorded traffic can be decrypted later, so key exchange has to be post-quantum before the machine exists. And the December disclosures (and Valsorda's reading of the NSA advisory) suggest some classical schemes may be weaker than assumed. The joint ONCD, NSA and CISA statement calls the threat not immediate, but asks for the migration to move faster.

**What is X25519MLKEM768?**
The hybrid TLS 1.3 key exchange group standardised in RFC 10024 (codepoint 0x11EC). It combines classical X25519 with ML-KEM-768, so a session is safe if either holds. Chrome, Edge, Firefox, Safari, Apple 26 clients, Cloudflare, Google Cloud load balancers, OpenSSL 3.5 and Node 24 all support it.

**How do I check whether my site supports it?**
Run the one-line Node probe in wave 1, or `nscurl --tls-diagnostics` on a Mac. KEMtrail and pqcutils probe each group separately.

**Do I need to replace AES?**
No, as long as you use 256-bit keys. Grover's algorithm at most halves the effective strength, which leaves AES-256 with a large margin. Replace AES-128 where long-term confidentiality matters, and remove anything older.

**ML-DSA-65 or ML-DSA-87?**
NIST allows both; CNSA 2.0 requires ML-DSA-87; Lyubashevsky recommends the highest level your application can support. The size difference is small for records like ours, so we chose ML-DSA-87.

**Why co-sign instead of replacing Ed25519?**
A co-signature breaks no existing verifier and keeps a classical component in case a flaw ever turns up in the new scheme. NIST IR 8547 accommodates dual signatures. The important step is making the post-quantum signature required once everything is backfilled, otherwise a forger simply omits it.

**What is a CBOM, and do I need one?**
A Cryptography Bill of Materials lists every cryptographic asset (algorithms, keys, certificates, protocols) in a machine-readable CycloneDX format. IBM Research originated it. Executive Order 14412 asks CISA to publish minimum elements, so expect US buyers to ask for one. CBOMkit-theia produces one in minutes.

**Does Chrome's P-256 rule affect me?**
Only if a CA certificate in your served chain (not your own leaf) uses an ECDSA P-256 key. Run the chain check in wave 3. If one does, ask your CA for an RSA or P-384 chain before 15 March 2027.

**When will web certificates be post-quantum?**
Chrome plans Merkle Tree Certificates and a quantum-resistant root store from Q3 2027; Google Trust Services' roadmap says 2028. Until then, hybrid key exchange protects confidentiality, and certificate authentication stays classical for everyone.

**What does "migrated" mean?**
Canada's ITSM.40.001 gives the strictest answer: classical algorithms switched off, not merely joined by post-quantum ones. It is a good internal goal even where it is not required.

**Where should a small team start?**
Inventory, the TLS probe, one HSM-backed secret store, co-signatures on whatever you sign, a downgrade guard, and vendor questions. The list above has the order.

**Is any of this endorsed by IBM?**
No. three.ws is an IBM Business Partner, which is a programme designation, not an endorsement. IBM has not reviewed this post.

## Glossary

- **AKP**: the JOSE and COSE key type for ML-DSA public keys, defined in RFC 9964.
- **CBOM**: Cryptography Bill of Materials, a CycloneDX format listing cryptographic assets.
- **CIRG**: the Cryptography Incident Review Group, which published the first assessment of the lattice papers.
- **CNSA 2.0**: the NSA's Commercial National Security Algorithm Suite 2.0, binding for national security systems under CNSS Policy 15.
- **Co-signature**: a second signature, from a different scheme, over the same bytes as an existing one.
- **Crypto-agility**: the ability to change algorithms by configuration rather than by rewriting systems.
- **Forge later**: the signature threat, where a future quantum computer lets an attacker produce records indistinguishable from genuine ones.
- **Harvest now, decrypt later**: recording encrypted traffic today to decrypt it once a quantum computer exists.
- **HSM**: hardware security module, a device that holds keys and performs operations without ever releasing the key.
- **Hybrid**: a construction that combines a classical and a post-quantum algorithm so that breaking one is not enough.
- **KEM**: key encapsulation mechanism, the post-quantum replacement for Diffie-Hellman-style key exchange.
- **Merkle Tree Certificates**: the IETF PLANTS design Chrome plans to use for post-quantum web authentication.
- **ML-DSA**: Module-Lattice Digital Signature Algorithm, FIPS 204 (formerly CRYSTALS-Dilithium).
- **ML-KEM**: Module-Lattice Key Encapsulation Mechanism, FIPS 203 (formerly CRYSTALS-Kyber).
- **PQCA**: the Post-Quantum Cryptography Alliance at the Linux Foundation, co-founded by IBM.
- **SLH-DSA**: Stateless Hash-based Digital Signature Algorithm, FIPS 205 (formerly SPHINCS+).
- **sntrup761x25519**: OpenSSH's hybrid key exchange combining Streamlined NTRU Prime with X25519.
- **X25519MLKEM768**: the recommended hybrid TLS 1.3 group in RFC 10024.

## The partners behind three.ws

three.ws builds alongside cloud, AI, hardware and developer-community programmes. Each is an independent company, and each line below describes three.ws's membership or listing as it stands. **None of them reviewed or endorsed this post**, and a programme membership is a designation, not an endorsement. The full map, with status for every programme, is at [three.ws/partners](https://three.ws/partners?utm_source=ibm-community).

- **IBM.** An IBM Business Partner in IBM Partner Plus (Build track), and host of the Three.ws User Group on IBM Community. As IBM's own announcement states, ML-KEM and ML-DSA, the two algorithms at the centre of this post, were developed by IBM researchers with industry and academic partners. We also publish independent developer tools built on IBM's publicly available Granite models, and a community-built watsonx connector ([docs](https://three.ws/docs/ibm?utm_source=ibm-community)); neither is an IBM product.
- **Google Cloud.** A member of the Google for Startups Cloud Program. Much of what this post measures is Google Cloud engineering: the global external load balancer and Google Front End negotiate X25519MLKEM768 for every visitor, the SSL policy that refuses TLS 1.0 and 1.1 is a Google Cloud policy, the ML-DSA-87 signing seed lives in Secret Manager, and the key that seals custodial agent keys is a Cloud KMS key at HSM protection level.
- **Microsoft.** A member of the Microsoft AI Cloud Partner Program with a publisher profile on Microsoft Marketplace. TRELLIS.2 from Microsoft Research is among the open models that generate our 3D assets, and every provenance credential those models produce carries the ML-DSA-87 co-signature.
- **Amazon Web Services.** An AWS Partner on the Software Path, and a contributor to AWS Builder Center.
- **OpenAI.** A Select Partner in the OpenAI Partner Network, with a custom GPT in the GPT Store. Our calls to OpenAI's API negotiate X25519MLKEM768 from Node 24, as the inventory records.
- **NVIDIA.** An NVIDIA Inception member and NVIDIA Developer Program participant. Our open 3D model workers run on NVIDIA L4 GPUs, and their outputs carry co-signed provenance credentials. Those worker images are also the largest classical surface in our gaps list, which is why they are first in line.
- **Alibaba Cloud.** Listed on the Alibaba Cloud International Marketplace; Qwen models are lanes in our model router.
- **xAI.** In the Grok for Startups program; Grok is one of the model lanes an agent can think on.
- **Hugging Face.** An organisation with Spaces and community blog posts.
- **The MCP ecosystem.** Listed in the Official MCP Registry and GitHub MCP Registry, and on Glama, PulseMCP and LobeHub, where developers find our MCP servers.
- **HackerNoon.** An independent technology publication and a home for our longer technical write-ups.

## Further reading

On three.ws (each link carries `?utm_source=ibm-community` so we can see what this group finds useful):

- [The post-quantum guide](https://three.ws/docs/post-quantum?utm_source=ibm-community): the co-signature specification, verification rules, verifier and key lifecycle.
- [The live key document](https://three.ws/.well-known/three-ws-pq-keys?utm_source=ibm-community): the `required` flag and both keys.
- [Installer verification](https://three.ws/docs/cli?utm_source=ibm-community): the dual-signed install path with both fingerprints.
- [Verifiable 3D provenance](https://three.ws/docs/provenance?utm_source=ibm-community): what a provenance credential records.
- [Security docs](https://three.ws/docs/security?utm_source=ibm-community) and the [trust center](https://three.ws/trust?utm_source=ibm-community), with the disclosure policy behind our [security.txt](https://three.ws/.well-known/security.txt).
- [IBM watsonx and Granite tools](https://three.ws/docs/ibm?utm_source=ibm-community).
- [The changelog](https://three.ws/changelog?utm_source=ibm-community): every step above on the day it shipped.
- [Partners](https://three.ws/partners?utm_source=ibm-community).

In the public repository:

- [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md): the full cryptography inventory.
- [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json): the pinned key list.
- [src/shared/pq-cosign.js](https://github.com/nirholas/three.ws/blob/main/src/shared/pq-cosign.js): the co-signature code.

In this group:

- [When an agent can open your front door, governance stops being paperwork](https://community.ibm.com/community/user/blogs/10058/2026/09/18/when-an-agent-can-open-your-front-door-governance), our earlier post on agent governance.
- [Welcome to the three.ws IBM community: a full tour of the platform](https://community.ibm.com/community/user/discussion/welcome-to-the-threews-ibm-community-a-full-tour-of-the-platform-start-here).

If you run any of the checks in this post and get a different answer, tell us in the group. That is exactly the kind of report we want.

## Every source, in one place

Every outside source below was opened on its primary page on 10 December 2026 unless noted.

**Government and standards bodies**

1. NSA press release, "NSA Advises Immediate Transition to Post-Quantum Cryptography to Protect National Security Systems": [nsa.gov](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/)
2. NSA Cybersecurity Advisory PP-26-4956, "Immediate Actions to Push Toward Post-Quantum": [media.defense.gov](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF)
3. ONCD, NSA and CISA, "Joint Statement on Recent Advances in Cryptographic and Cybersecurity Capabilities": [cisa.gov](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities) and [whitehouse.gov PDF](https://www.whitehouse.gov/wp-content/uploads/2026/12/Encryption-Statement.pdf)
4. NSA Post-Quantum Cybersecurity Resources hub: [nsa.gov](https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/)
5. NSA, "The Commercial National Security Algorithm Suite 2.0 and Quantum Computing FAQ", v2.2: [media.defense.gov](https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF)
6. CNSS Policy 15 (4 March 2025): [cnss.gov](https://www.cnss.gov/CNSS/issuances/Policies.cfm)
7. Executive Order 14412, "Securing the Nation Against Advanced Cryptographic Attacks": [whitehouse.gov](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/)
8. NIST statement on the implications of recent research: [nist.gov](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security)
9. NIST IR 8547, "Transition to Post-Quantum Cryptography Standards": [csrc.nist.gov](https://csrc.nist.gov/pubs/ir/8547/final)
10. FIPS 203, ML-KEM: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/203/final)
11. FIPS 204, ML-DSA: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/204/final)
12. FIPS 205, SLH-DSA: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/205/final)
13. NIST SP 800-208, LMS and XMSS: [csrc.nist.gov](https://csrc.nist.gov/pubs/sp/800/208/final)
14. NIST SP 800-227, recommendations for KEMs: [nvlpubs.nist.gov](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-227.pdf)
15. NIST Post-Quantum Cryptography project: [csrc.nist.gov](https://csrc.nist.gov/projects/post-quantum-cryptography)
16. CISA, NSA and NIST, "Quantum-Readiness: Migration to Post-Quantum Cryptography": [cisa.gov](https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography)
17. CISA, product categories for technologies that use post-quantum standards: [cisa.gov](https://www.cisa.gov/resources-tools/resources/product-categories-technologies-use-post-quantum-cryptography-standards)
18. ASD, CISA and NSA, "Post-quantum questions to ask your vendors": [cyber.gov.au](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) and the [NSA's copy](https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF)
19. EU Coordinated Implementation Roadmap for the transition to post-quantum cryptography: [digital-strategy.ec.europa.eu](https://digital-strategy.ec.europa.eu/en/library/coordinated-implementation-roadmap-transition-post-quantum-cryptography)
20. BSI, quantum technologies and post-quantum cryptography (TR-02102-1): [bsi.bund.de](https://www.bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Informationen-und-Empfehlungen/Quantentechnologien-und-Post-Quanten-Kryptografie/quantentechnologien-und-post-quanten-kryptografie_node.html)
21. UK NCSC, "NCSC advises urgent action on migration to post-quantum cryptography": [ncsc.gov.uk](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography)
22. Canadian Centre for Cyber Security, ITSM.40.001: [cyber.gc.ca](https://www.cyber.gc.ca/sites/default/files/itsm.40.001-e.pdf)

**Protocols**

23. RFC 10024, hybrid key agreement for TLS 1.3: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc10024/)
24. draft-becker-cnsa2-tls-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-becker-cnsa2-tls-profile/)
25. draft-becker-cnsa2-ssh-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-becker-cnsa2-ssh-profile/)
26. draft-guthrie-cnsa2-ipsec-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-guthrie-cnsa2-ipsec-profile/)
27. RFC 9151, the CNSA 1.0 profile for TLS: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9151/)
28. RFC 8996, deprecating TLS 1.0 and 1.1: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc8996/)
29. CycloneDX CBOM: [cyclonedx.org](https://cyclonedx.org/capabilities/cbom/)

**IBM**

30. IBM Advances Post-Quantum Protections for Clients (IBM CISO): [newsroom.ibm.com](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients)
31. IBM Think, IBM advances quantum-safe security after the NSA guidance: [ibm.com](https://www.ibm.com/think/news/ibm-advances-quantum-safe-security-nsa-post-quantum-cryptography)
32. Vadim Lyubashevsky, "What Anthropic's new research means for PQC": [research.ibm.com](https://research.ibm.com/blog/anthropic-pqc-security)
33. IBM Think, "Claude helps probe the math behind quantum-safe security": [ibm.com](https://www.ibm.com/think/news/anthropic-claude-math-behind-quantum-safe-security)
34. IBM-developed algorithms announced as the first post-quantum standards (2024): [newsroom.ibm.com](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards)
35. IBM Quantum Safe suite announcement: [ibm.com](https://www.ibm.com/new/announcements/what-s-new-ibm-quantum-safe-enables-confident-post-quantum-cryptography-migration)
36. IBM Quantum Safe: [ibm.com/quantum/quantum-safe](https://www.ibm.com/quantum/quantum-safe) and [ibm.com/solutions/quantum-safe](https://www.ibm.com/solutions/quantum-safe)
37. IBM Research, CBOM toolset donated to the Linux Foundation: [research.ibm.com](https://research.ibm.com/blog/cryptographic-cbom-linux-foundation)
38. IBM Research, "Managing cryptography with CBOMkit": [research.ibm.com](https://research.ibm.com/blog/quantum-safe-cbomkit)
39. CBOMkit-theia: [github.com/cbomkit/cbomkit-theia](https://github.com/cbomkit/cbomkit-theia)
40. IBM Research, CNSA 2.0 key-share syntax in OpenSSL: [research.ibm.com](https://research.ibm.com/blog/openssl-quantum-safe-cnsa)
41. IBM, "Crypto-agility and quantum-safe readiness": [ibm.com](https://www.ibm.com/quantum/blog/crypto-agility)
42. IBM Research, "It's time for cryptography to get its own abstraction layer": [research.ibm.com](https://research.ibm.com/blog/cryptography-abstraction-layer)
43. IBM, "Bringing quantum-safe security to IBM Quantum Platform": [ibm.com](https://www.ibm.com/quantum/blog/iqp-quantum-safe)
44. IBM, quantum-safe consortia (PQCA, Open Quantum Safe, PQ Code Package): [ibm.com](https://www.ibm.com/quantum/blog/quantum-safe-consortia)
45. Post-Quantum Cryptography Alliance: [pqca.org](https://pqca.org/)
46. IBM and AWS launch a transformation group (9 December): [newsroom.ibm.com](https://newsroom.ibm.com/2026-12-09-ibm-and-aws-launch-new-transformation-group-to-help-enterprises-scale-certified-ai-agents-and-prepare-for-quantum-risks)
47. IBM Quantum roadmap: [ibm.com/quantum/roadmap](https://www.ibm.com/quantum/roadmap)
48. IBM, QDC 2026 developer recap: [ibm.com](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026)
49. IBM, AI for quantum code: [ibm.com](https://www.ibm.com/quantum/blog/ai-for-quantum-code)
50. Qiskit agent skills: [github.com/Qiskit/skills](https://github.com/Qiskit/skills)
51. Qiskit MCP servers: [github.com/Qiskit/mcp-servers](https://github.com/Qiskit/mcp-servers)
52. IBM, quantum advantage and trusted computation (30 July 2026): [ibm.com](https://www.ibm.com/quantum/blog/quantum-advantage)
53. IBM, Quantum Advantage Tracker: [ibm.com](https://www.ibm.com/quantum/blog/quantum-advantage-tracker)
54. IBM, Open Plan update: [ibm.com](https://www.ibm.com/quantum/blog/open-plan-updates)
55. IBM Quantum pricing: [ibm.com](https://www.ibm.com/quantum/pricing)
56. IBM Quantum Network: [ibm.com](https://www.ibm.com/quantum/ibm-quantum-network)
57. IBM Quantum Credits: [ibm.com](https://www.ibm.com/quantum/quantum-credits)

**Big tech**

58. Joint industry statement backing the US guidance (nine companies): [anthropic.com](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography)
59. Anthropic and OpenAI joint statement on cryptography: [anthropic.com](https://www.anthropic.com/news/joint-statement-cryptography)
60. Google, cryptography migration timeline (March 2026): [blog.google](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/)
61. Google, post-quantum cryptography statement (3 December): [blog.google](https://blog.google/innovation-and-ai/technology/safety-security/post-quantum-cryptography-statement/)
62. Google Cloud, "PQC in Plaintext": [cloud.google.com](https://cloud.google.com/blog/products/identity-security/pqc-in-plaintext-google-clouds-post-quantum-cryptography-roadmap)
63. Google Cloud, "Moving to post-quantum cryptography: how enterprises can prepare now": [cloud.google.com](https://cloud.google.com/blog/products/identity-security/moving-to-post-quantum-cryptography-how-enterprises-can-prepare-now)
64. Microsoft, "Microsoft advances quantum-safe security as the risk timeline shifts": [microsoft.com](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/)
65. AWS KMS ML-KEM support: [aws.amazon.com](https://aws.amazon.com/about-aws/whats-new/2026/10/kms-ml-kem-post-quantum/)
66. Cloudflare, "PQ is still safe": [blog.cloudflare.com](https://blog.cloudflare.com/pq-is-still-safe/)
67. Cloudflare, "Project Quantum Leap": [blog.cloudflare.com](https://blog.cloudflare.com/project-quantum-leap/)
68. Cloudflare post-quantum checker: [pq.cloudflareresearch.com](https://pq.cloudflareresearch.com)
69. Apple, quantum-secure TLS in iOS 26 and macOS 26: [support.apple.com](https://support.apple.com/en-us/122756)
70. Chrome, "Cultivating a robust and efficient quantum-safe HTTPS": [blog.google](https://blog.google/security/cultivating-a-robust-and-efficient-quantum-safe-https/)
71. Chrome Root Program, P-256 CA announcement on CCADB public: [groups.google.com](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o)

**Analysis and research**

72. Cryptography Incident Review Group, initial assessment: [cirg.org](https://cirg.org/statements/1/)
73. Lean 4 formalisation of the lattice results: [github.com/anthropics/formal-math](https://github.com/anthropics/formal-math/tree/main/lattices)
74. Filippo Valsorda, "What to Make of the NSA Advisory": [words.filippo.io](https://words.filippo.io/nsa-advisory/)
75. VentureBeat on the advisory: [venturebeat.com](https://venturebeat.com/security/nsa-cites-ai-discoveries-in-encryption-warning-as-a-cryptographer-says-the-threat-may-not-require-quantum-computers)
76. Bitsight, "What the NSA post-quantum advisory means for security teams": [bitsight.com](https://www.bitsight.com/blog/what-the-nsa-post-quantum-pqc-advisory-means-for-security-teams)
77. Quantum Computing Report on the lattice papers: [quantumcomputingreport.com](https://quantumcomputingreport.com/anthropic-publishes-ai-discovered-quasi-polynomial-quantum-algorithm-for-structured-lattices/)
78. The Record on the lattice papers: [therecord.media](https://therecord.media/anthropic-quantum-cryptographic-attack-not-a-threat)
79. "Can Coding Agents Migrate to Post-Quantum Cryptography?", arXiv 2512.12989: [arxiv.org](https://arxiv.org/abs/2512.12989)

**Libraries and tools**

80. OpenSSL 3.5 release notes: [openssl-library.org](https://openssl-library.org/news/openssl-3.5-notes/)
81. noble-post-quantum: [github.com/paulmillr/noble-post-quantum](https://github.com/paulmillr/noble-post-quantum)
82. sonar-cryptography: [github.com/cbomkit/sonar-cryptography](https://github.com/cbomkit/sonar-cryptography)
83. CBOMkit: [github.com/cbomkit/cbomkit](https://github.com/cbomkit/cbomkit)
84. cdxgen: [github.com/CycloneDX/cdxgen](https://github.com/CycloneDX/cdxgen)
85. pqcutils (Anvil Secure): [github.com/anvilsecure/pqcutils](https://github.com/anvilsecure/pqcutils)
86. KEMtrail (Nextron Labs): [github.com/Nextron-Labs/KEMtrail](https://github.com/Nextron-Labs/KEMtrail)
87. Factory-AI migrate-post-quantum: [github.com/Factory-AI/migrate-post-quantum](https://github.com/Factory-AI/migrate-post-quantum)
88. TANTIRA pqc-anything: [github.com/TANTIRA/pqc-anything](https://github.com/TANTIRA/pqc-anything)
89. divergentlabsxyz pqc-audit: [github.com/divergentlabsxyz/pqc-audit](https://github.com/divergentlabsxyz/pqc-audit)
90. Armis on the NSA warning and CBOMs: [armis.com](https://www.armis.com/blog/nsas-post-quantum-warning-how-to-find-prioritize-and-replace-vulnerable-cryptography/)

**three.ws primary sources**

91. The co-signature specification: [three.ws/docs/post-quantum](https://three.ws/docs/post-quantum?utm_source=ibm-community)
92. The live key document: [three.ws/.well-known/three-ws-pq-keys](https://three.ws/.well-known/three-ws-pq-keys?utm_source=ibm-community)
93. The pinned key list: [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json)
94. The cryptography inventory: [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md)
95. The co-signature code: [src/shared/pq-cosign.js](https://github.com/nirholas/three.ws/blob/main/src/shared/pq-cosign.js)
96. Installer verification: [three.ws/docs/cli](https://three.ws/docs/cli?utm_source=ibm-community)
97. The changelog: [three.ws/changelog](https://three.ws/changelog?utm_source=ibm-community)
98. Partners: [three.ws/partners](https://three.ws/partners?utm_source=ibm-community)

---
title: "Post-quantum cryptography in production: mapping a live platform to IBM's three quantum-safe waves"
venue: IBM Community, Three.ws User Group (blog post)
account: nich (nich8)
description: "How one production platform lines up against IBM's three-wave quantum-safe migration (data in transit, data at rest, trust and identity), set against every 2026 deadline and roadmap from NSA, NIST, the EU, UK and Canada, Google, Microsoft, AWS, Cloudflare, Apple and Chrome, with commands any reader can run and a plain list of what is still classical."
status: draft
url:
meta_title: "Post-quantum cryptography in production: IBM's three waves"
meta_description: "A live platform mapped to IBM's quantum-safe waves and every 2026 government and big-tech PQC deadline, with runnable checks and the gaps left."
featured_image: "https://three.ws/api/page-og?v=carbon&f=group&s=learn&p=%2Fdocs%2Fpost-quantum&t=Post-quantum%20cryptography%20in%20production&d=A%20live%20platform%20mapped%20to%20IBM%27s%20three%20quantum-safe%20waves%2C%20with%20every%20step%20you%20can%20verify%20yourself"
canonical:
framing_notes: |
  Tutorial-shaped, not promotional: every claim comes with a command the reader can
  run, and the gaps section is as specific as the wins. It answers IBM's own December
  2026 guidance (the CISO's three waves, Vadim Lyubashevsky's four recommendations,
  the IBM Research "visibility, vendor accountability, staged deployment" playbook)
  point by point, and quotes IBM only from public pages, word for word.

  Affiliation: three.ws is an IBM Business Partner. Nothing here is an IBM product, an
  IBM review, or a partnership deliverable, and the post must not imply IBM checked or
  endorses any of it. IBM Quantum Safe, CBOMkit and IBM's guidance are cited as public
  work we learned from and, in CBOMkit's case, ran.

  Excluded on purpose (IBM Community rule, see docs/ops/seo-keyword-plan.md): payments,
  tokens, payment rails, and wallets beyond one honest gap line. Those belong on
  three.ws/blog.

  Numbers are as of 10 December 2026 and were re-measured that day: `npm run check:tls`
  passed for three.ws and www.three.ws, `npm run pq:backfill -- --prod-env --check`
  reported 0 outstanding with 13,932 provenance credentials already co-signed, the
  installer's ML-DSA-87 signature verified, and CBOMkit-theia (commit 387eaa419b7c)
  produced the CBOM shown in step 2. Older material quotes 20,734 provenance records;
  it was counted before the GCS fallback bucket was drained into R2 on 2026-12-09, so
  it most likely counted credentials held in both stores twice. Use 13,932.

  Outside sources (governments and big tech) were each opened on their primary page
  on 2026-12-10, and every quotation is verbatim from that page. Left out because only
  secondary coverage was found: Windows build and KB details, the date AWS KMS added
  ML-DSA, F5 and origin-support statistics, the FBI's 4 December remarks, the FAR rule
  due date, Microsoft's earlier target year, and the 21-state European statement. NIST's
  revised deprecation timeline was announced on 2026-12-03 but not yet published; if
  it lands before posting, update the NIST bullet and the table row.

  Posting: Featured Image is the URL above. Meta Title and Meta Description from the
  fields above. Canonical blank (original post). Do not add docs/ibm-community.md
  catalog entry until it is live.
---

_Posted in the [Three.ws User Group](https://community.ibm.com/community/user/groups/community-home?communitykey=e71510cc-d953-408f-9a1c-019f5c0a7016) on IBM Community._

In the first ten days of December, IBM published the clearest public migration plan for post-quantum cryptography that we have read. IBM's CISO laid out [three migration waves](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients) with a target of resilience by 2029. Marc Stoecklin, Head of IBM Quantum Safe, told [IBM Think](https://www.ibm.com/think/news/ibm-advances-quantum-safe-security-nsa-post-quantum-cryptography) that "migration will be carried out in waves driven by risks and availability," and closed with "Do not wait." Vadim Lyubashevsky, one of the IBM researchers behind the lattice schemes that became ML-KEM and ML-DSA, explained [why new quantum cryptanalysis does not change the advice](https://research.ibm.com/blog/anthropic-pqc-security) and gave four recommendations. IBM Research summed up the playbook on X: "Effective PQC migration starts with visibility and vendor accountability. Audit one high-value environment and align leadership on the risk." In the same weeks, NSA, NIST and the UK's NCSC called for faster migration, on top of deadlines already set by the White House, the EU and Canada, and nine of the largest technology companies signed a joint statement backing the US guidance. Google, Microsoft, Cloudflare, Anthropic and OpenAI have pulled their own deadlines forward this year, and Apple turned hybrid key exchange on by default. This post gathers those sources in one place.

We run a production platform, three.ws, where AI agents with 3D bodies hold keys, sign records and talk to each other over the public internet. Over the last few weeks we moved its cryptography through the same three waves. This post walks through each one: what we changed, the command you can run to check it from your own machine, how it lines up with what governments and the big platforms now ask for, and what is still classical. It is written for anyone planning the same migration on a smaller budget than a bank's, so the details are the point.

**The affiliation, stated exactly.** three.ws is an IBM Business Partner. Nothing below is an IBM product, an IBM review or a partnership deliverable, and IBM has not checked or endorsed any of it. We cite IBM's guidance and tools because they are public and we used them.

## Why lattices, and why IBM's name keeps coming up

ML-KEM (FIPS 203, key establishment) and ML-DSA (FIPS 204, signatures) began as CRYSTALS-Kyber and CRYSTALS-Dilithium, [developed by IBM researchers with academic and industry partners](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards). Both now ship in mainstream libraries: OpenSSL 3.5 and Node.js 24 include ML-KEM and ML-DSA, and the major TLS stacks offer hybrid ML-KEM key exchange. That availability is what makes the rest of this post possible. You do not need a research team to deploy them; you need to know where your cryptography is and which runtime each piece runs on.

On 1 December, Lyubashevsky addressed a new quantum algorithm against structured lattices. In a preliminary assessment he coauthored with other members of the Cryptography Incident Review Group, the conclusion was that "even something as large as 2¹⁰⁰⁰ quantum operations would fall well short of the resources required by the attack against the lowest security levels of ML-KEM and ML-DSA." The standards' design, which keeps the ring degree fixed at 256, limits even the theoretical effect. His four recommendations shaped our choices more than any other single source, so here they are in his words:

1. "Continue adopting NIST's post-quantum cryptography standards, selecting the highest security level their applications can support."
2. "Prioritize cryptographic agility so that algorithms can be replaced as security requirements and standards evolve."
3. "Evaluate hybrid approaches that diversify the mathematical foundations on which cryptographic security depends."
4. "Closely monitor advances in cryptanalysis without making premature changes which could cause more harm than good."

## The rest of the field: what governments and big tech said in 2026

IBM was not alone. Between June and December, governments and the largest platform companies published deadlines, roadmaps and product changes that point the same way. If you are making the case for this work inside your organisation, these are the primary sources worth citing, all linked to the originals.

### Governments

- **NSA, 2 December.** A [press release](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/) told owners, operators and vendors of National Security Systems to move to post-quantum cryptography immediately, because "Frontier SI companies have engaged with the U.S. government to responsibly disclose recent discoveries that impact the security of some cryptographic systems currently in use." The accompanying advisory, [PP-26-4956](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF), lists six actions, ordered "to emphasize quick wins with the broadest reach first": inventory where cryptography is used; move TLS to 1.3 (hybrid key exchange per RFC 10024 is explicitly allowed); stand up post-quantum certificate authorities and roots of trust; replace certificates and re-sign software; update software and then configure it to use only the approved profile ("Do not leave non-PQC defaults in place"); and triage whatever cannot be upgraded. It sets no new deadline.
- **ONCD, NSA and CISA, 2 December.** The [joint statement](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities) is the calming half of the same day: "Our current assessment, in consultation with these technology companies, is that recent SI advances do not present an immediate and widespread threat to that cryptography." Urgent, in other words, but not an emergency.
- **NIST, 3 December.** NIST [said](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security) it "remains confident in the security of our post-quantum cryptography standards" and "will soon release a revised and more aggressive deprecation timeline that emphasizes PQC deployment." Its advice in the meantime: "organizations should aggressively accelerate their planned transition," high-risk systems first. The current timeline, [NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final) (final in October), deprecates quantum-vulnerable signatures and key establishment after 2030 and disallows them after 2035. It names ML-KEM-768 as the general-purpose default and confirms hybrid key establishment can be FIPS-validated when one component is approved. Expect the 2030 and 2035 dates to move earlier. As of 10 December the revision has not been published.
- **The White House, June.** [Executive Order 14412](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/) moves federal high-value assets to post-quantum key establishment by 31 December 2030 and post-quantum signatures by 31 December 2031. It also asks CISA to publish minimum elements for a cryptographic bill of materials, which makes IBM's CBOM work (step 2 below) a likely procurement artefact for anyone who sells to the US government.
- **NSA's CNSA 2.0.** The [CNSA 2.0 FAQ](https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF) requires CNSA 2.0 in all new National Security System acquisitions from 1 January 2027, three weeks from now, and mandates it from 31 December 2031. Its algorithms are the top levels: ML-KEM-1024, ML-DSA-87, AES-256 and SHA-384 or SHA-512.
- **CISA.** A [product categories list](https://www.cisa.gov/resources-tools/resources/product-categories-technologies-use-post-quantum-cryptography-standards) records where post-quantum support is already widely available (cloud platforms, browsers, web servers, messaging, full-disk encryption). In those categories, buy only products that support it. With Australia's ASD and NSA, CISA also published [Post-quantum questions to ask your vendors](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) in November, which is IBM's "vendor accountability" turned into a checklist you can send.
- **The standards underneath.** [RFC 10024](https://datatracker.ietf.org/doc/rfc10024/) (August) standardises the hybrid TLS groups, including X25519MLKEM768 and the CNSA-strength SecP384r1MLKEM1024. [NIST SP 800-227](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-227.pdf) explains how to use a KEM safely, including hybrid combiners.
- **Europe.** The EU's [Coordinated Implementation Roadmap](https://digital-strategy.ec.europa.eu/en/library/coordinated-implementation-roadmap-transition-post-quantum-cryptography) asks member states to start by 31 December 2026, migrate high-risk systems by 31 December 2030, and migrate everything feasible by 2035. Germany's BSI ([TR-02102-1](https://www.bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Informationen-und-Empfehlungen/Quantentechnologien-und-Post-Quanten-Kryptografie/quantentechnologien-und-post-quanten-kryptografie_node.html)) recommends hybrid ML-KEM-768 or ML-KEM-1024, and France's ANSSI requires hybrids and extends that requirement to signatures.
- **The UK.** The NCSC [backed the NSA advisory](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography) on 2 December and kept its timeline: discovery and planning by 2028, highest-priority migration by 2031, full migration by 2035.
- **Canada.** The Cyber Centre's [ITSM.40.001](https://www.cyber.gc.ca/sites/default/files/itsm.40.001-e.pdf) sets end of 2031 for high-priority systems and 2035 for the rest. It also sets the strictest definition we have found: a system counts as migrated only once the classical algorithms are switched off, not when post-quantum ones are merely added beside them. That definition is worth adopting as an internal goal even if you never sell in Canada, and we use it to grade ourselves in "What is still classical" below.

### Big tech

- **A nine-company statement, 2 December.** Amazon, Anthropic, Apple, Cloudflare, Google, Meta, Microsoft, OpenAI and Oracle [said together](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography): "We strongly support the guidance issued by the U.S. government urging organizations to move to the algorithms in the National Institute of Standards and Technology (NIST) Post-Quantum Cryptography (PQC) standards and to accelerate the migration as soon as possible. We are working to support organizations and governments in implementing this change across the internet."
- **Anthropic and OpenAI, 5 December.** The two labs whose models found the new weaknesses [stated](https://www.anthropic.com/news/joint-statement-cryptography) that "These findings do not affect NIST's post-quantum standards" and moved their own migration "from several years out to the first half of 2027." They also asked AI developers to test models' cryptographic capabilities before release. Read this alongside Lyubashevsky's analysis above: the weakness is in classical cryptography, and the replacement standards stand.
- **Google.** In March, Heather Adkins and Sophie Schmieg [set the company's deadline](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/): "We're setting a timeline for post-quantum cryptography migration to 2029." They also reordered the work. Google adjusted its threat model to put authentication first, because signatures have to be replaced before a quantum computer exists, while "The threat to encryption is relevant today with store-now-decrypt-later attacks." On 3 December Adkins [restated it](https://blog.google/innovation-and-ai/technology/safety-security/post-quantum-cryptography-statement/) ("we accelerated our timeline to 2029") and added that "the sooner organizations switch to post-quantum cryptography, the safer they'll be."
- **Google Cloud.** The August roadmap, [PQC in Plaintext](https://cloud.google.com/blog/products/identity-security/pqc-in-plaintext-google-clouds-post-quantum-cryptography-roadmap), dates each service. Hybrid X25519MLKEM768 on load balancers and on Google API endpoints is done, and Cloud KMS offers ML-DSA, SLH-DSA and ML-KEM keys. Still ahead: Certificate Authority Service in 2027, and Merkle Tree Certificates from Google Trust Services, Cloud IAM and a quantum-safe Cloud HSM in 2028. On 3 December Google Cloud's CISO, Chris Betz, [published the customer playbook](https://cloud.google.com/blog/products/identity-security/moving-to-post-quantum-cryptography-how-enterprises-can-prepare-now). Its first step is "Build a cryptographic bill of materials (CBOM) of legacy algorithms, keys, and certificates so you can prioritize high-risk assets first." It goes on to recommend TLS 1.3 with hybrid key exchange, organisation policies that restrict TLS to 1.3, and Google's Tink library "to turn PQC signing transitions into standard key rotations."
- **Microsoft.** On 30 June Mark Russinovich [moved Microsoft's target](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/): "the goal is to transition products and services to PQC by 2029." The post organises the work into a TLS 1.3 baseline, crypto-agility for data at rest, and trust chains (code signing, certificate issuance, key protection, update pipelines). Its advice to customers is four phrases: "Align on strategy", "Design for change", "Begin with inventory", "Modernize protocols".
- **AWS.** Since 26 October, [AWS KMS supports ML-KEM keys](https://aws.amazon.com/about-aws/whats-new/2026/10/kms-ml-kem-post-quantum/): "KMS supports all three ML-KEM key specs defined in NIST FIPS 203: ML-KEM-512, ML-KEM-768, and ML-KEM-1024," with private keys kept in FIPS 140-3 Level 3 HSMs. On 9 December IBM and AWS [launched a joint transformation group](https://newsroom.ibm.com/2026-12-09-ibm-and-aws-launch-new-transformation-group-to-help-enterprises-scale-certified-ai-agents-and-prepare-for-quantum-risks) that includes quantum-risk preparation.
- **Cloudflare.** On 1 December Cloudflare [reported](https://blog.cloudflare.com/pq-is-still-safe/) that "73% of human traffic to Cloudflare is post-quantum encrypted," and that "Anthropic's results don't indicate a fundamental flaw in ML-KEM or ML-DSA." Two days later, [Project Quantum Leap](https://blog.cloudflare.com/project-quantum-leap/) pulled its own deadline forward from 2029 to the end of 2027, including authentication. It names the gap everyone shares: those connections "still use classical certificates to prove who's on the other end." It also turns vendor accountability into policy: "Cloudflare will mandate that critical vendors use post-quantum cryptography to protect our data."
- **Apple.** Since iOS, iPadOS, macOS and visionOS 26, Apple [says](https://support.apple.com/en-us/122756) "TLS-protected connections will automatically advertise support for hybrid, quantum-secure key exchange in TLS 1.3." Every recent Apple client is already asking your servers for X25519MLKEM768. The same page gives a test command and a warning about older middleboxes, both used in wave 1 below.
- **Chrome.** In February Chrome [announced](https://blog.google/security/cultivating-a-robust-and-efficient-quantum-safe-https/) "no immediate plan to add traditional X.509 certificates containing post-quantum cryptography" to its root store. Post-quantum web authentication will instead use Merkle Tree Certificates, which are being standardised in the IETF PLANTS working group, with a quantum-resistant root store planned for Q3 2027. On 3 December Chrome [added an interim step](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o): from 15 March 2027 (Chrome 164), it plans to block TLS server certificates that chain to a root in the Chrome Root Store if any CA certificate in the chain has an ECDSA P-256 key. It also expects to accelerate the Merkle Tree Certificate plan "due to these recent events." Wave 3 below shows how to check your own chain in one line.

### The deadlines side by side

| Who | What | When |
|---|---|---|
| NSA (CNSA 2.0) | Required in new National Security System acquisitions; then mandated | 1 Jan 2027; 31 Dec 2031 |
| Chrome | Blocks chains with a P-256 CA key; quantum-resistant root store | 15 Mar 2027; Q3 2027 |
| Anthropic, OpenAI | Own migration complete | First half of 2027 |
| Cloudflare | Fully post-quantum, authentication included | End of 2027 |
| IBM | Wave 1 in transit; wave 2 at rest; wave 3 trust and identity | 2027; through 2028; 2028 to 2029 |
| Google, Microsoft | Products and services migrated | 2029 |
| US federal (EO 14412) | High-value assets: key establishment; signatures | 31 Dec 2030; 31 Dec 2031 |
| EU | Start; high-risk systems; everything feasible | 31 Dec 2026; 31 Dec 2030; 2035 |
| UK NCSC | Discovery and planning; highest priority; everything | 2028; 2031; 2035 |
| Canada | High-priority systems; everything | End of 2031; 2035 |
| NIST (IR 8547) | Classical public-key deprecated; disallowed | After 2030; after 2035, revision pending |

Read the table from the top. The vendors you depend on are planning to finish before the regulators' deadlines, and the regulators' deadlines are expected to move earlier. A plan anchored on 2035 is already out of date.

Every source agrees on the same three points, which shape the rest of this post. Start with an inventory. Use hybrids while confidence in the new algorithms builds. Treat signatures and authentication as urgent, because a forged signature cannot be recalled.

## Step 0: visibility first

IBM's playbook starts with visibility, and so did we. Every place three.ws uses cryptography is listed in a public file, [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md): transport, data at rest, sessions and identity, software distribution, signed records and DNS. Each row gives the algorithm, the code path and a status, including the rows that are still classical. Writing it took a day. It was the most useful day of the whole migration, because every later decision was a row in that table rather than a guess.

IBM Research's answer to the same problem is the Cryptography Bill of Materials (CBOM), which it contributed to CycloneDX 1.6, and the CBOMkit tools it [donated to the Linux Foundation's Post-Quantum Cryptography Alliance](https://research.ibm.com/blog/cryptographic-cbom-linux-foundation). Our inventory is hand-written prose; a CBOM is the machine-readable version. Step 2 below runs CBOMkit against our published keys.

## Wave 1: data in transit

IBM's first wave "brings PQC-based key exchange to TLS, IPsec, SSH and related protocols," starting with long-lived data exposed to harvest-now, decrypt-later collection.

**What we run.**

- The public edge (Google's global load balancer) negotiates **X25519MLKEM768** on TLS 1.3: ML-KEM-768 combined with classical X25519, so the session is safe if either one holds. That is Lyubashevsky's third recommendation in practice.
- TLS 1.0 and 1.1 are gone. An SSL policy (`RESTRICTED`, TLS 1.2 minimum) has been attached since 5 December, and a CBC-only TLS 1.2 offer is refused.
- Every application container runs Node.js 24, whose bundled OpenSSL 3.5.9 offers ML-KEM on outbound calls too. The last Node 20 containers moved on 4 December.
- The development box runs Caddy 2.11.9, which serves ML-KEM, and its SSH server uses `sntrup761x25519-sha512`, a hybrid post-quantum key exchange.

**Check it yourself.** This needs Node.js 24 or later:

```bash
node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",ecdhCurve:"X25519MLKEM768"},()=>{console.log(s.getProtocol(),s.getEphemeralKeyInfo().name,s.getCipher().name);s.end()})'
# TLSv1.3 X25519MLKEM768 TLS_AES_256_GCM_SHA384
```

Swap in your own hostname and you have a one-line wave 1 test for your estate. If the second field prints `X25519`, the server or a proxy in front of it does not offer the hybrid group yet. Note that Node 20 and any binary linked to OpenSSL 3.0 cannot even ask for it, which leads to the most common hidden gap (see "What is still classical").

We run the same probe, plus the legacy-protocol refusals, as `npm run check:tls` on every operations sweep. On 10 December it passed for both hostnames.

On a Mac, Apple's own tool gives a second opinion from the client side: `nscurl --tls-diagnostics https://your-host` reports what an Apple 26 client negotiates. Apple's support note also carries the warning that matters most when you turn hybrids on. An X25519MLKEM768 key share adds about 1.2 KB, which pushes the TLS ClientHello past a single packet, and some older middleboxes and TLS stacks mishandle a ClientHello that size. Browsers and the Apple 26 clients already send it everywhere, so a firewall or proxy that drops it is already breaking real users. Test your own inbound path with a hybrid-capable client before you assume it is clean.

## Wave 2: data at rest

IBM's second wave protects data at rest "using strong symmetric encryption and key protection." Grover's algorithm only halves the effective strength of a symmetric key, so a 256-bit key still holds. The work is to remove anything weaker and to protect the keys.

**What we run.**

- Stored secrets (provider API keys, OAuth tokens, webhook secrets) use AES-256-GCM, with keys derived through HKDF-SHA256. Sessions are HMAC-SHA256. Passwords are bcrypt.
- The highest-value secrets are agents' custodial signing keys. Each is sealed with its own AES-256-GCM data key, wrapped by a Cloud KMS key at the **HSM** protection level, so a database copy alone cannot open anything. The KMS key rotates automatically every 90 days. On 9 December we resealed every existing agent key production could open: **2,178 values, 0 failures**. New writes go to the HSM when an owner asks for it today, with the full switchover planned once that path has run for a while.

This is IBM's "audit one high-value environment" advice applied literally. We did not start with every encrypted column. We started with the keys whose loss would cost users the most.

The HSM key itself is a symmetric AES-256 key, which already resists quantum attack. The quantum question for wave 2 is how key material moves in and out of the HSM. Both large clouds now answer that in the key service itself: Cloud KMS offers ML-KEM keys and quantum-safe key import, and AWS KMS offers all three ML-KEM parameter sets. Google Cloud's roadmap puts a fully quantum-safe Cloud HSM in 2028. If you are choosing a key service this year, ask for ML-KEM support by name.

## Wave 3: trust and identity

IBM's third wave brings PQC to "authentication, PKI, digital signatures and trust services" in 2028 and 2029, so that "signatures are protected before cryptographically relevant quantum computers arrive." We did this wave earliest, for one reason: harvest-now, decrypt-later does not apply to signatures, but forge-later does, and a signed record is only as durable as its weakest signature.

**Signed records.** Every record the platform signs (agent run receipts, hiring attestations, inference receipts, 3D-model provenance credentials, agent manifests) carries two signatures over the same bytes: Ed25519, and an **ML-DSA-87** co-signature. ML-DSA-87 is the highest security level in FIPS 204, per Lyubashevsky's first recommendation. Since 9 December co-signatures are **required**: the platform's own verifiers reject a record without a valid one. Before switching that on, a backfill co-signed every stored record. On 10 December the read-only check reported 0 outstanding, with 13,932 provenance credentials co-signed. (Our inventory still shows an earlier count of 20,734. That count ran before two storage buckets were merged, so it most likely counted some credentials twice. 13,932 is the re-measured figure.)

**Software distribution.** Install scripts carry two detached signatures, Ed25519 and ML-DSA-87, and the release check refuses to ship a script missing either.

**Check it yourself.** This needs Node.js 24.7 or later, or the OpenSSL 3.5 command line:

```bash
curl -fsSLO https://three.ws/cli/install.sh
curl -fsSLO https://three.ws/cli/install.sh.sig.mldsa87
curl -fsSLO https://three.ws/cli/signing-key-mldsa87.pem
node -e "const c=require('crypto'),f=require('fs');console.log(c.verify(null,f.readFileSync('install.sh'),c.createPublicKey(f.readFileSync('signing-key-mldsa87.pem')),f.readFileSync('install.sh.sig.mldsa87')))"
# true
```

Then compare the key against a second source before you trust it. Its SHA-256 fingerprint (over the SPKI DER) is `f7ec5ff15804652e4f75dbeb59a3e3e08a90ff317cae44a6ccc13faa76c79434`, and the same file is committed in the repository at `public/cli/signing-key-mldsa87.pem`:

```bash
node -e "const c=require('crypto'),f=require('fs');const k=c.createPublicKey(f.readFileSync('signing-key-mldsa87.pem'));console.log(k.asymmetricKeyType,c.createHash('sha256').update(k.export({type:'spki',format:'der'})).digest('hex'))"
# ml-dsa-87 f7ec5ff15804652e4f75dbeb59a3e3e08a90ff317cae44a6ccc13faa76c79434
```

Run the `openssl` equivalent on a machine with OpenSSL 3.0 (still the default on many LTS distributions) and it fails, because 3.0 does not know the ML-DSA key type. We hit exactly that while writing this post. It is a small, concrete example of IBM's point about vendor accountability: the algorithm is standard, but whether a given box can use it depends on a library version someone else chose.

For a server-side check of a real signed record, the public provenance endpoint returns the verdict for any 3D model the platform made, including its post-quantum result:

```bash
curl -s "https://three.ws/api/provenance?hash=000dc95adfde6628651ae49d5e3dc14d70d9a4dda599f69f72cf9a53ace4ec15" | jq .postQuantum
# { "ok": true, "present": true, "verified": true, "reason": "ok", "kid": "mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea" }
```

**Check your certificate chain before March.** Chrome's interim rule (block any chain with a P-256 CA key from 15 March 2027) is the first post-quantum change that can take a site offline rather than just leave it weaker. This prints every certificate the server sends, with its key type:

```bash
node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws"},()=>{let c=s.getPeerCertificate(true),seen=new Set;while(c&&!seen.has(c.fingerprint256)){seen.add(c.fingerprint256);console.log(c.subject.CN,"|",c.asn1Curve?"EC "+c.asn1Curve:"RSA "+c.bits);c=c.issuerCertificate}s.end()})'
# three.ws | RSA 2048
# WR3 | RSA 2048
# GTS Root R1 | RSA 4096
```

Rule out any line below the first that reads `EC prime256v1`. The first line is your own key, which the rule does not cover. Our chain is RSA all the way up, so the March change does not affect us. The certificate is still classical, as is every public web certificate today, and that gap closes only when Merkle Tree Certificates arrive.

## Crypto-agility, made concrete

IBM's [crypto-agility guidance](https://www.ibm.com/quantum/blog/crypto-agility) rests on architecture, automation and governance, and IBM Research recently argued that [cryptography needs its own abstraction layer](https://research.ibm.com/blog/cryptography-abstraction-layer). These are the design choices in our co-signature scheme that make the next algorithm change a configuration change, not a rewrite:

- **A versioned, named scheme.** Every co-signature is over `"three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n" + message`. Binding the *purpose* means a signature made for one kind of record cannot be replayed as another. Binding the *issuer* ties it to the classical signer it accompanies. The version prefix means a v2 can coexist with v1.
- **Key ids are hashes.** A key id is `mldsa87:` plus the first 32 hex characters of SHA-256 over the public key, so a key list cannot alias one key under another key's name.
- **The trust root is in git, not on the server.** Public keys are committed to [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json) before the server may sign with them, and served at [/.well-known/three-ws-pq-keys](https://three.ws/.well-known/three-ws-pq-keys?utm_source=ibm-community). A verifier that pins the git copy never trusts the server at verify time.
- **Rotation is routine.** The list holds two keys today. The first was retired before it ever signed anything (it was stranded when a cloud project's billing ended), and the second has signed everything since 8 December. Retired keys stay listed forever, so old records keep verifying.
- **Failures have names.** A verifier returns one of `ok`, `pq_absent`, `pq_required`, `pq_unsupported`, `pq_key_unknown`, `pq_malformed` or `pq_signature_invalid`. Each tells an operator what went wrong without reading code.

The complete verifier is about twenty lines over two audited pure-JavaScript libraries, `@noble/post-quantum` and `@noble/hashes`, and runs the same in Node and the browser. It is in [the post-quantum guide](https://three.ws/docs/post-quantum?utm_source=ibm-community), along with the full key lifecycle.

## Automation and governance: no quiet downgrades

A migration does not stay done on its own. A base image changes, a dependency pins an old runtime, someone sets a TLS curve list for compatibility, and a protection that was on turns off without any error, because a classical handshake still works.

We treat that as a build failure. Since 5 December the commit guard that runs on every change refuses a diff that restricts TLS to classical groups, moves a container to a runtime that cannot negotiate ML-KEM, introduces a symmetric cipher under 256 bits, or writes classical key establishment into code. A deliberate exception must carry a `pq-allow: <reason>` comment on the line and a row in the public inventory, so every exception is visible in review. A source scanner, the TLS probe above and a DNS check run on every operations sweep. This is the "automation" and "staged deployment" half of IBM Research's blueprint, sized for a small team.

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

It recognised the ML-DSA-87 key by its NIST OID with no configuration. Two practical notes. First, theia also runs a secrets plugin built on Gitleaks rules, which records any secrets it finds in the CBOM, so scan copies of public material, or a container image, rather than a working directory with credentials in it. Second, `cbomkit-theia image <name>` scans a container image the same way, and that is where we plan to use it next: the gaps below are mostly about what is inside images.

## What is still classical

IBM's Stoecklin named two of the biggest software obstacles: knowing which algorithms applications use, and whether suppliers support the new standards. Most of our remaining gaps are the second kind. Graded against Canada's strict definition (migrated means classical is switched off), only the signed records pass today, because the platform rejects a record whose only valid signature is classical. Everything that is hybrid still accepts a classical-only peer somewhere. As of 10 December:

- **GPU worker images.** Our 3D-generation workers run on GPU base images whose system OpenSSL is 3.0, so their outbound TLS is classical. Their traffic is short-lived job data, not long-lived secrets, but it is the largest classical surface we have, and the fix is a base-image change per worker, scheduled carefully because those lanes are in production.
- **TLS 1.2 clients.** A client that cannot do TLS 1.3 still connects, over classical ECDHE. Hybrid key exchange only exists in 1.3. We keep TLS 1.2 for compatibility, which is the opposite of Google Cloud's recommendation to restrict TLS to 1.3 by policy, and it is the clearest place where classical cryptography is not yet switched off. Turning it off is a one-line policy change. What it waits on is evidence about which clients still need 1.2.
- **ML-KEM-768, not 1024.** The edge offers the level our load balancer supports. NIST IR 8547 names ML-KEM-768 as the general-purpose default, but CNSA 2.0 requires ML-KEM-1024 and Lyubashevsky's first recommendation is the highest level you can support. We will move when the edge offers SecP384r1MLKEM1024 or pure ML-KEM-1024.
- **The leaf certificate is RSA-2048.** It is a Google-managed certificate, and the public web PKI does not issue post-quantum certificates to anyone yet. Chrome has said it will not add post-quantum X.509 roots and will use Merkle Tree Certificates instead, and Google Trust Services' roadmap date for those is 2028. Key exchange is hybrid, so recorded sessions stay private. Certificate authentication is a wave 3 item for the whole web PKI, not just us, and Cloudflare's 73% figure has the same caveat.
- **DNSSEC is P-256, and our OpenID Connect tokens are ES256.** Both are waiting on what resolvers and relying parties' libraries accept.
- **Node-operator receipts are Ed25519 only.** Community-run inference nodes sign with their own keys, which the platform cannot co-sign for. Operator-held ML-DSA-87 keys are built and go live with our next deploy; after that, each node's receipts must carry a co-signature once its operator upgrades and registers the key.
- **Chain signatures are fixed by the chains.** Agent wallets sign with whatever their blockchain specifies, and the one encrypted-delivery path that wraps keys to a wallet key inherits that limit.

Every one of these is a row in the public inventory with its reason and its exit condition. We would rather show the list than claim a finish line nobody has reached.

## If you are starting this week

The order that worked for us, mapped to IBM's guidance and to the first steps every agency above lists:

1. **Write the inventory** (visibility). A table is enough to start. Turn it into a CBOM with CBOMkit when you want it machine-readable.
2. **Run the one-line TLS probe** against every hostname you own (wave 1). Upgrading the runtime behind a hostname is usually a smaller job than it looks.
3. **Pick one high-value secret store and put it behind an HSM** (wave 2, "audit one high-value environment").
4. **Co-sign before you replace** (wave 3, hybrid). Adding ML-DSA beside an existing signature breaks no verifier, and you can require it once nothing is left to backfill.
5. **Make downgrades fail the build** (agility and governance), so the work stays done.
6. **Send your vendors the questions** (vendor accountability). The ASD, CISA and NSA [vendor questions](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) are ready to forward, and CISA's product categories list tells you where "not yet" is no longer an acceptable answer. Cloudflare has said it will require post-quantum protection from its critical vendors, and more buyers will follow.

And check your certificate chain for P-256 CA keys before 15 March 2027. It is the only item on this list with a hard external date close enough to break something.

The [CLI docs](https://three.ws/docs/cli?utm_source=ibm-community) show the signed install path end to end, and the [changelog](https://three.ws/changelog?utm_source=ibm-community) records each step above on the day it shipped. If you run any of the checks in this post and get a different answer, tell us in the group. That is exactly the kind of report we want.

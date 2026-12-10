---
title: "Post-quantum cryptography in production: mapping a live platform to IBM's three quantum-safe waves"
venue: IBM Community, Three.ws User Group (blog post)
account: nich (nich8)
description: "How one production platform lines up against IBM's three-wave quantum-safe migration (data in transit, data at rest, trust and identity), with commands any reader can run to check each claim and a plain list of what is still classical."
status: draft
url:
meta_title: "Post-quantum cryptography in production: IBM's three waves"
meta_description: "A live platform mapped to IBM's quantum-safe waves: hybrid ML-KEM TLS, HSM-sealed keys, required ML-DSA-87 signatures, a CBOMkit scan, and the gaps left."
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

  Posting: Featured Image is the URL above. Meta Title and Meta Description from the
  fields above. Canonical blank (original post). Do not add docs/ibm-community.md
  catalog entry until it is live.
---

_Posted in the [Three.ws User Group](https://community.ibm.com/community/user/groups/community-home?communitykey=e71510cc-d953-408f-9a1c-019f5c0a7016) on IBM Community._

In the first ten days of December, IBM published the clearest public migration plan for post-quantum cryptography that we have read. IBM's CISO laid out [three migration waves](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients) with a target of resilience by 2029. Marc Stoecklin, Head of IBM Quantum Safe, told [IBM Think](https://www.ibm.com/think/news/ibm-advances-quantum-safe-security-nsa-post-quantum-cryptography) that "migration will be carried out in waves driven by risks and availability," and closed with "Do not wait." Vadim Lyubashevsky, one of the IBM researchers behind the lattice schemes that became ML-KEM and ML-DSA, explained [why new quantum cryptanalysis does not change the advice](https://research.ibm.com/blog/anthropic-pqc-security) and gave four recommendations. IBM Research summed up the playbook on X: "Effective PQC migration starts with visibility and vendor accountability. Audit one high-value environment and align leadership on the risk."

We run a production platform, three.ws, where AI agents with 3D bodies hold keys, sign records and talk to each other over the public internet. Over the last few weeks we moved its cryptography through the same three waves. This post walks through each one: what we changed, the command you can run to check it from your own machine, and what is still classical. It is written for anyone planning the same migration on a smaller budget than a bank's, so the details are the point.

**The affiliation, stated exactly.** three.ws is an IBM Business Partner. Nothing below is an IBM product, an IBM review or a partnership deliverable, and IBM has not checked or endorsed any of it. We cite IBM's guidance and tools because they are public and we used them.

## Why lattices, and why IBM's name keeps coming up

ML-KEM (FIPS 203, key establishment) and ML-DSA (FIPS 204, signatures) began as CRYSTALS-Kyber and CRYSTALS-Dilithium, [developed by IBM researchers with academic and industry partners](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards). Both now ship in mainstream libraries: OpenSSL 3.5 and Node.js 24 include ML-KEM and ML-DSA, and the major TLS stacks offer hybrid ML-KEM key exchange. That availability is what makes the rest of this post possible. You do not need a research team to deploy them; you need to know where your cryptography is and which runtime each piece runs on.

On 1 December, Lyubashevsky addressed a new quantum algorithm against structured lattices. In a preliminary assessment he coauthored with other members of the Cryptography Incident Review Group, the conclusion was that "even something as large as 2¹⁰⁰⁰ quantum operations would fall well short of the resources required by the attack against the lowest security levels of ML-KEM and ML-DSA." The standards' design, which keeps the ring degree fixed at 256, limits even the theoretical effect. His four recommendations shaped our choices more than any other single source, so here they are in his words:

1. "Continue adopting NIST's post-quantum cryptography standards, selecting the highest security level their applications can support."
2. "Prioritize cryptographic agility so that algorithms can be replaced as security requirements and standards evolve."
3. "Evaluate hybrid approaches that diversify the mathematical foundations on which cryptographic security depends."
4. "Closely monitor advances in cryptanalysis without making premature changes which could cause more harm than good."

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

## Wave 2: data at rest

IBM's second wave protects data at rest "using strong symmetric encryption and key protection." Grover's algorithm only halves the effective strength of a symmetric key, so a 256-bit key still holds. The work is to remove anything weaker and to protect the keys.

**What we run.**

- Stored secrets (provider API keys, OAuth tokens, webhook secrets) use AES-256-GCM, with keys derived through HKDF-SHA256. Sessions are HMAC-SHA256. Passwords are bcrypt.
- The highest-value secrets are agents' custodial signing keys. Each is sealed with its own AES-256-GCM data key, wrapped by a Cloud KMS key at the **HSM** protection level, so a database copy alone cannot open anything. The KMS key rotates automatically every 90 days. On 9 December we resealed every existing agent key production could open: **2,178 values, 0 failures**. New writes go to the HSM when an owner asks for it today, with the full switchover planned once that path has run for a while.

This is IBM's "audit one high-value environment" advice applied literally. We did not start with every encrypted column. We started with the keys whose loss would cost users the most.

## Wave 3: trust and identity

IBM's third wave brings PQC to "authentication, PKI, digital signatures and trust services" in 2028 and 2029, so that "signatures are protected before cryptographically relevant quantum computers arrive." We did this wave earliest, for one reason: harvest-now, decrypt-later does not apply to signatures, but forge-later does, and a signed record is only as durable as its weakest signature.

**Signed records.** Every record the platform signs (agent run receipts, hiring attestations, inference receipts, 3D-model provenance credentials, agent manifests) carries two signatures over the same bytes: Ed25519, and an **ML-DSA-87** co-signature. ML-DSA-87 is the highest security level in FIPS 204, per Lyubashevsky's first recommendation. Since 9 December co-signatures are **required**: the platform's own verifiers reject a record without a valid one. Before switching that on, a backfill co-signed every stored record. On 10 December the read-only check reported 0 outstanding, with 13,932 provenance credentials co-signed.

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

IBM's Stoecklin named two of the biggest software obstacles: knowing which algorithms applications use, and whether suppliers support the new standards. Most of our remaining gaps are the second kind. As of 10 December:

- **GPU worker images.** Our 3D-generation workers run on GPU base images whose system OpenSSL is 3.0, so their outbound TLS is classical. Their traffic is short-lived job data, not long-lived secrets, but it is the largest classical surface we have, and the fix is a base-image change per worker, scheduled carefully because those lanes are in production.
- **TLS 1.2 clients.** A client that cannot do TLS 1.3 still connects, over classical ECDHE. We keep TLS 1.2 for compatibility; hybrid key exchange only exists in 1.3.
- **ML-KEM-768, not 1024.** The edge offers the level our load balancer supports. CNSA 2.0 prefers ML-KEM-1024, and we will move when the edge offers it.
- **The leaf certificate is RSA-2048.** It is a Google-managed certificate, and the public web PKI does not issue post-quantum certificates to us yet. Key exchange is hybrid, so recorded sessions stay private; certificate authentication is a wave 3 item for the whole web PKI, not just us.
- **DNSSEC is P-256, and our OpenID Connect tokens are ES256.** Both are waiting on what resolvers and relying parties' libraries accept.
- **Node-operator receipts are Ed25519 only.** Community-run inference nodes sign with their own keys, which the platform cannot co-sign for. An operator-held ML-DSA-87 key is in progress.
- **Chain signatures are fixed by the chains.** Agent wallets sign with whatever their blockchain specifies, and the one encrypted-delivery path that wraps keys to a wallet key inherits that limit.

Every one of these is a row in the public inventory with its reason and its exit condition. We would rather show the list than claim a finish line nobody has reached.

## If you are starting this week

The order that worked for us, mapped to IBM's guidance:

1. **Write the inventory** (visibility). A table is enough to start. Turn it into a CBOM with CBOMkit when you want it machine-readable.
2. **Run the one-line TLS probe** against every hostname you own (wave 1). Upgrading the runtime behind a hostname is usually a smaller job than it looks.
3. **Pick one high-value secret store and put it behind an HSM** (wave 2, "audit one high-value environment").
4. **Co-sign before you replace** (wave 3, hybrid). Adding ML-DSA beside an existing signature breaks no verifier, and you can require it once nothing is left to backfill.
5. **Make downgrades fail the build** (agility and governance), so the work stays done.

The [CLI docs](https://three.ws/docs/cli?utm_source=ibm-community) show the signed install path end to end, and the [changelog](https://three.ws/changelog?utm_source=ibm-community) records each step above on the day it shipped. If you run any of the checks in this post and get a different answer, tell us in the group. That is exactly the kind of report we want.

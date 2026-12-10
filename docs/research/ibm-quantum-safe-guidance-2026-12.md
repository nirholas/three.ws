# IBM's quantum-safe guidance, December 2026, and where three.ws stands against it

Research behind [the IBM Community post-quantum post](../ibm-community-post-quantum-post.md). It records what IBM said publicly about post-quantum migration in late 2026, in IBM's own terms, so later posts and partner conversations use IBM's vocabulary correctly. For the wider IBM Quantum landscape (hardware, plans, startup program, partnership paths) see [ibm-quantum-partnership-2026-12.md](ibm-quantum-partnership-2026-12.md); this file covers only cryptography guidance.

Gathered 2026-12-10. Quotes are verbatim from the saved pages. The raw pages (379 crawled IBM pages, 22 IBM and IBM Research posts on X from the owner's scrape) sit in the gitignored `.cache/ibm-quantum-crypto/`, where `web/index.json` maps each file to its URL.

## IBM's migration model: three waves, target 2029

Source: [IBM Advances Post-Quantum Protections for Clients](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients) (IBM CISO, newsroom blog, December 2026).

- "IBM's migration runs in three waves, each applied first to high-value assets and then expanded across the portfolio."
- **Wave 1, data in transit.** "In 2027, it brings PQC-based key exchange to TLS, IPsec, SSH and related protocols," starting with data "most exposed to 'Harvest Now, Decrypt Later' attacks."
- **Wave 2, data at rest**, through 2028, "using strong symmetric encryption and key protection across storage, databases, applications, and backups."
- **Wave 3, trust and identity.** PQC for "authentication, PKI, digital signatures and trust services in 2028-2029," then operating systems, middleware and virtualization from 2029.
- "Our target is to achieve resilience against the most relevant quantum risks by 2029. As a result, IBM has adopted an adaptive approach."
- Products named across the December coverage: z17, LinuxONE 5, Power11, Crypto Express 8S, the 4770 HSM, AT-TLS on z/OS, crypto-agility work in RHEL and OpenShift, Guardium Cryptography Manager, and IBM Quantum Safe (discover, observe, transform: Explorer, Advisor, Remediator).

## IBM leadership, on the record

Source: [IBM Think, 3 December 2026](https://www.ibm.com/think/news/ibm-advances-quantum-safe-security-nsa-post-quantum-cryptography).

- Marc Stoecklin, Head of IBM Quantum Safe: "Migration will be carried out in waves driven by risks and availability." Two of the biggest software obstacles are "determining which cryptographic algorithms applications use and whether suppliers can support the newer standards." Closing line: "Gather and equip teams with the information needed to make continuous progress. Do not wait."
- Arvind Krishna, Chairman and CEO: "The work to replace cryptography must start now, and it requires a partner with the necessary technology and expertise."

## IBM Research on the new lattice cryptanalysis

Source: Vadim Lyubashevsky, [What Anthropic's new research means for PQC](https://research.ibm.com/blog/anthropic-pqc-security) (IBM Research, 1 December 2026). Related IBM Think piece: [Claude helps probe the math behind quantum-safe security](https://www.ibm.com/think/news/anthropic-claude-math-behind-quantum-safe-security).

- Finding, from a preliminary assessment with the Cryptography Incident Review Group: "even something as large as 2¹⁰⁰⁰ quantum operations would fall well short of the resources required by the attack against the lowest security levels of ML-KEM and ML-DSA." Keeping the ring degree fixed at 256 limits even the theoretical effect.
- Four recommendations, verbatim:
  1. "Continue adopting NIST's post-quantum cryptography standards, selecting the highest security level their applications can support."
  2. "Prioritize cryptographic agility so that algorithms can be replaced as security requirements and standards evolve."
  3. "Evaluate hybrid approaches that diversify the mathematical foundations on which cryptographic security depends."
  4. "Closely monitor advances in cryptanalysis without making premature changes which could cause more harm than good."

## IBM on X, December 2026

From the owner's scrape of @IBM and @IBMResearch (2026-12-10):

- "The work to replace vulnerable cryptography must start now. IBM strongly supports the NSA's directive to accelerate the transition to post-quantum cryptography and is helping clients prepare for this new era." (both accounts)
- "Effective PQC migration starts with visibility and vendor accountability. Audit one high-value environment and align leadership on the risk." (webcast with Jay Gambetta, 9 December)
- A "blueprint on visibility, automation, and staged PQC deployment."

## Tools and standards IBM drives

- **Origins.** ML-KEM and ML-DSA began as CRYSTALS-Kyber and CRYSTALS-Dilithium, [developed by IBM researchers with partners](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards).
- **CBOM.** IBM Research originated the Cryptography Bill of Materials in CycloneDX 1.6, and [donated its CBOM toolset to the Linux Foundation's PQCA](https://research.ibm.com/blog/cryptographic-cbom-linux-foundation) (sonar-cryptography, CBOMkit, cbomkit-action, cbomkit-theia). The repositories now live under `github.com/cbomkit`. Overview: [Managing cryptography with CBOMkit](https://research.ibm.com/blog/quantum-safe-cbomkit).
- **OpenSSL.** IBM Research added the CNSA 2.0 "prefer quantum-safe" key-share syntax to OpenSSL 3.5's TLS 1.3 group list ([blog](https://research.ibm.com/blog/openssl-quantum-safe-cnsa)).
- **Agility.** [Crypto-agility and quantum-safe readiness](https://www.ibm.com/quantum/blog/crypto-agility) (architecture, automation, governance), and [It's time for cryptography to get its own abstraction layer](https://research.ibm.com/blog/cryptography-abstraction-layer) (an intent-based API).
- **Services.** IBM Quantum Safe ([product](https://www.ibm.com/quantum/quantum-safe), [solutions](https://www.ibm.com/solutions/quantum-safe)); the [IBM and AWS transformation group](https://newsroom.ibm.com/2026-12-09-ibm-and-aws-launch-new-transformation-group-to-help-enterprises-scale-certified-ai-agents-and-prepare-for-quantum-risks) (9 December).

## CBOMkit-theia, run on our own keys

Built from `github.com/cbomkit/cbomkit-theia` at commit 387eaa419b7c (2026-12-09) with Go 1.27.4 (1.26.8 or later required). `cbomkit-theia dir <dir>` over copies of `public/cli/signing-key-mldsa87.pem` and `public/cli/signing-key.pem` produced a CycloneDX 1.7 CBOM with two assets: `ML-DSA-87` (OID 2.16.840.1.101.3.4.3.19, public key, DER, size 20736 bits) and `ED25519` (public key, DER, 256). The certificate plugin skips both files ("x509: malformed certificate", expected for bare keys), and the key plugin picks them up.

Usage notes: `--spec-version 1.6|1.7`; `--bom in.json` enriches an existing CBOM; `image <ref>` scans a container image. The plugins are certificates, secrets (Gitleaks rules), opensslconf and javasecurity. **Never point it at a directory holding secrets**: the secrets plugin records what it finds in the output. The natural next use is the GPU worker images, whose OpenSSL 3.0 is the largest classical surface.

## three.ws mapped to IBM's waves (measured 2026-12-10)

| IBM wave or recommendation | three.ws position | Proof command |
|---|---|---|
| Visibility | Public inventory, [crypto-inventory.md](../security/crypto-inventory.md) | read it |
| Wave 1, in transit | X25519MLKEM768 on TLS 1.3 at the edge; TLS 1.0, 1.1 and CBC-only refused; Node 24 (OpenSSL 3.5.9) for outbound; devbox Caddy ML-KEM and sshd `sntrup761x25519-sha512` | `npm run check:tls` (passed for both hosts) |
| Wave 2, at rest | AES-256-GCM, HKDF-SHA256, HMAC-SHA256, bcrypt; custodial agent keys sealed under a Cloud KMS HSM key, 2,178 resealed on 2026-12-09 with 0 failures | [wallet-kms.md](../ops/wallet-kms.md) |
| Wave 3, trust and identity | ML-DSA-87 co-signature required on every platform attestation since 2026-12-09; installers dual-signed | `npm run pq:backfill -- --prod-env --check` (0 outstanding, 13,932 provenance co-signed) |
| Highest level (rec. 1) | ML-DSA-87; ML-KEM-768 only because the edge offers no 1024 | |
| Agility (rec. 2) | `three.ws/pq-cosign/v1` with purpose and issuer binding, hash key ids, git-pinned key list, retired keys kept | [post-quantum.md](../post-quantum.md) |
| Hybrid (rec. 3) | X25519MLKEM768; Ed25519 plus ML-DSA-87 on every record | |
| Governance | `npm run check:rules` refuses PQ downgrades (`pq-allow:` exceptions), `npm run pq:scan`, `npm run check:dns` | |

Gaps, all rows in the inventory: GPU worker images on OpenSSL 3.0, TLS 1.2 classical fallback, RSA-2048 leaf certificate, DNSSEC P-256, OIDC ES256, Ed25519-only node-operator receipts (operator ML-DSA key in progress), chain-fixed wallet signatures, and the classical vault key wrap.

## Beyond IBM: government and big-tech sources used in the post

Each was opened on its primary page on 2026-12-10, and the post quotes them verbatim. Government sources (NSA PP-26-4956, the ONCD/NSA/CISA statement, NIST's 3 December statement and IR 8547, EO 14412, the CNSA 2.0 FAQ, CISA's product list and the ASD/CISA/NSA vendor questions, RFC 10024, SP 800-227, the EU roadmap, BSI, ANSSI, NCSC, Canada ITSM.40.001) are recorded in detail in [nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md). Industry sources added for the post:

| Source | Date | What it adds |
|---|---|---|
| [Nine-company joint statement](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography) (Amazon, Anthropic, Apple, Cloudflare, Google, Meta, Microsoft, OpenAI, Oracle) | 2026-12-02 | Backs the US guidance; "accelerate the migration as soon as possible" |
| [Anthropic and OpenAI](https://www.anthropic.com/news/joint-statement-cryptography) | 2026-12-05 | "These findings do not affect NIST's post-quantum standards"; own migration in the first half of 2027 |
| [Google, Adkins and Schmieg](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/) | 2026-03-25 | 2029 target; authentication first in the threat model; Android 17 ML-DSA |
| [Google, Adkins](https://blog.google/innovation-and-ai/technology/safety-security/post-quantum-cryptography-statement/) | 2026-12-03 | Restates 2029 |
| [Google Cloud, PQC in Plaintext](https://cloud.google.com/blog/products/identity-security/pqc-in-plaintext-google-clouds-post-quantum-cryptography-roadmap) | 2026-08-11 | Per-service dates: LB and API hybrid TLS done, KMS PQ keys GA, CA Service 2027, GTS Merkle Tree Certificates, IAM and quantum-safe Cloud HSM 2028 |
| [Google Cloud, Betz](https://cloud.google.com/blog/products/identity-security/moving-to-post-quantum-cryptography-how-enterprises-can-prepare-now) | 2026-12-03 | Customer playbook: CBOM first, TLS 1.3-only org policy, Tink, KMS HPKE import |
| [Microsoft, Russinovich](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/) | 2026-06-30 | 2029 target; TLS 1.3 baseline, data-at-rest agility, trust chains |
| [AWS KMS ML-KEM](https://aws.amazon.com/about-aws/whats-new/2026/10/kms-ml-kem-post-quantum/) | 2026-10-26 | ML-KEM-512, 768 and 1024 keys in FIPS 140-3 Level 3 HSMs |
| [Cloudflare, PQ is still safe](https://blog.cloudflare.com/pq-is-still-safe/) | 2026-12-01 | 73% of human traffic post-quantum encrypted; no flaw in ML-KEM or ML-DSA |
| [Cloudflare, Project Quantum Leap](https://blog.cloudflare.com/project-quantum-leap/) | 2026-12-03 | Target moved from 2029 to end of 2027 including authentication; mandates PQ from critical vendors |
| [Apple, TLS note](https://support.apple.com/en-us/122756) | 2026-06-18 | OS 26 clients advertise X25519MLKEM768 by default; `nscurl --tls-diagnostics`; large-ClientHello warning |
| [Chrome, quantum-safe HTTPS](https://blog.google/security/cultivating-a-robust-and-efficient-quantum-safe-https/) | 2026-02-27 | No PQ X.509 roots; Merkle Tree Certificates; quantum-resistant root store Q3 2027 |
| [Chrome, P-256 CA block](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o) | 2026-12-03 | From 2027-03-15 (Chrome 164), chains with a P-256 CA key are blocked |

Our chain checked on 2026-12-10: leaf RSA-2048, WR3 RSA-2048, GTS Root R1 RSA-4096, so the Chrome P-256 rule does not affect three.ws.

Seen only in secondary coverage and kept out of the post: Windows CNG/SymCrypt and AD CS dates, the date AWS KMS added ML-DSA, F5 Labs and origin-support statistics, the FBI's 4 December remarks, the FAR rule due date, Microsoft's earlier target year, and the 21-state European statement.

## Notes for whoever writes the next post

- **IBM Docs is unreachable from GCP addresses.** `ibm.com/docs` answers 403 (Akamai) to curl, browser headers and Playwright from the workstation, and archived copies are JavaScript shells. Product names above come from public product pages and newsroom posts, not IBM Docs. Fetch IBM Docs from a non-GCP network if a post needs it.
- **Provenance count.** Older material (the 9 December X Article, crypto-inventory, partner questionnaires) quotes 20,734 provenance records co-signed. On 2026-12-10 the backfill check counts 13,932. The earlier count ran before the GCS fallback bucket was drained into R2 on 2026-12-09 ([production-log-triage.md](../ops/production-log-triage.md)), so it most likely counted credentials held in both stores. Quote 13,932 with its date.
- **Framing.** three.ws is an IBM Business Partner; nothing here is an IBM product or IBM-reviewed. No payments or token content on IBM Community ([seo-keyword-plan.md](../ops/seo-keyword-plan.md)).

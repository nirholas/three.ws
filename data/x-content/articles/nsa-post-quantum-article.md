On the evening of 9 December we opened a terminal on an ordinary laptop running Node 24 and ran four checks against three.ws production. None of them needed an account. The first asked the server which key exchange it would use, and it answered `X25519MLKEM768` on TLS 1.3, a hybrid that pairs the classical X25519 curve with ML-KEM-768, the post-quantum key encapsulation standard NIST published as FIPS 203. The second tried to connect with TLS 1.0 and then TLS 1.1, and the server refused both. The third fetched the platform's public key document and read `"required":true`: every attestation the platform holds must carry a valid ML-DSA-87 co-signature, or the platform's own verifiers reject it. The fourth downloaded the command-line installer with its detached signature and checked it with ML-DSA-87, the post-quantum signature in the NSA's CNSA 2.0 suite. It printed `true`.

Those four checks map onto the advisory the NSA published a week earlier, PP-26-4956, "Immediate Actions to Push Toward Post-Quantum". It asks owners and vendors of national security systems to move to post-quantum cryptography now, in six ordered steps. three.ws is not a national security system, so none of this is required of us. We follow it because the reasoning applies to anyone whose records need to stay trustworthy for years: recorded traffic can be decrypted later, and a signature is only worth something if nobody can forge it later.

This article covers what the NSA and its partners published, what the standards say, how independent cryptographers read it, and how three.ws applies each of the six actions, with the commands to check every claim yourself. Every number comes from the live service, the public repository or the changelog. Every source is linked where it is used and collected again at the end.

![The cover of this article: the NSA says start the post-quantum move now, and three.ws answers with what it has shipped and how to verify it.](/x-media/nsa-post-quantum-article/cover.png)

## What the NSA published on 2 December

Three documents landed together, and each has a different job.

The first is the [NSA press release](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/), "NSA Advises Immediate Transition to Post-Quantum Cryptography to Protect National Security Systems". It tells owners, operators and vendors of national security systems to accelerate the move immediately, and gives a reason no earlier guidance had given: "Frontier SI companies have engaged with the U.S. government to responsibly disclose recent discoveries that impact the security of some cryptographic systems currently in use." It names no company and no algorithm.

The second is the advisory itself, [Cybersecurity Advisory PP-26-4956](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF), seven pages, version 1.0. It contains six actions, ordered "to emphasize quick wins with the broadest reach first", and an appendix of approved algorithms. It sets no new deadline. Its job is to turn an existing policy into a work list a team can start on Monday.

The third is the [joint statement from the Office of the National Cyber Director, the NSA and CISA](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities). It sets the tone: "Our current assessment, in consultation with these technology companies, is that recent SI advances do not present an immediate and widespread threat to that cryptography." It ties the push to Executive Order 14412. On the same day, eight technology companies, Anthropic among them, published a [joint statement backing the US guidance](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography), and the UK's National Cyber Security Centre [advised urgent action on migration](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography), keeping its highest-priority actions due "by 1st January 2031".

The press release also points to the NSA's [Post-Quantum Cybersecurity Resources hub](https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/). The hub restates that CNSA 2.0 is the algorithm suite for national security systems under CNSS Policy 15, sends readers to the CNSA 2.0 FAQ for dates, and says the NSA does not recommend quantum key distribution for these systems.

Read together, the documents say three things. Nothing is known to be broken today. The migration that was already planned should go faster. And the work starts with the steps that protect the most traffic for the least effort.

## The threat in plain words: record now, decrypt later

Two kinds of cryptography protect almost everything on the internet. Key exchange lets two machines agree on a secret over a channel anyone can watch, and that secret encrypts the conversation. Signatures let anyone check that a message came from whoever holds a particular key and was not changed on the way.

A large enough quantum computer, running Shor's algorithm, would break the mathematics behind the classical forms of both: RSA, Diffie-Hellman and elliptic curves such as X25519, P-256 and ed25519. That machine does not exist yet, and the two kinds of cryptography face it differently.

Key exchange is exposed before the machine exists. Someone can record encrypted traffic today, store it cheaply, and decrypt it in the year a quantum computer arrives. The protection on a recorded session is only as strong as the weakest key exchange that will ever be attacked, not the one attacked today. That is why the advisory puts TLS near the top of the list, and why the NSA has asked for quantum-resistant key exchange first for years.

Signatures are different. A signature cannot be forged into the past: once a verifier has accepted something, a later break does not change that moment. But records outlive the moment they were checked. A receipt, a credential or a signed manifest is evidence that someone will check next year, and on the day a classical signature scheme falls, anyone could produce a record that looks exactly like one signed today. Only records that already carry a post-quantum signature stay distinguishable from forgeries.

![Harvest now, decrypt later: traffic recorded today under classical key exchange can be read once a quantum computer exists, while a hybrid exchange stays protected because ML-KEM still holds.](/x-media/nsa-post-quantum-article/harvest-now.png)

The fix for key exchange is a hybrid. Both sides run X25519 and ML-KEM-768 at once and mix the two shared secrets, so an attacker has to break both. If ML-KEM ever had a flaw, the session would still be as safe as classical X25519. If X25519 falls to a quantum computer, ML-KEM still holds. The fix for signatures is the same idea: keep the classical signature every existing verifier already understands, and add a post-quantum signature over the same bytes.

## The rulebook: CNSA 2.0, the NIST standards and the dates

The advisory does not invent algorithms. It points to standards that have existed for more than two years.

NIST published the first three post-quantum standards on 13 August 2024: [FIPS 203](https://csrc.nist.gov/pubs/fips/203/final) for ML-KEM, the key encapsulation mechanism, [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) for ML-DSA, the lattice signature, and [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) for SLH-DSA, a signature built only on hash functions. The stateful hash signatures LMS and XMSS are in [SP 800-208](https://csrc.nist.gov/pubs/sp/800/208/final). The [NIST post-quantum project page](https://csrc.nist.gov/projects/post-quantum-cryptography) tracks what comes next, including HQC, selected in 2025 as a second key encapsulation design.

ML-KEM and ML-DSA began as CRYSTALS-Kyber and CRYSTALS-Dilithium. As [IBM's announcement of the standards](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards) puts it, they "were developed by IBM researchers in collaboration with several industry and academic partners".

CNSA 2.0 is the NSA's choice from that menu for national security systems, made binding by CNSS Policy 15 on 4 March 2025 (published on the [CNSS policies page](https://www.cnss.gov/CNSS/issuances/Policies.cfm)). The [CNSA 2.0 FAQ, version 2.2](https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF), carries the details and the timeline.

| Job | CNSA 2.0 | Interim (CNSA 1.0) | Standard |
| --- | --- | --- | --- |
| Symmetric encryption | AES-256 | AES-256 | FIPS 197 |
| Key establishment | ML-KEM-1024 | ECDH P-384, DH or RSA 3072+ | FIPS 203 |
| General signatures | ML-DSA-87 | ECDSA P-384, RSA 3072+ | FIPS 204 |
| Firmware and software signing | LMS, XMSS (ML-DSA allowed for software) | as above | SP 800-208 |
| Hashing | SHA-384, SHA-512 | SHA-384 | FIPS 180-4 |

The dates come from several documents that agree with one another:

| Date | What is due | Source |
| --- | --- | --- |
| 2027-01-01 | New national security system acquisitions use CNSA 2.0 | CNSA 2.0 FAQ v2.2 |
| 2030-01-02 | Federal systems support TLS 1.3 | EO 14306 with OMB M-26-15 |
| 2030-12-31 | Federal high-value systems use post-quantum key establishment; equipment that cannot run CNSA 2.0 phased out | EO 14412, CNSA 2.0 FAQ |
| 2031-01-01 | UK highest-priority migration actions complete | UK NCSC |
| 2031-12-31 | Post-quantum signatures in federal high-value systems; CNSA 2.0 mandated | EO 14412, CNSA 2.0 FAQ |
| 2035 | Quantum-vulnerable algorithms disallowed in NIST standards | NIST IR 8547, NSM-10 |

[Executive Order 14412](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/), "Securing the Nation Against Advanced Cryptographic Attacks", signed on 22 June 2026, sets the 2030 and 2031 deadlines for federal high-value assets, asks CISA to publish minimum elements of a cryptographic bill of materials within 270 days, and directs a procurement rule requiring covered contractors to use FIPS cryptography by the end of 2030. OMB memorandum M-26-15 followed two days later.

[NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), "Transition to Post-Quantum Cryptography Standards", was approved in final form on 21 October 2026. NIST will "deprecate and ultimately remove quantum-vulnerable algorithms from its standards by 2035, with high-risk systems transitioning much earlier." It names ML-KEM-768 as the recommended general-purpose parameter set, confirms that hybrid key establishment can be FIPS-validated when one component is approved, and accommodates dual signatures on the same terms. Those last two points matter for the design below: a hybrid handshake and a co-signature are both recognised constructions, not workarounds.

On the protocol side, [RFC 10024](https://datatracker.ietf.org/doc/rfc10024/) standardises hybrid key agreement for TLS 1.3. It defines three groups: X25519MLKEM768 (codepoint 0x11EC, the recommended one), SecP256r1MLKEM768 (0x11EB) and SecP384r1MLKEM1024 (0x11ED). The advisory explicitly allows these hybrids. For systems that must match CNSA 2.0 exactly, the individual drafts [draft-becker-cnsa2-tls-profile](https://datatracker.ietf.org/doc/draft-becker-cnsa2-tls-profile/), [draft-becker-cnsa2-ssh-profile](https://datatracker.ietf.org/doc/draft-becker-cnsa2-ssh-profile/) and [draft-guthrie-cnsa2-ipsec-profile](https://datatracker.ietf.org/doc/draft-guthrie-cnsa2-ipsec-profile/) profile TLS 1.3, SSH and IPsec. The CNSA 1.0 profile for TLS is [RFC 9151](https://datatracker.ietf.org/doc/rfc9151/), and [RFC 8996](https://datatracker.ietf.org/doc/rfc8996/) formally deprecated TLS 1.0 and 1.1.

Two earlier joint documents set up this moment. In 2023, CISA, the NSA and NIST published [Quantum-Readiness: Migration to Post-Quantum Cryptography](https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography), which asked organisations to build a roadmap and an inventory. In November 2026, Australia's ASD, CISA and the NSA published [Post-quantum questions to ask your vendors](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) (the [NSA's copy](https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF) is dated 4 November), a vendor-neutral list that this article also answers.

## How cryptographers read the advisory

The documents name no broken algorithm, so how people read them matters. Three readings are worth knowing.

Filippo Valsorda, a cryptographer and former lead of the Go security team, wrote [What to Make of the NSA Advisory](https://words.filippo.io/nsa-advisory/) the same day. He notes that the advisory's inventory list flags every elliptic curve except P-384 and P-521, and that the trigger is AI-disclosed discoveries with no mention of a quantum computer. His reading is that 256-bit curves "are likely broken or significantly weaker than we thought", while "ML-DSA and ML-KEM are doing fine and it's what we need to move to ASAP." His practical advice: X25519MLKEM768 for TLS and ML-DSA for private PKI. [VentureBeat](https://venturebeat.com/security/nsa-cites-ai-discoveries-in-encryption-warning-as-a-cryptographer-says-the-threat-may-not-require-quantum-computers) reported his reading, noted that the NSA has not confirmed it, and confirmed that the advisory sets no new deadline.

[Bitsight](https://www.bitsight.com/blog/what-the-nsa-post-quantum-pqc-advisory-means-for-security-teams) took the cautious view, calling the list of non-approved algorithms "a checklist for the inventory, not a claim that any of them are broken." Its practical advice is close to Valsorda's: an inventory in the style of a cryptographic bill of materials, TLS 1.3 with X25519MLKEM768, private PKI and code signing first, and roadmaps from vendors.

The third reading concerns lattices, the mathematics under ML-KEM and ML-DSA. On 30 November, Anthropic released four lattice cryptography papers found by an internal research model. The [Cryptography Incident Review Group's initial assessment](https://cirg.org/statements/1/) describes the lead result as "a quantum, quasi-polynomial-time algorithm for attacking certain module-lattice problems". Against ML-KEM and ML-DSA it "requires vastly more computation than the best previously known attacks", and there is no classical improvement against any mainstream lattice scheme. The group recommends continuing the post-quantum transition, choosing the highest security level, using hybrids and designing for crypto-agility. The results are formalised in Lean 4 in [a public repository](https://github.com/anthropics/formal-math/tree/main/lattices), and [Quantum Computing Report](https://quantumcomputingreport.com/anthropic-publishes-ai-discovered-quasi-polynomial-quantum-algorithm-for-structured-lattices/) and [The Record](https://therecord.media/anthropic-quantum-cryptographic-attack-not-a-threat) covered them. None of the government documents names Anthropic, and no link between these papers and the discoveries in the press release has been established.

The three readings disagree on how urgent the move is for 256-bit curves. They agree on what to do: hybrid ML-KEM for key exchange now, ML-DSA for signatures, the highest parameter set where there is a choice, and hybrids that keep a classical component. three.ws was built against the strictest of the three. Every attestation keeps its ed25519 signature and adds ML-DSA-87, the highest ML-DSA level. Every browser connection runs the hybrid. Under any of the three readings, a forger has to break ML-DSA-87 and a recorded session has to break ML-KEM.

## Six actions, applied to three.ws

Here is the whole advisory against the platform in one table, followed by a section on each action.

![The six actions of NSA advisory PP-26-4956, each with what three.ws has in place: a public inventory, hybrid post-quantum TLS, a pinned ML-DSA-87 root of trust, ML-DSA-87 code signing and co-signatures, pinned runtimes with a downgrade guard, and live detection.](/x-media/nsa-post-quantum-article/nsa-actions.png)

| # | The advisory asks | three.ws has in place | Check it |
| --- | --- | --- | --- |
| 1 | Inventory where cryptography is used | One public file lists every surface, algorithm and status | docs/security/crypto-inventory.md |
| 2 | TLS 1.3 with post-quantum key exchange | X25519MLKEM768 on TLS 1.3; TLS 1.0, 1.1 and CBC suites refused | the TLS checks below |
| 3 | Post-quantum roots of trust | ML-DSA-87 attestation keys pinned in git before use | data/pq-attest-keys.json |
| 4 | Re-sign software, replace PKI | ML-DSA-87 on the CLI installers; required co-signature on every platform attestation | the installer check below |
| 5 | Leave no non-PQC defaults | Node 24 with OpenSSL 3.5 everywhere; a commit guard refuses downgrades | npm run check:rules |
| 6 | Triage and detect | Exceptions need a written reason; TLS and DNS probed every sweep | npm run check:tls |

## Action 1: an inventory anyone can read

The advisory's first step is to find every place cryptography is used, record the algorithm and flag what falls outside CNSA 2.0. Most organisations keep that list internal. Ours is a public file in the repository, [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md), and it covers transport, data at rest, sessions and identity, software distribution, platform attestations and DNS, with the construction, the code path and the status for each surface.

Being public changes how the list works. A reader can check every row against the code it names. Each status comes from a measurement rather than from the configuration: when a row says the edge negotiates a group, that is because a probe connected and saw it. And because the list lives in git, every change has a date and an author.

The inventory also records what is already quantum-safe and why, because symmetric cryptography at 256 bits is not threatened the way public-key cryptography is. Grover's algorithm at most halves the effective strength of a symmetric key, which leaves AES-256 with a 128-bit margin. Provider API keys, tokens, webhook secrets and companion data are sealed with AES-256-GCM under keys derived with HKDF-SHA256. Session tokens are HMAC-SHA256. Passwords are bcrypt. Every one of those rows reads quantum-safe.

## Action 2: post-quantum key exchange on every connection

This is the action that protects recorded traffic, and it was the first one finished. Every connection to three.ws, www.three.ws and agent custom domains terminates on Google's global external load balancer, where Google Front End negotiates X25519MLKEM768 on TLS 1.3 with AES-256-GCM. A browser that supports the hybrid, which today includes current Chrome, Edge, Firefox and Safari, gets it without doing anything. You can ask the server yourself:

```bash
node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",ecdhCurve:"X25519MLKEM768"},()=>{console.log(s.getProtocol(),s.getEphemeralKeyInfo().name,s.getCipher().name);s.end()})'
# TLSv1.3 X25519MLKEM768 TLS_AES_256_GCM_SHA384
```

Without the `ecdhCurve` option, Node 24 offers its default list, and the server still picks the hybrid. On 5 December the edge stopped accepting TLS 1.0, TLS 1.1 and the older CBC cipher suites, following the advisory and RFC 8996. A Google Cloud SSL policy, `three-ws-tls`, sets TLS 1.2 as the minimum with only AEAD suites. The probe has to lower Node's own security level first, or Node refuses the old protocol before the server is ever asked:

```bash
for v in TLSv1 TLSv1.1; do node -e 'const v=process.argv[1];const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",minVersion:v,maxVersion:v,ciphers:"DEFAULT@SECLEVEL=0"},()=>{console.log(v,"accepted");s.end()});s.on("error",e=>console.log(v,"refused:",e.code))' $v; done
# TLSv1 refused: ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION
# TLSv1.1 refused: ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION
```

`ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION` is the server's alert, which is exactly what you want to see. Modern clients are unaffected.

Outbound traffic matters as much as inbound, because the platform's own calls to databases, storage, model providers and Solana RPC carry credentials and user content. The API runs on Node 24 with OpenSSL 3.5.9, which offers X25519MLKEM768 first on every `fetch`, with no code change. The inventory records it as verified against OpenAI, Anthropic and our own edge. OpenSSL 3.5 is the release that brought ML-KEM, ML-DSA and SLH-DSA into the library ([release notes](https://openssl-library.org/news/openssl-3.5-notes/)), and ML-KEM needs Node 22.20 or later, 24.5 or later, or 25. On 4 December the last four Node 20 containers moved to Node 24, so every Node container in the platform is pinned to a runtime that negotiates ML-KEM.

The hybrid also reaches the development environment, which carries the terminal, environment files and deploy credentials, and is the channel an attacker would most want to record. The browser editor sits behind Caddy 2.11.9 and negotiates X25519MLKEM768 on TLS 1.3. The development box's SSH server uses OpenSSH's default sntrup761x25519-sha512, a hybrid of Streamlined NTRU Prime and X25519.

On parameter sets: CNSA 2.0 names ML-KEM-1024 for national security systems, and NIST IR 8547 names ML-KEM-768 as the recommended general-purpose parameter set. RFC 10024 marks X25519MLKEM768 as the recommended group, and it is the hybrid every major browser ships. Google Front End serves exactly that.

## Actions 3 and 4: a post-quantum signature on everything the platform attests

The advisory's third and fourth actions ask for post-quantum roots of trust, and for software, certificates and signing to move onto them. On three.ws the records that matter most are attestations: statements the platform signs about the world, which other people check later.

There are several kinds. A run receipt says what a job did. A hire attestation records a completed hire. An inference receipt records a model call. A 3D provenance credential records where a 3D model came from. An agent manifest pins an agent's identity. All of them were signed with ed25519, a classical signature, and every one of them now also carries an ML-DSA-87 co-signature over the same bytes. The scheme is called `three.ws/pq-cosign/v1`, and the [full specification](https://three.ws/docs/post-quantum) is public.

![The pq-cosign construction: the ML-DSA-87 key signs a domain-separation header followed by the exact bytes ed25519 signed, so two signatures cover one statement and both must hold.](/x-media/nsa-post-quantum-article/cosign.png)

The construction is short:

```text
message' = UTF-8("three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n") || message
sig      = ML-DSA-87.Sign(sk, message')     FIPS 204, pure mode, empty context
pq       = { "v": 1, "alg": "ML-DSA-87", "kid": "mldsa87:<first 32 hex of sha256(publicKey)>", "sig": "<base64url, 4627 bytes>" }
```

`message` is the exact byte string the ed25519 signature covers, so the two signatures attest to one statement and neither can be paired with a different one. `purpose` names the attestation type, so a co-signature over a run receipt can never be replayed as a manifest co-signature. `issuer` is the ed25519 public key the attestation names as its signer, so a co-signature cannot be moved onto a record that claims another signer. FIPS 204 allows a pre-hashed variant, HashML-DSA. The CNSA 2.0 FAQ does not allow it, and three.ws uses pure ML-DSA.

| Attestation | purpose | What the ed25519 signature covers |
| --- | --- | --- |
| Run receipt | run-receipt | "three-run-receipt/v1\n" + canonical receipt JSON |
| Hire attestation | hire-attestation | the payload with keys sorted recursively |
| Inference receipt | inference-receipt | "three-inference-receipt/v1\n" + canonical receipt |
| 3D provenance credential | provenance-3d | the canonical credential JSON |
| Agent manifest | agent-manifest | "threews.agent.manifest.v1:" + digest |
| Vanity grind receipt | vanity-receipt | the canonical signed core |

Requiring the co-signature is what makes it count. Someone who could forge ed25519 would simply leave the post-quantum signature off, so a co-signature that is merely accepted when present protects nothing against that attacker. Since 9 December the platform's verifiers require it for every attestation the platform holds. The live key document says so:

```bash
curl -s https://three.ws/.well-known/three-ws-pq-keys | jq -c '{scheme, required, keys: [.keys[] | {kid, status}]}'
# {"scheme":"three.ws/pq-cosign/v1","required":true,"keys":[{"kid":"mldsa87:bc2f71734de2e61d0097889b2091ba5e","status":"retired"},{"kid":"mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea","status":"active"}]}
```

Requirement only works if nothing older is left behind, so the stored records were co-signed in place first. On 8 December the backfill co-signed 11,997 stored records: 5,079 run receipts, 8 agent manifests and 6,910 3D provenance credentials. On 9 December a second run co-signed 4,090 more provenance records, and the check now reports 0 outstanding on every surface, with 20,734 provenance records co-signed. The backfill vouches only for what it can prove: each record's ed25519 signature must verify under the pinned platform key before it is co-signed, each co-signed record is re-verified with a co-signature required before it is written, and each write only happens if the record still has no co-signature. A 3D provenance credential keeps a byte-identical hash, so any on-chain anchor that commits to it still matches.

Verification returns one of seven outcomes, in a fixed order: `pq_absent` when there is no co-signature and none is required, `pq_required` when there is none and one is required, `pq_unsupported` for an unknown version or algorithm, `pq_key_unknown` for a key id that is not pinned, `pq_malformed` for a signature that is not 4,627 bytes, `pq_signature_invalid` when the check fails, and `ok`. A co-signature that is present but broken always fails, whether or not one is required.

The root of trust is a list of public keys in git. A key is added to [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json) and committed before the server is allowed to sign with it, so pinning from the repository means you never trust what the server says at verify time. The list holds two keys. The first, `mldsa87:bc2f71734de2e61d0097889b2091ba5e`, never signed anything and is retired. The second, `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea`, has signed every attestation since 8 December. A key id is the hash of its own public key, and a list entry whose id does not match is dropped, so a tampered list cannot alias one key under another name. Retired keys stay listed forever, and everything they signed keeps verifying. The private half is a 32-byte FIPS 204 seed held in one place, Secret Manager, generated in memory and never printed or written to disk.

## What post-quantum costs, in bytes and milliseconds

Post-quantum cryptography is bigger. An ML-DSA-87 public key is 2,592 bytes against 32 for ed25519, and a signature is 4,627 bytes against 64. In the TLS handshake, the client's hybrid key share is 1,216 bytes and the server's is 1,120, against 32 each for plain X25519.

![Classical and post-quantum sizes side by side: ed25519 keys and signatures against ML-DSA-87, and X25519 key shares against the X25519MLKEM768 hybrid.](/x-media/nsa-post-quantum-article/sizes.png)

| Object | Classical | Post-quantum | Ratio |
| --- | --- | --- | --- |
| Signature public key | ed25519: 32 B | ML-DSA-87: 2,592 B | 81x |
| Signature | ed25519: 64 B | ML-DSA-87: 4,627 B | 72x |
| TLS client key share | X25519: 32 B | X25519MLKEM768: 1,216 B | 38x |
| TLS server key share | X25519: 32 B | X25519MLKEM768: 1,120 B | 35x |

For the things three.ws signs, that is a few kilobytes per record. Receipts, credentials and manifests are already hundreds of bytes of JSON, and the attestation does not carry the public key, only its 40-character id. Speed is not a concern either: signing takes about 2 ms through native ML-DSA in Node's OpenSSL 3.5, and verification uses the same pure JavaScript path in the browser and on the server, so both agree byte for byte.

## Verify a co-signature yourself in about thirty lines

The point of a public specification is that you do not need our code to check our claims. This verifier uses only [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) and noble-hashes, audited pure JavaScript libraries that run in Node and the browser. Pass it the `message` your ed25519 check already verified:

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

Load `keysDoc` from the committed list in git rather than from the server, and verify ed25519 first under the issuer you trust: the co-signature binds the issuer, but it does not tell you whether that issuer is one you should believe. The verifiers that ship with the platform take the committed list as their pin as well.

## Signed software: the installers carry ML-DSA-87

The advisory asks for software to be re-signed with post-quantum algorithms, and the CNSA 2.0 FAQ approves ML-DSA for software signing. Since 3 December every installer script under three.ws/cli ships with two independent detached signatures: the existing ed25519 one, and an ML-DSA-87 signature. An install can be checked with either, and stays verifiable after ed25519 is broken. This is the fourth check from the opening, as you can run it:

```bash
curl -fsSLO https://three.ws/cli/install.sh
curl -fsSLO https://three.ws/cli/install.sh.sig.mldsa87
curl -fsSLO https://three.ws/cli/signing-key-mldsa87.pem
node -e "const c=require('crypto'),f=require('fs');console.log(c.verify(null,f.readFileSync('install.sh'),c.createPublicKey(f.readFileSync('signing-key-mldsa87.pem')),f.readFileSync('install.sh.sig.mldsa87')))"
# true
openssl pkeyutl -verify -pubin -inkey signing-key-mldsa87.pem -rawin -in install.sh -sigfile install.sh.sig.mldsa87
```

Node 24.7 or later checks it natively, as does the OpenSSL 3.5 command line. The ML-DSA-87 key's fingerprint is `f7ec5ff15804652e4f75dbeb59a3e3e08a90ff317cae44a6ccc13faa76c79434`, and the same key is committed in the repository at public/cli/signing-key-mldsa87.pem, so you can compare two independent sources before trusting it. The ed25519 key's fingerprint is `662f5682e54fec906904b39937f8858a6c269b671fc335bff4b91c6a66a3f27d`. A script is trustworthy when both signatures verify against keys whose fingerprints match the documentation and the repository. The release check refuses to ship scripts unless both signatures are present.

![Real terminal output from 9 December: the TLS handshake on X25519MLKEM768, TLS 1.0 and 1.1 refused, the key document reporting required true, and the installer's ML-DSA-87 and ed25519 signatures both verifying.](/x-media/nsa-post-quantum-article/terminal.png)

## Action 5: no quiet downgrades

"Do not leave non-PQC defaults in place" is the line in the advisory that is easiest to agree with and hardest to keep. A base image changes, a dependency pins an old runtime, a well-meaning edit sets a TLS curve list, and a protection that was on quietly turns off. Nobody notices, because a classical handshake still works.

three.ws treats that as a build failure. Since 5 December the commit guard that runs on every change, `npm run check:rules`, refuses a diff that weakens post-quantum protection: a TLS setting that restricts key exchange to classical groups, a container or version pin moved to a runtime that cannot negotiate ML-KEM, a symmetric cipher below 256 bits, or classical key establishment written into code. The patterns come from the platform's post-quantum source scanner, `npm run pq:scan`. A deliberate exception has to carry a `pq-allow: <reason>` comment on the line and an entry in the public inventory, so every exception is visible in review and in the record.

The defaults are right in the first place too. The API's base image is `node:24-slim`, the side services use Node 24, and the Playwright images used for browser work bundle Node 24 with OpenSSL 3.5. A container moved back to an older runtime is refused at commit time, before it can reach a deploy.

## Keys at rest behind a hardware security module

Data at rest is mostly a symmetric problem, and symmetric cryptography at 256 bits is already quantum-safe. The work here is about where keys live, and it follows the advisory's emphasis on strong roots of trust.

Since 2 December the custodial agent keys the platform holds can be sealed by a hardware security module. Each secret gets its own AES-256-GCM data key, and that data key is wrapped by a Cloud KMS key at HSM protection level. Only Cloud KMS can unwrap it. A leaked database backup, a leaked environment file or both together open nothing. Every unwrap is an access-checked call in the audit log, access can be revoked in one step, and the key rotates every 90 days.

On 9 December the existing values moved over. The re-seal sealed 2,178 values under the hardware key with 0 failures, checking that each key still derives its stored address before writing it, and keeping a sealed backup of every old value. The details, including the outage behaviour, are in the operations runbook in the repository.

## Action 6: detection that runs on every production sweep

The last action asks for triage and live detection: know which systems still use weak cryptography, and watch for it in real traffic. On three.ws, detection measures the live service, not its configuration.

`npm run check:tls` connects to three.ws and www.three.ws and fails if the edge accepts TLS 1.0 or 1.1, offers a CBC-only TLS 1.2 suite, or lands a TLS 1.3 handshake on anything other than X25519MLKEM768. `npm run check:dns` measures the DNS posture, including DNSSEC. Both have run on every production sweep since 3 December, so a regression at the edge shows up as a failed check with the host and the reason, not as a surprise months later. On the code side, `npm run pq:scan` reads the source and flags classical key establishment, TLS settings that block ML-KEM, and symmetric cryptography below 256 bits. Triage lives in the inventory, where every surface carries its status and the reason for it.

## Ten days, dated

All of this happened in public, with an entry in the changelog for each step.

![A dated timeline from 30 November to 9 December: the lattice research and CIRG assessment, the NSA advisory and joint statements, then each step three.ws shipped, ending with the co-signature required and keys re-sealed under the HSM.](/x-media/nsa-post-quantum-article/timeline.png)

- 30 November: Anthropic's lattice papers and the CIRG assessment are published.
- 2 December: the NSA advisory, the joint statement from ONCD, the NSA and CISA, and the UK NCSC guidance. The same day, three.ws ships hardware security module sealing for custodial agent keys.
- 3 December: ML-DSA-87 signatures on the CLI installers; the co-signature scheme lands in code with its public specification; the TLS and DNS checks join every production sweep; the cryptography inventory is published.
- 4 December: vanity grind receipts and proof-of-grind certificates gain the co-signature; the last Node 20 containers move to Node 24.
- 5 December: TLS 1.0, TLS 1.1 and CBC suites refused at the edge; the commit-time downgrade guard goes live.
- 8 December: the signing key goes live and every new attestation is co-signed; 11,997 stored records are co-signed in place.
- 9 December: the co-signature becomes required; 4,090 more provenance records are co-signed with 0 outstanding; 2,178 values are re-sealed under the hardware key with 0 failures.

## Every source, in one place

Government and standards bodies:

1. NSA press release, "NSA Advises Immediate Transition to Post-Quantum Cryptography to Protect National Security Systems": [nsa.gov](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/)
2. NSA Cybersecurity Advisory PP-26-4956, "Immediate Actions to Push Toward Post-Quantum": [media.defense.gov](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF)
3. ONCD, NSA and CISA, "Joint Statement on Recent Advances in Cryptographic and Cybersecurity Capabilities": [cisa.gov](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities)
4. NSA Post-Quantum Cybersecurity Resources hub: [nsa.gov](https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/)
5. NSA, "The Commercial National Security Algorithm Suite 2.0 and Quantum Computing FAQ", v2.2: [media.defense.gov](https://media.defense.gov/2022/Sep/07/2003071836/-1/-1/0/CSI_CNSA_2.0__FAQ_v2.2.PDF)
6. CNSS Policy 15, "Use of Public Standards for Secure Information Sharing" (4 March 2025): [cnss.gov](https://www.cnss.gov/CNSS/issuances/Policies.cfm)
7. Executive Order 14412, "Securing the Nation Against Advanced Cryptographic Attacks": [whitehouse.gov](https://www.whitehouse.gov/presidential-actions/2026/06/securing-the-nation-against-advanced-cryptographic-attacks/)
8. NIST IR 8547, "Transition to Post-Quantum Cryptography Standards": [csrc.nist.gov](https://csrc.nist.gov/pubs/ir/8547/final)
9. FIPS 203, ML-KEM: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/203/final)
10. FIPS 204, ML-DSA: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/204/final)
11. FIPS 205, SLH-DSA: [csrc.nist.gov](https://csrc.nist.gov/pubs/fips/205/final)
12. NIST SP 800-208, LMS and XMSS: [csrc.nist.gov](https://csrc.nist.gov/pubs/sp/800/208/final)
13. NIST Post-Quantum Cryptography project: [csrc.nist.gov](https://csrc.nist.gov/projects/post-quantum-cryptography)
14. CISA, NSA and NIST, "Quantum-Readiness: Migration to Post-Quantum Cryptography": [cisa.gov](https://www.cisa.gov/resources-tools/resources/quantum-readiness-migration-post-quantum-cryptography)
15. ASD, CISA and NSA, "Post-quantum questions to ask your vendors": [cyber.gov.au](https://www.cyber.gov.au/business-government/secure-design/quantum/post-quantum-questions-to-ask-your-vendors) and the [NSA's copy](https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF)
16. UK NCSC, "NCSC advises urgent action on migration to post-quantum cryptography": [ncsc.gov.uk](https://www.ncsc.gov.uk/news/ncsc-advises-urgent-action-on-migration-to-post-quantum-cryptography)

Protocols:

17. RFC 10024, hybrid key agreement for TLS 1.3: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc10024/)
18. draft-becker-cnsa2-tls-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-becker-cnsa2-tls-profile/)
19. draft-becker-cnsa2-ssh-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-becker-cnsa2-ssh-profile/)
20. draft-guthrie-cnsa2-ipsec-profile: [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-guthrie-cnsa2-ipsec-profile/)
21. RFC 9151, the CNSA 1.0 profile for TLS: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9151/)
22. RFC 8996, deprecating TLS 1.0 and 1.1: [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc8996/)

Analysis, research and industry:

23. Filippo Valsorda, "What to Make of the NSA Advisory": [words.filippo.io](https://words.filippo.io/nsa-advisory/)
24. VentureBeat on the advisory and Valsorda's reading: [venturebeat.com](https://venturebeat.com/security/nsa-cites-ai-discoveries-in-encryption-warning-as-a-cryptographer-says-the-threat-may-not-require-quantum-computers)
25. Bitsight, "What the NSA post-quantum advisory means for security teams": [bitsight.com](https://www.bitsight.com/blog/what-the-nsa-post-quantum-pqc-advisory-means-for-security-teams)
26. Cryptography Incident Review Group, initial assessment of the lattice findings: [cirg.org](https://cirg.org/statements/1/)
27. Lean 4 formalisation of the lattice results: [github.com/anthropics/formal-math](https://github.com/anthropics/formal-math/tree/main/lattices)
28. Quantum Computing Report on the lattice papers: [quantumcomputingreport.com](https://quantumcomputingreport.com/anthropic-publishes-ai-discovered-quasi-polynomial-quantum-algorithm-for-structured-lattices/)
29. The Record on the lattice papers: [therecord.media](https://therecord.media/anthropic-quantum-cryptographic-attack-not-a-threat)
30. Joint industry statement backing the US guidance: [anthropic.com](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography)
31. IBM, "IBM-Developed Algorithms Announced as NIST's First Published Post-Quantum Cryptography Standards": [newsroom.ibm.com](https://newsroom.ibm.com/2024-08-13-ibm-developed-algorithms-announced-as-worlds-first-post-quantum-cryptography-standards)
32. OpenSSL 3.5 release notes: [openssl-library.org](https://openssl-library.org/news/openssl-3.5-notes/)
33. noble-post-quantum: [github.com/paulmillr/noble-post-quantum](https://github.com/paulmillr/noble-post-quantum)

three.ws primary sources:

34. The co-signature specification: [three.ws/docs/post-quantum](https://three.ws/docs/post-quantum)
35. The live key document: [three.ws/.well-known/three-ws-pq-keys](https://three.ws/.well-known/three-ws-pq-keys)
36. The pinned key list: [data/pq-attest-keys.json](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json)
37. The cryptography inventory: [docs/security/crypto-inventory.md](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md)
38. The co-signature code: [src/shared/pq-cosign.js](https://github.com/nirholas/three.ws/blob/main/src/shared/pq-cosign.js)
39. Installer verification: [three.ws/docs/cli](https://three.ws/docs/cli)
40. The changelog: [three.ws/changelog](https://three.ws/changelog)

## The partners behind three.ws

three.ws builds alongside a group of cloud, AI, hardware, infrastructure and media programmes. Each is an independent company, and each designation below describes three.ws's membership or listing as it stands. None of them reviewed or endorsed this article. The full map is at [three.ws/partners](https://three.ws/partners).

**Google Cloud.** three.ws is a member of Google Cloud for Web3 Startups. Much of what this article measures is Google Cloud engineering: the global external load balancer and Google Front End negotiate X25519MLKEM768 for every visitor, the SSL policy that refuses TLS 1.0 and 1.1 is a Google Cloud policy, the ML-DSA-87 signing seed lives in Secret Manager, and the hardware key that seals custodial agent keys is a Cloud KMS key at HSM protection level.

**OpenAI.** three.ws is an OpenAI Select Partner in the OpenAI Partner Network. The free 3D Studio connector gives ChatGPT keyless 3D tools, and the platform's own calls to OpenAI's API negotiate the X25519MLKEM768 hybrid from Node 24, as the inventory records.

**IBM.** three.ws is an IBM Business Partner. As IBM's own announcement of the standards states, ML-KEM and ML-DSA, the two algorithms at the centre of this article, were developed by IBM researchers in collaboration with industry and academic partners. three.ws also publishes independent developer tools built on IBM's publicly available Granite models.

**Microsoft.** three.ws is live on Microsoft Marketplace, with a publisher profile where enterprise teams can find the platform. Microsoft open source runs in the stack under its own licences, including TRELLIS.2 from Microsoft Research among the open models that generate 3D assets, and the provenance credentials that record where a 3D model came from carry the ML-DSA-87 co-signature.

**Amazon Web Services.** three.ws is an AWS Partner, on the Software Path, and its AWS Marketplace integration is built and deployed as the platform's AWS leg, linking an AWS account to a three.ws account.

**Alibaba Cloud.** three.ws is listed on the Alibaba Cloud International Marketplace, and Qwen models are lanes in the platform's model router.

**NVIDIA.** three.ws is an NVIDIA Inception member. The open 3D model workers that generate and rig models run as Cloud Run GPU services on NVIDIA L4 hardware, and their outputs carry the ML-DSA-87 co-signed provenance credentials described above.

**xAI.** three.ws is in xAI's Grok for Startups program. Grok is one of the model lanes an agent can think on, and the three.ws Grok connector gives Grok a 3D studio that turns text or an image into a textured, rigged model.

**Quicknode.** three.ws is a member of the Quicknode Startup Program with approved infrastructure credits. Quicknode is one premium lane in the platform's Solana RPC failover chain, and like every outbound call from the API, a request to it offers X25519MLKEM768 first.

**HackerNoon.** three.ws has partnered with HackerNoon, an independent technology publication, as a home for its technical write-ups. Pieces like this one are reviewed there and published with canonical links back to three.ws.

## Try it

Everything above can be checked from your own machine. The co-signature specification, with the construction, the verification rules and the verifier, is at [three.ws/docs/post-quantum](https://three.ws/docs/post-quantum). The live key document, with the `required` flag and both keys, is at [three.ws/.well-known/three-ws-pq-keys](https://three.ws/.well-known/three-ws-pq-keys), and the pinned copy is in the [public repository](https://github.com/nirholas/three.ws/blob/main/data/pq-attest-keys.json). The installer verification steps, with both fingerprints, are on [three.ws/docs/cli](https://three.ws/docs/cli). The full cryptography inventory is [in the repository](https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md), and every dated step is in the [changelog](https://three.ws/changelog).

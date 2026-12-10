# X posts: the IBM Community post-quantum write-up

**What they promote:** [ibm-community-post-quantum-post.md](../ibm-community-post-quantum-post.md), posted by the owner to the Three.ws User Group on IBM Community on 2026-12-10.

**Link:** `https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production` (live, checked 2026-12-10).

**Posted:** 2026-12-10 to @trythreews, as the thread below: https://x.com/trythreews/status/2130917600351945118. An earlier, deadline-led version went out the same day and was deleted within the hour so the repost could lead with the IBM article itself.

**Media:**

- Post 1: [media/ibm-community-post-screenshot.png](media/ibm-community-post-screenshot.png), a 1000x1500 screenshot of the live IBM Community post (title, the IBM x three.ws header and the opening paragraph), cropped above the site's floating buttons.
- Post 3: [media/ibm-three-waves.png](media/ibm-three-waves.png) (2160x2700, 4:5), IBM's waves next to what three.ws runs today, plus the IBM work the guide gathers. Source: [media/ibm-three-waves.html](media/ibm-three-waves.html). Re-render with `node scripts/render-x-card.mjs docs/x-posts/media/ibm-three-waves.html`.
- Spare: [media/post-quantum-deadlines.png](media/post-quantum-deadlines.png) (source [media/post-quantum-deadlines.html](media/post-quantum-deadlines.html)), the deadlines card from the first version, kept for a standalone deadlines post.

Character counts treat every link as 23 characters, as X does. Every claim was checked on 2026-12-10 (see "Claims checked").

## The thread, as posted

The link sits alone in post 2, so X shows only the article's share card there.

**Post 1 (screenshot attached)**

> IBM laid out a three-wave plan for moving to post-quantum cryptography: data in transit from 2027, data at rest through 2028, trust and identity by 2029.
>
> Our field guide on the IBM Community maps a live platform onto each wave, with a command to check every claim.

**Post 2: the link, alone**

> https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production

**Post 3: step 0 (waves card attached)**

> IBM's plan, wave by wave, next to what we run today.
>
> IBM's playbook starts with visibility, and so did we: a public inventory of every place the platform uses cryptography, each row with its algorithm, its code path and a measured status.

**Post 4: wave 1**

> Wave 1, data in transit: IBM starts with post-quantum key exchange in TLS, IPsec and SSH.
>
> Our edge negotiates hybrid X25519MLKEM768 on TLS 1.3, so a current browser gets it without doing anything, and TLS 1.0 and 1.1 are refused. The guide has a one-line probe to check.

**Post 5: wave 2**

> Wave 2, data at rest: strong symmetric encryption and key protection. A 256-bit key still holds, so the work is protecting keys.
>
> IBM's advice is to audit one high-value environment first. Ours: 2,178 agent keys resealed under a Cloud KMS HSM key, 0 failures.

**Post 6: wave 3**

> Wave 3, trust and identity, is IBM's last, for 2028 and 2029. We did it first: recorded traffic is a harvest risk, but a classical signature fails the day it can be forged.
>
> Every record the platform signs now requires an ML-DSA-87 co-signature.

**Post 7: IBM's work in the guide**

> The guide also gathers IBM's public quantum-safe work in one place: the Quantum Safe suite, the CBOM tools IBM donated to the Linux Foundation (we ran CBOMkit-theia on our own keys), its crypto-agility guidance and the IBM Quantum roadmap to Starling in 2029.

**Post 8: what is still classical**

> What is still classical, listed plainly: GPU worker images on OpenSSL 3.0, a TLS 1.2 fallback, ML-KEM-768 rather than 1024, and an RSA certificate, like every public web certificate today.
>
> Each one is a row in our public inventory with its exit condition.

## Spare posts from the first version

Not in the posted thread. Usable as standalone posts on later days.

**The deadlines (attach the deadlines card)**

> Every 2026 post-quantum deadline side by side, each from the publisher's own page.
>
> Read from the top: Chrome, Anthropic, OpenAI, Cloudflare, IBM, Google and Microsoft all plan to finish before the government dates. NIST says its own dates are moving earlier.

**The date that can take a site offline**

> From 15 March 2027, Chrome plans to block certificate chains that include a CA with a P-256 key. Check yours:
>
> openssl s_client -connect HOST:443 -servername HOST </dev/null 2>/dev/null | grep -E "s:|PKEY"
>
> id-ecPublicKey, 256 on any line after the first means act now.

**How we grade ourselves**

> We grade ourselves by Canada's strict test: migrated means classical is switched off. Our signed records pass, because the platform rejects any record whose only valid signature is classical.
>
> Next: retire the TLS 1.2 fallback and move GPU worker images off OpenSSL 3.0.

## Optional: quote IBM instead of a plain head

Quote [IBM's post backing the NSA directive](https://x.com/IBM/status/2130707938721300873) ("The work to replace vulnerable cryptography must start now."), card attached, then use posts 3 to 8 under it.

> Agreed. Here is one migration done in the open, wave by wave against IBM's plan, with a command to check every claim and the list of what is still classical.
>
> https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production

An alternative quote target is [IBM Research's playbook post](https://x.com/IBMResearch/status/2130350097410273420) ("Effective PQC migration starts with visibility and vendor accountability."), which advertised the 9 December webcast, so it reads as older:

> We started exactly there: a public inventory of every place we use cryptography, then one high-value key store moved behind a hardware security module. The full migration, against IBM's three waves:
>
> https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production

## Follow-ups for later days (standalone, no card)

Space these out from the thread and from each other. Each stands alone.

**Follow-up 1: Apple's check**

> Since iOS 26 and macOS Tahoe 26, Apple devices ask TLS servers for hybrid post-quantum key exchange by default. Apple's test, from a Mac:
>
> nscurl --tls-diagnostics https://HOST
>
> A firewall that drops the larger handshake is already failing those users.

**Follow-up 2: signatures first**

> Google moved signatures to the front of its post-quantum plan. Recorded traffic is at risk now, but a signature must be replaced before a quantum computer exists, or forgeries follow.
>
> So did we. Every record the platform signs now requires ML-DSA-87: three.ws/docs/post-quantum

## Claims checked (2026-12-10)

| Claim | Check | Result |
|---|---|---|
| Hybrid ML-KEM TLS at the edge | `npm run check:tls`, and the Node probe in the IBM post | Passed; `TLSv1.3 X25519MLKEM768 TLS_AES_256_GCM_SHA384` |
| ML-DSA-87 required on every record the platform signs | `curl -s https://three.ws/.well-known/three-ws-pq-keys` | `"required": true`; the only exceptions are buyer-held vanity receipts and certificates, which the platform does not hold |
| Keys sealed in a hardware security module | [docs/ops/wallet-kms.md](../ops/wallet-kms.md) | 2,178 existing agent keys resealed on 2026-12-09, 0 failed; new writes are still opt-in, so the copy says "keys sealed", not "all keys" |
| Deadlines card and spare deadlines post | Primary pages linked in the IBM post's "The rest of the field" section | Each opened on 2026-12-10; quotes and dates match |
| Chrome P-256 CA rule, 15 March 2027 | [CCADB announcement](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o) | Chrome 164, CA certificates only, "an interim step" |
| Spare P-256 post command | Run against three.ws with OpenSSL 3.0.13 | Prints `rsaEncryption, 2048` (leaf), `rsaEncryption, 2048` (WR3), `rsaEncryption, 4096` (GTS Root R1); OpenSSL 3.0 and later print the `a:PKEY` lines |
| Post 6 and spare grading post, signed records pass Canada's test | Verifier reason `pq_required` in [post-quantum.md](../post-quantum.md) | A platform-held record without a valid co-signature is rejected |
| Posts 1 and 4 to 6, IBM's wave scopes and dates | [IBM newsroom, CISO post](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients), quoted in the IBM post's "IBM Quantum Safe" section | Wave 1 "in 2027" for TLS, IPsec, SSH; wave 2 "through 2028" for symmetric encryption and key protection; wave 3 "2028-2029" for authentication, PKI and signatures |
| Post 5, 2,178 keys resealed under an HSM key, 0 failures | [docs/ops/wallet-kms.md](../ops/wallet-kms.md) and "Wave 2" in the IBM post | Resealed 2026-12-09, Cloud KMS HSM protection level |
| Post 5, "audit one high-value environment" | [IBM Research on X](https://x.com/IBMResearch/status/2130350097410273420) | Quoted verbatim in the IBM post's opening |
| Post 7, IBM's work | "IBM's quantum-safe and quantum work" in the IBM post | Suite launched 27 October 2026; CBOM toolset donated to the Linux Foundation PQCA; CBOMkit-theia run in "Step 2"; Starling planned for 2029 |
| Post 8, still classical | "What is still classical" in the IBM post and [crypto-inventory.md](../security/crypto-inventory.md) | GPU images on OpenSSL 3.0, TLS 1.2 kept, ML-KEM-768 at the edge, RSA-2048 leaf, all listed |
| Spare grading post, what is next | [crypto-inventory.md](../security/crypto-inventory.md) gap rows | TLS 1.2 fallback and OpenSSL 3.0 GPU images are both listed |
| Follow-up 1, Apple default | [Apple support 122756](https://support.apple.com/en-us/122756) | "TLS-protected connections will automatically advertise support for hybrid, quantum-secure key exchange in TLS 1.3" |
| Follow-up 2, Google's order | [Google, 25 March 2026](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/) | Threat model adjusted to prioritise authentication; store-now-decrypt-later is a threat today |

## Rules for these posts

- The IBM affiliation is "IBM Business Partner", nothing more. No post says or implies IBM reviewed or endorsed the write-up.
- No payments, wallets or tokens in this set; the IBM write-up excludes them and the posts follow it.
- Tag company accounts only, and only in the quote option. The plain thread tags nobody.
- `three.ws` appears only inside the one link a post carries.
- If NIST publishes its revised timeline before these go out, update the spare deadlines post and the deadlines card's lede.

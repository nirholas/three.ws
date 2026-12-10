# X posts: the IBM Community post-quantum write-up

**What they promote:** [ibm-community-post-quantum-post.md](../ibm-community-post-quantum-post.md), posted by the owner to the Three.ws User Group on IBM Community on 2026-12-10.

**Link used below:** `https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production`. That is the URL the blog form builds from the permalink `post-quantum-cryptography-in-production` on 10 December. If the live URL differs, swap it in before posting.

**Media:** [media/post-quantum-deadlines.png](media/post-quantum-deadlines.png) (2160x2700, 4:5, shows uncropped in the feed). Source: [media/post-quantum-deadlines.html](media/post-quantum-deadlines.html). Re-render after an edit with `node scripts/render-x-card.mjs docs/x-posts/media/post-quantum-deadlines.html`.

**Alt text for the card:** Post-quantum deadlines side by side. Companies: Chrome plans to block P-256 CA chains from 15 March 2027, Anthropic and OpenAI finish in the first half of 2027, Cloudflare by end of 2027, IBM in waves from 2027 to 2029, Google and Microsoft by 2029. Governments: NSA CNSA 2.0 for new purchases from 1 January 2027, US federal and EU high-risk systems by end of 2030, signatures and highest-priority systems by 2031, classical public-key cryptography retired by 2035. three.ws today: hybrid ML-KEM TLS, a required ML-DSA-87 signature on platform attestations, keys sealed in a hardware security module.

Character counts treat every link as 23 characters, as X does. Every claim was checked on 2026-12-10 (see "Claims checked").

## The thread (post after the IBM blog is live)

**Head (card attached)**

> Our post-quantum field guide is up on the IBM Community: every 2026 government and big-tech deadline, IBM's three waves, the open tooling, and one live platform's migration with a command to check each claim. 98 sources linked.
>
> https://community.ibm.com/community/user/blogs/10058/2026/12/10/post-quantum-cryptography-in-production

**Reply 1: the deadlines**

> Every 2026 post-quantum deadline side by side, each from the publisher's own page.
>
> Read from the top: Chrome, Anthropic, OpenAI, Cloudflare, IBM, Google and Microsoft all plan to finish before the government dates. NIST says its own dates are moving earlier.

**Reply 2: the date that can take a site offline**

> From 15 March 2027, Chrome plans to block certificate chains that include a CA with a P-256 key. Check yours:
>
> openssl s_client -connect HOST:443 -servername HOST </dev/null 2>/dev/null | grep -E "s:|PKEY"
>
> id-ecPublicKey, 256 on any line after the first means act now.

**Reply 3: how we grade ourselves**

> We grade ourselves by Canada's strict test: migrated means classical is switched off. Our signed records pass, because the platform rejects any record whose only valid signature is classical.
>
> Next: retire the TLS 1.2 fallback and move GPU worker images off OpenSSL 3.0.

**Reply 4: the open spec**

> The co-signature scheme, a verifier of about twenty lines and the pinned key list are all public: three.ws/docs/post-quantum

**Reply 5: what is still classical**

> What is still classical, listed plainly: GPU worker images on OpenSSL 3.0, a TLS 1.2 fallback, ML-KEM-768 rather than 1024, and an RSA certificate, like every public web certificate today.
>
> Each one is a row in our public inventory with its exit condition.

## Optional: quote IBM instead of a plain head

Quote [IBM's post backing the NSA directive](https://x.com/IBM/status/2130707938721300873) ("The work to replace vulnerable cryptography must start now."), card attached, then use replies 1 to 5 under it.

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
| Deadlines in the card and reply 1 | Primary pages linked in the IBM post's "The rest of the field" section | Each opened on 2026-12-10; quotes and dates match |
| Chrome P-256 CA rule, 15 March 2027 | [CCADB announcement](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o) | Chrome 164, CA certificates only, "an interim step" |
| Reply 2 command | Run against three.ws with OpenSSL 3.0.13 | Prints `rsaEncryption, 2048` (leaf), `rsaEncryption, 2048` (WR3), `rsaEncryption, 4096` (GTS Root R1); OpenSSL 3.0 and later print the `a:PKEY` lines |
| Reply 3, signed records pass Canada's test | Verifier reason `pq_required` in [post-quantum.md](../post-quantum.md) | A platform-held record without a valid co-signature is rejected |
| Reply 5, still classical | "What is still classical" in the IBM post and [crypto-inventory.md](../security/crypto-inventory.md) | GPU images on OpenSSL 3.0, TLS 1.2 kept, ML-KEM-768 at the edge, RSA-2048 leaf, all listed |
| Reply 3, what is next | [crypto-inventory.md](../security/crypto-inventory.md) gap rows | TLS 1.2 fallback and OpenSSL 3.0 GPU images are both listed |
| Follow-up 1, Apple default | [Apple support 122756](https://support.apple.com/en-us/122756) | "TLS-protected connections will automatically advertise support for hybrid, quantum-secure key exchange in TLS 1.3" |
| Follow-up 2, Google's order | [Google, 25 March 2026](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/) | Threat model adjusted to prioritise authentication; store-now-decrypt-later is a threat today |

## Rules for these posts

- The IBM affiliation is "IBM Business Partner", nothing more. No post says or implies IBM reviewed or endorsed the write-up.
- No payments, wallets or tokens in this set; the IBM write-up excludes them and the posts follow it.
- Tag company accounts only, and only in the quote option. The plain thread tags nobody.
- `three.ws` appears only inside the one link a post carries.
- If NIST publishes its revised timeline before these go out, update reply 1 and the card's lede.

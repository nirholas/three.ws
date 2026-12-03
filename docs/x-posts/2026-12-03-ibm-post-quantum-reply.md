# Reply to @IBM's post-quantum thread (2026-12-03)

**Trigger:** @IBM posted a thread on 2026-12-03 (1:42 PM) about the NSA's post-quantum directive and three ways IBM is acting on it: (1) secure hardware from the start, (2) find vulnerable cryptography, (3) handle custom applications. three.ws already has work for each step, built for the same advisory (NSA PP-26-4956). IBM engaging with our X posts is our proven top amplifier, so this is worth answering while the thread is fresh.

Tag only company accounts (@IBM). Claim nothing IBM has not said about us.

## What is live right now (checked 2026-12-03)

- **Hybrid post-quantum TLS: live.** `three.ws` negotiates `X25519MLKEM768` on TLS 1.3. Check: `node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws",ecdhCurve:"X25519MLKEM768"},()=>{console.log(s.getEphemeralKeyInfo());s.end()})'`
- **ML-DSA-87 signed CLI installers: NOT live yet.** The signatures exist in the repo and verify (`public/cli/*.sig.mldsa87`), but `https://three.ws/cli/install.sh.sig.mldsa87` and `/cli/signing-key-mldsa87.pem` return 404. Production runs `7a6ddb26d` (2026-12-02); the signing work landed after it.
- **ML-DSA-87 attestation co-signatures: NOT live yet.** Code is pushed, but `/.well-known/three-ws-pq-keys` returns 404, `data/pq-attest-keys.json` has no keys, and `/docs/post-quantum` serves the page shell without the doc.

So Post A can go out now. Post B waits for the ship steps below.

## Recommended reply once everything is live

Reply directly under IBM's first post (that is where the views are), with no link card and the video from Post B 4/ attached if it is ready:

> Agreed, and it applies to AI agents too. At three.ws every connection uses hybrid ML-KEM-768 key exchange, and every receipt, payment preflight and 3D provenance record our agents produce carries an ML-DSA-87 signature next to ed25519. Verify it: three.ws/docs/post-quantum

"Every" is only true after the backfill and `require` steps below. Before that, use Post A.

## Post A: reply now (live claims only)

Reply under IBM's first post. Text only, so it lands while the thread is active.

> Same directive, already in production at three.ws: every connection negotiates hybrid post-quantum key exchange (X25519 + ML-KEM-768). Rolling out next: ML-DSA-87 (FIPS 204) co-signatures on agent receipts, 3D provenance credentials and x402 payment preflights.

## Post B: quote thread after the deploy

Quote IBM's thread once the ship steps are done and the checks under "Before posting B" pass.

**1/**
> Mapped @IBM's three steps onto an AI agent platform. Here is where three.ws stands after the NSA post-quantum directive:

**2/**
> 1. The edge. Every connection negotiates hybrid X25519 + ML-KEM-768 key exchange, so traffic recorded today cannot be decrypted by a future quantum computer.

**3/**
> 2. Inventory. Every place we use cryptography, and its post-quantum status, is listed in our open-source repo. You cannot protect what you cannot see.

**4/**
> 3. Our own app. Agent receipts, 3D provenance credentials, inference receipts and x402 payment preflights now carry an ML-DSA-87 (FIPS 204) signature next to ed25519. Keys pinned in git. Verify it yourself: three.ws/docs/post-quantum

**Media for 4/:** a short MP4 of `/preflight` showing a preflight's ML-DSA-87 co-signature verifying, frame-stepped like `scripts/anatomy-cutaway-video.mjs`, with a PNG still as the fallback.

### Ship steps for Post B

1. `gcloud auth login` (the devbox token has expired).
2. Deploy current `main`: `npm run deploy:gcp:full` (deploy runbook skill). This makes the CLI signatures, `/docs/post-quantum` and the keys endpoint live.
3. Generate, pin and bind the ML-DSA-87 key, then backfill, per "Rolling it out (operators)" in `docs/post-quantum.md` (`npm run pq:attest-key`, `npm run pq:backfill`).
4. If 4/ should say "every" record, also run the `require` step so verifiers refuse a stripped co-signature. Until then keep the wording "now carry".

### Before posting B

- `curl -s https://three.ws/.well-known/three-ws-pq-keys` lists a key and names it as `signing`.
- `curl -fsSLO https://three.ws/cli/install.sh.sig.mldsa87` succeeds and verifies with the Node command in `docs/cli.md`.
- `https://three.ws/docs/post-quantum` renders the doc.
- A new run receipt or preflight carries a `pq` field that verifies.

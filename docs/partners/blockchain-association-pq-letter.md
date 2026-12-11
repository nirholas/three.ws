# Blockchain Association post-quantum letter: request to sign

Status: **drafted 2026-12-11, not sent.** Sending is the owner's call (external channel).

## The letter

On 2026-12-09 the Blockchain Association published *A Joint Industry Commitment to
Post-Quantum Security*, signed by the Association and 83 organizations, and
announced it at its Policy Summit in Washington, D.C.

- Announcement: <https://theblockchainassociation.org/posts/digital-asset-organizations-commit-to-post-quantum-security-in-joint-industry-letter>
- Letter (PDF): <https://theblockchainassociation.org/api/media/file/Post-Quantum-Joint-Industry-Letter>

Signers commit to three things:

1. Support open research and technical collaboration.
2. Build on NIST's post-quantum cryptography standards as applicable.
3. Develop and publicly communicate post-quantum roadmaps for the products,
   services and infrastructure they operate.

The letter sets no deadlines and does not claim any signer has already deployed
post-quantum protection.

## Can we join

Neither the announcement nor the letter mentions a sign-on form, a later
signatory list, or a membership requirement (checked 2026-12-11). The list was
fixed at publication. The route in is a direct request to the Association:

- `contact@theblockchainassociation.org` (general)
- `membership@theblockchainassociation.org` (if they answer that signing goes
  through membership)

Possible answers: (a) they add us to a later list, (b) they ask us to become a
member first, (c) the letter is closed and they point us to the post-quantum
forums it mentions. All three are useful. (c) still gets us into the working
group the letter names.

## What we already meet

Each commitment already has a public, checkable artifact behind it. These are
claims a reviewer can verify without trusting us.

| Commitment | three.ws evidence | Verify |
|---|---|---|
| NIST PQC standards | Every platform attestation (run receipts, hire attestations, inference receipts, 3D provenance credentials, agent manifests, x402 preflights) carries an **ML-DSA-87** (FIPS 204) co-signature beside Ed25519, required in production since 2026-12-09. | `curl https://three.ws/.well-known/three-ws-pq-keys` shows `"required": true`; spec at <https://three.ws/docs/post-quantum> |
| NIST PQC standards | The public edge negotiates hybrid **X25519MLKEM768** (FIPS 203) on TLS 1.3. | `npm run check:tls` (re-measured 2026-12-11: `TLS 1.3 PQ-first accepted ... X25519MLKEM768`) |
| Open research | The co-signature scheme (`three.ws/pq-cosign/v1`) is specified byte for byte so anyone can verify it without our code; keys are pinned in the public repo (`data/pq-attest-keys.json`). | [docs/post-quantum.md](../post-quantum.md) |
| Public roadmap | Full cryptographic inventory with post-quantum status per row, a CycloneDX 1.6 CBOM, and a requirement-to-status table against the NSA, CISA, NIST IR 8547 and EU guidance, with the open items named. | [docs/security/crypto-inventory.md](../security/crypto-inventory.md), [docs/security/cbom-2026-12.cdx.json](../security/cbom-2026-12.cdx.json), [docs/security/nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md) section 7 |
| No downgrade | `check:rules` refuses any commit that adds a classical-only primitive or drops a hybrid group. | `npm run pq:scan` |

What we say plainly in the request: wallet keys are Ed25519 because Solana
requires it, so the largest exposure can only close when the chain migrates.
That matches the letter's own framing that the transition needs coordination
across the ecosystem.

### Fix before sending: CBC suites on the interim edge

Since the 2026-12-10 move to the interim Cloudflare front (GCP billing closed),
`npm run check:tls` fails again: TLS 1.2 accepts a CBC-only offer
(`ECDHE-ECDSA-AES128-SHA`). The GCP SSL policy that refused CBC is no longer in
the path. ML-KEM is unaffected. The draft below therefore does not claim CBC is
refused. Restrict the zone's cipher suites in Cloudflare (or return to the GCP
edge) and re-run `npm run check:tls` before quoting the TLS row in more detail.

## The request (ready to send)

**To:** contact@theblockchainassociation.org
**Cc:** membership@theblockchainassociation.org
**Subject:** Request to sign the Joint Industry Commitment to Post-Quantum Security

> Hello Blockchain Association team,
>
> We read the Joint Industry Commitment to Post-Quantum Security published on
> December 9 and would like three.ws to sign it, or be added to a later list of
> signatories if one is planned.
>
> three.ws is a platform for AI agents with 3D bodies and their own wallets,
> built on Solana. We already work to the letter's three commitments, and each
> one can be checked publicly:
>
> - **NIST standards.** Every attestation the platform issues (agent manifests,
>   run receipts, payment preflights, 3D provenance credentials, inference
>   receipts) carries an ML-DSA-87 (FIPS 204) co-signature beside Ed25519,
>   required in production since December 9. Our public TLS edge negotiates
>   hybrid X25519MLKEM768 (FIPS 203).
> - **Open research.** The co-signature scheme is published byte for byte so
>   anyone can verify our attestations without our code:
>   https://three.ws/docs/post-quantum. Live key list:
>   https://three.ws/.well-known/three-ws-pq-keys
> - **Public roadmap.** Our cryptographic inventory, CycloneDX CBOM and a
>   requirement-by-requirement status table, open items included, are public:
>   https://github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md
>
> The exposure we cannot close on our own is wallet keys, which follow the
> chain's signature scheme. That is exactly the kind of coordination the letter
> calls for, and we would welcome a seat in the forums it describes.
>
> If signing goes through membership, please tell us the steps. Happy to answer
> any technical questions.
>
> Thank you,
> The three.ws team
> https://three.ws

## After a yes

- Ask for the exact name line to appear in the letter ("three.ws").
- Changelog entry and a short post pointing at `/docs/post-quantum`. Posting is
  owner-gated.
- Add the row to [co-marketing-push-2026-12.md](co-marketing-push-2026-12.md).

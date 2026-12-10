# @three-ws/x402-preflight

**Ask an x402 seller whether it can actually settle, before you sign anything.**

`@three-ws/x402-preflight` is a JavaScript client and CLI that fetches and verifies an x402 seller's signed payability attestation, for developers whose agents pay x402 endpoints and should not sign a payment the seller cannot settle.

x402 tells your agent what a resource *costs*. It says nothing about whether the
seller can currently *settle* what it charges. Those look identical right up
until your agent has already signed, and the difference is paid for by the buyer:
a burned signature, a consumed blockhash, a `502`, and no service.

```bash
npm i @three-ws/x402-preflight
```

```js
import { guardedFetch } from '@three-ws/x402-preflight';

// A drop-in fetch that will not spend your money on a seller who cannot deliver.
const fetch402 = guardedFetch({ prefer: ['solana:mainnet'] });

const res = await fetch402('https://three.ws/api/x402/echo');
```

Requires Node `^22.20.0` or `>=24.5.0`. The verifier in `@three-ws/x402-preflight/verify` has no Node built-ins and also runs in browsers and edge runtimes.

That's it. Before the request that could trigger payment, the seller's signed
payability attestation is fetched once (cached for its own lifetime), verified
offline, and either the request goes through on a rail that works, or it throws
before your agent signs anything.

---

## Why this exists

On 2026-08-28, three.ws was the broken seller. Its fee sponsor held 0.000899107
SOL against a 0.02 SOL floor, so every transaction it fee-paid died at simulation
with `InsufficientFundsForRent`. **95 payment attempts, 0 settled, three hours.**

Every one of those buyers could have known before signing, from state the server
already had. So we published the state, signed it, and wrote the client that
reads it.

## What you get

### `preflight(origin, opts?)`

Fetch and verify a seller's attestation. Throws `PreflightError` on transport
failure, a malformed body, or any check that does not pass.

```js
import { preflight } from '@three-ws/x402-preflight';

const { report } = await preflight('https://three.ws');
console.log(report.networks['solana:mainnet']);
// { payable: false, reason: 'sponsor_below_floor', retry_after: 300,
//   settle: { rate: 0, attempts: 95, window_hours: 3, confidence: 0.9 },
//   alternates: ['eip155:8453'] }
```

### `assertPayable(origin, network, opts?)`

Throw unless that rail can settle right now. The error carries everything you
need to recover without another round trip.

```js
import { assertPayable, PreflightError } from '@three-ws/x402-preflight';

try {
  await assertPayable('https://three.ws', 'solana:mainnet');
} catch (err) {
  if (err instanceof PreflightError) {
    err.reason;      // 'sponsor_below_floor'
    err.alternates;  // ['eip155:8453']   <- pay here instead
    err.retryAfter;  // 300               <- or come back in 5 minutes
  }
}
```

`unknown` counts as **not** payable. Your agent is about to make an irreversible
transfer, so the safe reading of "I cannot tell" is to not pay. Pass
`allowUnknown: true` to take the other trade-off, which is a decision worth
writing down at the call site.

### `guardedFetch(opts?)`

A `fetch` you can pass anywhere a `fetch` is accepted.

```js
const fetch402 = guardedFetch({
  prefer: ['solana:mainnet', 'eip155:8453'],
  onSkip: (info) => log.warn('seller unpayable', info),
});
```

- Preflights each origin once, cached for the attestation's lifetime.
- Picks your preferred rail when it works, the best alternative when it doesn't.
- Sets `x-preflight-network` so a seller can answer its `402` with only the
  accept you can actually pay, removing a negotiation round trip. Sellers that
  ignore it are unaffected.
- **Passes through origins that don't publish an attestation.** That's the entire
  existing x402 ecosystem, and refusing it would make this unusable on day one.
  Set `requirePreflight: true` to fail closed instead.

### `verifyPreflight(envelope, expect?)`

The trust boundary, exported on its own from `@three-ws/x402-preflight/verify`.
No I/O, no Node built-ins: it runs unchanged in a browser, a service worker and
on an edge runtime.

```js
import { verifyPreflight } from '@three-ws/x402-preflight/verify';

verifyPreflight(envelope, { subject: 'https://three.ws', issuer: KNOWN_KEY });
// { valid: true, reason: 'ok', issuer: '...', digest: '...', expired: false,
//   pq: { checked: false, present: true } }
```

It checks all of this, so you cannot forget one:

- the ed25519 signature against the issuer key in the envelope
- the digest, re-derived from the report bytes, so a body edited after signing is
  caught before any curve arithmetic runs
- **expiry**, because an expired attestation is not a valid one that happens to
  be old (see below)
- that the report was not stamped in the future
- that `subject` is the origin you asked about, when you say which

It never throws. A hostile seller must not be able to crash a paying agent's
loop, so every input returns a verdict.

### Post-quantum co-signatures

An attestation can also carry an ML-DSA-87 (FIPS 204) co-signature in
`envelope.pq`, over the exact bytes the ed25519 signature covers. ed25519 alone
can be forged by anyone who breaks Curve25519; with the co-signature, a forged
"payable" needs both schemes broken. Pass the issuer's pinned key list to check
it:

```js
import { preflight } from '@three-ws/x402-preflight';

// Pin the key list from git (data/pq-attest-keys.json in the three.ws repo) or
// from https://three.ws/.well-known/three-ws-pq-keys fetched once and stored.
const { verification } = await preflight('https://three.ws', {
  pq: { keys: pinnedKeys, require: true },
});
verification.pq; // { checked: true, present: true, verified: true, reason: 'ok', kid: 'mldsa87:...' }
```

`verifyPreflight(envelope, { pq })` takes the same option. The rules:

- a co-signature that is present but does not verify under one of your keys
  always fails (`pq_key_unknown`, `pq_signature_invalid`, `pq_malformed`,
  `pq_unsupported`), even without `require`
- an absent co-signature fails (`pq_required`) only with `require: true`, which
  is the setting that stops a downgrade: someone who forges ed25519 simply
  leaves the co-signature off
- without the option nothing post-quantum is checked, and the result says so:
  `pq: { checked: false, present: true|false }`

A cached attestation is re-verified under each call's `issuer` and `pq`, so an
entry cached by a caller that pinned nothing never satisfies one that pins.
Construction and key rotation:
[docs/post-quantum.md](https://three.ws/docs/post-quantum).

## The CLI

```bash
npx @three-ws/x402-preflight https://three.ws
```

```
https://three.ws  signed by 8k2n…Wq4
  attestation verified, valid for another 47s

  NOT PAYABLE   solana:mainnet
    reason   sponsor_below_floor
    settle   0.0% of 95 attempts over 3h (confidence 0.9)
    retry    after 300s
    instead  eip155:8453

  PAYABLE       eip155:8453
    reason   ok
    settle   98.0% of 412 attempts over 3h (confidence 0.98)
```

Exit codes are the point, so it composes:

| Code | Meaning |
|---|---|
| `0` | Payable |
| `1` | Verified, and **not** payable |
| `2` | Could not be verified (no attestation, bad signature, expired, timeout) |

```bash
npx @three-ws/x402-preflight https://three.ws --network solana:mainnet && ./pay.sh
```

`--json` prints the raw envelope for `jq`. `--issuer <pubkey>` pins the signer
you trust. `--timeout <ms>` bounds a slow seller.

## Why the attestation is signed

An unsigned health endpoint is a courtesy. A signed, time-bounded one is
evidence, and three properties follow that a status page cannot give you:

**Attributable.** A client that paid after reading `payable: true` holds a
statement signed by the seller's own key saying the seller believed it could
settle, at a stated instant. Between autonomous agents transacting with
strangers, that is the difference between "it broke" and "you said it would
work".

**Unreplayable.** Every attestation carries `expires_at`, and verification
*rejects* an expired one. A seller cannot serve a cached healthy attestation
through an outage, and an attacker who captures one cannot replay it later.

**Relayable.** Because it verifies offline against a public key, a registry or an
index can cache and forward attestations without becoming trusted. Discovery
services can rank sellers by measured settleability instead of by
self-description.

## Honesty rules the format enforces

- `payable` is **three-valued**: `true`, `false`, `"unknown"`. A seller that
  cannot determine its own state must say `"unknown"`, never `true`. Every
  failure path degrades to `"unknown"` rather than to a lie.
- Every rate carries its window and sample size. A seller that settled 3 of 3
  payments overnight reports 100%, which is indistinguishable from a proven rail
  unless `attempts` travels with it, so `confidence` is derived from the sample
  and capped below `1`.

## What it does not promise

- **Not a guarantee.** It is the seller's signed, timestamped best assessment. A
  rail can fail in the seconds after it signs.
- **Not a reputation system.** It reports current settleability, not honesty or
  history. It is an input a reputation system could use.
- **It does not stop a seller lying.** It makes lying attributable.

## Serving one yourself

The wire format is public and unencumbered. Any x402 seller can publish an
attestation and any client can verify it; nothing routes through three.ws.

Full contract, including the canonicalization rules and the normative
verification steps: [specs/x402-preflight.md][spec].

If you measure nothing yet, report `"unknown"`. That is honest and still useful:
a client learns you are not claiming health you cannot back up.

[spec]: https://github.com/nirholas/three.ws/blob/main/specs/x402-preflight.md

## FAQ

### What is x402 Preflight and what does it check?

It is a client for a signed JSON document that an x402 seller publishes at `/.well-known/x402-preflight`. The document says, per network, whether the seller can settle a payment right now (`payable` is `true`, `false` or `"unknown"`), with a reason, a retry time and the settle rate over a stated window. `preflight(origin)` fetches it and verifies the ed25519 signature, the digest, the expiry and that the subject matches the origin you asked about.

### Does it need an account, an API key or a wallet?

No. The package never signs or sends a payment. It makes one `GET` to the seller's `/.well-known/x402-preflight` and verifies the answer offline with your own copy of the code.

### How do I use it in CI or a shell script?

Run `npx @three-ws/x402-preflight https://three.ws --network solana:mainnet && ./pay.sh`. The exit code is `0` when payable, `1` when the verified answer is not payable, and `2` when the attestation could not be verified (missing, bad signature, expired or timed out). Without `--network`, exit `0` means at least one network is payable.

### What happens when the seller does not publish an attestation?

`guardedFetch` passes the request straight through when the seller answers `404` for the attestation or the preflight request fails at the transport level, because most x402 sellers publish nothing yet. Pass `requirePreflight: true` to throw instead. A seller that answers with another error status, or with an attestation that does not verify, always throws a `PreflightError`.

### Why is an `unknown` verdict treated as not payable?

Paying is irreversible, so `assertPayable` reads "I cannot tell" as "do not pay". Pass `allowUnknown: true` if you accept that risk, and the choice is then visible at the call site.

### Is a payable verdict a guarantee that my payment will settle?

No. It is the seller's own signed, time-limited assessment, and a rail can fail seconds after it was signed. What it gives you is an attributable statement and an expiry that rejects stale copies, so a seller cannot replay a healthy attestation through an outage.

### How do I pin the seller's key?

Pass `issuer` (the public key you trust) to `preflight`, `assertPayable` or `guardedFetch`, or `--issuer <pubkey>` on the CLI. Without it, the signature is checked against the key in the envelope, which proves integrity but not who the signer is. For the post-quantum co-signature, pass `pq: { keys, require: true }` to `preflight` or `verifyPreflight` with a key list you pinned (`guardedFetch` does not take `pq`).

### What else does the package export?

Beyond `preflight`, `assertPayable`, `guardedFetch` and `PreflightError`, the main entry exports `chooseNetwork`, `clearPreflightCache`, `PREFLIGHT_WELL_KNOWN`, and the verifier helpers `verifyPreflight`, `networkVerdict`, `payableNetworks` and `normalizeOrigin`. `guardedFetch` sets an `x-preflight-network` header naming the rail it picked.

## License

Apache-2.0

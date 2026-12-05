# Faketoshi Lab

The engine behind [/faketoshi](https://three.ws/faketoshi). The page forges a signature that verifies against Satoshi's genesis key and shows why it proves nothing. It covers each way fake signature proofs get made and lets anyone check a claimed proof.

- [core.js](core.js): every number on the page. Pure functions over `@noble/curves` and `@noble/hashes`, with no DOM.
- [../faketoshi-page.js](../faketoshi-page.js): the page controller. It reads the controls and renders what the core returns.
- [../../pages/faketoshi.html](../../pages/faketoshi.html) and [../../public/faketoshi.css](../../public/faketoshi.css): the markup and styles.
- [../../tests/faketoshi.test.js](../../tests/faketoshi.test.js): pins every claim the page makes.

## What it demonstrates

1. **Existential forgery.** ECDSA verification takes a hash `z`, not a message. A forger who may choose `z` can make a valid `(r, s, z)` for any public key `P` without the private key. The core implements two constructions:
   - **Two scalars**, after [albacorelabs/FakeToshi](https://github.com/albacorelabs/FakeToshi): `R = aG + bP`, `r = R.x`, `s = r/b`, `z = ra/b`.
   - **One scalar**, after [Adam Gibson's gist](https://gist.github.com/AdamISZ/8dacbbab7525af07c0ca3f12e2262c72): `R = aG + P`, `s = r`, `z = ra`.

   Every forgery is checked twice. The textbook verification exposes `u1 = a` and `u2 = b`, and noble's `secp256k1.verify` gives an independent verdict. That second check is the point of [David Burkett's gist](https://gist.github.com/DavidBurkett/48e28469401526c25d715be3e29b6c14). Output also comes as low-S DER.
2. **Replay.** The block 170 transaction (`f4184fc5...`, 12 January 2009, 10 BTC to Hal Finney) is embedded raw. `replayExample()` takes the signature from the scriptSig and recomputes the legacy sighash. It then verifies the signature against the block 9 key that the transaction spends. `findReplay(r, s)` matches either S form, so the claim inspector flags a copied signature.
3. **The SIGHASH_SINGLE bug.** `legacySighash()` reproduces Bitcoin's original `SignatureHash`, quirk included. When an input has no output at its index, the digest is uint256 ONE, which reads as `2^248` big-endian. `sighashSingleDemo()` uses a throwaway key and synthetic prevouts. It shows one signature validating a victim transaction and an unrelated attacker transaction. A SIGHASH_ALL signature on the same input does not carry over. Segwit inputs ([BIP143](https://github.com/bitcoin/bips/blob/master/bip-0143.mediawiki)) cannot hit this case.
4. **Ed25519 contrast.** On Solana the verifier computes `k = SHA-512(R || A || M)` itself. `attemptEd25519Forgery()` runs the forger's move: it picks `s` and `k` and sets `R = sB - kA`. The verdict comes from noble's `ed25519.verify` in strict RFC 8032 mode. Two kinds of address are classified instead of attempted:
   - Off-curve addresses (program-derived addresses), which have no private key.
   - Small-order points such as the all-zero System Program id, which are not keys at all.

## Claim inspector outcomes

The inspector accepts three signature formats: `r||s` hex, DER hex (with or without a trailing sighash byte), and Bitcoin Core's 65-byte base64 `signmessage` output. Each check returns one of these outcomes:

- **Genuine.** The signature verifies over the message, in the Bitcoin signed-message format or over plain SHA-256.
- **Replayed.** The signature is already public on chain.
- **SIGHASH_SINGLE constant.** It verifies over `2^248`.
- **Proves nothing.** It verifies over a bare hash with no message behind it.
- **Does not verify.**

## Data

All chain data is embedded, so the page makes no network calls:

- the coinbase output keys of blocks 0, 1 and 9, with their txids and spend status;
- the raw block 170 transaction.

The test suite re-serializes the block 170 transaction byte for byte and checks its txid.

## Run the tests

```sh
npx vitest run tests/faketoshi.test.js
```

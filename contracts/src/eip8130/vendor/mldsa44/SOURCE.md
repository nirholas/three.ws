# Vendored ML-DSA-44 verifier

Pure-EVM FIPS 204 ML-DSA-44 verification, used by `../../MLDSA44Authenticator.sol`.
Unaudited research code; testnet only.

- Source: `nirholas/pq-agent-wallets` (MIT) at `37fb3ae68d9cbd5a44d0bc29a554eee70ed2d864`,
  directory `contracts/src/vendor/` (last changed in `677185b18b626fa0a3578c49cd27bd7907aa4e29`),
  plus `contracts/helpers/f1600_170.hex`. That repository records the verifier's own upstream commit
  (`cca262b537a5ac2ee55efb427e5c61de0308e566`) and keeps the full provenance and safety notes.
- Copied byte for byte. Nothing here is edited, pragmas included (`^0.8.25`); the `eip8130` Foundry
  profile in `contracts/foundry.toml` compiles it with solc 0.8.30 and `via_ir`.
- `LICENSE` is the MIT notice that covers these files.
- `f1600_170.hex` is the Keccak-f[1600] helper runtime the verifier calls; it is deployed as raw code
  and the verifier checks its `EXTCODEHASH` on every call.

SHA-256 of each file as copied:

```
62800c6dc97625581add1aaae8650f344fd1f165f7ac53d2632dc5c995758a9f  Decode.sol
a0b8b0c01542264b192b3697f5e2d078dd173506b89fd824df32707e6ee2c3cd  FastKeccak170.sol
de2461a26d1ed4306a6888e998d06c725960f6556a945516e9d93f7564fcf379  IMLDSAVerifier.sol
b097bdd5a4881559abe91303239b3f12e1a2a74be48894b7134efc48be0a125c  InvNtt.sol
e73fbc14792d8a48869476e54ad58cae2b78dab0930a9f0bda0aa1363db7176e  MLDSA44Verifier.sol
87b2d1b4d88312b40694163c0656e5435d06221a18625cce65dbcf1f9674795f  Ntt.sol
f26320c4be54bdf71270d0ca92a6cf665966f0a320b84676aa75d5fa3dc612c4  f1600_170.hex
```

# Security policy

Do not open a public issue for a vulnerability. Report it privately, either way:

- GitHub: **Security, Report a vulnerability** on this repository.
- Email: [security@three.ws](mailto:security@three.ws). The disclosure policy is at
  [three.ws/trust](https://three.ws/trust#disclosure).

Include the `three-ws` version you have installed, the client and its version, and the steps to reproduce.

## Scope

This plugin has no local code: it is configuration and Markdown that point the client at the hosted three.ws MCP server (`https://three.ws/api/mcp-studio?auth=oauth`). A report about it is most likely about that server.

The MCP server, the three.ws sign-in and the files it generates are run by three.ws, and reports about them use the same channels. Only the latest version receives fixes.

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Keys and signatures | A scan with three.ws `pq-scan` finds no key exchange, signature or wallet key code in this repository. | Nothing to migrate beyond the transport above. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->

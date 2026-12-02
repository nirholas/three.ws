# Changelog

## 0.1.0 (2026-12-02)

First release. A Go command line for the three.ws API, derived from Convai CLI (Apache-2.0).

- 54 curated commands in 11 groups, plus `threews api list|describe|call` over all 224 operations
  in the pinned OpenAPI contract.
- Authentication with `THREE_WS_API_KEY` or a key stored per profile in the operating-system
  credential store. A stored key is only sent to its own profile's origin.
- Spend gate: paid (x402) and on-chain operations print the request and need `--yes`. The CLI
  never signs or pays by itself.
- Cursor pagination with `--all` and `--max`, JSON/YAML/table output, stable exit codes, request
  validation against the pinned schema, `--dry-run`.
- `threews contract info|check` compares the pin with the live document.
- Release configuration for goreleaser, notices generated with go-licenses, archive verifier.

# x402 SDK upgrade to 2.34 (2026-12-18)

On 2026-12-18 every package in this repo moved to `@x402/*` 2.34.0, the newest published release (2026-12-10). Everything below is on `main`, and none of it is deployed or published yet. Production still runs 265afe7b, which has `@x402/core` 2.33.

The main server's x402 code (`api/_lib/x402-spec.js`) was already on protocol v2. It sends `PAYMENT-REQUIRED`, accepts both `PAYMENT-SIGNATURE` and `X-PAYMENT`, and exposes `PAYMENT-RESPONSE`. A live check on 2026-12-18 confirmed this on `/api/x402/agent-reputation`.

## Done

- [x] Root, `mcp-server` and `mcp-bridge`: `@x402/evm` 2.33 → 2.34. This removes the second, older `@x402/core` that was nested under evm in the lockfile. `@coinbase/cdp-sdk` 1.64.1 → 1.65.0 (0049e4c)
- [x] `cloudflare/x402-facilitator`: all five `@x402/*` pins 2.33.0 → 2.34.0. Typecheck clean, 73/73 unit tests pass (7f09074)
- [x] `packages/vscode-x402`: 2.29 → 2.34. Build clean, 22/22 tests pass (6ad4648)
- [x] `packages/onchain-agent-wallets` and `examples/paid-mcp-server`: minimum version `^2.14` → `^2.34`. Tests pass: 22/22 and 15/15 (6c3199e)
- [x] `robinhood/hood-api`: moved from the legacy v1 packages (`x402`, `x402-hono`, `x402-fetch` 1.2) to protocol v2 on `@x402/hono` 2.34. CORS now exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`. The Base mainnet path now uses `createFacilitatorConfig` from `@coinbase/x402` (signed JWT); the old `Bearer id:secret` header was never accepted by the CDP facilitator. 7/7 tests pass with and without `X402_PAY_TO`, including the unpaid 402 against the live x402.org facilitator (b10a6a0)

## To do

### Deploys (need owner OK)

- [ ] Deploy `main` to three.ws so the site runs `@x402/core` 2.34 and has a single core copy. Before running `up.sh`, check that no other session is deploying ([oracle-production.md](oracle-production.md))
- [ ] Redeploy `cloudflare/x402-facilitator` with 2.34. It picks up the `settlement_pending` refund reconciliation, the batch voucher settle fix and Injective USDC
- [ ] If `hood-api` runs anywhere, redeploy it. **This is a breaking change for its callers:** v1 clients that send `X-PAYMENT` and read the 402 body must switch to a v2 client such as `@x402/fetch`

### Releases (need owner OK)

- [ ] Publish `@three-ws/mcp-server` (main 1.3.0, npm 1.2.3) and `@three-ws/mcp-bridge` (main 1.1.0, npm 1.0.2) so npm users get the deduplicated `@x402/evm` 2.34
- [ ] Publish `@three-ws/vscode-x402` 0.2.3 (npm 0.2.2) to npm and the VS Code Marketplace (publisher `three-ws`)
- [ ] Publish `@three-ws/metaplex-agent-mcp` 0.2.2 (npm has only 0.2.1), then `@three-ws/onchain-agent-wallets` 0.1.2. Until then `onchain-agent-wallets` cannot install from npm: it requires `@three-ws/metaplex-agent-mcp@^0.2.2`. This was broken before the upgrade. Alternative: relax that dependency to `^0.2.1`
- [ ] Port b10a6a0 to the public mirror `nirholas/robinhood-chain-api`, which is still on x402 v1, then publish `hood-api` 0.1.3 to npm (0.1.2 is v1)

### Verification

- [ ] `hood-api` paid leg: fund a Base Sepolia key with testnet USDC (faucet.circle.com, needs a browser), set `X402_PAY_TO` and `X402_TEST_PRIVATE_KEY`, and run `npm run test:x402` for a real 402 → pay → 200 settlement
- [ ] `hood-api` mainnet: with real `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` and `X402_NETWORK=base`, confirm the middleware starts and the CDP facilitator answers `/supported`
- [ ] Run the root suite on a host with a full `npm ci` (`npm run test:gate` at least). The root lockfile change was checked by diff only, because the session host had no disk for a full install
- [ ] After the site deploy, rerun `npm run x402:probe` and `npm run smoke:x402-facilitator` against production

### Upstream (no action until a release)

- [ ] When `@x402/*` 2.35 ships, bump every package together: root, `mcp-server`, `mcp-bridge`, `cloudflare/x402-facilitator`, `packages/vscode-x402`, `packages/x402-mcp`, `packages/ibm-x402-mcp`, `packages/three-ws-cli`, `packages/onchain-agent-wallets`, `examples/paid-mcp-server`, `examples/checkout-agent`, `robinhood/hood-api`. Unreleased fixes on x402-foundation/x402 `main` as of 2026-12-17 include: gas shortfalls reported as their own settle reason (no longer as invalid signatures), payment headers read on empty JSON responses, the MCP client signing the approved accept on a corrective retry, and the release of clearing reservations when a creation hook fails
- [ ] Optional: evaluate `@x402/base`, the new "clearing" payment scheme on Base (published at 2.34.0). Nothing needs it

### Left as is on purpose

- The 402 error text "X-PAYMENT header is required" in `api/_lib/x402-spec.js` stays. The Solana and Base rails read `X-PAYMENT`, and the OKX rail already names both headers. See the 2026-09-02 note in [specs/okx-agent-payments.md](../../specs/okx-agent-payments.md)
- `x402-skill-md` still pulls `x402` 1.2.0 into the root lockfile as a transitive dependency. It is not used to serve or pay

## Notes for whoever does this next

- On npm 12, `robinhood/hood-api` needs `npm ci --allow-remote=all` (one lockfile entry is a remote tarball).
- `@coinbase/x402` 2.1.0 still requires `zod ^3`. The `zod@^3` override to `vendor/zod-v3` in `hood-api` is still needed for it; `@coinbase/cdp-sdk` 1.65 has moved to zod 4.
- `@x402/evm` pins `@x402/core` with `~` (minor). Bump evm and core together, or the lockfile nests a second core again.

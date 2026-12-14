# three.ws Security Review, 2026-12-03 (part 2)

Two sessions ran this review in parallel and split the findings. Part 1 (`docs/security/review-2026-12-03.md`) covers the EVM ceiling race, Scene Forge, capture uploads, `product_shot`, scene co-editing, the twin pool, the cron heartbeat and human-task sanctions screening. This file covers the other session's items: bearer-token reach into session-only actions, money paths after a broadcast, the Solana RPC proxy, data at rest in the public bucket, the Microsoft 365 connector, and a set of Low items.

The review checked each route against the platform's own primitives. The question every time was whether a route uses them where it should:

- `getSessionUser` / `getRequestUser`. A bearer caller arrives as `source: 'bearer'` with a scope, and a cookie session carries every scope.
- `requireCsrf`. It passes bearer callers through by design, so it is not a session check.
- `assertBearerMaySpend`, `withImpliedScopes`, `connectorSpendError`.
- `reserveSpendUsd`.
- `encryptSecret` / `decryptSecret`.

Every fix landed test-first. A test reproducing the bug was run and seen failing for the reason given, the fix made it pass, and the test was committed with the fix.

## Fixed

### 1. A bearer token could take over Teams spend approvals (High)

`api/notifications/teams.js` link-code and unlink. Both actions resolved the caller with `getRequestUser` and checked no scope, so any bearer token on the account (a read-only API key, a connector's OAuth grant) could mint a link code and bind its own Teams chat to the account. Spend approval cards would then go to that chat.

Fix: both actions require the browser session and answer bearer callers with 403 `session_required`. Test: `tests/notifications-teams-session-only.test.js`. Commit `ba1538938`.

### 2. A landed bounty payout could reopen and pay twice (High)

`api/_lib/agent-commerce/transfer.js`, `send.js`, `api/_lib/coin-control/index.js`. `agentTransfer` awaited the custody update after the transfer landed, and `confirmSend` awaited `recordQuoteResult` after the send. Neither await was guarded. A database blip at either point turned a landed payment into a thrown error. `confirmBountyPayout` treats any throw as "nothing moved" and reopens the bounty, so the poster could pay the same winner again from the agent wallet.

Fix:
- Post-broadcast bookkeeping never throws: the custody update is retried once, then logged.
- The reservation keeps counting against the cap.
- The bounty closes with the signature.

Test: `tests/agent-commerce-post-broadcast.test.js` (the real `confirmSend`, `agentTransfer` and `confirmBountyPayout` run; only the chain and storage are stand-ins). Commit `13b2b93da`.

### 3. Manual bounty resolve could close a bounty mid-payout (Medium)

`api/bounties/[id]/resolve.js`. Manual resolve updated the row unconditionally, so it could mark a bounty paid while an agent-wallet payout was in flight, or after an agent had paid it.

Fix: the close is one conditional statement that succeeds only while the bounty is still open, and the route refuses bounties that are agent-funded or mid-payout. Tests: `tests/bounties-endpoints.test.js`. Commits `8272988a6` (fix) and `fdb660ba1` (tests).

### 4. MCP `oracle_arm_watch` armed live watches without spend scope (Medium)

`api/_mcp/tools/oracle.js`. The tool could arm or retune a live mainnet watch with any bearer token. `POST /api/oracle/watch` requires `wallet:write` and refuses connector keys.

Fix: the tool applies the same rule (`wallet:write`, connector keys refused with code -32003). Test: `tests/api/mcp-oracle-tools.test.js`. Commit `497b77381`.

### 5. The Solana RPC proxy allowed a full program scan (Medium)

`api/solana-rpc.js`. `getProgramAccounts` was allowed for any filter set. A match-everything `memcmp` ran an unbounded scan on the keyed upstream at the platform's expense.

Fix: the method is admitted only in the exact bounded shape the platform's own launch dashboard sends (its program, its `dataSize`, its discriminator `memcmp`). Tests: `tests/solana-rpc-program-scan-guard.test.js` and the updated `tests/solana-rpc-method-capability.test.js`. Commit `f0e2fb333`.

### 6. Builder lead secrets sat readable in the public bucket (High, latent)

`api/homes.js`, `scripts/homes.mjs`. Published homes live at `homes/<slug>/home.json` in the bucket behind `S3_PUBLIC_DOMAIN`, which serves every key. The record held `builder.lead_url` and `builder.lead_secret` in plaintext, and every ERP ingest wrote them back. Anyone who knew a slug could read the HMAC secret and forge signed "reserve" leads into the builder's CRM.

Fix:
- The two values are stored only as one `secret-box` ciphertext (`builder.lead_sealed`, v2 or kms1).
- `loadHome` opens it in memory, and `publicHome` strips it.
- An ingest re-seals a legacy plaintext record. A blob this process cannot open is kept rather than erased.
- The operator CLI loads the wallet keys with `--prod-env`, refuses to write a lead without a key, and refuses lead settings in `--local` mode.

Test: `tests/homes-lead-sealing.test.js`. Commit `c66ca456b`.

No home is published yet (the public URL for the sample plan returned 404), so nothing was exposed.

### 7. The Microsoft 365 connector could be bound to another organization's tenant (High)

`api/microsoft-365/[action].js`. Microsoft's admin consent redirect is not signed: `tenant` and `admin_consent=True` are bare query parameters, and the state cookie only proves that the same browser started the flow. Here is how a signed-in user could abuse that:
- Start the flow, skip Microsoft, and open the callback with another organization's tenant id.
- If that organization had consented to the three.ws app, the app-only token worked.
- The connector then created a Graph connection in that tenant and pushed the attacker's items into its Microsoft Search and Copilot, visible to every member.

Fix:
- The callback requires an id_token-verified Microsoft identity (`<tid>:<oid>`) on the account, inside the consented tenant, before it stores or provisions anything.
- Otherwise it redirects to the settings page with `tenant_not_linked`, which tells the user to link a Microsoft work account under Sign-in methods.
- `docs/microsoft-365-copilot-connector.md` documents the requirement.

Test: `tests/m365-consent-tenant-binding.test.js`. Commit `ef316a488`.

### 8. A read-only key could uninstall the Linear agent (Low)

`api/linear/installs.js`. `DELETE` checked no scope, so any bearer token could revoke the agent's token at Linear for every workspace. Only the settings page calls it, with the session.

Fix: bearer callers get 403 `session_required` on `DELETE` and keep the read. Test: `tests/linear-installs-session-only.test.js`. Commit `bef91c8fb`.

### 9. `$` patterns in an agent name could splice the page shell into /discover (Low)

`server/ssr-pages.mjs`. Item text was inserted with `String.replace` and a string replacement, so `` $` ``, `$'` and `$&` in an agent name expanded to the surrounding page. Agent names are user-controlled. The effect was broken markup and duplicated page chrome, not script execution, because the text is HTML-escaped first.

Fix: function replacers. Test: `tests/ssr-pages.test.js`. Commit `2376e4efb`.

### 10. OData `$filter` resolved `Object.prototype` names as functions (Low)

`api/_lib/odata/query.js`. `FUNCTIONS[name]` resolved `constructor`, `toString` and `hasOwnProperty` to inherited functions and crashed with a 500. Fix: `Object.hasOwn`, so those names answer 501 like any unsupported function. Test: `tests/odata-usage-feed.test.js`. Commit `f6a1f3d12`.

### 11. `/api/clips/voice` echoed NVIDIA's raw error text (Low)

`api/clips/voice.js`. Upstream failures were returned as `NVIDIA Magpie could not voice the line: <upstream message>`. That message carries the gRPC status, NVCF details and key state.

Fix: the caller gets a fixed message per error code, with the failing stage still named, and the upstream detail goes to the server log. Test: `tests/clip-voice-api.test.js` ("never echoes the upstream error text"). Commit `4e6ee5355`.

The second half of the original finding, that `language` is unvalidated, did not reproduce. `resolveMagpieLanguage` maps any value to one of the nine supported codes or falls back to `en-US`, so arbitrary input never reaches NVIDIA.

## Reviewed and sound

`api/agents/a2a-call.js` (agent-to-agent paid calls) holds every gate:
- The caller is the session, or a bearer passing `assertBearerMaySpend`.
- The mandate owner equals the caller.
- The agent is re-resolved and owned by the caller.
- The freeze switch and the per-call mandate policy are checked.
- The budget is reserved, and `reserveSpendUsd` runs.
- Platform ceilings apply: $25 per call, $50 per user per day, $500 platform-wide per day (`A2A_PLATFORM_*`).

## Remaining risk, accepted or latent

- **A2A per-user cap and many accounts.** Several accounts can multiply the $50 per-user daily cap, bounded by the $500 platform cap. Accepted. The platform cap is the backstop.
- **M365 tenant members.** After an admin consents, any member of that tenant who links their Microsoft work account can connect their own three.ws account to it. This is the connector's intended design.
- **x402 prepaid refund on disconnect** (`api/_lib/x402/prepaid-route.js`). A client that disconnects before the response ends is refunded. The window is small and the client receives nothing, and prepaid mode cannot be combined with streaming. Latent: no live route uses prepaid mode.
- **Scene Forge `sameSiteOrigin`** trusts the `Origin` header, which a non-browser client can spoof. Spend stays bounded by `sceneAiChatIp`, `sceneAiImageIp` and `sceneAiGlobal`. This file belongs to the part 1 session, which moved its image fetches to the pinned fetch.
- **`fetchSafePublicUrl` (unpinned)** re-validates every redirect hop but connects by name, so a rebinding host has a window between the check and the connect. Callers that forward bytes to a model or a user should use `fetchSafePublicUrlPinned`, which part 1 applied to Scene Forge.
- **`src/validation-ui.js`** reads `VITE_IPFS_API_TOKEN`. Vite would inline it into the public bundle if it were ever set. It is unset today. Keep it unset, or move the upload behind an API route. Resolved 2026-12-14: the page no longer reads it, and `recordValidation` pins through `pinFile`, which uses the platform route `/api/erc8004/pin` (tests/validation-recorder-pin.test.js).
- **`bigint-buffer`** has no non-breaking upstream fix and stays tracked in `docs/security/SECURITY_REMEDIATION.md`.

## Verification

- Each test above failed against the code before its fix and passes after it.
- Neighbouring suites rerun green:
  - the 8 homes suites (71 tests);
  - the M365 suites (47);
  - the Linear suites (43);
  - `tests/ssr-pages.test.js` (11);
  - the OData suite (35, one skipped by a pre-existing `lxml` skip);
  - `tests/clip-voice-api.test.js` with `tests/clip-policy.test.js` (14).
- Nothing here is deployed. The fixes ship with the next `npm run deploy:gcp:full` after `git push threews main`.

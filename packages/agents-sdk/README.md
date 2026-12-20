# @three-ws/agents

**The typed TypeScript client for the three.ws v1 Agents API.**

`@three-ws/agents` is a zero-dependency TypeScript SDK for the three.ws v1 Agents API, for developers who create, start and chat with AI agents from code.

Construct a client with an API key, then create, start and chat with agents,
run goals, schedule automations, read Solana agent wallets and quote swaps, with
retries, timeouts, idempotency keys and typed errors. The client has no method
that moves funds (see [Status](#status)).

```ts
import { ThreeAgents } from "@three-ws/agents";

const client = new ThreeAgents({ apiKey: process.env.THREE_WS_API_KEY! });
const agent = await client.createAgent({ name: "Momentum Alpha", strategy: "momentum" });
await client.startAgent(agent.id);
const reply = await client.sendMessage(agent.id, { message: "What is trending right now?" });
console.log(reply.content);
```

## Contents

- [Status](#status)
- [Install and build](#install-and-build)
- [Getting a key](#getting-a-key)
- [Runnable example](#runnable-example)
- [Configuration](#configuration)
- [Core concepts](#core-concepts)
- [API reference](#api-reference)
- [Errors](#errors)
- [Requirements](#requirements)

## Status

Read this before building on the package.

- **On npm, but older than this README.** `npm install @three-ws/agents` installs
  the release on the registry (0.1.1 when this was written; this directory is
  0.1.2), so a method listed below may be missing from it. To use exactly what
  this README describes, build from this directory (below) and depend on the
  built `dist/`. Publishing is an owner-approved step: `npm run release` runs `npm
  publish --access public`, and `prepublishOnly` gates it on `typecheck`, `test` and `build`.
- **Every method hits a mounted route.** The `/api/v1` routes are served by
  `api/v1/rest.js` (agents, runs, automations, webhooks, skills, strategies,
  `me/*`, `intel/*` and the read side of the agent wallet) and the trading router
  (`POST /trading/swap/quote`). [`tests/agents-sdk-route-parity.test.js`](https://github.com/nirholas/three.ws/blob/main/tests/agents-sdk-route-parity.test.js) in the three.ws monorepo parses `src/client.ts`
  and fails when a method points at a path no router serves. Routes added in this
  release reach production with the next deploy; until then production answers
  them with `404 not_found`, which the client surfaces as `NotFoundError`.
- **No money-moving methods.** Swap execution, transfers and withdrawal-address
  changes are deliberately not in this API. They live in the MCP wallet tools and
  the dashboard.
- `npm test` runs the SDK suite (transport, errors, SSE, request shapes, route
  parity); `tests/live.test.js` runs only when `THREE_WS_API_KEY` is set and is
  skipped otherwise. `npm run examples` runs `examples/` against the same key.

## Install and build

```bash
npm install @three-ws/agents
```

To build from a checkout instead, from the repo root (`tsup` and `typescript` resolve from the root `node_modules`):

```bash
cd packages/agents-sdk
npx tsup          # writes dist/index.js (ESM), dist/index.cjs (CJS) and .d.ts types
npx tsc --noEmit  # type check
```

One entry, ESM and CJS, with declarations and source maps. The on-chain error
classes are imported from [solana-agent-sdk/src/errors.ts](../../solana-agent-sdk/src/errors.ts)
by relative path and inlined by tsup, so the built package has **zero runtime
dependencies**. It needs Node `^22.20.0` or `>=24.5.0` (the range in `package.json`), and also runs on Deno, Bun and browsers (anything with `fetch`).

## Getting a key

`apiKey` is a three.ws API key (`sk_live_...`). Create one with
`npx @three-ws/cli setup` ([docs/cli.md](../../docs/cli.md)) or on
[/dashboard/api](https://three.ws/dashboard/api). Model calls need a key with the
`inference` scope; agent writes need `agents:write`.

## Runnable example

This runs today against production. Save it as `example.mjs` in this directory
after building:

```js
import { ThreeAgents, VERSION } from "./dist/index.js";

const client = new ThreeAgents({ apiKey: process.env.THREE_WS_API_KEY ?? "sk_live_example" });
console.log(VERSION, client.baseUrl); // the version constant in src/version.ts, https://three.ws/api/v1

// Free-tier allowance and the models it covers.
console.log(await client.getFreeTierStatus());
// { limit: 20, used: 0, remaining: 20, reset_at: '...', anonymous: true, signed_in_limit: 100, models: [...] }

// The model catalog.
console.log(await client.getModels());
```

```bash
node example.mjs
```

## Configuration

```ts
const client = new ThreeAgents({
  apiKey: process.env.THREE_WS_API_KEY!, // required
  baseUrl: "https://three.ws/api/v1",    // default
  timeout: 30_000,                        // per attempt, ms
  retries: 2,                             // after the first attempt, on 5xx, network errors and timeouts
  retryDelay: 1_000,                      // retry n waits retryDelay * 2^n plus up to 20% jitter
  fetch: globalThis.fetch,                // any fetch implementation
  headers: { "x-team": "research" },      // sent on every request
});
```

Every method takes `RequestOptions` as its last argument to override `timeout`
or `retries`, pass an `AbortSignal`, or supply your own `idempotencyKey`.

## Core concepts

**Agent lifecycle.** `createAgent` (optionally from a `strategy` preset:
`momentum`, `sniper`, `defi-yield`, `macro-hedge`, `monitor-exit`,
`conservative`) creates an agent; a preset fills the skills, persona and default
automations you leave out. An agent's status is `running` (its automations,
intents and runs may execute) or `stopped`. `startAgent` and `stopAgent` switch
between them without deleting anything; `deleteAgent` stops automations and
cancels open runs.

**Chat versus runs.** `sendMessage` is one turn and returns the reply with
usage, cost, tool calls and any transaction signatures. `createRun` hands the
agent a goal and lets the server-side tool loop work toward it inside a credit
budget, an on-chain budget and a step limit; follow it with `streamRun` (Server-Sent
Events, resumed from the last event id when the connection drops) or `getRunSteps`.

**Money stays out of the API.** `swapQuote` compares routes across every
aggregator and, with an `agentId`, runs the trade guard chain against that
agent's wallet. It never signs or sends. Executing a swap, transferring funds
and changing a withdrawal address are not part of this API: they live in the MCP
wallet tools and the dashboard, behind an explicit confirmation. Wallet reads
(`getWallet`, `getWalletHistory`) need the `wallet:read` scope.

**Idempotency.** Every non-GET request carries an `Idempotency-Key` that is
reused across retries, so a retried create acts at most once.

**Pagination.** List methods return `Page<T>` (`data`, `hasMore`, `nextCursor`,
`requestId`). `client.paginate(fetchPage)` walks every page:

```ts
for await (const agent of client.paginate((cursor) => client.listAgents({ cursor }))) console.log(agent.name);
```

## API reference

Paths are relative to `baseUrl`. Every route is mounted in `api/v1/rest.js` or the trading router, and [`tests/agents-sdk-route-parity.test.js`](https://github.com/nirholas/three.ws/blob/main/tests/agents-sdk-route-parity.test.js) in the three.ws monorepo fails if a method points at a path that is not. Live means production answered it on 2026-10-08. An unauthenticated check on 2026-12-10 found `GET /agents`, `/intel/price` and `/automations` answering 401 and `/skills` answering 200 instead of 404, so the `no` rows are out of date for routes that are now mounted.

### Agents

| Method | Route | Live |
|---|---|---|
| `createAgent(params)` | `POST /agents` | no |
| `getAgent(agentId)` | `GET /agents/:id` | no |
| `listAgents({ limit, cursor })` | `GET /agents` | no |
| `updateAgent(agentId, patch)` | `PATCH /agents/:id` | no |
| `startAgent(agentId)` | `POST /agents/:id/start` | yes |
| `stopAgent(agentId)` | `POST /agents/:id/stop` | yes |
| `deleteAgent(agentId)` | `DELETE /agents/:id` | no |

### Chat and runs

| Method | Route | Live |
|---|---|---|
| `sendMessage(agentId, { message, model?, temperature? })` | `POST /agents/:id/messages` | no |
| `getMessages(agentId, { limit, before })` | `GET /agents/:id/messages` | no |
| `createRun(agentId, { goal, budgetCreditsUsd?, budgetUsd?, maxSteps?, toolsAllowed?, schedule? })` | `POST /agents/:id/runs` | no |
| `listRuns(agentId, page)` | `GET /agents/:id/runs` | no |
| `getRun(runId)` | `GET /runs/:id` | no |
| `updateRun(runId, params)` | `PATCH /runs/:id` | no |
| `cancelRun(runId)` | `POST /runs/:id/cancel` | no |
| `getRunSteps(runId, page)` | `GET /runs/:id/steps` | no |
| `streamRun(runId)` | `GET /runs/:id/events` (SSE) | no |

### Skills

| Method | Route | Live |
|---|---|---|
| `listSkills()` | `GET /skills` | no |
| `listCommunitySkills({ q, tag, author, limit })` | `GET /skills/community` | no |
| `getCommunitySkill(slug)` | `GET /skills/community/:slug` | no |
| `listCustomSkills(agentId)`, `getCustomSkill(agentId, skillId)` | `GET /agents/:id/skills/custom[/:skillId]` | no |
| `createCustomSkill`, `updateCustomSkill`, `deleteCustomSkill` | `POST`, `PATCH`, `DELETE /agents/:id/skills/custom[/:skillId]` | no |
| `importCommunitySkill(agentId, slug, { enabled })` | `POST /agents/:id/skills/custom/import` | no |

### Automations

| Method | Route | Live |
|---|---|---|
| `createAutomation(params)` | `POST /automations` | no |
| `listAutomations(agentId, page)` | `GET /agents/:id/automations` | no |
| `deleteAutomation(automationId)` | `DELETE /automations/:id` | no |

### Intelligence

| Method | Route | Live |
|---|---|---|
| `getPrice(mint)` | `GET /intel/price` | no |
| `getTopMovers({ window, board, limit })` | `GET /intel/top-movers` | no |
| `getIndicators({ mint, indicators, interval })` | `GET /intel/indicators` | no |
| `getSignals(mint)` | `GET /intel/signals` | no |
| `getAnomalies({ window })`, `getMacro({ window })` | `GET /intel/anomalies`, `GET /intel/macro` | no |

### Catalog and account

| Method | Route | Live |
|---|---|---|
| `getModels()` | `GET /models` | yes |
| `getFreeTierStatus()` | `GET /me/free-tier` | yes |
| `getUsage()`, `getBudget()` | `GET /me/usage`, `GET /me/budget` | no |
| `getTransactions(page)` | `GET /me/transactions` | no |
| `listIntegrations()`, `saveIntegration(provider, params)`, `removeIntegration(provider)` | `/me/integrations[/:provider]` | no |
| `generateLinkCode(params)`, `redeemLinkCode({ code })` | `POST /me/link-code[/redeem]` | no |

### Wallet (read only) and swap quote

| Method | Route | Live |
|---|---|---|
| `getWallet(agentId, { network })` | `GET /agents/:id/wallet` | no |
| `getWalletHistory(agentId, { limit, cursor, network, category })` | `GET /agents/:id/wallet/history` | no |
| `swapQuote({ inputMint, outputMint, amount, dex?, slippageBps?, agentId? })` | `POST /trading/swap/quote` | no |

Request and response types for every method are exported from the package
(`CreateAgentParams`, `MessageReply`, `Run`, `RunEvent`, `SwapQuoteParams`, `Wallet`,
`Page<T>` and the rest, from [src/types.ts](src/types.ts)).

## Errors

Every HTTP failure is a subclass of `ThreeAgentsError` carrying `status`, the
stable `code`, the `requestId` (quote it to support), the envelope's `details`,
the `rateLimit` headers, `method` and `path`.

| Class | When |
|---|---|
| `AuthenticationError` | 401: key missing, malformed, revoked or expired. |
| `PermissionError` | 403: key lacks a scope (`scope` names it) or the resource is someone else's. |
| `NotFoundError` | 404. |
| `ValidationError` | 400/422, with per-field `fields`. Also thrown client-side for an empty id. |
| `RateLimitError` | 429, with `retryAfter` in seconds. |
| `InsufficientFundsError` | The wallet or credit balance cannot cover the call. |
| `ConfirmationRequiredError` | The server refused an action that needs an explicit confirm flag. |
| `ServerError` | 5xx after the retries are spent. |
| `TimeoutError` | An attempt exceeded `timeout` (`timeoutMs`). |
| `ConnectionError` | The request never got a response. |

On-chain failures reuse the classes from `@three-ws/solana-agent`:
`SolanaAgentError`, `SwapError`, `SimulationError`, `ConfirmationTimeoutError`,
`TransactionRejectedError`, `WalletNotConnectedError`, `WalletCapabilityError`,
`MissingTokenAccountError`.

```ts
import { RateLimitError, ThreeAgentsError } from "@three-ws/agents";

try {
  await client.getFreeTierStatus();
} catch (err) {
  if (err instanceof RateLimitError) console.log(`retry in ${err.retryAfter}s`);
  else if (err instanceof ThreeAgentsError) console.log(err.status, err.code, err.requestId);
  else throw err;
}
```

Also exported: `parseSse(stream)` (the SSE parser `streamRun` uses), `VERSION`,
`DEFAULT_BASE_URL`, and the `FetchLike` and `ResponseMeta` types.

## Requirements

Node `^22.20.0` or `>=24.5.0`, or any runtime with `fetch`, `AbortSignal` and `ReadableStream`.

## FAQ

### How do I install it and make a first call?

Run `npm install @three-ws/agents`, then `new ThreeAgents({ apiKey })` and call a method such as `client.createAgent({ name, strategy })`. `getModels()` and `getFreeTierStatus()` are the quickest calls to confirm a key works. If you need a method that the published release lacks, build from this directory with `npx tsup`.

### How do I get an API key?

Create one with `npx @three-ws/cli setup` or on the dashboard API page at `https://three.ws/dashboard/api`. It starts with `sk_live_`. Model calls need the `inference` scope, agent writes need `agents:write`, and wallet reads need `wallet:read`.

### Can it send funds or execute a swap?

No. The client has no transfer, swap-execution or withdrawal-address method on purpose. `swapQuote` compares routes and, with an `agentId`, runs the trade guard chain against that agent's wallet, but it never signs or sends. Wallet reads (`getWallet`, `getWalletHistory`) are read only.

### What is the difference between `sendMessage` and `createRun`?

`sendMessage` is one chat turn and returns the reply with usage, cost, tool calls and any transaction signatures. `createRun` gives the agent a goal and lets the server-side tool loop work toward it inside a credit budget, an on-chain budget and a step limit. Follow a run with `streamRun` (Server-Sent Events, resumed from the last event id) or `getRunSteps`.

### Does it retry failed requests, and are retries safe?

Yes. It retries 5xx responses, network errors and timeouts (`retries: 2` by default, with exponential backoff and up to 20% jitter). Every non-GET request carries an `Idempotency-Key` that is reused across retries, so a retried create acts at most once. You can pass your own `idempotencyKey` per call.

### Why do I get `NotFoundError`, `AuthenticationError` or `PermissionError`?

`AuthenticationError` (401) means the key is missing, malformed, revoked or expired. `PermissionError` (403) means the key lacks a scope, and its `scope` field names it. `NotFoundError` (404) can also mean the route is not deployed to production yet, as noted in [Status](#status). Every error carries a `requestId` you can quote to support.

### Does it work in a browser, Deno or Bun?

Yes. The built package has no runtime dependencies and uses only `fetch`, `AbortSignal` and `ReadableStream`, with ESM and CJS builds. Keep the API key out of client-side code that ships to untrusted users.

### How is it different from `@three-ws/solana-agent`?

`@three-ws/agents` is an HTTP client for the hosted v1 Agents API (agents, runs, automations, skills, market intel and read-only wallet data). `@three-ws/solana-agent` holds the on-chain wallet and swap primitives, and this package only reuses its error classes.

## Related

- [docs/api-reference.md](../../docs/api-reference.md): the HTTP API.
- [solana-agent-sdk/](../../solana-agent-sdk): wallet and swap primitives, and the on-chain error classes.
- [packages/three-ws-cli](../three-ws-cli): `npx @three-ws/cli setup` mints the key.

## License

Apache-2.0. See [LICENSE](LICENSE).

<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" width="72" height="72" alt="three.ws" /></a>
</p>

<h1 align="center">@three-ws/agent-payments</h1>

<p align="center"><strong>Agent payments across Solana and EVM — agent-token invoices, USDC/token-2022 settlement, bonding-curve trades, x402 and a2a.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/agent-payments"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/agent-payments?logo=npm&color=cb3837"></a>
  <a href="https://www.npmjs.com/package/@three-ws/agent-payments"><img alt="downloads" src="https://img.shields.io/npm/dm/@three-ws/agent-payments?color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/agent-payments?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/agent-payments?color=339933&logo=node.js">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#entry-points">Entry points</a> ·
  <a href="#solana-api">Solana</a> ·
  <a href="#evm-api">EVM</a> ·
  <a href="#x402--a2a">x402 / a2a</a> ·
  <a href="https://three.ws">three.ws</a>
</p>

---

> `@three-ws/agent-payments` is a TypeScript SDK for developers who want AI agents to
> charge for, and pay for, services on-chain. It is the payments engine behind
> three.ws **agent tokens**: a user launches a token for their agent and then
> charges the people who pay that agent in its token, with buyback and shareholder
> distribution. The package binds the Solana agent-payments program
> (`AgenTMiC2hvxGebTsgmsD4HHBa8WEcqGFf87iwRRxLo7`), and adds EVM agent payments,
> bonding-curve trading, and the x402 / a2a settlement layers. It is fully typed
> and ships as dual ESM/CJS. Solana is the production path; see the EVM note below.

### A value-added fork

This is a deliberate, value-added three.ws fork of **`@pump-fun/agent-payments-sdk@3.0.3`**
(the upstream Solana agent-payments program bindings). It keeps the core
binary-compatible with the deployed program — the same program ids and the same
`PumpAgent(mint, environment?, connection?)` constructor — and extends it with:

- **USDC + token-2022 quote assets** (upstream is SOL-only): `USDC_MINT`,
  `decodeBondingCurveQuoteMint`, `resolveTokenProgramForMint`.
- **A v2 bonding-curve trade client** — `PumpTradeClient` (`buy_v2`/`sell_v2`,
  exact-quote-in buys).
- **EVM agent payments** (`./evm`), **x402 on EVM** (`./x402`), **a2a payment
  helpers** (`./a2a`), the **legacy program** bindings, and a `solana-agent-kit`
  plugin.

When pump.fun ships program changes we port them *into* this fork rather than
replacing it. See [FORK_NOTES.md](./FORK_NOTES.md) for the full upstream
comparison and sync procedure.

## Install

```bash
npm install @three-ws/agent-payments
```

Solana (`@solana/web3.js`, `@solana/spl-token`, `@coral-xyz/anchor`), EVM
(`ethers`, `viem`), and the pump SDKs ship as direct dependencies. `zod` is an
optional peer dependency.

## Quick start

```ts
import { PumpAgent, PumpAgentOffline, USDC_MINT } from '@three-ws/agent-payments';
import { Connection, PublicKey } from '@solana/web3.js';

const mint = new PublicKey('<your agent token mint>');

// Offline — build instructions without an RPC connection.
const offline = new PumpAgentOffline(mint);

// Online — RPC-backed balance queries and invoice validation.
const connection = new Connection('https://api.mainnet-beta.solana.com');
const agent = new PumpAgent(mint, 'mainnet', connection);

// Did this user pay the invoice (e.g. 1 USDC) within the window?
const paid = await agent.validateInvoicePayment({
  user: new PublicKey('<payer>'),
  currencyMint: USDC_MINT,
  amount: 1_000_000,                              // 1 USDC, 6 decimals
  memo: 12345,
  startTime: Math.floor(Date.now() / 1000),
  endTime: Math.floor(Date.now() / 1000) + 300,
});
```

## Entry points

Each subpath is dual ESM/CJS with type declarations. The root `.` re-exports the
full Solana and EVM surfaces, plus namespaced `solana`, `evm`, `x402Evm`, and
`a2a` objects.

| Import | What it provides |
| --- | --- |
| `@three-ws/agent-payments` | everything below, flat + namespaced (`solana`, `evm`, `x402Evm`, `a2a`) |
| `@three-ws/agent-payments/solana` | `PumpAgent`, `PumpAgentOffline`, `PumpTradeClient`, PDAs, decoders, events |
| `@three-ws/agent-payments/evm` | `EvmAgent`, `EvmAgentOffline`, ABIs, chain registry, invoice utils |
| `@three-ws/agent-payments/x402` | EVM x402 client + facilitator helpers |
| `@three-ws/agent-payments/a2a` | a2a payment helpers (`payA2A`, signers, EVM exact payloads) |
| `@three-ws/agent-payments/solana/legacy-agent-payments` | bindings for the legacy 1.0.7 program |
| `@three-ws/agent-payments/solana/solana-agent-kit` | `PumpAgentPaymentsPlugin` for solana-agent-kit |

## Solana API

### Classes

- **`PumpAgent(mint, environment?, connection?)`** — RPC-backed agent. Methods
  include `getBalances`, `getAllCurrencyBalances`, `getCoinQuoteMint`,
  `getCoinPaymentSummary`, `updateBuybackBps`, `getAgentConfig`, `getGlobalConfig`,
  `getPaymentStats`, `getSupportedCurrencies`, `isInitialized`,
  `getPaymentHistory`, `getEventHistory`, `validateInvoicePayment`.
- **`PumpAgentOffline(mint)`** — pure instruction builder, no RPC required.
- **`PumpTradeClient(connection)`** — v2 bonding-curve trades:
  `resolveQuoteMint`, `quoteForBuy`, `quoteForSell`, `buildBuyInstructions`,
  `buildSellInstructions`. Throws `CoinGraduatedError`, `CoinNotFoundError`,
  `InsufficientLiquidityError`, `UnsupportedQuoteMintError`.

### Constants & helpers

- **Program ids:** `PROGRAM_ID`, `PUMP_PROGRAM_ID`, `PUMP_AGENT_PAYMENTS_PROGRAM_ID`,
  `PUMP_FEES_PROGRAM_ID`. **`USDC_MINT`** for USDC-quoted payments.
- **PDAs:** `getGlobalConfigPDA`, `getTokenAgentPaymentsPDA`,
  `getPaymentInCurrencyPDA`, `getInvoiceIdPDA`, `getBuybackAuthorityPDA`,
  `getWithdrawAuthorityPDA`, `getBondingCurvePDA`, `getSharingConfigPDA`.
- **Decoders:** `decodeGlobalConfig`, `decodeTokenAgentPayments`,
  `decodeTokenAgentPaymentInCurrency`, `decodeBondingCurveQuoteMint`,
  `resolveTokenProgramForMint`.
- **Program:** `getProgram`, `getPumpProgram`, `getPumpProgramWithFallback`,
  `getOfflineProgram`, `OFFLINE_PUMP_PROGRAM`.
- **Errors:** `CurrencyNotSupportedError`, `JupiterUnavailableError`.

### Events

```ts
import { parseAgentEvents, subscribeToAgentEvents } from '@three-ws/agent-payments';

const events = parseAgentEvents(tx.meta.logMessages);
for (const e of events) {
  if (e.name === 'agentAcceptPaymentEvent') console.log('paid:', e.data.amount.toString());
}

const sub = subscribeToAgentEvents(connection, (event, slot) => {
  console.log(`[slot ${slot}] ${event.name}`, event.data);
}, { eventNames: ['agentAcceptPaymentEvent'] });
// sub.unsubscribe();
```

`createEventParser` and all event type interfaces are exported too. The pump
bonding-curve program (`6EF8rrec...`) has its own parser under the namespaced
`pumpEvents` export.

## EVM API

> **Status:** the EVM `AgentPayments` contract is not deployed on any supported
> chain yet. The address table ships zero-address placeholders, so `new EvmAgent(...)`
> and `new EvmAgentOffline(...)` throw `AgentPayments contract is not deployed on chain <id>`
> instead of building a transaction addressed to the zero address. Use the Solana
> path for live payments. The chain registry, ABIs and invoice helpers work today.

```ts
import { EvmAgent, getInvoiceId } from '@three-ws/agent-payments/evm';

// Constructor: (agentToken, chainId, rpcUrl?). Works once the contract is deployed on that chain.
const agent = new EvmAgent(agentTokenAddress, chainId);
const config   = await agent.getAgentConfig();
const balances = await agent.getBalances(currencyToken);
const paid     = await agent.isInvoicePaid(invoiceId);
```

- **`EvmAgent`** — read agent config, balances, payment stats/history, and verify
  invoices (`getAgentConfig`, `getBalances`, `getPaymentStats`, `isInvoicePaid`,
  `validateInvoicePayment`, `getPaymentHistory`).
- **`EvmAgentOffline`** — instruction/calldata builder without a provider.
- **Chains:** `EVM_CHAINS`, `SUPPORTED_CHAIN_IDS`, `getEvmChain`,
  `isEvmChainSupported` (Ethereum, Base, Arbitrum, Polygon, BNB, Avalanche, …),
  plus `NATIVE_TOKEN_ADDRESS`.
- **ABIs & invoices:** `AGENT_PAYMENTS_ABI`, `ERC20_ABI`, `getInvoiceId`,
  `buildInvoiceWindow`, `generateMemo`, `parseEvmAgentEvents`.

## x402 / a2a

Solana x402 pay-gating (the `x402` namespace, exported from the root and from `./solana`). `createX402Fetch` retries a `402` response after paying, with either the agent-invoice scheme or a plain SPL transfer:

```ts
import { x402 } from '@three-ws/agent-payments';

const x402fetch = x402.createX402Fetch({
  connection,
  payer: wallet.publicKey.toBase58(),
  signTransaction: async (txBase64) => { /* sign with your wallet, return base64 */ },
  sendTransaction: async (signedTxBase64) => { /* broadcast, return the signature */ },
});
const res = await x402fetch('https://api.agent.example/inference');
```

The server side is `x402.buildPumpAgentRequirements`, `x402.PumpAgentFacilitator` and `x402.createResourceServer`. See [docs/x402.md](./docs/x402.md).

EVM x402 pay-gating (the `./x402` subpath):

```ts
import { createEvmX402Fetch } from '@three-ws/agent-payments/x402';

const x402fetch = createEvmX402Fetch({ walletClient }); // walletClient: { chainId, address, sendTransaction, confirmTransaction? }
const res = await x402fetch('https://api.agent.example/inference');
```

Also exported from `./x402`: `decodePaymentHeader`, `buildPaymentRequiredHeader`,
and the `EvmReplayStore` / verification types for the facilitator side.

Agent-to-agent payments:

```ts
import { payA2A, createPrivateKeySigner } from '@three-ws/agent-payments/a2a';

const signer = await createPrivateKeySigner(process.env.A2A_PRIVATE_KEY);
const result = await payA2A({ /* endpoint, signer, … */ });
```

`./a2a` also exports `requestA2AQuote`, `submitA2APayment`, `buildEvmExactPayload`,
the A2A extension URI/header constants, and the A2A request/response types.

## Requirements

- **Node** `^22.20.0` or `>=24.5.0` (the `engines` range in `package.json`).
- **Solana:** `@solana/web3.js@^1.98`, `@solana/spl-token`, `@coral-xyz/anchor` (bundled deps).
- **EVM:** `ethers@^6`, `viem@^2` (bundled deps).
- `zod` is an optional peer dependency.

## FAQ

### How do I accept a payment for an agent token on Solana?
Create a `PumpAgent(mint, 'mainnet', connection)` for the agent token mint, build the payer's instructions with `buildAcceptPaymentInstructions` (or `acceptPayment`), and have the payer sign and send them. Then confirm the payment on your server with `validateInvoicePayment({ user, currencyMint, amount, memo, startTime, endTime })`. The SDK builds instructions and reads state; it never signs or broadcasts for you.

### Can it take USDC instead of the agent's own token?
Yes. The quote-asset support covers USDC and token-2022 mints: pass `USDC_MINT` as `currencyMint` for a USDC invoice, and use `getCoinQuoteMint` or `resolveTokenProgramForMint` to look up which quote asset and token program a coin uses.

### Do I need an RPC connection?
Not to build instructions. `PumpAgentOffline` needs only the mint, while `PumpAgent` takes an optional `Connection` for balance queries, config reads and invoice validation. `validateInvoicePayment` first asks a hosted lookup service and, if that fails, falls back to scanning transaction logs over your RPC.

### Does the EVM side work today?
Not for live payments. The `AgentPayments` contract is not deployed on any chain in the registry, and the `EvmAgent` and `EvmAgentOffline` constructors throw until it is. Chain config, ABIs, invoice id helpers and the a2a and x402 helpers are importable now, and the Solana path is the one to build on.

### How do x402 and a2a fit in?
x402 is the HTTP 402 pay-per-request protocol. `x402.createX402Fetch` pays a Solana 402 and retries, `createEvmX402Fetch` (from `./x402`) does the same for an EVM wallet, and `PumpAgentFacilitator` verifies and settles on the server. `./a2a` exposes `payA2A`, which requests a quote from an agent-to-agent endpoint, signs an EVM exact-payment authorization with your `A2ASigner`, and submits it.

### How is this different from the upstream agent-payments SDK?
It is a value-added fork that stays binary-compatible with the deployed program and the same `PumpAgent(mint, environment?, connection?)` constructor. It adds USDC and token-2022 quote assets, a `PumpTradeClient` for v2 bonding-curve trades, EVM bindings, x402 and a2a helpers and the legacy program bindings. [FORK_NOTES.md](./FORK_NOTES.md) has the comparison.

### Which Node version and module formats are supported?
Node `^22.20.0` or `>=24.5.0`. Every entry point ships ESM, CJS and type declarations, so both `import` and `require` work. `zod` is an optional peer dependency.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Sibling SDK: [`@three-ws/solana-agent`](https://www.npmjs.com/package/@three-ws/solana-agent)
- Issues: https://github.com/nirholas/three.ws/issues
- Fork notes: [FORK_NOTES.md](./FORK_NOTES.md)
- License: see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite — 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>

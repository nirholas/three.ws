<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" width="72" height="72" alt="three.ws" /></a>
</p>

<h1 align="center">@three-ws/agent-runtime</h1>

<p align="center"><strong>The three.ws agent engine - a plan/execute decision loop with a seven-layer guard chain, a tamper-evident action ledger, and a multi-step transaction pipeline.</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#the-guardchain">GuardChain</a> ·
  <a href="#the-decision-loop">Decision loop</a> ·
  <a href="#action-ledger">Action ledger</a> ·
  <a href="https://three.ws">three.ws</a>
</p>

---

`@three-ws/agent-runtime` is a Node.js library for developers building tool-calling AI agents that lets them run a plan/execute decision loop and check every tool call against seven enforcement layers (blacklist, human approval, capability, permission, trade guard, spend envelope, x402 budget) before it runs.

> The runtime that sits between a model and anything irreversible. The
> **decision loop** turns an LLM into an agent (plan, call tools, pause for
> humans, finish); the **GuardChain** composes every enforcement layer into one
> deterministic verdict with a per-layer trace; the **action ledger** makes the
> resulting history tamper-evident. It is pure engine: no chain SDKs, no
> database, no HTTP - every external fact is injected, which is why the same
> code path serves the live `/api/agent/guard` preflight, simulators, and
> tests. Powers the transaction-guard preflight in [three.ws/chat](https://three.ws/chat).

## Why

An agent that can call `solana_transfer` is one bad tool call away from an
empty wallet. Most stacks scatter their defenses: an approval modal here, a
spend cap there, a blacklist somewhere else - each invoked from a different
place, with different inputs, and *nothing that can answer which layer would
stop a given call, or which layers would silently not evaluate it at all*.
A guard that never runs looks exactly like a guard that passed.

This package makes enforcement composable and observable:

| Piece | What it does |
|---|---|
| `AgentRuntime` | Plan → execute loop: `call_llm`, `call_tool`, batches, `finish`, and three human-in-the-loop instructions (`approve` / `prompt` / `select`), with cost limits, interrupts, and resume |
| `GeneralChatAgent` | The default "brain": routes phases to instructions, splits tool calls into execute-now vs. needs-approval, compresses context when it outgrows the window |
| `GuardChain` | Runs all seven layers over one call, returns decision + per-layer trace + **blind spots** (enforcement that should have applied but didn't) + a coverage score |
| `TradeGuard` | Default domain guard: tier per-tx caps, rolling 24h/7d windows, auto-execute ceiling, MEV slippage clamp, protocol audit lookup |
| `SpendGuard` | Per-agent spend envelope: per-tx / rolling / daily caps, reserve floor, token + destination firewall, custody-breach latch |
| `InterventionChecker` | Policy engine for human approval (`never` / `required` / `always`, argument-level rules, security blacklist) |
| `ActionLedger` | Hash-chained (sha256) append-only ledger primitives: `computeEntryHash`, `verifyChain`, drift audits |
| `TransactionPipeline` | Multi-step plan execution: dependency order, parallel independent steps, rollback on failure, approval gates |
| `DecisionJournal` | Fire-and-forget reasoning journal with an injected sink |
| Reasoning utilities | `SelfReflection` (structured retry prompts), `ExitDecisionEngine`, `ResponseQualityEvaluator`, `ToolRelevanceScorer`, token counting + context-compression checks |

## Install

```bash
npm install @three-ws/agent-runtime
```

ESM. Requires Node 22.20+ (or 24.5+), as set by `engines` in `package.json`. One runtime dependency (`tokenx`, for token estimation).

## Quick start

### Preflight a tool call through every guard layer

```js
import { GuardChain, SpendGuard, TradeGuard, createX402Hook } from '@three-ws/agent-runtime';

const chain = new GuardChain({
  defiGuard: new TradeGuard(),                       // tier caps + slippage clamp
  spendGuard: new SpendGuard({ perTxMaxUsd: 5_000 }), // hard envelope
  x402Hook: createX402Hook(5),                        // $5/hour autonomy budget
});

const verdict = await chain.evaluate({
  identifier: 'solana_swap',
  apiName: 'solana_swap',
  arguments: { inputMint: 'So11111111111111111111111111111111111111112', amount: 120, slippageBps: 300 },
  valueUsd: 18_400,
  userTier: 'pro',
});

verdict.decision;      // 'block'        ($18,400 is over the $5,000 per-tx envelope)
verdict.blockedBy;     // 'spend_guard'  the layer that decided it
verdict.modifiedArguments; // { ..., slippageBps: 100 }  (MEV clamp, still applied)
verdict.coverageScore; // 74   two layers were left unwired below
verdict.blindSpots;    // [CAPABILITY_UNWIRED, PERMISSION_UNWIRED]
```

The capability and permission layers report themselves as blind spots because
this chain was built without a `checkCapability` / `checkPermission` resolver.
Inject both (each an `async (request) => ({ allowed })` backed by your
capability-token and permission records) and the same call scores `100` with no
blind spots. Raise `perTxMaxUsd` above the notional and the decision becomes
`require_approval` instead of `block`, driven by the trade guard's
auto-execute ceiling.

The layer order is `security_blacklist → intervention → capability →
permission → defi_guard → spend_guard → x402`. The chain never
short-circuits: a call blocked by the spend envelope still reports the MEV
exposure the trade guard saw, and every layer that could not evaluate the
call says so instead of reading as "green".

### Run the decision loop

```js
import { AgentRuntime, GeneralChatAgent } from '@three-ws/agent-runtime';

const agent = new GeneralChatAgent({
  modelRuntimeConfig: { model: 'llama-3.3-70b-versatile', provider: 'groq' },
});
agent.modelRuntime = myStreamingLlm; // async generator: yields { content?, tool_calls? }
agent.tools = { get_price: async (args) => fetchPrice(args) };

let state = AgentRuntime.createInitialState({ operationId: 'op-1' });
state.messages.push({ role: 'user', content: 'What is SOL at?' });

const runtime = new AgentRuntime(agent);
let context;
while (state.status !== 'done' && state.status !== 'error') {
  const step = await runtime.step(state, context);
  state = step.newState;
  context = step.nextContext;
  if (state.status === 'waiting_for_human') break; // surface state.pendingToolsCalling to the user
}
```

When the user approves a pending call, continue with
`runtime.approveToolCall(state, approvedCall)`. `runtime.interrupt()` /
`runtime.resume()` cover cancellation.

### Verify a ledger

```js
import { computeEntryHash, verifyChain } from '@three-ws/agent-runtime';

// Each row is a ledger entry plus the two chain columns: `entryHash`
// (computeEntryHash(entry, prevHash)) and `prevHash`, the first seeded with
// LEDGER_GENESIS_HASH. verifyChain sorts by `seq`, so store order is fine.
const rows = await loadAgentLedger(agentId);
const result = verifyChain(rows);
result.valid;         // false if any historical row was edited or deleted
result.brokenAtIndex; // index of the first broken link, -1 when the chain is intact
result.brokenAtSeq;   // that row's `seq`, or null when intact
result.reason;        // why it broke (null when intact)
```

The hashed fields are fixed and ordered (`LEDGER_CANONICAL_FIELD_ORDER`:
`seq, ts, userId, agentId, event, target, amountWei, valueUsd, txHash, reason,
balanceBeforeWei, balanceAfterWei, network, detail`), so editing any one of
them after the fact breaks that row's link and every link after it.

## Registering your tools

The guard layers key off two module-level registries seeded with the three.ws
tool surface (`solana_transfer`, `solana_swap`, `pumpfunBuy`, ...). A host
adding a new fund-moving tool registers it at boot:

```js
import { registerFundMovingTool, registerMutatingApi } from '@three-ws/agent-runtime';

registerFundMovingTool('my_bridge_tool');
registerMutatingApi('executeBridgeV2');
```

An unregistered fund-moving tool is not "unguarded by design" - the GuardChain
reports it as a critical `TOOL_UNREGISTERED` blind spot.

## Where it runs on three.ws

- **`POST /api/agent/guard`** preflights tool calls for the chat client: the
  chat wallet tools (`solana_transfer`, `solana_swap`, `evm_*`, pump.fun
  trades) are evaluated through this exact chain before their tool body runs,
  a `block` verdict never reaches the wallet, and the transaction-approval
  modal renders the verdict (decision, warnings, unchecked blind spots).
- The server resolves SOL notionals (amount × live SOL price) before
  evaluating, so dollar caps compare against real numbers.

## Relation to `@three-ws/agent-guards`

[`@three-ws/agent-guards`](../agent-guards) is the *client* for the platform's
custodial wallet policy (it wraps `/api/agents/:id/trade` limits). This
package is the *engine*: it evaluates arbitrary tool calls before execution
anywhere - client wallets, custodial paths, simulators - and is what
`/api/agent/guard` runs. The custodial trade path keeps its own enforcement;
both speak the same language of per-tx/daily caps and deny-lists.

## Provenance

Core of the engine (decision loop, guard composition, spend envelope,
pipeline) was battle-tested in a sibling project of the same author and
ported here de-branded; the action ledger's hash-chain construction
originated in the three.ws economy master ledger, so this is that design
coming home. All chain-specific analysis was left behind: this package is
chain-agnostic by construction, and three.ws wires Solana-first specifics
(notional resolution, tool registries) at the edges.

## FAQ

### What is @three-ws/agent-runtime used for?

It sits between an LLM and tools that cannot be undone, such as a wallet transfer. It runs the agent loop (call the model, call tools, pause for human approval, finish) and evaluates each tool call through a seven-layer `GuardChain` that returns `allow`, `require_approval` or `block` with a per-layer trace.

### Does it call a model or a blockchain for me?

No. The package has no chain SDKs, database or HTTP client, and its only runtime dependency is `tokenx` for token estimates. You inject the model (`agent.modelRuntime`, an async generator), the tools (`agent.tools`) and any lookups such as capability or permission checks.

### What is a blind spot and why is my coverage score below 100?

A blind spot is a layer that should have evaluated a call but did not, for example when the chain was built without `checkCapability` or `checkPermission` resolvers (`CAPABILITY_UNWIRED`, `PERMISSION_UNWIRED`). `coverageScore` is the weighted share of applicable layers that actually ran, so wiring every layer scores 100. A fund-moving tool that was never registered shows up as a critical `TOOL_UNREGISTERED` blind spot.

### How do I add my own fund-moving tool to the guards?

Call `registerFundMovingTool('my_tool')` at boot, and `registerMutatingApi('myApiName')` for a mutating API name. Both are exported from the package root and extend the module-level registries that the guard layers read.

### Does the GuardChain stop at the first layer that blocks?

No. It always runs all seven layers in a fixed order (`security_blacklist`, `intervention`, `capability`, `permission`, `defi_guard`, `spend_guard`, `x402`) and picks the highest-severity status as the verdict. A call blocked by the spend envelope therefore still reports what the trade guard saw, such as a slippage clamp in `modifiedArguments`.

### How do I check that an action ledger was not edited?

Load the rows, each with its `entryHash` and `prevHash`, and pass them to `verifyChain(rows)`. It returns `valid`, plus `brokenAtIndex`, `brokenAtSeq` and `reason` for the first broken link. The 14 hashed fields are fixed in `LEDGER_CANONICAL_FIELD_ORDER`, and the chain starts from `LEDGER_GENESIS_HASH`.

### How is this different from @three-ws/agent-guards?

`@three-ws/agent-guards` is a client for the platform's custodial wallet limits. This package is the engine that evaluates arbitrary tool calls before they execute, in client wallets, custodial paths and simulators alike. It is what the `/api/agent/guard` preflight runs.

## License

Apache-2.0. See [LICENSE](./LICENSE).

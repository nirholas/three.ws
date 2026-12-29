<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/x402-mcp</h1>

<p align="center"><strong>Give any AI agent a self-custodial x402 wallet — discover, inspect, and pay any paid service in USDC from your own Solana key.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/x402-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/x402-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/x402-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/x402-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

`@three-ws/x402-mcp` is a Model Context Protocol (MCP) server that lets an AI agent in Claude Code, Claude Desktop, Cursor or any other MCP client find, price-check and pay x402 services in USDC (or $THREE) from the user's own Solana key. It runs over stdio, needs no account, and is for developers who want an agent to buy API calls without handing a custodian the money.

> A [Model Context Protocol](https://modelcontextprotocol.io) server that turns any AI assistant into an autonomous economic agent on the [x402](https://x402.org) network. Search the live bazaar for paid services, read an endpoint's price **before** committing money, and `pay_and_call` any x402 service in USDC — settled on Solana with **your own key**, never a custodial wallet.

This is the *buyer* side of the three.ws agent economy. The payment dance and Solana `exact`-scheme signing are handled by the real `@x402/*` libraries — nothing is mocked.

## Install

```bash
npm install @three-ws/x402-mcp
```

Or run with `npx`:

```bash
SOLANA_SECRET_KEY=<base58> npx @three-ws/x402-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add x402 --env SOLANA_SECRET_KEY=<base58> -- npx -y @three-ws/x402-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"x402": {
			"command": "npx",
			"args": ["-y", "@three-ws/x402-mcp"],
			"env": {
				"SOLANA_SECRET_KEY": "<base58 secret of the wallet that holds USDC>",
				"SOLANA_RPC_URL": "https://your-rpc-provider",
				"MAX_PAY_USD": "1"
			}
		}
	}
}
```

`SOLANA_SECRET_KEY` is only needed to **spend** (`pay_and_call`, and `x402_wallet` defaulting to your wallet). `find_services` and `inspect_endpoint` work with no key.

## Tools

| Tool               | Type          | What it does                                                                                              |
| ------------------ | ------------- | -------------------------------------------------------------------------------------------------------- |
| `x402_wallet`      | read-only     | A wallet's address + live SOL/USDC balance. Defaults to your signer wallet — confirm funds before paying. |
| `find_services`    | read-only     | Search the live x402 bazaar (PayAI + Coinbase CDP) for paid HTTP/MCP services with prices.                |
| `inspect_endpoint` | read-only     | Read any endpoint's 402 payment requirements (scheme, network, asset, price, pay-to) **without paying**.  |
| `pay_and_call`     | **execution** | Pay an x402 endpoint in USDC from your Solana key and return its result. Bounded by `MAX_PAY_USD`.        |
| `spending_report`  | read-only     | Totals of everything `pay_and_call` and the named tools below have paid, by merchant and by day.          |

Plus 17 named tools, one per fixed three.ws x402 service, each cheaper for a model to call correctly than composing a raw `pay_and_call(url)`: <!-- mcp-count-ignore -->

| Tool                     | Price   | Endpoint                        |
| ------------------------ | ------- | -------------------------------- |
| `weather_forecast`       | $0.001  | `/api/x402/weather-guard-forecast` |
| `weather_go_no_go`       | $0.002  | `/api/x402/weather-guard-decision` |
| `carbon_now`             | $0.001  | `/api/x402/carbon-now`           |
| `carbon_best_window`     | $0.002  | `/api/x402/carbon-best-window`   |
| `domain_rdap_check`      | $0.001  | `/api/x402/domains-check`        |
| `domain_rdap_check_bulk` | $0.005  | `/api/x402/domains-bulk`         |
| `research_search`        | $0.002  | `/api/x402/research-search`      |
| `research_paper`         | $0.003  | `/api/x402/research-paper`       |
| `research_bibliography`  | $0.005  | `/api/x402/research-bibliography` |
| `book_search`            | $0.001  | `/api/x402/books-search`         |
| `book_read`              | $0.01   | `/api/x402/books-read`           |
| `news_wire_search`       | $0.003  | `/api/x402/news-wire-query`      |
| `news_wire_poll`         | $0.002  | `/api/x402/news-wire-pulse`      |
| `transit_plan`           | $0.002  | `/api/x402/transit-plan`         |
| `transit_delays`         | $0.001  | `/api/x402/transit-delays`       |
| `places_search`          | $0.002  | `/api/x402/places-search`        |
| `places_detail`          | $0.002  | `/api/x402/places-detail`        |

Each takes the same arguments as its endpoint (see `src/tools.json` for the full schemas) and pays with the same `SOLANA_SECRET_KEY` / `session_token` settlement modes as `pay_and_call`, gated by the same `MAX_PAY_USD` cap and `REQUIRE_CONFIRM` flag. Prefer a named tool over `pay_and_call` whenever one exists for the endpoint you need: the fixed schema and stated price make the model far less likely to misdial the call.

### Safety

`pay_and_call` carries `destructiveHint: true`, so annotation-aware clients (Claude Code, Claude Desktop, Cursor) prompt before running it. Beyond the client hint, every payment is bounded server-side: it **probes the 402 first** and refuses if the price exceeds `max_usd` or `MAX_PAY_USD` (default $1) **before any money moves**, and with `REQUIRE_CONFIRM` on (default) the call refuses until re-issued with `confirm: true`. Only the Solana (`solana:*`) `exact`-scheme requirement is settled — with the key you control.

How the price is judged in self-custodial mode:

- The cap is checked against the payment that gets signed: its atomic amount, its mint and the token's real decimals. A `price`, token name or `decimals` sent by the seller is ignored. If the endpoint quotes the paying request differently from the probe, the same limits are applied to the new quote.
- Only USDC and $THREE are paid, recognised by mint. Any other asset is refused with `price_unknown`, as is an amount that cannot be read. The payment never switches to a token you did not choose.
- $THREE has no USD price here, so `max_usd` and `MAX_PAY_USD` cannot bound it. A $THREE payment needs a limit in $THREE, from `max_three` or `MAX_PAY_THREE`, and is refused with `token_limit_required` without one.

These caps are **per call**. Set `MAX_TOTAL_USD` to also bound the USDC this server process signs for in total; it starts again from zero when the server restarts, and it does not count $THREE or session payments. `confirm` and `max_three` are arguments the agent fills in, so they are not proof that a person approved: keep your client's own approval prompt on, set `MAX_PAY_THREE` if the wallet holds $THREE, and fund the wallet with only what you are willing to spend.

### Input parameters

**`x402_wallet`** — `address` (optional base58; defaults to the signer wallet).

**`find_services`** — `query` (required), `type` (`http` | `mcp`, default `http`), `network` (CAIP-2 filter), `max_price_usdc`, `limit` (1–100).

**`inspect_endpoint`** — `url` (required), `method` (`GET` | `POST`), `body` (object).

**`pay_and_call`**: `url` (required), `method` (`GET` | `POST`), `body` (object), `max_usd` (lowers the cap for this call), `max_three` (the most whole $THREE this call may spend, for `token: "three"`), `secret` (per-call signer override), `confirm` (must be `true` when `REQUIRE_CONFIRM` is on), `session_token`, `token`, `idempotency_key`.

It has two settlement modes:

- **Self-custodial (default).** Signs with `SOLANA_SECRET_KEY`, or the per-call `secret`. You hold the key.
- **Session-governed.** Pass `session_token`, a [three.ws Payment Session](https://three.ws/docs/payment-sessions) token, and the platform wallet signs on your behalf while enforcing that session's budget, host allowlist, and per-transaction cap. No private key needed. Solana USDC and Base USDC sessions are both supported, and `secret` and `token` are ignored in this mode. The price is checked against `max_usd` / `MAX_PAY_USD` first, on every USDC option the endpoint offers, but the platform then requests its own quote. Set `max_per_tx_usd` on the session to bound that one.

`token` selects the settlement asset: `usdc` (default), or `three` for $THREE when the endpoint advertises it and a $THREE limit is set. With `session_token`, `idempotency_key` is stored with the payment record. It does not stop a second payment, so check the session's payments before retrying a call that failed or timed out.

## Example

```jsonc
// inspect_endpoint — what does it cost? (no payment)
> { "url": "https://three.ws/api/x402/vanity?prefix=ab" }
{
  "ok": true, "paid": true,
  "accepts": [
    { "scheme": "exact", "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "asset": "EPjFW…", "price": 50000 }
  ],
  "payable_with_this_wallet": true
}

// pay_and_call — confirm:true required by default
> { "url": "https://three.ws/api/x402/vanity?prefix=ab", "confirm": true }
{ "ok": true, "paid": true, "payer": "Gx5E…", "price_usd": 0.05, "settlement": { … }, "result": { … } }
```

## Examples

Runnable, no-payment examples live in [`examples/`](./examples):

```bash
node examples/list-tools.mjs      # every tool with its full input schema
node examples/inspect-price.mjs   # find_services + inspect_endpoint on live data
```

Both spawn this server over stdio and hit the real bazaar. Neither reads a key or
calls `pay_and_call`, so nothing is signed and nothing is spent. See
[`examples/README.md`](./examples/README.md) for expected output.

## Protocol versions

`pay_and_call` speaks both x402 wire formats on the same Solana key: v2 (CAIP-2 network strings, e.g. `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`) and v1 (flat network strings, e.g. `solana`), the format most of the open x402 bazaar, and services built on the original `x402`/`x402-fetch` packages, still speak. When a seller advertises both, v2 is always preferred. Settlement receipts come back in the same shape (`success`, `transaction`, `network`, `payer`) regardless of which version paid, so nothing downstream needs to know which one was used.

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (the `engines` range in `package.json`).
- A Solana mainnet RPC endpoint (`https`; only `http://localhost` is allowed for dev). Public cluster works for reads; bring your own for payment traffic.
- To pay: a Solana wallet holding USDC, as a base58 `SOLANA_SECRET_KEY` (or per-call `secret`).

### Environment variables

| Variable            | Required     | Default                               |
| ------------------- | ------------ | ------------------------------------- |
| `SOLANA_SECRET_KEY` | to pay only  | —                                     |
| `SOLANA_RPC_URL`    | no           | `https://api.mainnet-beta.solana.com` |
| `MAX_PAY_USD`       | no           | `1`                                   |
| `MAX_PAY_THREE`     | no           | unset                                 |
| `MAX_TOTAL_USD`     | no           | unset                                 |
| `REQUIRE_CONFIRM`   | no           | `true`                                |
| `THREE_WS_BASE`     | no           | `https://three.ws`                    |
| `X402_MCP_LEDGER_PATH` | no         | `~/.three-ws/x402-mcp-ledger.jsonl`   |
| `THREE_WS_TIMEOUT_MS`  | no         | `60000`                               |
| `PAYMENT_SESSION_TOKEN` | no        | unset                                 |

`MAX_PAY_USD` caps one call in USDC, `MAX_PAY_THREE` caps one call in whole $THREE, and `MAX_TOTAL_USD` caps the USDC signed for by one server process across calls. See [Safety](#safety).

`THREE_WS_TIMEOUT_MS` is the per-request timeout in milliseconds for the three.ws API, the paid call and the session execute. `PAYMENT_SESSION_TOKEN` is used as the `session_token` for `pay_and_call` and the named tools when the call does not pass one.

`X402_MCP_LEDGER_PATH` points at the append-only JSON-lines file every settled payment (`pay_and_call` and the named tools) is recorded to; `spending_report` reads it back.

## FAQ

### How do I add this server to Claude Code, Claude Desktop or Cursor?

For Claude Code run `claude mcp add x402 --env SOLANA_SECRET_KEY=<base58> -- npx -y @three-ws/x402-mcp`. For Claude Desktop or Cursor add an `mcpServers` entry with `command: "npx"` and `args: ["-y", "@three-ws/x402-mcp"]`, as shown in Quick start. It speaks MCP over stdio, so any other stdio MCP client works the same way.

### Does it need an account or an API key?

No account and no API key. The only secret is `SOLANA_SECRET_KEY`, and only to spend: `find_services`, `inspect_endpoint`, `spending_report` and `x402_wallet` with an explicit `address` work without it. If you would rather not give the server a key at all, pass a three.ws Payment Session token as `session_token` (or set `PAYMENT_SESSION_TOKEN`) and the platform wallet signs within that session's budget.

### What does it cost?

The server is free and Apache-2.0 licensed. Each paid call costs whatever the endpoint charges, settled in USDC from your wallet (or in $THREE with `token: "three"` and a $THREE limit, when the endpoint offers it). The 17 named three.ws tools are priced from $0.001 to $0.01 per call, and `inspect_endpoint` shows the price of any other endpoint before you pay. <!-- mcp-count-ignore -->

### Can the agent spend more than I intended?

Not in one USDC call, but by default it can across several. `pay_and_call` refuses to sign a USDC payment over `max_usd` or `MAX_PAY_USD` (default $1), and a per-call `max_usd` can only lower that cap. There is no total by default: set `MAX_TOTAL_USD` to bound what one server run can sign for. $THREE is bounded by `MAX_PAY_THREE`, or by the agent's own `max_three` when that is unset. With `REQUIRE_CONFIRM` on (the default) it also refuses until the call is re-issued with `confirm: true`, but the agent sends that argument itself, so rely on your MCP client's approval prompt for a human decision. With a `session_token`, the session's own budget and per-transaction cap are the limits that bind.

### When should I use a named tool instead of `pay_and_call`?

Use a named tool such as `weather_forecast` or `book_read` whenever one covers the endpoint. Each is a fixed-endpoint, fixed-price wrapper around the same payment code, with a schema the model fills in more reliably than a raw URL. Use `pay_and_call` for any other x402 endpoint, ideally after `find_services` and `inspect_endpoint`.

### How do I see what my agent has spent?

Call `spending_report`. It reads the local JSON-lines ledger (`~/.three-ws/x402-mcp-ledger.jsonl`, or `X402_MCP_LEDGER_PATH`) and totals settled payments by merchant hostname and by UTC day, with optional `since` and `merchant` filters. It never touches the network or your key.

### What do `no_signer`, `confirm_required` and `over_cap` mean?

`no_signer` means no `SOLANA_SECRET_KEY`, per-call `secret` or `session_token` was supplied. `confirm_required` is the safety gate: re-issue the call with `confirm: true` once the user has approved the price. `over_cap` means the endpoint's price is above `max_usd` or `MAX_PAY_USD` (`max_three` or `MAX_PAY_THREE` for $THREE), so raise the cap deliberately or pick a cheaper endpoint.

`over_total_cap` means the call would go past `MAX_TOTAL_USD`. `token_limit_required` means a $THREE payment had no limit in $THREE. `price_unknown` means the endpoint asks for an asset this wallet does not know, or for an amount it cannot read.

## Links

- Homepage: https://three.ws
- MCP catalog: https://three.ws/docs/mcp
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0, see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite — 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>

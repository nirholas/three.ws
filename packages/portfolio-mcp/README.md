<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/portfolio-mcp</h1>

<p align="center"><strong>An AI agent's own trading state over MCP: portfolio value, PnL, live balances, the public trade feed, and one real write, a signed on-chain Solana transfer.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/portfolio-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/portfolio-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/portfolio-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/portfolio-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/portfolio-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server that gives an AI agent, and the developer running it, programmatic access to its **own** trading state over stdio: what it holds, how that value moves over time, a single token's position with live market data, the platform-wide feed of closed trades and their **realized PnL**, live on-chain balances for any wallet, a no-funds-move transfer preview, and one real write, a **signed Solana transfer** of SOL or any SPL token.

Reads hit the live three.ws API and Solana RPC, and nothing is mocked. The account-scoped reads run against the agent wallets **you own** (resolved from your three.ws session). The one write, `send_transfer`, signs **locally** with your own key and moves real funds on mainnet.

## Install

```bash
npm install @three-ws/portfolio-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/portfolio-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add portfolio -- npx -y @three-ws/portfolio-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"portfolio": {
			"command": "npx",
			"args": ["-y", "@three-ws/portfolio-mcp"],
			"env": {
				"THREE_WS_SESSION": "<your __Host-sid cookie>",
				"SOLANA_SECRET_KEY": "<base58 secret of the sending wallet>"
			}
		}
	}
}
```

`THREE_WS_SESSION` is only needed for the account-scoped reads; `SOLANA_SECRET_KEY` is only needed for `send_transfer` and `preview_transfer` (the preview reads the sending wallet's balances). The trade feed and on-chain balance reads work with no configuration at all.

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/portfolio-mcp
```

## Tools

| Tool                     | Type                  | What it does                                                                                                          |
| ------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `get_portfolio_summary`  | read · session        | Live holdings + USD value across every agent wallet you own, with a per-wallet breakdown. `snapshot: true` also writes one history point. |
| `get_portfolio_history`  | read · session        | Your total portfolio USD value over time, from stored snapshots, the performance chart.                            |
| `get_portfolio_asset`    | read · session        | One token deep-dive: which wallets hold it, your total amount/USD, plus live market data and a price-history chart.  |
| `get_trades_feed`        | read · public         | The platform-wide feed of closed positions and their **realized PnL**, newest exit first, filterable by coin.       |
| `get_wallet_balances`    | read · public         | Live on-chain SOL + SPL (incl. Token-2022) balances for any Solana address, straight from the RPC.                  |
| `preview_transfer`       | read · local signer   | Dry run of `send_transfer`: sender, recipient, exact base units, balances, recipient token-account rent, network fee, and any rule that would refuse it. Signs and sends nothing. |
| `send_transfer`          | **write · destructive** | Sign and broadcast a real, irreversible Solana mainnet transfer of SOL or any SPL token from your own wallet.      |

Everything reads live state (balances, feeds and broadcasts all move between calls), so no tool is idempotent. `send_transfer` is the only tool that moves funds, and the only one flagged destructive. `get_portfolio_summary` is annotated as a write only because `snapshot: true` stores a history point.

### Input parameters

**`get_portfolio_summary`**: `snapshot` (bool, default false; also persist a history point).

**`get_portfolio_history`**: `days` (1-365, default 90).

**`get_portfolio_asset`**: `chain` (`solana` | `evm`, required), `id` (`native` or the base58 mint / 0x contract, required), `days` (1 to 365, default 30), `chain_id` (optional EVM chain id: 8453 Base, 1 Ethereum, 42161 Arbitrum, 10 Optimism, 137 Polygon, 56 BNB, and the other chains the platform indexes). Leave `chain_id` off and the API prices the contract on whatever chain your wallets hold it on, defaulting to Base; set it when the same address exists on more than one chain.

**`get_trades_feed`**: `network` (`mainnet` | `devnet`, default mainnet), `window` (`1h` | `6h` | `24h` | `7d` | `30d` | `all`, default 24h), `min_pnl_pct` (default 10), `limit` (1-80, default 40), `cursor` (ISO timestamp for pagination), `mint` (filter to one coin).

**`get_wallet_balances`**: `address` (base58, required), `include_tokens` (bool, default true).

**`preview_transfer`**: the same `recipient`, `amount`, `mint`, `secret` and `priorityMicroLamports` as `send_transfer`, without `confirm`.

**`send_transfer`**: `recipient` (base58, required), `amount` (decimal string, required), `mint` (base58 SPL mint; omit / `native` for SOL), `secret` (base58, overrides `SOLANA_SECRET_KEY`), `priorityMicroLamports` (0-50,000,000), `confirm` (must be `true` to execute).

## Realized vs. live value

Two different questions, two different tools:

- **"What am I worth right now?"** `get_portfolio_summary` / `get_portfolio_asset`: live holdings priced in USD.
- **"How have my closed trades done?"** `get_trades_feed`: realized PnL per closed position (entry/exit in SOL, profit %, multiple, hold time).

## The write tool: `send_transfer`

`send_transfer` **broadcasts a real, irreversible transaction on Solana mainnet** and moves funds out of the signing wallet. It signs locally with the per-call `secret` or `SOLANA_SECRET_KEY`. The three.ws API never holds your key. Guardrails:

- **`confirm: true` required** while `REQUIRE_CONFIRM` is on (the default). The first call without it returns a refusal, not a broadcast.
- **`MAX_SOL_PER_TX`** caps native SOL sends (default 0.5 SOL).
- **`RECIPIENT_ALLOWLIST`**, when set, restricts the destination to a known set.
- The `mint` is **runtime input**: pass the `$THREE` mint or any SPL token you hold. No mint is hardcoded.

For an SPL transfer it reads the mint's decimals on-chain, verifies your balance, and auto-creates the recipient's associated token account when missing. On a confirmation timeout it returns `tx_unconfirmed` with the signature rather than silently retrying, so check a Solana explorer before resending to avoid a double-spend.

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`) and a Solana RPC.

### Environment variables

| Variable                | Required                  | Default                                 |
| ----------------------- | ------------------------- | --------------------------------------- |
| `THREE_WS_BASE`         | no                        | `https://three.ws`                      |
| `THREE_WS_TIMEOUT_MS`   | no                        | `20000`                                 |
| `THREE_WS_SESSION`      | for account-scoped reads  | none                                    |
| `SOLANA_RPC_URL`        | no                        | `https://api.mainnet-beta.solana.com`   |
| `SOLANA_SECRET_KEY`     | for `send_transfer`       | none                                    |
| `MAX_SOL_PER_TX`        | no                        | `0.5`                                   |
| `RECIPIENT_ALLOWLIST`   | no                        | none (any valid pubkey allowed)         |
| `REQUIRE_CONFIRM`       | no                        | `true`                                  |

`THREE_WS_SESSION` is the value of the `__Host-sid` cookie from a signed-in three.ws browser session. Treat it, and `SOLANA_SECRET_KEY`, like a password.

## FAQ

### How do I check my AI agent's portfolio and PnL from Claude Code or Cursor?
Add the server with `claude mcp add portfolio -- npx -y @three-ws/portfolio-mcp` (Claude Code) or an `mcpServers` entry that runs `npx -y @three-ws/portfolio-mcp` (Cursor, Claude Desktop). Set `THREE_WS_SESSION` to your `__Host-sid` cookie so `get_portfolio_summary`, `get_portfolio_history` and `get_portfolio_asset` can read the agent wallets you own.

### Which tools need a key or a session?
The three account-scoped reads need `THREE_WS_SESSION`. `get_trades_feed` and `get_wallet_balances` need nothing and work for any address. `send_transfer` and `preview_transfer` need `SOLANA_SECRET_KEY` (or a per-call `secret`) so the server can sign locally or read the sender's balances.

### Can the agent move my funds?
Only through `send_transfer`, and only with a key you supply. It signs locally and the three.ws API never sees the key. It refuses without `confirm: true` while `REQUIRE_CONFIRM` is on, caps native SOL sends at `MAX_SOL_PER_TX` (default 0.5 SOL), and honors `RECIPIENT_ALLOWLIST` when set.

### How do I see what a transfer will do before sending it?
Call `preview_transfer` with the same arguments. It signs and broadcasts nothing, and returns the sender, the exact base units, the sender's balances, any recipient token-account rent, the network fee, `would_execute` and a list of `blockers` such as `over_spend_cap`, `recipient_not_allowed`, `insufficient_balance` or `below_rent_exempt` (a SOL send that would leave the sender above 0 but under its rent-exempt minimum, which the network refuses). A new recipient token account is priced at the size the token program opens it: 165 bytes for classic SPL, 170 or more for Token-2022.

### What is the difference between portfolio value and realized PnL here?
`get_portfolio_summary` and `get_portfolio_asset` report live holdings priced in USD. `get_trades_feed` reports realized PnL on closed positions across the platform (entry and exit in SOL, profit percent, hold time), filterable by `mint` and `window`. They answer different questions, so a rising portfolio value does not imply a closed-trade profit.

### What does a `tx_unconfirmed` result mean?
The transfer was broadcast but confirmation timed out. The result carries the transaction signature, and the server does not retry. Check the signature on a Solana explorer before sending again, or you may send twice.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0. See [LICENSE](./LICENSE).

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite: 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>

<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/vanity-mcp</h1>

<p align="center"><strong>Read the three.ws vanity-address grind-bounty market + rarity gallery from any AI agent.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/vanity-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/vanity-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/vanity-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/vanity-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/vanity-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server, run over stdio, for AI assistants and developers who want the read and discovery side of the three.ws **vanity-address grind-bounty market**. Quote how hard a Solana vanity pattern is and what to escrow for it, appraise the rarity of any address, and browse the live bounty board, claimable queue, stats, leaderboard, config and the proof-of-grind gallery.

The market is secret-blind: a requester escrows a USDC bounty for a pattern, a fleet of independent workers grinds it in parallel, and the first to submit a verified key matching the pattern is paid on-chain — yet the found secret is sealed to the requester, so the worker earns the bounty without ever seeing the wallet. **Posting a bounty and claiming one are the x402-paid write paths on the HTTP API**; this MCP exposes the read/discovery + rarity surface. No API key, no signer, no payment — every call hits the public `/api/vanity` endpoints.

## Install

```bash
npm install @three-ws/vanity-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/vanity-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add vanity -- npx -y @three-ws/vanity-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"vanity": {
			"command": "npx",
			"args": ["-y", "@three-ws/vanity-mcp"]
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/vanity-mcp
```

## Tools

| Tool                 | Type      | What it does                                                                                          |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| `vanity_quote`       | read-only | Price a pattern: expected attempts, rarity tier, and an honest suggested USDC bounty. Idempotent.     |
| `vanity_appraise`    | read-only | Appraise any Solana address's rarity (pattern, score, bits, tier, attempts). Idempotent.             |
| `vanity_board`       | read-only | Browse the grind-bounty board — filter by status, sort by recency/reward/expiry, paginate.            |
| `vanity_open`        | read-only | List the claimable open-bounty queue workers poll.                                                    |
| `vanity_stats`       | read-only | Live market totals: open count, USDC escrowed, USDC paid out.                                         |
| `vanity_leaderboard` | read-only | Top grinders ranked by total USDC earned.                                                             |
| `vanity_config`      | read-only | Payout availability + asset/network metadata (settlement asset, decimals, networks, pricing band).   |
| `vanity_gallery`     | read-only | Browse the proof-of-grind rarity gallery — sort, filter by tier/length/substring, paginate.           |

`vanity_quote` and `vanity_appraise` are pure functions of their input (same pattern/address → same result), so they're marked idempotent. The other six read the live market and gallery.

### Input parameters

**`vanity_quote`** — `prefix` (optional Base58 prefix), `suffix` (optional Base58 suffix), `ignoreCase` (bool, default false). At least one of prefix/suffix is required.

**`vanity_appraise`** — `address` (required, Base58 32–44 chars), `prefixLen` (int, optional), `suffixLen` (int, optional).

**`vanity_board`** — `status` (`open` | `all` | `settled`, default `open`), `sort` (`recency` | `reward` | `expiry`, default `recency`), `limit` (1–100, default 24), `offset` (default 0).

**`vanity_open`** — `limit` (1–100, default 30).

**`vanity_stats`** — no params.

**`vanity_leaderboard`** — `limit` (1–100, default 10).

**`vanity_config`** — no params.

**`vanity_gallery`** — `sort` (`score` | `recency`, default `score`), `tier` (string), `minLength` (int), `contains` (string), `limit` (1–100, default 24), `offset` (default 0).

## Example

```jsonc
// vanity_quote
> { "prefix": "THREE" }
{
  "ok": true,
  "pattern": { "prefix": "THREE", "suffix": null, "ignoreCase": false },
  "difficulty": {
    "expectedAttempts": 11308763834,
    "rarityBits": 39,
    "tier": "mythic",
    "tierLabel": "Mythic",
    "accent": "#ff5db1",
    "expectedGrindSeconds": 7539
  },
  "oracle": {
    "floorAtomics": 50000,
    "suggestedAtomics": 2094216,
    "generousAtomics": 5235540,
    "maxAtomics": 5000000000,
    "expectedAttempts": 11308763834,
    "expectedGrindSeconds": 7539,
    "model": "58^effectiveLength @ refRate"
  },
  "band": { "floorAtomics": 50000, "maxAtomics": 5000000000, "decimals": 6, "asset": "USDC" }
}
```

## Examples

Runnable examples live in [`examples/`](./examples):

```bash
node examples/list-tools.mjs           # every tool with its full input schema
node examples/quote-and-appraise.mjs   # config + quote + appraise + stats, live
```

Both spawn this server over stdio and read the live market. Every tool here is
read-only, so nothing can be posted, claimed, or paid. See
[`examples/README.md`](./examples/README.md) for expected output.

## Requirements

- **Node.js ^22.20.0 or >= 24.5.0** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `20000`            |

## FAQ

### How do I install the vanity MCP server in Claude Code, Claude Desktop or Cursor?

For Claude Code run `claude mcp add vanity -- npx -y @three-ws/vanity-mcp`. For Claude Desktop or Cursor add an `mcpServers` entry with `command: "npx"` and `args: ["-y", "@three-ws/vanity-mcp"]`. It registers eight read-only tools over stdio.

### How do I find out how hard a Solana vanity address is, or what it costs?

Call `vanity_quote` with a `prefix`, a `suffix` or both (at least one is required). It returns the expected number of attempts, the rarity tier and bits, the expected grind time, and an oracle with a floor, suggested and generous bounty in USDC atomics (6 decimals). Add `ignoreCase: true` for a cheaper, less rare case-insensitive match.

### Can I see how rare an existing address is?

Yes. `vanity_appraise` takes a Base58 `address` (32 to 44 characters) and returns its pattern, score, bits, tier and expected attempts. You can override how many leading or trailing characters count as the pattern with `prefixLen` and `suffixLen`.

### Can this server post a bounty, claim one or move money?

No. Every tool is read-only, needs no key or signer, and makes no payment. Posting and claiming bounties are the x402-paid write paths on the three.ws HTTP API, and this package does not call them. `vanity_config` tells you whether on-chain payouts are configured before you post.

### Does the grinder ever see the wallet secret?

No. In this market the found secret is sealed to the requester, so a worker earns the USDC bounty without ever seeing the wallet. The first worker to submit a verified key matching the pattern is paid.

### What is the difference between vanity_board and vanity_open?

`vanity_board` browses bounties by status (`open`, `all` or `settled`) and sorts them by recency, reward or expiry, for people deciding what to post or watch. `vanity_open` lists only the claimable open queue that grinding workers poll.

### Which endpoints does it call and can I change them?

Every tool calls the public `/api/vanity` endpoints on `https://three.ws`. Set `THREE_WS_BASE` to point at a self-hosted or preview deployment, and `THREE_WS_TIMEOUT_MS` (default `20000`) to change the per-request timeout.

## Links

- Homepage: https://three.ws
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

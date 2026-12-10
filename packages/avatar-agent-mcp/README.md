<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/avatar-agent</h1>

<p align="center"><strong>An MCP server that turns any GLB into a 3D AI agent — inspect/validate/optimize models, then give one a Solana wallet, a voice, and pump.fun powers.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/avatar-agent"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/avatar-agent?logo=npm&color=cb3837"></a>
  <a href="https://www.npmjs.com/package/@three-ws/avatar-agent"><img alt="downloads" src="https://img.shields.io/npm/dm/@three-ws/avatar-agent?color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/avatar-agent?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/avatar-agent?color=339933&logo=node.js">
  <a href="https://modelcontextprotocol.io"><img alt="mcp" src="https://img.shields.io/badge/Model%20Context%20Protocol-✓-9945FF"></a>
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#setup">Setup</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#requirements">Requirements</a> ·
  <a href="https://three.ws">three.ws</a>
</p>

---

> `@three-ws/avatar-agent` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) stdio server for developers using Claude, Cursor or any MCP client, and it is two things at once. It is a general-purpose **3D toolkit**: `inspect_glb`, `validate_glb`, `optimize_glb`, `thumbnail_glb`, and `viewer_url` work on any GLB/glTF model, no avatar required, powered by `@gltf-transform/core` and Khronos's official `gltf-validator`. It is also a **3D AI agent in a box**: spawn a textured GLB avatar, give it a text-to-speech voice, hand it a Solana wallet, and run token launch operations (swaps, atomic bundled launches, creator-fee collection). Built and maintained by [three.ws](https://three.ws). Registry name: `io.github.nirholas/3D-AI-Agent-Avatar`.

For a lightweight, read-only avatar viewer (no wallet, no signing), see the sibling package [`@three-ws/avatar-mcp`](https://www.npmjs.com/package/@three-ws/avatar-mcp), which renders a live, rotatable on-chain avatar inline in the chat.

## Install

```bash
npm install @three-ws/avatar-agent
```

Run it directly with `npx` (no install needed) or install globally for the CLI:

```bash
npx -y @three-ws/avatar-agent          # MCP stdio server
npm install -g @three-ws/avatar-agent  # exposes `three-avatar-agent`
```

## Setup

Add the server to your MCP client. **Claude Code**, one line:

```bash
claude mcp add avatar-agent -- npx -y @three-ws/avatar-agent
```

**Claude Desktop / Cursor** (JSON config):

```json
{
	"mcpServers": {
		"avatar-agent": {
			"command": "npx",
			"args": ["-y", "@three-ws/avatar-agent"],
			"env": {
				"SOLANA_RPC_URL": "https://api.mainnet-beta.solana.com",
				"OPENAI_API_KEY": "sk-...",
				"REPLICATE_API_TOKEN": "r8_..."
			}
		}
	}
}
```

The 3D tools (`inspect_glb`, `validate_glb`, `optimize_glb`, `thumbnail_glb`, `viewer_url`) and `pump_snapshot` work with **no environment variables**. Voice, generation, and signing tools need the keys in [Requirements](#requirements). Restart your client after editing the config.

Inspect the full tool surface in a GUI:

```bash
npx -y @modelcontextprotocol/inspector npx -y @three-ws/avatar-agent
```

## Quick start

Once connected, ask your client in plain language:

> Inspect `https://three.ws/avatars/cz.glb` — how many triangles? Then validate it against the Khronos spec and optimize it with Draco.

Runs `inspect_glb` → `validate_glb` → `optimize_glb({ draco: true })`, returning the rewritten GLB inline with honest before/after sizes. Note that `cz.glb` already ships `EXT_meshopt_compression` + WebP textures, so re-encoding it with Draco reports a **negative** `savedBytes`: the pipeline never hides that, and an uncompressed source is where the wins actually are.

> Spawn the `cz` avatar, give him shades, mint him a `three`-prefixed Solana wallet, pull a snapshot of $THREE, and have him say "we're so back."

Runs `spawn_avatar` → `dress_avatar` → `wallet_create({ vanityPrefix: "three" })` → `pump_snapshot` → `speak`.

## Tools

All <!-- mcp-count:avatar-agent-mcp.tools -->24<!-- /mcp-count --> tools are free MCP tools: there is no per-call x402 charge. Tools marked **execution** sign and broadcast real Solana transactions that move real funds; configure your client's tool-approval flow for them.

Every tool ships [MCP tool annotations](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#tool-annotations): reads advertise `readOnlyHint: true`, and the four execution tools (`wallet_send`, `pump_buy`, `pump_launch`, `pump_collect_fees`) are flagged `destructiveHint: true`, so annotation-aware MCP clients prompt for confirmation before running them. The hints are advisory — the server-side `REQUIRE_CONFIRM` gate and spend caps (see [Safety](#safety)) apply regardless of client.

### 3D toolkit — works on any GLB, no avatar required

| Tool            | What it does                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect_glb`   | Mesh / material / texture / animation / skin breakdown, bounding box, vertex and triangle counts. `@gltf-transform/core`.                                              |
| `validate_glb`  | Runs Khronos's official `gltf-validator`; returns errors, warnings, infos, hints with JSON pointers.                                                                   |
| `optimize_glb`  | Dedup → prune → weld → optional Draco. Returns the rewritten bytes inline with before/after sizes and a signed `savedBytes` (negative when re-encoding an already-compressed model costs more than it saves). Draco- and meshopt-compressed inputs are decoded on read, so a compressed avatar works like any other.                                                                     |
| `thumbnail_glb` | Renders any GLB to a PNG via three.ws's hosted three-light rig + auto-framing camera. Returns base64 PNG inline.                                                       |
| `viewer_url`    | Builds a `three.ws/viewer?...` URL + paste-ready iframe for any GLB or avatar session (background, auto-rotate, camera preset or explicit orbit, AR mode, dimensions). |

### Avatar

| Tool              | What it does                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `list_avatars`    | Catalog of default GLB avatars (`default`, `cz`), accessories, and pose presets.                              |
| `list_animations` | Live fetch of three.ws's pose presets (T-pose, wave, thinker, jump, dance, warrior2, …) grouped by category.  |
| `spawn_avatar`    | Creates an avatar session from a preset or custom GLB URL. Returns a `sessionId`.                             |
| `dress_avatar`    | Applies accessories + a pose to a session.                                                                    |
| `render_avatar`   | Renders a posed avatar to a PNG — pose preset + camera orbit (theta/phi/radius) + ARKit-52 facial expression. |
| `generate_avatar` | Text/image-to-3D via Replicate (Hunyuan-3D). New session preloaded with the generated GLB.                    |

### Voice

| Tool    | What it does                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `speak` | Synthesizes speech in the avatar's voice — free NVIDIA Magpie TTS lane first (`NVIDIA_API_KEY`), OpenAI TTS backstop (`OPENAI_API_KEY`). Returns base64 audio the client plays. |

### Wallet

| Tool             | What it does                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `wallet_create`  | Generates a Solana keypair. Optional vanity grinder (`vanityPrefix: "three"`). Secret is returned once. |
| `wallet_balance` | Reads SOL + all SPL token balances (incl. Token-2022).                                                  |
| `wallet_send_preview` | Previews a `wallet_send`: sender, recipient, amount, network fee, balance before and after, and any rule that would refuse it. Signs nothing. |
| `wallet_send`    | Sends SOL on mainnet. **Execution.**                                                                    |

### pump.fun

| Tool                | What it does                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pump_snapshot`     | Live market snapshot: USD price (Jupiter), 24h volume + DEX (Dexscreener), pump.fun metadata, top-holder distribution. Pass `target: "three"` for $THREE when `THREE_MINT` is set. Read-only, no signer. |
| `pump_buy_quote`    | Quotes a `pump_buy` for the exact amount and slippage: SOL spent, expected and minimum tokens, price impact, route and fees. Signs nothing; pass its `quote_id` to `pump_buy`. |
| `pump_buy`          | Jupiter swap, direct or **Jito-bundled** (funder→buyer transfer + swap atomic). Accepts any runtime mint. **Execution.**                                                                                 |
| `pump_launch_preview` | Previews a `pump_launch`: funder and creator addresses, rent, dev buy, bundle tip, the funder's total and any rule that would refuse it. Signs, uploads and mints nothing. |
| `pump_launch`       | **Atomic launch** via Jito bundle: separate funder + creator wallets, both txs in the same block. Uploads metadata to pump.fun IPFS if no URI is supplied. **Execution.**                                |
| `pump_collect_preview` | Previews `pump_collect_fees`: the live fee vault balance, rent kept behind, the exact SOL that would reach the destination, and any rule that would refuse it. Signs nothing. |
| `pump_collect_fees` | **Atomic collect**: `collectCoinCreatorFee` + drain to a safe wallet in one tx inside a Jito bundle — resistant to a leaked creator key. **Execution.**                                                  |

### Identity

| Tool              | What it does                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `ens_sns_resolve` | Resolves `.eth` (ENS) and `.sol` (SNS) names to addresses, with reverse + favorite-domain lookups. SNS is read straight from the SPL Name Service accounts on your `SOLANA_RPC_URL`, so it depends on no third-party name service. |

## How atomic pump.fun works

The `pump_launch` and `pump_collect_fees` tools wrap two patterns:

- **Launch** — the create tx's `payerKey` is the **creator** wallet, so the on-chain `creator` field (which receives pump.fun creator fees forever) is the creator wallet. The creator does not need to hold SOL: the funder transfers rent + tip in Tx1 of the same Jito bundle. Either both txs land or neither does.
- **Collect** — even if a creator key is shared or leaked, collect-and-drain runs as a single tx inside a Jito bundle, so no competing collector can interleave a tx between `collectCoinCreatorFee` and the drain.

If you start hitting `Bundles must write lock at least one tip account`, the [Jito tip-account list](https://docs.jito.wtf/) has rotated.

These tools accept an arbitrary mint supplied at runtime — generic plumbing for launching and managing your own coin. **$THREE** (`FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`) is the only coin three.ws promotes.

## Requirements

- **Node** `22.20` or later on the 22 line, or `24.5` or later (the package `engines` range, `^22.20.0 || >=24.5.0`).

Per-tool environment variables (all optional — set only what you use):

| Variable                         | Required for                              | Notes                                                                                                                   |
| -------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SOLANA_RPC_URL`                 | All Solana ops                            | Defaults to `https://api.mainnet-beta.solana.com`. Bring your own (Helius / Quicknode / Triton) for production traffic. |
| `ETH_RPC_URL`                    | `ens_sns_resolve` (`.eth` lane)           | Strongly recommended. Without it ethers falls back to its shared community endpoints, which are throttled hard enough that `.eth` lookups routinely time out. `.sol` needs nothing here. Alias: `MAINNET_RPC_URL`. |
| `HELIUS_API_KEY`                 | `pump_snapshot` (enhanced)                | Adds exact supply + DAS data.                                                                                           |
| `NVIDIA_API_KEY`                 | `speak` (free lane)                       | NVIDIA NIM key (`nvapi-…`) — leads the TTS provider chain with Magpie TTS.                                              |
| `OPENAI_API_KEY`                 | `speak` (paid backstop)                   | Used against `api.openai.com/v1/audio/speech` when the free lane is unavailable.                                        |
| `REPLICATE_API_TOKEN`            | `generate_avatar`                         | Replicate text/image-to-3D.                                                                                             |
| `REPLICATE_TEXT_TO_AVATAR_MODEL` | `generate_avatar`                         | Pin a commercial-OK version, e.g. latest `tencent/hunyuan-3d-3.1`.                                                      |
| `SOLANA_SECRET_KEY`              | `wallet_send` / `pump_buy` default signer | Per-call `secret` args override. Alias: `FUNDER_SECRET`. Treat like cash.                                               |
| `THREE_MINT`                     | `pump_snapshot` / `pump_buy` shorthand    | Set so tools accept `target: "three"`. Defaults to the canonical $THREE mint.                                           |
| `MAX_SOL_PER_TX`                 | execution tools                           | Per-transaction spend cap in SOL. Default `0.5`.                                                                        |
| `REQUIRE_CONFIRM`                | execution tools                           | Default on: execution calls refuse until re-issued with `confirm: true`. Set `0`/`false` to disable.                    |
| `RECIPIENT_ALLOWLIST`            | execution tools                           | Optional comma-separated base58 pubkeys. When set, SOL destinations (`wallet_send`, the `pump_collect_fees` drain target) must be in the list. |
| `NAME_RESOLVE_TIMEOUT_MS`        | `ens_sns_resolve`                         | Budget for one lane of a name lookup. Default `15000`. Raise it when pointing at a slow self-hosted RPC.                |
| `VIEWER_BASE`                    | `viewer_url`                              | Defaults to `https://three.ws/viewer`. Override to point links at a self-hosted viewer.                                 |
| `THREE_WS_BASE`                  | hosted rendering / animation catalog      | Defaults to `https://three.ws`. Override only when self-hosting the three.ws backend.                                   |

## Safety

`wallet_send`, `pump_buy`, `pump_launch`, and `pump_collect_fees` execute real on-chain transactions. The server makes no judgment about inputs — with a valid signer it does exactly what it is told. Secrets are never logged or persisted; the secret from `wallet_create` is returned once.

Four layers keep that power in check:

1. **Tool annotations** — the four execution tools are flagged `destructiveHint: true`, so annotation-aware MCP clients (Claude Code, Claude Desktop, Cursor) surface a confirmation prompt before running them. Read-only tools are flagged `readOnlyHint: true` and can be safely auto-approved.
2. **Confirmation gate** — with `REQUIRE_CONFIRM` on (the default), every execution call returns `confirmation_required` until re-issued with `confirm: true`, independent of the client.
3. **Spend caps** — `MAX_SOL_PER_TX` (default 0.5 SOL) bounds every send, buy, tip, and drain server-side. Enforced in the signing libs themselves, so every path — direct, bundled, atomic — is covered.
4. **Recipient allowlist** — set `RECIPIENT_ALLOWLIST` and any SOL destination outside the list is refused before a transaction is built.

## Errors

A failed tool call returns an MCP error result (`isError: true`) whose text is a single JSON object — `{ "ok": false, "error": "<code>", "message": "…" }`, plus `status` or the on-chain `signature` when available:

| `error` | Meaning | Recovery |
| ------- | ------- | -------- |
| `confirmation_required` | An execution tool was called without `confirm: true` while `REQUIRE_CONFIRM` is on. Returned as a normal (non-error) result — a deliberate refusal, not a failure. | Re-issue the same call with `confirm: true`. |
| `over_spend_cap` | The requested SOL amount exceeds `MAX_SOL_PER_TX`. | Lower the amount, or raise `MAX_SOL_PER_TX` in the server env (you accept the risk). |
| `recipient_not_allowed` | `RECIPIENT_ALLOWLIST` is set and the destination isn't in it. | Send to an allowlisted address or extend the list. |
| `invalid_amount` | A zero, negative, or non-numeric SOL amount. | Pass a positive number. |
| `vault_too_small` / `nothing_to_drain` | `pump_collect_fees` found no (or dust-level) creator fees to collect. | Nothing to do — check back after more trading volume. |
| `simulation_failed` | The transaction failed Solana preflight simulation; nothing was broadcast. | The message carries the program logs — fix the underlying cause and retry. |
| `bad_rpc_url` / `insecure_rpc_url` | `SOLANA_RPC_URL` is malformed or plain-http on a non-localhost host. | Use an `https://` RPC endpoint (or `http://localhost` for a local validator). |
| `bad_policy_config` | `MAX_SOL_PER_TX` (or another policy var) is not a non-negative number. | Fix the env var value. |

Execution errors that occur after broadcast include the transaction `signature` so you can verify the final on-chain state before retrying — never assume a failed response means no funds moved.

## FAQ

### How do I add this MCP server to Claude Code, Claude Desktop or Cursor?
Run `claude mcp add avatar-agent -- npx -y @three-ws/avatar-agent` for Claude Code. For Claude Desktop or Cursor, add an `mcpServers` entry whose command is `npx` with args `["-y", "@three-ws/avatar-agent"]`, then restart the client. The server runs over stdio and registers all <!-- mcp-count:avatar-agent-mcp.tools -->24<!-- /mcp-count --> tools.

### Do I need an account or API key to use it?
No account is needed, and no tool charges per call. The five 3D tools (`inspect_glb`, `validate_glb`, `optimize_glb`, `thumbnail_glb`, `viewer_url`) and `pump_snapshot` work with no environment variables. Voice, avatar generation and signing tools need the keys listed in the Requirements table (`speak` needs `NVIDIA_API_KEY` or `OPENAI_API_KEY`, `generate_avatar` needs `REPLICATE_API_TOKEN`).

### Can it inspect or optimize a GLB that has no avatar or wallet?
Yes. `inspect_glb`, `validate_glb` and `optimize_glb` take any GLB or glTF model by URL and return mesh, material and texture counts, Khronos validator results, or a rewritten file with a signed `savedBytes`. `savedBytes` is negative when re-encoding an already-compressed model costs more than it saves.

### Does it spend real money, and how do I limit it?
The four execution tools (`wallet_send`, `pump_buy`, `pump_launch`, `pump_collect_fees`) sign and broadcast real Solana transactions. They refuse until the call is re-issued with `confirm: true` (`REQUIRE_CONFIRM`, on by default), are capped by `MAX_SOL_PER_TX` (default 0.5 SOL), and can be restricted to a destination list with `RECIPIENT_ALLOWLIST`. Each has a preview tool (`wallet_send_preview`, `pump_buy_quote`, `pump_launch_preview`, `pump_collect_preview`) that signs nothing.

### How is this different from `@three-ws/avatar-mcp`?
`@three-ws/avatar-mcp` is the lightweight, read-only viewer: no wallet and no signing. This package adds the 3D toolkit, voice, avatar generation, a Solana wallet and the execution tools, so it needs more configuration and carries real spend risk.

### Where is the wallet secret stored?
Nowhere. `wallet_create` returns the base58 secret once and the server does not persist it, so you must store it yourself. Avatar sessions are kept in memory only, so a restart of the server clears them.

### Why does `speak` return `not_configured`?
No text-to-speech provider key is set on the MCP server. Set `NVIDIA_API_KEY` for the free lane or `OPENAI_API_KEY` for the paid backstop in the `env` block of your client config, then restart the client. If both are set, the NVIDIA lane runs first and OpenAI is used when it fails.

## Links

- Homepage: https://three.ws
- Sibling package: [`@three-ws/avatar-mcp`](https://www.npmjs.com/package/@three-ws/avatar-mcp) — live, read-only avatar viewer for MCP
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

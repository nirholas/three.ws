# Wallet MCP key sign-in (prototype, not shipped)

**Status: prototype. Not shipped to users, not imported by the product, off by default. Ask Coinbase before shipping:** the server API it calls is undocumented and marked Experimental upstream, and whether third parties may use it is one of our open asks (listed in [coinbase-todo.md](../../docs/partners/coinbase-todo.md) and [coinbase-agentic-finance-plan.md](../../docs/partners/coinbase-agentic-finance-plan.md)).

## What it is

Coinbase Wallet MCP can turn any raw EVM key into a Coinbase Smart Wallet through EIP-7702, with no Coinbase account and with Coinbase paying the setup gas. This folder reimplements the client side of that sign-in so a new three.ws agent could get a working Base wallet in one step, the day Coinbase says third parties may use it. Agents keep their Solana wallet as the home rail either way; this would be an extra Base leg.

Protocol notes (every request and response, the signed bytes, open questions): [docs/partners/coinbase-wallet-mcp-byok-notes.md](../../docs/partners/coinbase-wallet-mcp-byok-notes.md).

## Files

| File | What it does |
|---|---|
| `byok.mjs` | `signIn({ account, projectId, baseUrl, transport })` builds and signs the login exactly as the upstream client does; `withSession(session, { account, transport })` gives `listTools`, `callTool` and `completeSetup` (checks and signs the sponsored EIP-7702 setup, then `submit_signature`); `eip7702SetupHashes`, `loginHash`, `checkChallenge`, `liveTransport`. |
| `cli.mjs` | `--dry-run` prints every request a sign-in sends, with real signatures, and sends nothing. No flag: prints the refusal and exits 2. `--live` sends (owner-gated, see below). |
| `fork-7702.mjs` | Proves our side of the setup on an anvil fork of Base mainnet: a fresh key delegates to the Coinbase Smart Wallet proxy, becomes its sole owner and runs a batched call. Touches no Coinbase server. |
| `test/byok.test.mjs` | No-network tests, including a byte-for-byte vector produced by running the upstream client's own login hash and `eip7702Hashes` once. |

## Run it

From the repo root (it uses the root `node_modules` for viem):

```bash
node --test prototypes/wallet-mcp-byok/test/*.test.mjs
node prototypes/wallet-mcp-byok/cli.mjs --dry-run
anvil --fork-url https://base-rpc.publicnode.com --chain-id 8453 --port 25562
RPC=http://127.0.0.1:25562 node prototypes/wallet-mcp-byok/fork-7702.mjs
```

`--dry-run` needs replies from the server to continue (the challenge, the tokens, the setup request). It builds those locally in the shape the upstream client checks and says so in its output; they are not Coinbase's replies.

## Going live (owner, after Coinbase answers)

```bash
node -e "console.log(require('viem/accounts').generatePrivateKey())" > ~/.config/three-ws/wallet-mcp-byok/test.key
chmod 600 ~/.config/three-ws/wallet-mcp-byok/test.key
node prototypes/wallet-mcp-byok/cli.mjs --live --key-file ~/.config/three-ws/wallet-mcp-byok/test.key
```

That registers the key with Coinbase Wallet MCP and sets it up as a smart wallet on Base, so it is the owner's call, once, with a fresh key, after Coinbase says third parties may use the API. Shipping it into agent creation is a separate decision after that.

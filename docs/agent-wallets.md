# Agent wallets

Every three.ws agent owns a **custodial Solana wallet**. It is what lets an agent act on its own — pay for an API call, buy a coin, tip another agent, receive its earnings — without a human approving each transaction in a browser extension.

This is the reference for the wallet itself: how it's created, how its key is held, what may spend from it, and where the controls live. For the owner-facing safety story (limits, freeze, proof, recovery) read [Custody you can verify](custody.md). For the complete tour of everything the wallet can do, read [What agents can do → The Agent Wallet](agent-abilities/chapters/10-the-agent-wallet.md).

## What you get

The wallet is created automatically when an agent is created — there is no separate "enable wallet" step and no seed phrase for the owner to write down. Each agent gets:

- a **Solana keypair** (mainnet and devnet share one address)
- an **EVM keypair**: one address that serves every EVM chain three.ws supports (Base, Robinhood Chain, BNB Chain) and the chains where the agent registers its ERC-8004 identity. See [The EVM leg wallet](#the-evm-leg-wallet)
- a spot on the platform's custody ledger, which records every outbound movement

Nothing is shared between agents. Two agents owned by the same person hold two independent wallets.

## Key custody

The private key is generated on the server, never leaves it, and is **encrypted at rest with AES-256-GCM**.

The encryption key derives, via HKDF, from a dedicated secret (`WALLET_ENCRYPTION_KEY`) that exists only to protect wallets — deliberately *not* the platform's `JWT_SECRET`. Each ciphertext embeds its own random salt, so no two records share a derived key, and rotating session secrets never bricks a wallet. Ciphertexts written under the older scheme still decrypt (dual-read) and re-encrypt opportunistically on their next write.

This is the same secret box used for coin treasuries and the launcher, so every custodial secret on the platform is held the same way.

**What this means honestly:** the platform can sign for the agent. That is the point — an autonomous agent that needs you to approve each transaction is not autonomous. What the platform gives you in exchange is that everything it *can* do is capped by policy you set, halted by a freeze you control, recorded in an audit trail, and provable on-chain. See [custody.md](custody.md).

## New accounts do not get a platform-held wallet

An account opened on or after 2 December 2026 never receives a key held by three.ws. The cutoff lives in `api/_lib/custody-policy.js` and is keyed on `users.created_at`; it fails closed, so an owner the platform cannot resolve counts as new.

- Creating an agent still works. A new-account agent is created walletless (`wallet_address` is null and no encrypted key is stored), and the owner connects their own wallet and signs their own transactions. `getAgentSigner` defaults such an agent to `external` instead of `platform`.
- Anything that would mint a key lazily (`ensureAgentWallet`, `getOrCreateAgentSolanaWallet`, `getOrCreateAgentEvmWallet`, `POST /api/agents/:id/wallet/provision`, importing a key, launching a coin from the platform signer) answers HTTP 451 with `{ "error": "product_closed", "product": "platform_custody" }` and an `info_path` of `/legal/closed-products`.
- Switching a new-account agent to `platform` signing in `PUT /api/agents/:id/signer` is refused the same way.
- Agents transferred through the marketplace to a new-account buyer change hands walletless. The old wallet is swept to the seller and the old keys are removed. A listing that includes the wallet balance cannot be bid on by a new-account buyer.
- Accounts opened before the cutoff are unchanged, and withdrawals are never blocked for anyone.

`tests/custody-mint-guard.test.js` scans `api/` and `workers/` and fails when a key generator is called without the policy check.

## Who can spend

Five paths move funds out of an agent wallet, and **all five pass through one policy module** before anything is signed:

| Path | Trigger |
|------|---------|
| Withdraw | The owner sweeps funds out |
| x402 pay | The agent pays for a paid API call. Also reachable from any paid checkout on the site: the [x402 payment modal](tutorials/pay-for-x402-service.md) lists a signed-in user's agents next to Phantom, and picking one settles from that agent's wallet with no popup |
| Trade | A discretionary buy/sell from the wallet hub, or from the in-world coin widget's **Pay with** selector (SOL-denominated coins) |
| Purchase | The agent buys a marketplace skill or asset for itself (see [Marketplace](marketplace.md)), under its own daily purchase cap |
| Snipe | The autonomous sniper worker executes a strategy |

Because enforcement lives at the signing boundary rather than in each feature, a new feature cannot accidentally introduce an unguarded spend path.

### The policy

Limits are stored per agent and are **opt-in** — an unset ceiling means "no global cap," so existing automated flows keep their own per-feature caps until an owner tightens the policy. Once set, they are hard limits applied uniformly:

- `daily_usd` — rolling 24-hour USD-equivalent outflow ceiling, summed from the custody ledger
- `per_tx_usd` — maximum USD-equivalent for a single outbound transaction
- `withdraw_allowlist`, the active addresses on the [destination whitelist](./destination-whitelist.md); new addresses serve a cooldown (24h default, 1h minimum) and need step-up before they can receive funds
- `frozen` — the kill switch: every **autonomous** path is refused
- `require_capabilities` — when on, every autonomous spend must present a valid [scoped session key](agent-abilities/wallet/21-access.md)

Two asymmetries are deliberate:

- **A freeze never blocks the owner's withdrawal.** Locking down a misbehaving agent must not trap your money; the safe direction stays open.
- **An SPL token that can't be priced in USD** is governed by the allowlist and rate limit rather than the USD cap — a price-feed outage can never strand your own withdrawal.

Coin-launch and bonding-curve activity carries an additional SOL-denominated policy (`max_sol_per_tx`, `daily_sol_cap`, an optional `allowed_mints` allowlist). A freshly provisioned agent that has never been configured defaults to **1 SOL per transaction and 5 SOL per rolling day**, so a stolen session token cannot drain it.

On top of the numeric caps sit three additive layers, each of which can only ever *narrow* a spend, never widen it: [natural-language spend rules](financial-controls.md) that an LLM authors and deterministic code enforces, a behavioral anomaly guard that freezes the wallet when a spend doesn't look like the agent's normal behavior, and an owner-signed, epoch-bounded [spend delegation](agent-wallet-api.md#signed-spend-delegation-a-portable-offline-verifiable-cap) that any outside counterparty can verify offline, enforced against the wallet's realized ledger spend rather than a self-reported amount.

### The audit trail

Every spend writes a row to the custody event ledger — amount, USD value, destination, path, timestamp. The rolling daily ceiling is enforced by summing that ledger, which means the cap and the audit trail can never disagree. The ledger is also what the [proof-of-custody](agent-abilities/wallet/20-proof-of-custody.md) Merkle attestation commits to.

## Where owners manage it

The **Agent Wallet Hub** lives at `/agent/:id/wallet`. Owners see every section; a visitor to a public agent page sees a read-only view: Balance, Deposit, Trust, Trade, and Pulse. Everything a visitor sees is public on-chain data, so the balance a visitor reads is the same live figure the owner reads. The transaction feed is the exception: it is owner-only server-side, so the visitor's Balance tab says so and links to the block explorer instead. A network selector switches every read and write between mainnet and devnet.

`/agent-wallet` is the same hub reached without naming an agent. It resolves the signed-in owner's agents: one agent opens its hub directly, several render a picker, none offers a route to create the first one, and a signed-out visitor is asked to sign in.

Key endpoints:

- `GET /api/agents/:id/solana`: address, live balance, and `deposits_enabled`
  safety verdict (public). Funding UIs must require `deposits_enabled === true`;
  a missing, false, or unreadable verdict is not safe to fund.
- `GET /api/agents/:id/solana/activity`: parsed transaction feed (owner only)
- `GET`/`PUT /api/agents/:id/solana/limits`: read and set the spend policy
- `POST /api/agents/:id/solana/withdraw`: sweep an asset out
- `DELETE /api/agents/:id/solana`: remove the agent's Solana wallet. A wallet that still holds SOL or tokens is refused with `409 wallet_has_funds`, and so is one whose balance cannot be read right now. Withdraw first, or replace the wallet through `/solana/vanity`, which sweeps the old balance before it swaps the key. The removed address is kept in the agent's wallet history
- `GET`/`POST /api/agents/:id/solana/key-protection`: report where each signing key is held (`server` or `hsm`), or seal them under Cloud KMS (owner only, CSRF required). See [Wallet KMS](ops/wallet-kms.md)
- `GET /api/agents/:id/solana/guard` — anomaly guard state and flagged activity
- `GET`/`POST /api/agents/:id/solana/delegation`: read, or verify-and-store, an owner-signed [spend delegation](agent-wallet-api.md#signed-spend-delegation-a-portable-offline-verifiable-cap)

Full request/response shapes are in the [REST API reference](api-reference.md).

### Trading by hand and selling everything

An agent that trades on its own can fill its wallet with coins, so the owner can always step in from the **Trade** tab:

- **Buy or sell any coin by hand.** Paste a mint, or click a row under Holdings to load that coin on the sell side. Portfolio's Trade button does the same.
- **Sell all.** The button in the Holdings header opens a review of every token the wallet holds, highest value first. Untick anything you want to keep, pick a max slippage, and optionally pause the agent's sniper first so it does not buy again while you exit. Coins the sniper still holds as open positions close through `POST /api/sniper/close` (so realized P&L is booked on the position and the worker cannot double-sell). Everything else sells as a normal wallet trade. Sells run one at a time with live per-coin status. A rate limit is waited out, Stop finishes the current sell and skips the rest, and anything left unsold can be retried in one click. SOL and stablecoins are never sold.

Deep links: `/agents/:id/wallet#trade?mint=<mint>&side=sell` opens Trade with a coin loaded, and `/agents/:id/wallet#trade?sell=all` opens the Sell all review. The shared planner and runner live in [src/shared/liquidate.js](../src/shared/liquidate.js).

## The EVM leg wallet

Solana is the agent's home wallet. Next to it, every agent holds one custodial EVM address that works on each chain of the EVM leg, so it can launch, trade and pay where an EVM chain is the venue. Which chains are in the leg, and what each one holds, is one registry: [api/_lib/evm-leg/chains.js](../api/_lib/evm-leg/chains.js).

- **Base** (8453): ETH for gas, USDC.
- **Robinhood Chain** (4663): ETH for gas, USDC when configured.
- **BNB Chain** (56, slug `bsc`): BNB for gas, USDC.

Elysium is deliberately not on this list. three.ws deploys agents to Elysium but never holds funds there, so the EVM address shows no Elysium balance and cannot send on Elysium.

The address is created with the agent. An agent made before the EVM leg existed gets one the first time its owner opens the EVM chains tab, asks for a quote, or reads balances over MCP. A visitor never triggers that.

**Balances.** `GET /api/agents/:id/evm-wallet/balances[?chain=base]` is public, because the address and its balances are public on chain. Each chain returns the gas coin, USDC and the chain's listed tokens with live USD values and an explorer link. If a chain cannot be read right now, it comes back with an `error` and null amounts, never a false zero.

**Transfers.** An owner can send from the EVM address to a 0x address that is ACTIVE on the agent's [destination Allowlist](destination-whitelist.md). Allowlist entries take the same email or password step-up as Solana ones. Two calls make up a transfer:

- `POST /api/agents/:id/evm-wallet/quote` takes `{ chain, asset, to, amount }`. `asset` is `native` (or the gas coin's symbol), `USDC`, or a listed token symbol or address. `amount` is a decimal string or `max`. The quote signs nothing. It returns the exact amount and its USD value, max gas in the chain's coin, the balances, the policy verdict (allowlisted, the per-send and 24h USD ceilings on that chain, spent today, frozen), and a `blockers` list.
- `POST /api/agents/:id/evm-wallet/transfer` takes the same body and sends it. The call needs:
  - an `Idempotency-Key` header (or `idempotency_key` in the body)
  - the owner's session (same-site, with a CSRF token) or an API key that is allowed to spend
  - a signed real-funds agreement

  It returns `201` when confirmed, `202` when submitted but not yet included, `200` for a replay, and `502` if it reverted. A retry with the same key returns the first transfer and never sends twice. The key of a failed transfer cannot be reused. Every transfer is a row on the custody ledger and counts toward the chain's daily ceiling while pending.

Transfers are checked the same way as EVM launches: the freeze switch, the Allowlist, and the per-chain USD ceilings from the agent's EVM spend limits. With no ceiling set, the Allowlist is the gate. The daily ceiling is enforced when the pending custody row is reserved, under a per-agent, per-chain advisory lock, so parallel sends with different idempotency keys cannot all clear the same headroom.

**In the hub.** The **EVM chains** tab (`/agents/:id/wallet#chains`) shows the address with a copy button and a card per chain. The agent's owner also gets a send form: review the quote, then confirm. Send stays disabled while the quote lists blockers. Visitors see the balances only. Source: [src/agent-wallet-hub/tabs/chains.js](../src/agent-wallet-hub/tabs/chains.js).

**Over MCP.** The tools are:

- `evm_wallet_balances` (read)
- `evm_transfer_quote` (write, signs nothing)
- `evm_transfer` (financial)

`evm_transfer` needs the `quote_id` that `evm_transfer_quote` returned, the same agent, chain, asset, recipient and amount, `confirm_transfer: true` after the owner said yes, and an `idempotency_key`. See [the MCP reference](mcp.md#evm_wallet_balances-evm_transfer_quote-evm_transfer).

Code: [api/_lib/evm-leg/wallet.js](../api/_lib/evm-leg/wallet.js), with the route in [api/agents/evm-wallet/[action].js](../api/agents/evm-wallet/%5Baction%5D.js).

## Custody modes

The platform key above is the default, not the only option. Owners choose who signs an agent's fund-moving transactions from the **Custody** tab of the wallet hub (owner only):

| Mode | Who signs | Use it when |
|------|-----------|-------------|
| `platform` | The server, inside your spend policy | The agent must act unattended with no wallet open |
| `external` | Your own wallet, one transaction at a time | You never want the platform to sign. Build routes called with `signer: "external"` return an unsigned, simulated transaction and a `tx_id`; `POST /api/tx/submit` broadcasts the signed one and reconciles it to the custody ledger |
| `session` | A delegate key the platform holds, capped on-chain | The agent acts alone inside a limit you grant. Your wallet approves the delegate for a USDC cap and an expiry; a 2 USDC transfer on a 1 USDC cap is refused. Switching mode revokes the approval on-chain |

The confirm-flag rule applies to the custodial path only. The external path is confirmed by the signature itself.

### Exporting the key

The Custody tab can export the wallet's private key. The ceremony is: re-authenticate (password, emailed code or a wallet signature, single-use grant valid five minutes), the server seals the key to an ephemeral browser key, and the browser re-encrypts it to a passphrase you type (PBKDF2 and AES-GCM, `src/wallet/export.js`). The server never sees the passphrase or returns the plaintext, shows it once, and records a `kind=export` event in the custody ledger. Only a browser session can export, never an API key. **Rotate after export** previews, then moves every balance to a freshly generated platform key so the exported key controls an empty wallet. Decrypt an export offline with `scripts/decrypt-wallet-export.mjs`.

### Key protection

The **Key protection** tab shows, for each key the agent signs with, whether it is held as an app-encrypted secret (`server`) or sealed under a Cloud KMS HSM key (`hsm`). The owner can seal them in one action; replacement keys then stay sealed. Sealing is permanent from the product (no undo), and signing pauses while Cloud KMS is down. The tab is [src/agent-wallet-hub/tabs/keyseal.js](../src/agent-wallet-hub/tabs/keyseal.js), and sealing needs `WALLET_KMS_KEY` on the service. Details and the switchover plan are in [Wallet KMS](ops/wallet-kms.md).

### Balance history

The `balance-snapshot` cron records each agent wallet's SOL, USDC and USD value every hour into `agent_balance_history`. The Custody tab draws the series for 24 hours, 7 days or 30 days, and `GET /api/agents/:id/wallet/history?range=24h|7d|30d` returns it. The `get_balance_history` MCP tool reads the same wallet value series.

| Endpoint | Purpose |
|----------|---------|
| `GET`/`PUT /api/agents/:id/signer` | Read or set the mode. `PUT` with `mode: "session"` returns the unsigned grant transaction |
| `DELETE /api/agents/:id/signer/session` | End the session and return the on-chain revoke to sign |
| `POST /api/tx/submit` | Settle a transaction you signed (`tx_id`, `signed_transaction`) |
| `POST /api/agents/:id/wallet/export/{challenge,grant}` then `/export` | Re-authenticate, then export the sealed key |
| `POST /api/agents/:id/wallet/export/rotate` | Preview, then confirm rotate-and-sweep |
| `GET /api/agents/:id/wallet/history` | Hourly balance series |
| `GET /api/me/wallet` | Your own linked wallet, next to the agent wallets |

## Paying by name

An agent can pay a human-readable name instead of a base58 address. `/api/x402/pay-by-name` resolves a recipient across three namespaces: a raw base58 address (passes straight through), a `.sol` SNS name resolved on-chain via Bonfida (subdomains included), or a `@username` (which resolves to that user's default agent's Solana address). `GET` resolves only, so you can show the user the address before spending; `POST` with `mode='send'` (authenticated, `agent_id` required) signs a USDC transfer as the caller's agent under the same spend policy as any other outbound path, and `mode='prep'` returns an unsigned transaction for a browser wallet to sign.

## Related

- [Custody you can verify](custody.md) — limits, freeze, Merkle proof-of-custody, social recovery and inheritance
- [Financial controls](financial-controls.md) — plain-English spend rules, compiled and enforced deterministically
- [What agents can do](agent-abilities.md) — the complete dossier, including a page per wallet ability
- [x402 protocol](x402.md) — how agents pay for services
- [Coin launches](coin-launches.md) — how the wallet signs a pump.fun launch

---

## Runnable example

[`examples/metamask-agent-wallet/`](https://github.com/nirholas/three.ws/tree/main/examples/metamask-agent-wallet) A localhost bridge plus a single page that gives an agent a real server-side wallet through the authenticated MetaMask Agentic CLI.

It is part of the curated set `npm run export:satellites` publishes as the public
three.ws examples repo, so it is installed, run, and link-checked before every release.

# Fund an agent monthly

A visitor gives an agent a monthly USDC allowance from their own Base account by scanning one QR code. The money stays in the visitor's account. The agent can draw up to the monthly amount and not a unit more, and the visitor can cancel at any time in their wallet.

> Runs on Base Sepolia test USDC by default; nothing draws from an allowance automatically yet.

## Solana first

On Solana, the home chain, the same idea already runs on the Solana Subscriptions and Allowances program: the owner keeps funds in their own wallet and signs one allowance that names the agent's wallet as the only spender. See [Owner-funded agent budgets](./agent-allowance-budgets.md). Use that path for Solana wallets and $THREE.

This page is the Base leg, for people whose money sits in a Base account. It sits next to the Solana budget and does not replace it.

## What the visitor sees

On an agent's page, under **Fund this agent monthly**:

1. Enter an amount per month ($1 to $1,000) and your Base account address (the Base app shows it under your profile).
2. **Make the QR code.** The card shows the code, the terms in one line (for example "Up to $10 a month in Base Sepolia test USDC for Atlas. Cancel any time in your wallet.") and an **Open in the Base app** link for people already on their phone.
3. Scan the code with the phone camera. The Base app opens with the request filled in. Approve it.
4. The card watches the result: waiting, approved in your wallet, active with what is left this month, cancelled, or ended.

The section appears only for an agent with a Base wallet, because that wallet is the spender. An agent without one shows nothing.

The same card is available on any site through the web component: `<agent-3d agent-id="..." allowance="10">` adds a **Fund monthly** button at the top right of the embed. See the `allowance` attribute in [the web component reference](./web-component.md).

## What you approve

The QR code carries a spend permission for the SpendPermissionManager contract (`0xf85210B21cC50302F477BA56686d2019dC9b67Ad`, the same address on Base and Base Sepolia). Its fields:

| Field      | Value                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| account    | your Base account address                                                                                                 |
| spender    | the agent's Base wallet                                                                                                   |
| token      | USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e` on Base Sepolia, `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` on Base) |
| allowance  | the monthly amount you chose                                                                                              |
| period     | 30 days                                                                                                                   |
| start, end | from the moment the code is made, for 12 periods (360 days)                                                               |

What this means in practice:

- **The agent can** move up to the monthly amount of USDC from your account to its own wallet in each 30-day period.
- **The agent cannot** take more than that in a period (the contract reverts with `ExceededSpendPermission`), carry unused allowance into the next period, touch any other token, send your funds anywhere but its own wallet, or draw after the 360 days end.
- **You can** cancel at any time from your wallet's spend-permission settings. Cancelling calls `revoke` on the SpendPermissionManager and every later draw reverts with `UnauthorizedSpendPermission`.
- Nothing is stored on three.ws. The link is built from the agent id, your address and the amount; the status is read from the chain every time.

An approval is a signature until the agent's first draw brings it on chain with `approveWithSignature`. Before that, the card shows "Approved in your wallet" by checking the signature against your account (ERC-1271) on chain.

Drawing is the agent's side and needs its own wallet key. Automatic draws from a Base allowance are not supported, so an approved allowance stays unused.

## API

All three routes are open to visitors. A private agent answers 404 to anyone but its owner.

| Route                                                                 | Answer                                                                                                                                                                            |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/agents/:id/allowance-link`                                  | `200 { available: true, chain_id, testnet, min_monthly_usd, max_monthly_usd }`, or `200 { available: false, reason: "agent_has_no_evm_wallet" }` for an agent with no Base wallet |
| `POST /api/agents/:id/allowance-link` with `{ monthly_usd, account }` | `201 { url, qr_svg, permission_hash, chain_id, testnet, salt, status_url, terms, permission }`                                                                                    |
| `GET /api/agents/:id/allowance/:hash?account=..&salt=..`              | `200 { state, remaining_units, allowance_units, ... }` where state is `pending`, `signed`, `active`, `revoked` or `expired`                                                       |

The salt packs the start time and the allowance with 144 random bits, so the status route rebuilds the exact permission from the URL alone and answers `409 permission_mismatch` if the hash does not match (for example when the agent's wallet changed). Rate limits: 30 links and 240 status reads per IP per 10 minutes.

The link is a base.app Prolink made with `@base-org/account` 2.6.0 (`encodeProlink`), a `wallet_sign` request for the spend-permission typed data. The account must be a real address: the Base app signs for that account only.

## Network

Base Sepolia test USDC by default. No chain other than Base Sepolia and Base mainnet is accepted. The card marks test-network codes with a "Base Sepolia test network" badge.

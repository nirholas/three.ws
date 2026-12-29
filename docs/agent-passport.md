# Agent passport

An agent passport is a public record of what an agent's key may spend, to whom and until when, that anyone can check without trusting three.ws. The record is signed by the platform attester (the same ed25519 key that signs [agent manifests](./agent-manifest.md#signed-manifests-v03) and Solana attestations), and every limit in it points at an object on chain that a verifier reads directly.

Where it fits: the agent's Solana wallet and the Solana payment rail stay the home path for everything an agent earns and spends on three.ws. The passport is the Base leg next to it, for counterparties who meet the agent on Base and want proof of its limits there. Today it runs on Base Sepolia (testnet); a passport on Base mainnet needs the owner's own transactions (gas), and nothing on three.ws sends them. The agent needs a platform-held EVM wallet, which only some older accounts have.

## What a passport proves

| Question | Answered by |
|---|---|
| Which key acts for this agent? | `acting_key`: always the agent's own EVM wallet on three.ws. An owner cannot point a passport at another key. |
| What may it spend, how fast, until when? | Each grant is a [spend permission](https://github.com/coinbase/spend-permissions) on Coinbase's Spend Permission Manager (`0xf85210B21cC50302F477BA56686d2019dC9b67Ad`): a per-period token allowance drawn from the owner's Coinbase Smart Wallet. An account policy on Base's [PolicyManager](https://github.com/base/account-policies) (`0xFdE76E26d450d6968F7F92323088d9c50179e15B`) is the other grant kind. |
| To whom? | A spend permission pays the acting key itself (`payees`); a policy may list its payees. |
| Can the owner take it back? | Yes. The smart wallet calls `revoke(spendPermission)` on the manager (or `uninstall` on the PolicyManager); the agent key can also give a grant up with `revokeAsSpender`. `revoke` in the record says how and where. |
| Is this the same agent everywhere? | `erc8004`: the agent's entry in the ERC-8004 identity registry, owned by the acting key or the smart wallet. `basename`: optional, must resolve to one of the two. `builder_code`: optional ERC-8021 attribution code. |

The page shows it in plain words, for example: "This agent may spend up to $5 a day in USDC until 2027-01-31. The owner can revoke this at any time." with what is left this period, the grant's live status (active, revoked, expired), and links to check each part on Basescan.

## The record

```json
{
  "v": "threews.agent.passport.v1",
  "agent_id": "00000000-0000-0000-0000-000000000000",
  "chain_id": 84532,
  "acting_key": "0x…agent EVM wallet",
  "account": "0x…smart wallet",
  "grants": [{
    "kind": "spend-permission",
    "token": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    "allowance": "5000000",
    "period": 86400,
    "start": 1797740430,
    "end": 1801439999,
    "payees": ["0x…agent EVM wallet"],
    "onchain_ref": {
      "manager": "0xf85210B21cC50302F477BA56686d2019dC9b67Ad",
      "hash": "0x…the manager's getHash for this permission",
      "spend_permission": { "account": "…", "spender": "…", "token": "…", "allowance": "5000000", "period": 86400, "start": 1797740430, "end": 1801439999, "salt": "…", "extraData": "0x" }
    }
  }],
  "erc8004": { "registry": "0x8004A818BFB912233c491871b3d84c89A494BD9e", "agent_id": "1" },
  "basename": "example-agent.basetest.eth",
  "revoke": { "how": "The account calls revoke(spendPermission) on the Spend Permission Manager; …", "tx_target": "0xf85210B21cC50302F477BA56686d2019dC9b67Ad" },
  "issued_at": "2026-12-20T04:20:30.000Z",
  "sig": { "alg": "ed25519", "issuer": "<platform attester, base58>", "digest": "<sha256 hex>", "signature": "<base58>" }
}
```

Amounts are token base units (USDC has 6 decimals, so `5000000` is $5). Times are unix seconds. A policy grant carries `onchain_ref: { manager, policy, policy_id, binding }` instead, with `start`/`end` taken from the binding's `validAfter`/`validUntil`.

**Signature.** `digest` is sha256 over the record without `sig`, as canonical JSON (keys sorted recursively). The ed25519 signature covers the bytes `threews.agent.passport.v1:<digest>`. `sig.issuer` is the platform attester's public key, the same issuer as on every signed agent manifest; pin it when you verify.

## Checking one yourself

The API does the chain reads for you, but nothing depends on trusting it. With the record in hand:

1. Verify `sig` as above.
2. For each spend permission, call the manager on that chain: `getHash(spend_permission)` must equal `onchain_ref.hash`; `isApproved` true and `isRevoked` false means it is live; `getCurrentPeriod(spend_permission).spend` is what was spent this period.
3. `ownerOf(erc8004.agent_id)` on the registry must be the acting key or the account.
4. The basename's resolver `addr(namehash(basename))` must be the acting key or the account.

## API

| Call | Who | What |
|---|---|---|
| `GET /api/agents/:id/passport` | anyone (owner only for a private agent) | `{ passport, verification, summary, links, chain, issuer }`, or `{ passport: null }` when none is registered. Each read signs the record and re-reads every grant from chain; `verification.ok` is false and `problems[]` says why when the record and the chain disagree. Cached 15 s. |
| `PUT /api/agents/:id/passport` | the agent's owner (session + CSRF, or a bearer token with `agents:write`) | Body `{ chain_id, account, grants: [{ kind: "spend-permission", spend_permission }], erc8004?, basename?, builder_code? }`. Every grant must already be approved on chain and name the agent's key as spender; otherwise `422 passport_not_on_chain` with `problems[]`. |
| `DELETE /api/agents/:id/passport` | owner | Removes the record. Revoking the grant on chain is a separate transaction from the owner's wallet. |

`503 agent_passport_not_configured` means the server has no attester key. An agent without an EVM wallet gets `409 no_agent_wallet` on PUT.

## Adding a passport to your agent

1. From your Coinbase Smart Wallet (the account the agent will draw from; the Spend Permission Manager must be one of its owners, or the agent's spends revert), approve a spend permission whose `spender` is your agent's EVM wallet: token, allowance per period, period, start and end.
2. Optionally register the agent on ERC-8004 and a basename pointing at the agent's key.
3. `PUT /api/agents/<id>/passport` with the permission struct exactly as approved. The Passport card on `https://three.ws/agents/<id>/profile` shows it from then on.

**Builder code.** Base's `POST https://api.base.dev/v1/agents/builder-codes` request registers the wallet on Base's mainnet builder-code registry, so three.ws never sends it on its own; the owner runs it once and puts the returned code in `builder_code`.

## Limits

- Base Sepolia is the proven network. Base mainnet uses the same addresses and code path; registering there costs gas and is the owner's call.
- Account-policy grants are read and verified (installed, uninstalled, active now), but their spending rules live in each policy contract, so the stated limits for a policy are the issuer's description.
- Spend permissions pay the acting key. Routing a grant straight to a fixed address needs Coinbase's SpendRouter, which is audited but not deployed.

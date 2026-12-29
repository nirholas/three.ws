# Solana Agents

Give your three.ws agent a real on-chain identity on Solana. When you register, your wallet signs one transaction that mints an NFT (a Metaplex Core asset) representing the agent, and three.ws links that mint to your agent record. You do this from the agent creation and edit pages after connecting a Solana wallet (Phantom, Solflare, or Backpack).

Technically, the flow mirrors the [ERC-8004](https://three.ws/docs/erc8004) path on EVM chains: a user's wallet signs a transaction that mints an on-chain identity token, and the platform stores the link between the agent record and the mint address.

This document covers what is supported today, the end-to-end registration flow, and what is intentionally **not** on Solana yet.

---

## What's supported today

| Surface | Status | Where |
|---|---|---|
| Sign-In with Solana (SIWS) | Live | `/api/auth/siws/nonce`, `/api/auth/siws/verify` |
| Linking a Solana wallet to a user | Live | the same SIWS endpoints |
| Solana payments (checkout + confirm) | Live | `/api/payments/solana/checkout`, `/api/payments/solana/confirm` |
| Agent identity NFT (Metaplex Core) | Live | `/api/agents/solana-register-prep`, `/api/agents/solana-register-confirm` |
| On-chain reputation (SPL Memo attestations) | Live | `/api/agents/solana-reputation` (see [Solana reputation](https://three.ws/docs/solana-reputation)) |
| On-chain validation (glTF/schema attestation) | Live | `/api/agents/solana-validation`, auto-run at register-confirm |
| Credentialed attestations (SAS) | Live | `/api/agents/sas-credentials` (read) |
| Discovery file lists Solana agents | **Not yet** | `/.well-known/agent-registration.json` publishes the platform card and x402 catalog, but its `registrations` array carries no per-agent Solana entries |

---

## How identity works on Solana

EVM agents are minted as ERC-721 NFTs in the IdentityRegistry contract at a fixed CREATE2 address. Solana has no CREATE2 and no shared registry contract. Instead each agent is a **Metaplex Core asset** (a single-account NFT standard with name + URI metadata baked in). When a three.ws Agents collection is configured for the network, the asset is minted into that collection with the collection authority co-signing, so three.ws can curate on-chain metadata on the owner's behalf; with no collection configured, the mint falls back to a standalone asset.

The agent's canonical identifier on Solana is its **asset pubkey** (base58, 32-byte). The platform stores it alongside the mint transaction signature so the on-chain record can always be re-verified.

Agent record shape (the agent's `meta`):

```json
{
  "chain_type": "solana",
  "network": "mainnet",
  "sol_mint_address": "<base58 asset pubkey>",
  "tx_signature": "<base58 tx signature>"
}
```

---

## Networks

| Network | Cluster | Public RPC |
|---|---|---|
| `mainnet` | mainnet-beta | `https://api.mainnet-beta.solana.com` |
| `devnet` | devnet | `https://api.devnet.solana.com` |

Public RPCs are rate-limited. For production, use a Helius, Quicknode, or Triton endpoint in your own client.

## Viewing files written in a transaction Memo

[Onchain Viewer](https://three.ws/onchain) turns a public Solana transaction Memo back into something a person can read. It is for small files or messages written directly into a signed transaction, such as a PNG encoded as a `data:image/png;base64,...` URI. The viewer reads the transaction from Solana in the browser; it does not upload the Memo to three.ws or ask the visitor to connect a wallet.

Share a transaction with a ready-to-open URL:

```text
https://three.ws/onchain/?tx=<Solana transaction signature>
```

The page also accepts the complete Solscan transaction URL. For a supported PNG, JPEG, GIF, or WebP data URI, it previews the image and provides a download. Plain-text Memos are shown with a copy action. The page shows the signing account, time, format, and a link to the original transaction on Solscan, so the displayed content can be independently checked against the signed chain record.

The viewer supports version-1 transactions by requesting `maxSupportedTransactionVersion: 1`. It intentionally does not preview SVG or other active/document formats: content inside an on-chain Memo is public but still untrusted input. Unsupported payloads remain visible as text rather than being executed in the page.

---

## Registration flow

Four steps. Steps 1–2 are server-side; steps 3–4 happen in the browser with the user's wallet. The prep and confirm endpoints need a three.ws session cookie, so the `fetch` calls below work from a signed-in three.ws page, not from another site.

```
┌─────────┐  1. SIWS link        ┌─────────┐
│ Browser │ ───────────────────► │  Server │
│ +Wallet │                      └────┬────┘
│         │                           │ wallet linked to user
│         │  2. POST prep             │
│         │ ───────────────────────► ┌▼───────────────────┐
│         │                          │ build unsigned tx  │
│         │ ◄─────────────────────── │ (Metaplex createV1)│
│         │   { tx_base64, ... }     └────────────────────┘
│         │
│         │  3. wallet signs + sendRawTransaction → cluster
│         │
│         │  4. POST confirm
│         │ ────────────────────────►┌───────────────────┐
│         │                          │ verify tx on RPC  │
│         │                          │ insert agent row  │
│         │ ◄────────────────────────└───────────────────┘
└─────────┘   { agent, sol_mint_address, ... }
```

### 1. Link a Solana wallet (one-time)

The user clicks the Solana wallet button (Phantom / Solflare / Backpack), then signs the SIWS challenge from `/api/auth/siws/nonce` and posts the signature to `/api/auth/siws/verify`. On success the wallet is linked to the user.

### 2. Prep the mint transaction

```js
const prep = await fetch('/api/agents/solana-register-prep', {
  method: 'POST',
  credentials: 'include',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    name: 'My Agent',                 // 1–60 chars
    description: 'short bio',         // ≤ 280 chars
    wallet_address: walletPubkey,     // base58, must be linked to user
    network: 'devnet',                // or 'mainnet' (the default)
    avatar_id: avatarUuid,            // optional — must be owned by user
    metadata_uri: 'https://...',      // optional — else server synthesizes one
    asset_pubkey: vanityPubkey,       // optional: client-supplied asset keypair pubkey
    vanity_prefix: '3ws',             // optional: asserts asset_pubkey starts with it
    transaction_version: 1,           // optional: 1 for a v1-capable wallet, default 0
  }),
}).then(r => r.json());

// → { prep_id, asset_pubkey, tx_base64, transaction_version, network, metadata_uri, expires_at }
```

The server:
- Verifies the wallet is linked to the session user.
- If `avatar_id` is given, verifies the user owns the avatar.
- Builds an unsigned Metaplex Core `create` transaction with the user's pubkey as a `NoopSigner`. The asset keypair is generated server-side and pre-signs the transaction; alternatively the client supplies its own `asset_pubkey` (with an optional `vanity_prefix`, which returns `402 payment_required` for prefixes of 5+ characters on the free plan).
- Writes an on-chain Attributes plugin (the three.ws brand block) and an enforced Royalties plugin into the asset, and mints into the three.ws Agents collection when one is configured for the network.
- Stores a 30-minute pending record so step 4 can resolve `name` / `description` / `avatar_id` from the prep payload.

The returned `tx_base64` is a fully built transaction missing only the user's signature (and the asset signature, when the client supplied its own `asset_pubkey`).

#### Transaction v1

Solana transaction v1 raises the wire limit from 1,232 to 4,096 bytes and moves execution limits out of ComputeBudget instructions into the message itself. Send `transaction_version: 1` only when the signing wallet advertises it: the Wallet Standard `solana:signTransaction` feature lists `1` in `supportedTransactionVersions`. The three.ws deploy flows (see [solana-deploy.js](../packages/agent-3d/src/erc8004/solana-deploy.js)) negotiate this automatically and fall back to v0 for every other wallet.

A v1 prep is compiled with `@solana/kit` and carries explicit caps, because v1 compute and loaded-account-data limits resolve to zero when omitted: 500,000 compute units, 8 MiB of loaded account data, and a 5,000-lamport priority fee. The collection authority co-signs on the server. A client-supplied vanity asset key is never signed on the server; its slot is left empty for the browser.

`@solana/web3.js` can read v1 but cannot build or sign it, so sign the raw bytes instead of a `VersionedTransaction`:

```js
import { getWallets } from '@wallet-standard/app';
import { createKeyPairFromBytes, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction } from '@solana/kit';

let bytes = Uint8Array.from(atob(prep.tx_base64), c => c.charCodeAt(0));

// Only when you supplied asset_pubkey: fill the asset signature first.
if (vanitySecretKey) {
  const keyPair = await createKeyPairFromBytes(vanitySecretKey);
  const signedByAsset = await partiallySignTransaction([keyPair], getTransactionDecoder().decode(bytes));
  bytes = new Uint8Array(getTransactionEncoder().encode(signedByAsset));
}

const wallet = getWallets().get().find(w =>
  w.features['solana:signTransaction']?.supportedTransactionVersions?.includes(1)
  && w.accounts.some(a => a.address === walletPubkey));
const account = wallet.accounts.find(a => a.address === walletPubkey);
const [{ signedTransaction }] = await wallet.features['solana:signTransaction'].signTransaction({
  account,
  transaction: bytes,
});

const sig = await conn.sendRawTransaction(signedTransaction);
```

The confirm step rejects a transaction whose on-chain version differs from the prepared one (`422 tx_wrong_version`) and records the version as `meta.onchain.transaction_version`.

### 3. Sign and submit with the wallet

```js
import * as solanaWeb3 from '@solana/web3.js';

const txBytes = Uint8Array.from(atob(prep.tx_base64), c => c.charCodeAt(0));
const tx = solanaWeb3.VersionedTransaction.deserialize(txBytes);

// User signs with their connected Solana wallet.
const signed = await window.solana.signTransaction(tx);

const conn = new solanaWeb3.Connection(
  prep.network === 'devnet'
    ? 'https://api.devnet.solana.com'
    : 'https://api.mainnet-beta.solana.com',
  'confirmed',
);

const sig = await conn.sendRawTransaction(signed.serialize());
await conn.confirmTransaction(sig, 'confirmed');
```

### 4. Confirm to the server

```js
const result = await fetch('/api/agents/solana-register-confirm', {
  method: 'POST',
  credentials: 'include',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    tx_signature: sig,
    asset_pubkey: prep.asset_pubkey,
    wallet_address: walletPubkey,
    network: prep.network,
  }),
}).then(r => r.json());

// → 201 {
//     ok: true,
//     agent: { id, name, description, wallet_address, meta, home_url, ... },
//     sol_mint_address,
//     tx_signature,
//     network,
//     validation?: { passed, signature, proof_hash, deduped },
//   }
```

The server re-fetches the parsed transaction from the cluster, asserts:
- the tx exists and did not error,
- `asset_pubkey` appears in the transaction's account keys and the linked wallet signed it,
- the asset exists on-chain as a Metaplex Core asset owned by that wallet,
- the transaction version matches the prep (while the prep is still live),
- no agent has already been registered for this mint,

then creates the agent and clears the pending record. If the agent has an avatar GLB, the server also records a best-effort on-chain glTF/schema validation attestation (`threews.validation.v1`, signed by the platform validator); a failure there never fails the registration. In memo attestations, SPL Memo v2 treats every account passed to it as a required signer, so the subject address rides read-only on a ComputeBudget `SetComputeUnitLimit` carrier (400,000 units) ahead of a memo that lists only the signing attester, which keeps the transaction indexed under the subject for the attestation crawler.

---

## Error codes

Returned as `{ error, error_description }` from the prep / confirm endpoints.

| Status | `error` | When |
|---|---|---|
| 400 | `validation_error` | Malformed body, non-base58 `asset_pubkey`, or `vanity_prefix` without `asset_pubkey` |
| 401 | `unauthorized` | No session |
| 402 | `payment_required` | `vanity_prefix` of 5+ characters on a free plan |
| 403 | `forbidden` | Wallet is not linked to the session user |
| 404 | `not_found` | `avatar_id` doesn't exist or isn't owned by user |
| 422 | `tx_not_found` | RPC has not seen the signature yet — retry after a few seconds |
| 422 | `tx_failed` | Transaction landed on-chain but reverted |
| 422 | `asset_not_in_tx` | `asset_pubkey` is not among the transaction's account keys |
| 422 | `not_signer` | The linked wallet did not sign the transaction |
| 422 | `asset_not_found` / `not_core_asset` / `not_asset_owner` | The asset account is missing, is not a Metaplex Core asset, or is owned by another wallet |
| 422 | `tx_wrong_version` | The landed transaction's version differs from the prepared `transaction_version` |
| 409 | `conflict` | An agent is already registered for this mint |
| 429 | `rate_limited` | Per-IP auth limiter tripped |
| 503 | `rpc_unavailable` | No Solana RPC endpoint answered while the server was building the tx |

---

## Resolving a Solana agent

Given an agent with `meta.chain_type === 'solana'`:

- The asset can be fetched from any Solana RPC via Metaplex Core's `fetchAsset(umi, mint)`.
- The metadata JSON lives at `meta.onchain.metadata_uri` (if the server synthesized it, that is a `https://three.ws/api/agents/solana-metadata?...` URL).
- The mint transaction is at `https://solscan.io/tx/<tx_signature>` (or `?cluster=devnet`).

This flow does not add the agent to a global Solana registry: discovery happens via the platform's own indexes until `/.well-known/agent-registration.json` is extended to publish Solana entries.

---

## What's on Solana instead of a registry contract

- **Reputation**: there is no single `ReputationRegistry` contract like ERC-8004's. Instead, permissionless SPL Memo attestations (feedback, stakes, tasks, disputes) are written on-chain against the agent's asset pubkey, crawled, and aggregated by `/api/agents/solana-reputation`. Off-chain pump.fun behavior signals feed the same score. See [Solana reputation](https://three.ws/docs/solana-reputation).
- **Validation**: no registry contract either; validations are `threews.validation.v1` SPL Memo attestations (including the automatic glb-schema attestation at register-confirm), plus SAS credentialed validations signed by the platform authority. The Memo program accepts a memo from any wallet, so a glb-schema validation counts as the model-verified badge (in `/api/agents/solana-validation` and the agent card) only when the platform attester signed it.

## What's intentionally not on Solana yet

- **Delegated wallet (EIP-712)**: There is no equivalent for Solana agents. Owner = the wallet that signed the mint.
- **Cross-chain identifier**: EVM agents use `eip155:<chainId>:<registry>:<agentId>` (CAIP-10). Solana agents store the asset pubkey directly, plus a CAIP-2-style `solana:<cluster-genesis>` chain id in `meta.onchain.chain`.
- **Discovery**: `agent-registration.json` publishes the platform-level card and x402 catalog, but its `registrations` array does not list individual Solana agents.

A full ERC-8004-equivalent on Solana (Identity / Reputation / Validation as Anchor programs with a parallel JS client) is not available. This document covers what is supported.

---

## Related

- [Agent Reputation on Solana](https://three.ws/docs/solana-reputation): how attestations become a trust grade
- [ERC-8004](https://three.ws/docs/erc8004): the EVM identity path this flow mirrors

---

## Runnable example

[`solana-agent-sdk/`](../solana-agent-sdk) The `@three-ws/solana-agent` package: Solana-native agent actions, wallet providers, and x402 exact payments, with its quickstart in the README.

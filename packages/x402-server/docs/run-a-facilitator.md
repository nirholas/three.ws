# Run a facilitator

A facilitator receives signed payments, checks them, and submits them to Solana. Its own account pays the network fee, so it must refuse anything that would drain that account.

A complete server is in [`examples/facilitator/server.mjs`](../examples/facilitator/server.mjs), with a [`Dockerfile`](../examples/facilitator/Dockerfile).

## Start on devnet

| Variable | Purpose |
|---|---|
| `RPC_URL` | Solana RPC address. Separate several with commas |
| `NETWORK` | `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` for devnet |
| `FEE_PAYER_SECRET_BASE58` | Secret key of the account that pays fees |
| `PAY_TO` | Addresses allowed to receive payments |
| `MINT` | Tokens you accept |
| `PORT` | Default `8080` |

## Protect the fee account

The `guards` option sets the limits. The example uses these values:

| Guard | Example | Purpose |
|---|---|---|
| `sponsorSolFloorLamports` | 20,000,000 (0.02 SOL) | Stop when the account is this low |
| `minSponsoredSettleAtomic` | 1,000 | Refuse payments too small to be worth the fee |
| `feeBudget` | 50,000,000 (0.05 SOL) per day | Limit the total fees |

Keep only a small balance in that account, and never use it to receive payments.

## Test it

```bash
npx @three-ws/x402-server attack --facilitator http://localhost:8080
```

This sends hostile payments and reports any that were accepted. It refuses to run against mainnet. Every case must be refused before you switch to mainnet.

The default payment records are held in memory. With more than one server, or if records must survive a restart, supply your own store (see `PendingStore` in [`src/facilitator/index.d.ts`](../src/facilitator/index.d.ts)).

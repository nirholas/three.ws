# api/x402-prepaid

Buyer-facing endpoints for the x402 prepaid rail. Full design, invariants and
configuration: [docs/ops/x402-prepaid.md](../../docs/ops/x402-prepaid.md).

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/x402-prepaid/deposit` | GET | The deposit wallet, network and asset. |
| `/api/x402-prepaid/deposit` | POST `{ tx_signature }` | Verify a finalized USDC deposit, screen its sender against the OFAC list, and credit it. Idempotent; `202` while the transaction is not yet finalized; `451 sanctioned_address` for a sanctioned sender. |
| `/api/x402-prepaid/withdraw` | GET `?payer=` | Balance, recent withdrawals, and a challenge message to sign. |
| `/api/x402-prepaid/withdraw` | POST `{ message, signature }` | Withdraw the whole balance to the signing wallet only. Replay-safe and race-safe. |
| `/api/x402-prepaid/balance` | GET `?payer=` | A payer's balance. |

Ledger, batcher and route hook live in [api/_lib/x402/](../_lib/x402) (`prepaid-*.js`).
Crons: [x402-prepaid-settle](../cron/x402-prepaid-settle.js), [x402-prepaid-reconcile](../cron/x402-prepaid-reconcile.js).

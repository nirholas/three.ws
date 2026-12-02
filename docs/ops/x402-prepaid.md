# x402 prepaid balances and batch settlement

> **CLOSED to new money (2026-12-02).** Holding a prepaid balance and paying
> sellers from it is holding money for someone else, so `x402_prepaid` is a closed
> product (`api/_lib/closed-products.js`, public list at `/legal/closed-products`).
> `GET` and `POST /api/x402-prepaid/deposit` answer **451 `product_closed`** and
> record nothing. Existing balances can still be spent on prepaid calls until they
> are gone, and sellers keep being paid what they earned (settle and reconcile
> crons unchanged). Every buyer can take the unspent balance back, see
> [Withdrawing](#withdrawing-the-way-out). Pay-per-call from your own wallet is
> unaffected. The sections below describe the rail as built; step 1 no longer
> accepts deposits.

Small x402 calls (a cent or less) used to starve the settle floor: every call
was its own on-chain transfer, and the network fee per transfer rivals the
price. The prepaid rail fixes that. A buyer deposits once, each request debits a
ledger row, and the platform pays every seller for a whole window in **one**
Solana transaction. Solana and USDC only.

## Flow

1. **Deposit (closed, answers 451).** `GET /api/x402-prepaid/deposit` returns the deposit wallet. The
   buyer sends USDC there, then `POST /api/x402-prepaid/deposit {"tx_signature"}`.
   The server reads the finalized transaction, requires exactly one signing
   sender, and credits that sender. Crediting is idempotent on the signature.
2. **Spend.** A route declared with `paidEndpoint({ mode: 'prepaid', ... })`
   still answers 402 as before (per-call payment keeps working). A buyer with a
   balance instead sends a `SIGN-IN-WITH-X` header and no `X-PAYMENT`. The price
   is **reserved** before the handler runs.
3. **Charge only success.** A normal return commits the debit. A thrown handler,
   a 5xx the handler wrote, a cancelled request or a closed response refunds the
   reservation in full. Reservations abandoned by a dead process are refunded by
   the settle cron after `PREPAID_RESERVATION_TTL_SECONDS` (600).
4. **Settle.** `x402-prepaid-settle` (hourly) sums committed, unbatched debits
   per seller, keeps sellers at or above the floor, and pays them together.
   Sellers under the floor roll into the next window.
5. **Reconcile.** `x402-prepaid-reconcile` (03:17 UTC) checks the books and
   alerts through `sendOpsAlert` on any problem.

## Withdrawing (the way out)

Page: `/x402-prepaid` (connect the funding wallet, review amount and destination,
confirm, sign). API: `/api/x402-prepaid/withdraw`.

- `GET ?payer=<address>` returns the balance, the last withdrawals, whether
  withdrawals are live, and a fresh **challenge** message (SIWS format, nonce
  bound to that address by HMAC, 5 minute expiry).
- `POST { message, signature }` verifies the ed25519 signature, rebuilds the
  canonical message and refuses anything different, then withdraws the **whole**
  balance to the signing wallet. The destination is never a request field, and
  the table has `CHECK (destination = payer)`, so no other address is possible.
- One statement locks the account row, zeroes it and inserts the withdrawal, so
  two concurrent requests cannot both be paid. The nonce is unique: a replayed
  request answers 409 `nonce_used`.
- A **definitive** payout failure marks the row `failed` and puts the amount back
  in one statement (502 `payout_failed`, sign a new request to retry). An
  **ambiguous** one parks it as `unconfirmed`, alerts, and is never auto-retried
  (the transfer may have landed; the memo `three.ws x402 prepaid withdraw <id>`
  finds it on-chain).
- Sent from the settler wallet with the same live switch as seller settlement:
  nothing moves unless `X402_PREPAID_SETTLE_LIVE=1` and the settler key loads;
  until then the answer is 503 `withdrawals_not_live` and the balance is untouched.
- Table `x402_prepaid_withdrawals` (migration `20261202120000_x402_prepaid_withdrawals.sql`).
  Reconcile counts non-failed withdrawals, keeps in-flight ones in `held`, and
  flags ones stuck pending or unconfirmed.

Withdrawals are not screened against the sanctions list yet: the payout goes only
to the wallet that already deposited, and the screening module is not part of
this change.

## Why the balance is never wrong

- Debit is one statement: `UPDATE ... WHERE balance >= amount` plus the entry
  insert, so 100 parallel debits against a balance that covers 71 of them
  produce exactly 71 successes. A `CHECK (balance_atomic >= 0)` is the backstop.
- Deposits are unique on `(kind, ref)`; replaying a signature credits once.
- A debit belongs to at most one batch (claimed by a single statement), so racing
  settle crons cannot pay twice.
- A **definitive** send failure (chain rejected it, simulation failed, never left
  the process) releases the debits for the next window. An **ambiguous** failure
  parks the batches as `unconfirmed` and alerts. It is never auto-retried,
  because the transfer may have landed. Each transaction carries a memo naming
  its batch ids so an unrecorded landing can be found on-chain.

## Reconciliation

```
node scripts/x402-prepaid-reconcile.mjs            # DATABASE_URL, read-only
node scripts/x402-prepaid-reconcile.mjs --chain    # also compare the wallet's real USDC
node scripts/x402-prepaid-reconcile.mjs --dev      # in-process Postgres with real operations
```

Invariants: `deposits - debits - withdrawn - balances = 0`, batched debits equal batch totals,
confirmed batches equal their debits, no payer drifted, no stale reservation, no
batch stuck pending. Exit 0 clean, 1 problems, 2 unusable setup.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `X402_PREPAID_SETTLER_SECRET_BASE58` | unset | Keypair that pays sellers. Needs about 0.05 SOL for fees and the USDC float. Registered as signer `x402-prepaid-settler`. |
| `X402_PREPAID_DEPOSIT_WALLET` | the settler's address | Where buyers deposit. |
| `X402_PREPAID_SETTLE_LIVE` | unset | Must be `1` for the cron to move USDC and for withdrawals to send. Otherwise the cron only plans and withdrawals answer 503. |
| `X402_PREPAID_MIN_SETTLE_ATOMICS` | `1000000` | Seller floor per window (1 USDC). |
| `X402_PREPAID_MAX_PAYEES_PER_TX` | `8` | Sellers per transaction (max 12); more are split across transactions. |

Enabling live settlement moves real funds. Check `npm run db:status` first, then
`npm run db:migrate` (migration `20261023160000_x402_prepaid_ledger.sql`), fund the
settler, review the plan the cron logs, then set `X402_PREPAID_SETTLE_LIVE=1` with
`gcloud run services update ... --update-env-vars`.

## Tables

`x402_prepaid_accounts` (balance per payer, network, asset), `x402_prepaid_entries`
(every deposit and debit with state `credited | reserved | committed | refunded`),
`x402_prepaid_batches` (one row per seller per window: `pending | confirmed |
failed | unconfirmed`), `x402_prepaid_withdrawals` (one row per buyer withdrawal:
`pending | sent | failed | unconfirmed`).

Tests: `tests/x402-prepaid-ledger.test.js` and `tests/x402-prepaid-closed-withdraw.test.js` run the real migrations on PGlite.

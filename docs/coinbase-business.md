# Pay with Coinbase

People can top up their [credits](https://three.ws/credits) on a Coinbase payment page instead of connecting a wallet. They pay USDC from a Coinbase account or from their own wallet, Solana wallets included. One dollar paid is one dollar of credits, and credits pay for everything metered on three.ws, developer plans included.

They can also pay for a plan, a developer plan or a data pass directly, from the [pricing page](https://three.ws/pricing), the developer dashboard and the Data API page. The payment adds credits and then buys the plan with them. If the purchase cannot go through, the buyer keeps the credits and is told why.

The option is **off until a Coinbase Business key is set**. Without one, those pages show only their other ways to pay.

## How a payment works

1. The buyer picks **Coinbase** on `/credits`, enters $1 to $2,000, and continues.
2. We create a single-use checkout and send them to Coinbase's page.
3. Coinbase sends them back. The page waits until Coinbase confirms the payment, then shows the new balance.

Credits appear only after we read the checkout from Coinbase ourselves and it says `COMPLETED` for the amount we asked for. The browser and the webhook can only prompt that check, so neither can create credits. Each payment credits once, however many times it is checked.

If the buyer closes the tab, the webhook credits them. If that is missed too, their next visit to `/credits` does.

We send Coinbase the amount, the words "three.ws credits", and a random reference. We do not send the buyer's name, email or account id.

## Refunds

Refund in Coinbase, in full or in part. Once the refund completes, the webhook acts on it:

- **Credits:** the same amount is removed. If some were already spent, the balance stops at zero and the history row records the difference as `shortfall_usd`.
- **A plan or pass, refunded in full:** it ends, and its API key stops working. Other credits are not touched. Time paid for separately stays.
- **A plan or pass, refunded in part:** it keeps running. The buyer gets that part of the price back.

Coinbase charges its fee on each payment, and we absorb it. A $25 payment gives $25 of credits while slightly less arrives in our account.

## API

All calls need a signed-in session or an API key.

| Call | Does |
|---|---|
| `GET /api/credits` | `deposit.coinbase` is `{ min_usd, max_usd, sandbox }`, or `null` when the option is off |
| `POST /api/credits/coinbase` with `{ "amount_usd": 25 }` | Creates a checkout. Send the buyer to `topup.url` within an hour |
| `GET /api/credits/coinbase?id=<topup id>` | Checks that payment with Coinbase and credits it if it is paid |
| `GET /api/credits/coinbase` | The same for every top-up the caller still has open |
| `GET /api/purchases?kind=plan&id=pro` | What a purchase costs this account and how it can pay. Signed-in browser only |
| `POST /api/purchases` with `{ "kind": "plan", "id": "pro", "pay": "coinbase" }` | Opens a checkout that buys it. `"pay": "credits"` buys it from the balance at once |

```bash
curl -s https://three.ws/api/credits/coinbase \
  -H 'authorization: Bearer sk_live_...' \
  -H 'content-type: application/json' \
  -d '{ "amount_usd": 25 }'
```

`kind` is `plan` (`pro`, `team`, `enterprise`), `dev_plan` (`builder`, `scale`, `enterprise`) or `pass` (`developer`, `pro`, `enterprise`).

**Agents can pay too.** While a checkout is open, `topup.x402_url` is the same checkout for a program: any [x402](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/accept-x402-payments) client can pay it in USDC on Base, with no page to open. An agent with an API key can top up its owner's account this way. It is `null` in the sandbox. Agents that hold funds on Solana use `POST /api/credits/deposit` instead.

A top-up's `status` is `pending`, `credited`, `expired`, `failed` or `refunded`. Errors: `bad_amount` (400), `coinbase_not_configured` (503), `coinbase_unavailable` (502, try again), and `amount_mismatch` (409, the payment needs a manual check). An account can create 20 checkouts an hour.

## Switching it on

1. **Open a [Coinbase Business account](https://www.coinbase.com/business).** Payments arrive there in USDC.
2. **Create a [secret API key](https://portal.cdp.coinbase.com/api-keys/secret) with only the View scope.** That scope can create and refund checkouts. It cannot send money out, so do not add Transfer or Trade. Add the server's IP address to the allowlist.
3. **Check the key** with `npm run coinbase:check`. Add `-- --create` to make a $1 sandbox checkout you can pay with test money.
4. **Apply the migrations** in this order:

   ```bash
   node scripts/apply-migrations.mjs --apply --file 20261216200000_coinbase_topups.sql
   node scripts/apply-migrations.mjs --apply --file 20261217100000_credit_holds.sql
   node scripts/apply-migrations.mjs --apply --file 20261217110000_coinbase_purchases.sql
   ```
5. **Subscribe the webhook** with the [CDP CLI](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/webhooks):

   ```bash
   cdp data webhooks subscriptions create \
     description="three.ws credit top-ups" \
     'eventTypes:=["checkout.payment.success","checkout.payment.failed","checkout.payment.expired","checkout.refund.success","checkout.refund.failed"]' \
     target.url=https://three.ws/api/webhooks/coinbase \
     target.method=POST \
     isEnabled:=true
   ```

   The reply contains a `secret`. It is the webhook secret in the next step.
6. **Set these on the server** and restart: `COINBASE_BUSINESS_API_KEY_ID`, `COINBASE_BUSINESS_API_KEY_SECRET`, `COINBASE_BUSINESS_WEBHOOK_SECRET`.
7. **Buy $1 of credits, then refund it in Coinbase.** The balance should go up by $1, then back down. Do the same with Pro: the plan should start, then end.
8. **Announce it.** Add a `data/changelog.json` entry, and add Coinbase's checkout page to the payment services listed in section 4 of the [privacy policy](https://three.ws/legal/privacy). Both were left out until now because the option is off. Say "pay with Coinbase", not "partner": see [the contact record](partners/coinbase-2026-12.md).

To switch it off, remove the key and restart. A payment made just before then is credited once the key is back.

## Sandbox

`COINBASE_BUSINESS_MODE=sandbox` uses Coinbase's test environment and free test USDC. Production ignores a sandbox key and keeps the option off, so test money can never buy real credits.

## Automatic refills

People can let their credits top themselves up so they never see "not enough credits" in the middle of a conversation. On [/credits](https://three.ws/credits), under **Refill automatically**, they choose three numbers: the balance under which a refill happens, how much one refill adds, and the most it may add in a month. They approve those limits once on Coinbase's page (a Coinbase account, or a wallet, Solana wallets included). After that, whenever their balance drops under the limit, three.ws charges up to the approved amount and adds it as credits.

**This is off until Coinbase grants Mandates access.** Mandates are Coinbase's standing approvals ([recurring payments](https://docs.cdp.coinbase.com/payments/payment-acceptance/recurring-payments)). They belong to Payment Acceptance, which has its own onboarding review (about a month; `coinbase.payments@coinbase.com`), and the API may be allow-listed per account. Until then `/api/credits/autorefill` and the cron answer `503 mandates_not_configured` and the card stays hidden.

What the person approves and what three.ws does with it:

- **Limits are Coinbase's, not only ours.** The mandate carries the refill amount as its cap per charge and the monthly limit as its cap per month, so Coinbase itself refuses anything above them. three.ws also checks the month's total before it asks.
- **One refill at a time.** A refill starts when a paid action leaves the balance under the limit, or when the five-minute pass finds it there. A second refill never starts while one is under way.
- **Credits land only after Coinbase confirms.** Each refill is a payment session authorized under the mandate and then captured. three.ws reads the session back from Coinbase and adds credits only when Coinbase reports it captured for the exact amount, once per session, however often the pass runs.
- **A decline stops refills.** If Coinbase refuses a charge (the wallet is short, the approval was revoked, a cap was hit), refills pause, the person gets a notification, and nothing is retried until they press **Turn back on**.
- **Cancel any time.** **Turn off** cancels the approval at Coinbase. Revoking it on Coinbase's side works too: the next refill finds it gone and stops.
- **The monthly limit resets on the 1st** (UTC). Changing only the threshold keeps the approval; changing the refill amount or the monthly limit asks for a new one.

API (signed-in session, or a key with `wallet:read` / `wallet:write`):

| Call | Does |
|---|---|
| `GET /api/credits/autorefill` | The settings, status (`pending_approval`, `active`, `paused`, `canceled`, `failed`), the last error and the last 10 refills |
| `POST /api/credits/autorefill` `{ threshold_usd, refill_usd, monthly_cap_usd }` | Starts or changes refills. Answers `approval_url` while the limits wait for approval on Coinbase |
| `POST /api/credits/autorefill` `{ action: "resume" }` | After a decline, turns refills back on if the approval still holds |
| `DELETE /api/credits/autorefill` | Cancels the approval and stops refills |

Limits: a refill is $5 to $500, the threshold up to $500, the monthly limit up to $2,000 and at least one refill.

To switch it on, once Coinbase has granted access:

1. Use a CDP secret API key (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`) on the account that holds the Payment Acceptance onboarding, and note the id of the account refills are paid into (`account_...`).
2. Apply `20261218150000_credit_autorefill.sql`.
3. Set `COINBASE_MANDATES_ENABLED=true` and `COINBASE_MANDATES_TARGET_ACCOUNT_ID`, then restart. `CDP_API_HOST` points the calls at another CDP host if Coinbase gives you a sandbox one.
4. Schedule `/api/cron/credit-autorefill` (every five minutes in `vercel.json`). Production has no scheduler tick yet, so the cron does not fire until one is added.
5. Approve a $5 refill with a $10 monthly limit on your own account, spend under the threshold, and watch the refill land once.

## Where the code is

| Piece | File |
|---|---|
| Coinbase client and webhook signature check | [api/_lib/coinbase-business.js](../api/_lib/coinbase-business.js) |
| Crediting and refunds | [api/_lib/credit-coinbase.js](../api/_lib/credit-coinbase.js) |
| API route | [api/credits/coinbase.js](../api/credits/coinbase.js) |
| Buying plans and passes | [api/_lib/purchases.js](../api/_lib/purchases.js), [api/purchases.js](../api/purchases.js), [src/shared/buy.js](../src/shared/buy.js) |
| Webhook | [api/webhooks/coinbase.js](../api/webhooks/coinbase.js) |
| Page | [src/credits.js](../src/credits.js) |
| Automatic refills | [api/_lib/coinbase-mandates.js](../api/_lib/coinbase-mandates.js), [api/_lib/credit-autorefill.js](../api/_lib/credit-autorefill.js), [api/credits/autorefill.js](../api/credits/autorefill.js), [api/cron/credit-autorefill.js](../api/cron/credit-autorefill.js), [src/credit-autorefill-card.js](../src/credit-autorefill-card.js) |
| Tests | [tests/credit-coinbase.test.js](../tests/credit-coinbase.test.js), [tests/purchases.test.js](../tests/purchases.test.js), [tests/credit-autorefill.test.js](../tests/credit-autorefill.test.js) |

## What Coinbase offers that this does not use

Read from Coinbase's docs on 2026-12-17.

| Product | Why not yet |
|---|---|
| Invoices | The API can only read them. Send Enterprise invoices from the Coinbase dashboard |
| Selling other people's work through this account | The money would be ours to hold and pass on, which can need a money transmitter license. Creator sales keep paying the seller's wallet directly |

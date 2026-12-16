# Buy credits with Coinbase

People can top up their [credits](https://three.ws/credits) on a Coinbase payment page instead of connecting a wallet. They pay USDC from a Coinbase account or from their own wallet, Solana wallets included. One dollar paid is one dollar of credits, and credits pay for everything metered on three.ws, developer plans included.

The option is **off until a Coinbase Business key is set**. Without one, the credits page shows only SOL, USDC and $THREE.

## How a payment works

1. The buyer picks **Coinbase** on `/credits`, enters $1 to $2,000, and continues.
2. We create a single-use checkout and send them to Coinbase's page.
3. Coinbase sends them back. The page waits until Coinbase confirms the payment, then shows the new balance.

Credits appear only after we read the checkout from Coinbase ourselves and it says `COMPLETED` for the amount we asked for. The browser and the webhook can only prompt that check, so neither can create credits. Each payment credits once, however many times it is checked.

If the buyer closes the tab, the webhook credits them. If that is missed too, their next visit to `/credits` does.

We send Coinbase the amount, the words "three.ws credits", and a random reference. We do not send the buyer's name, email or account id.

## Refunds

Refund in Coinbase, in full or in part. Once the refund completes, the webhook removes the same amount of credits. If some were already spent, the balance stops at zero and the history row records the difference as `shortfall_usd`.

Coinbase charges its fee on each payment, and we absorb it. A $25 payment gives $25 of credits while slightly less arrives in our account.

## API

All calls need a signed-in session or an API key.

| Call | Does |
|---|---|
| `GET /api/credits` | `deposit.coinbase` is `{ min_usd, max_usd, sandbox }`, or `null` when the option is off |
| `POST /api/credits/coinbase` with `{ "amount_usd": 25 }` | Creates a checkout. Send the buyer to `topup.url` within an hour |
| `GET /api/credits/coinbase?id=<topup id>` | Checks that payment with Coinbase and credits it if it is paid |
| `GET /api/credits/coinbase` | The same for every top-up the caller still has open |

```bash
curl -s https://three.ws/api/credits/coinbase \
  -H 'authorization: Bearer sk_live_...' \
  -H 'content-type: application/json' \
  -d '{ "amount_usd": 25 }'
```

A top-up's `status` is `pending`, `credited`, `expired`, `failed` or `refunded`. Errors: `bad_amount` (400), `coinbase_not_configured` (503), `coinbase_unavailable` (502, try again), and `amount_mismatch` (409, the payment needs a manual check). An account can create 20 checkouts an hour.

## Switching it on

1. **Open a [Coinbase Business account](https://www.coinbase.com/business).** Payments arrive there in USDC.
2. **Create a [secret API key](https://portal.cdp.coinbase.com/api-keys/secret) with only the View scope.** That scope can create and refund checkouts. It cannot send money out, so do not add Transfer or Trade. Add the server's IP address to the allowlist.
3. **Check the key** with `npm run coinbase:check`. Add `-- --create` to make a $1 sandbox checkout you can pay with test money.
4. **Apply the migration** `20261216200000_coinbase_topups.sql`:
   `node scripts/apply-migrations.mjs --apply --file 20261216200000_coinbase_topups.sql`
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
7. **Buy $1 of credits, then refund it in Coinbase.** The balance should go up by $1, then back down.
8. **Announce it.** Add a `data/changelog.json` entry, and add Coinbase's checkout page to the payment services listed in section 4 of the [privacy policy](https://three.ws/legal/privacy). Both were left out until now because the option is off. Say "pay with Coinbase", not "partner": see [the contact record](partners/coinbase-2026-12.md).

To switch it off, remove the key and restart. A payment made just before then is credited once the key is back.

## Sandbox

`COINBASE_BUSINESS_MODE=sandbox` uses Coinbase's test environment and free test USDC. Production ignores a sandbox key and keeps the option off, so test money can never buy real credits.

## Where the code is

| Piece | File |
|---|---|
| Coinbase client and webhook signature check | [api/_lib/coinbase-business.js](../api/_lib/coinbase-business.js) |
| Crediting and refunds | [api/_lib/credit-coinbase.js](../api/_lib/credit-coinbase.js) |
| API route | [api/credits/coinbase.js](../api/credits/coinbase.js) |
| Webhook | [api/webhooks/coinbase.js](../api/webhooks/coinbase.js) |
| Page | [src/credits.js](../src/credits.js) |
| Tests | [tests/credit-coinbase.test.js](../tests/credit-coinbase.test.js) |

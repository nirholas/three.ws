# Withdrawing from a purchase (EEA and UK)

Consumers in the European Economic Area and the United Kingdom can withdraw from an online purchase within 14 days, without a reason. They do it at [three.ws/withdraw](https://three.ws/withdraw), with no sign-in. EU law has required this online function since 19 June 2026 (Directive 2011/83/EU, Article 11a).

## Before they pay

The Pro plan, developer plan, data pass and credit checkouts ask these buyers one question: start now, or wait? Starting a service inside the 14 days needs their request, and they must know the right ends only when everything they paid for has been delivered. Buyers elsewhere see nothing.

- The dialog is `confirmEarlyStart()` in [src/shared/early-start.js](../src/shared/early-start.js). Call it before the payment step of any new consumer checkout.
- The answer is recorded by [api/legal/early-start.js](../api/legal/early-start.js) as an `early-start-request` audit row, which is never pruned.
- If the check fails, the purchase goes through and the buyer keeps the stronger right.

## After they withdraw

The form files a `withdrawal` in the [report queue](reporting.md). The buyer gets an email that repeats what they sent, with the date and time.

1. Find the purchase from the transaction signature, or the name and date.
2. Work out the refund. Nothing used: everything. Service started at their request: the price, minus the share used (10 days of a 30-day plan is one third). No `early-start-request` row: everything.
3. Pay within 14 days of the withdrawal, the same way they paid, with no fee to them. End the plan.
4. Close it: `node scripts/safety-reports.mjs close <ref> --did "Refunded 20 USDC, transaction ..."`.

Purchases made through Microsoft, AWS or Shopify are withdrawn there. A single pay-per-call request is delivered at once, so nothing is left to withdraw from.

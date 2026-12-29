# MPP on Solana

MPP (Machine Payments Protocol) is the HTTP 402 payment scheme built on `WWW-Authenticate: Payment`. three.ws speaks the Solana `charge` method alongside x402 on the same URL: one price, one payee, one settlement path, one receipt.

## What a buyer sees

An endpoint that opts in answers an unpaid request with a normal x402 `402` body and `PAYMENT-REQUIRED` header, plus:

```
www-authenticate: Payment id="...", realm="three.ws", method="solana", intent="charge", request="<base64url JSON>", expires="<ISO time>"
```

The decoded `request` is `{ amount, currency, recipient, methodDetails: { network, decimals, feePayer, feePayerKey } }`. The amount, mint and payee are exactly the x402 `exact` Solana accept entry. `expires` is five minutes out. The challenge `id` is an HMAC of its terms, so nothing is stored: a credential that echoes a valid id proves we issued those exact terms.

## Paying

Pull mode. The payer builds the same partially signed SPL `TransferChecked` transaction an x402 `exact` payment carries (the sponsor fee-payer slot stays empty) and retries with:

```
Authorization: Payment <base64url {challenge, source, payload: {type: "transaction", transaction: <base64>}}>
```

On success the response carries `Payment-Receipt` (method `solana`, `reference` = settlement signature) next to the usual `x-payment-response`. Native SOL, split and confidential charges are declined by the buyer rather than mispaid.

The credential is lifted out of `Authorization` before access control runs, so it is never mistaken for a login, and it settles through the existing verify and settle path: the facilitator check, the replay guard, the per-route price and the receipt row are shared with x402.

The terminal payer (`three-ws pay`, see [cli](./cli.md)) redeems the same challenge. It spends real USDC, and it refuses every payment until you create a permissions file with `three-ws pay init`:

```
three-ws pay https://three.ws/api/x402/gas-oracle --max 0.002
```

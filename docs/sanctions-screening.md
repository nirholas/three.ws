# Sanctioned wallet address screening

Before real funds move, three.ws checks the wallets involved against the digital currency addresses on the US Treasury OFAC Specially Designated Nationals (SDN) list. This sits beside the IP-based region block in [api/_lib/real-funds-agreement.js](../api/_lib/real-funds-agreement.js) and does not replace it.

## What is screened

Both ends of the move, in these places:

- Solana withdrawals and sends ([api/agents/solana-wallet.js](../api/agents/solana-wallet.js)): the agent wallet and the destination.
- EVM transfers on Base, Robinhood Chain, BNB Chain and Elysium ([api/agents/evm-wallet/[action].js](../api/agents/evm-wallet/[action].js)): the agent wallet and the recipient.
- Vault deposits ([api/vaults/deposit.js](../api/vaults/deposit.js)): the funding wallet and the vault address.
- Human-task escrow and payouts ([api/_lib/human-tasks/service.js](../api/_lib/human-tasks/service.js)): the posting agent's wallet when escrow is funded, and the worker's payout wallet when a task is accepted.
- x402 payments to external services ([api/x402-pay.js](../api/x402-pay.js)): the seller's `payTo` and the paying wallet, before any challenge is shown or anything is signed.
- Prepaid x402 deposits ([api/x402-prepaid/deposit.js](../api/x402-prepaid/deposit.js)): the wallet that sent the transfer, before anything is credited, so a sanctioned sender gets no balance and the funds stay held.
- Prepaid x402 withdrawals ([api/_lib/x402/prepaid-withdraw.js](../api/_lib/x402/prepaid-withdraw.js)): the funding wallet the balance returns to, before the balance is claimed, so a refused withdrawal leaves the balance held exactly as it was.

The single choke point is `requireRealFundsAgreement(req, res, { userId, network, context, addresses })`. Pass `addresses` and the same call that checks the signed agreements and the region also screens them. Code with no HTTP response (services) uses `assertNotSanctioned()` or `screenForMoneyMove()` from [api/_lib/sanctions-screen.js](../api/_lib/sanctions-screen.js). Devnet moves no real value and is exempt, as it is for the agreements.

## What a hit does

The request is refused with HTTP `451` and error code `sanctioned_address`. Nothing is signed or sent. The response does not name the address or the SDN entry. One `audit_log` row is written with action `sanctions.address_blocked`, the blocked address as `resource_id`, and `{ context, currency, sdn_uid }` as meta.

## Source and format

OFAC publishes the list free at `https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV`. Each address sits in the remarks column as `Digital Currency Address - <TAG> <address>`. [api/_lib/ofac-sdn.js](../api/_lib/ofac-sdn.js) extracts them with the currency tag, SDN uid and entity name. EVM and bech32 addresses are lowercased, so matching ignores case. Base58 addresses (Solana, Bitcoin legacy, Tron) stay case-sensitive.

## Refresh and fallback

Two copies are merged (union):

1. The snapshot committed at [data/ofac-crypto-addresses.json](../data/ofac-crypto-addresses.json), with source URL, fetch date and the list's publish date. It is always loaded.
2. A copy fetched from Treasury at runtime, kept in memory for 24 hours. The first screen after it goes stale waits for the download (20 second limit, single flight), so every money move is checked against a list at most a day old.

If Treasury is unreachable, returns an error, or returns a download that parses to fewer than 80% of the snapshot's addresses, screening continues on the last good copy or the snapshot, and Treasury is not retried for five minutes. Screening never turns off silently. There is no cron: the TTL refresh is the schedule. `OFAC_RUNTIME_REFRESH=0` disables the runtime download (the test suite sets it so tests use the snapshot).

An address stays blocked until a regenerated snapshot drops it.

## Regenerate the snapshot

```
npm run build:ofac-crypto-list
```

This downloads the current list and rewrites `data/ofac-crypto-addresses.json`, sorted for stable diffs. It refuses to write if fewer than 100 addresses parse. Regenerate and commit it whenever OFAC publishes a notable crypto designation, and at least monthly.

## Tests

[tests/sanctions-screen.test.js](../tests/sanctions-screen.test.js) covers the snapshot, case rules, the runtime refresh and the fallback. [tests/sanctions-real-funds-gate.test.js](../tests/sanctions-real-funds-gate.test.js) covers the 451 refusal and audit row.

# Skill royalties: authors earn per call

Publish a skill to the three.ws marketplace, put a price on it, and you get paid
every time someone calls it. Not per install, not per month: per call. This page
explains where the money comes from, how it is split, where you watch it land,
and how to verify a payout on-chain yourself.

If you just want the short version: price your skill, add a Solana wallet, and
your share of every paid call routes straight to that wallet at settlement.
Watch it arrive in [Creator Studio](https://three.ws/dashboard/creator).

---

## The two ways a paid skill earns

A priced skill can be reached down two different paths, and both credit the same
author ledger.

**1. The per-call x402 rail (live, Solana first).**
`GET /api/x402/skill-call?skill=<slug>` is a paid endpoint. Any wallet, agent, or
script can call it: the first request answers `402 Payment Required` with a quote
equal to that skill's `price_per_call_usd`, the caller pays in USDC, and the
response carries the skill's tool schema and content so the caller can run it.

The same priced skill can also be redeemed on three more rails, all through
`/api/skills/:id/invoke`: `mpp` (HTTP `Payment` authentication scheme), `a2a`
(JSON-RPC `message/send` with the a2a-x402 extension) and `ap2` (Intent Mandate in,
Cart Mandate out). The author picks the enabled rails per skill
(default `x402` and `a2a`). Every rail settles through
the same verify path and the same split, and each accrual's ledger `source` is the
rail that carried it. On `/api/x402/skill-call`, a skill with `x402` switched off
answers `404 rail_disabled` and lists its `enabled_rails`.

There is no re-access grant. Unlike a buy-once asset download, every invocation
is a fresh payment, which is what "per call" actually means.

The payment does not route to the platform and then get forwarded to you later.
The 402 challenge names *your* wallet as the payee, so USDC moves from the caller
to you as part of settlement. Solana is advertised first whenever you have a
Solana wallet, because Solana is the platform's home chain.

**2. In-app calls through the skill runtime.**
When an agent inside three.ws invokes your paid skill, the runtime bills it
against the agent's spending delegation instead of a fresh 402 handshake. Those
amounts are recorded as `pending` and are not paid out. Only x402 calls pay the author.

| | Per-call x402 rail | In-app runtime |
| --- | --- | --- |
| Caller | Any paying wallet | An agent on three.ws |
| Ledger `source` | the rail used (`x402`, `mpp`, `a2a`, `ap2`) | `skill-runtime` |
| Lands as | `settled` (money already moved) | `pending` |
| Chain | Solana first, Base second | EVM |
| Status | Live | Accrual live, settlement off |

---

## What you keep

The platform takes a small share of each paid call and you keep the rest. The
default is **250 basis points (2.5%)**, matching the marketplace fee. It is clamped to a maximum of 5000 bps
in code, so it can never take more than half of a call.

The split is exact integer arithmetic on USDC atomic units (6 decimals):

```
platform = floor(price × platformBps / 10000)
author   = price − platform
```

Two properties matter:

- **Nothing is created or lost.** `author + platform === price`, for every input.
- **Rounding favors the creator.** The platform absorbs the odd atomic, never you.

A $0.25 call at the default rate splits to **$0.243750 to the author** and
**$0.006250 to the platform**.

The platform's share is an accounting entry, not a
second transfer: the caller paid you in one settlement and the ledger only records
what the split attributes to the platform.

---

## Where you watch it

**[Creator Studio](https://three.ws/dashboard/creator)** is the author's cockpit. The royalty
ledger panel lists every accrual newest first, with:

- the skill that earned it and which rail it came from,
- the settlement chain, named (never a raw CAIP-2 id),
- the amount, linked to the block explorer when the row has a settlement
  transaction, so you can verify your own payout instead of trusting the table,
- pending / settling / settled / failed totals, and a CSV export carrying the
  full provenance at USDC's real 6-decimal precision.

You do **not** need an agent to see this. Royalties are author-scoped: if you
published a skill and it is earning, Creator Studio shows you the money even if
you never created an agent.

**`GET /api/users/me/earnings`** is the same data as JSON, for the signed-in
author (a session, or a bearer token carrying the `profile` scope; other tokens
get `403 insufficient_scope`). It returns `pending_usd`, `settling_usd`, `settled_usd`,
`platform_fee_usd`, and an `entries` array where each royalty entry carries
`source`, `network`, `tx_hash`, and `platform_fee_usd` alongside the amount.

---

## Attribution: whose skill is it

A skill's author is set from the authenticated
session at publish time. It is returned by `/api/skills` and `/api/skills/:id`
as `author: { id, display_name }`, and it is the only thing that decides who
gets paid.

Payouts resolve to that author's **primary** wallet per chain, one for Solana and one for EVM. Consequences worth
knowing:

- **No wallet, no direct routing.** A skill whose author has no linked wallet
  still sells; the payment falls back to the platform receiver. Link a wallet
  before you price a skill.
- **Only the chains you can receive on are advertised.** If you have a Solana
  wallet and no EVM wallet, the 402 challenge offers Solana only.
- A skill with no author at all (a platform seed) collects to the platform.

---

## Related

- [Skills marketplace](./skills.md): publishing, pricing, and installing skills
- [x402 endpoints](https://three.ws/docs/x402-endpoints): every paid endpoint and who each one pays
- [Remix royalties](./remix.md): the parallel royalty rail for 3D creations

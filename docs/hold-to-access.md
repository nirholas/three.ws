# Hold-to-Access — the $THREE demand lever

three.ws monetizes premium capability by **holding $THREE, not by spending it**. A
wallet's live USD value of $THREE resolves to a membership tier; tiers unlock fee
discounts, higher free quotas, and gated features. Holding removes float and rewards
bag size without depleting it — a deflation-free status lever that creates *standing*
demand rather than one-time spend.

This is the canonical reference for the system: the tier ladder, the enforcement
primitive, the perk registry, and the roadmap for activating the perks that are
registered but not yet enforced.

> The only coin this platform references is **$THREE**
> (`FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`). Every threshold below is denominated
> in the USD value of $THREE held.

---

## The tier ladder

Resolved from the USD value a wallet currently holds of $THREE, priced live. Source of
truth: [`api/_lib/three-tier.js`](../api/_lib/three-tier.js).

| Level | Tier | Hold (USD) | Compute discount | Free-quota multiplier |
|------:|------|-----------:|-----------------:|----------------------:|
| 0 | Member | $0 | — | 1× |
| 1 | Bronze | $25 | 5% | 2× |
| 2 | Silver | $100 | 10% | 3× |
| 3 | Gold | $500 | 20% | 5× |
| 4 | Genesis | $2,500 | 30% | 10× |

A wallet that can't be priced (RPC/price hiccup) resolves to the **Member floor**, never
an error — a balance read must never block a charge.

---

## How resolution works

Three resolvers, picked by what the caller already knows:

| Resolver | I/O | Use |
|----------|-----|-----|
| `tierForUsd(usd)` | none (pure) | a level from a known USD value |
| `resolveUserTier(user)` | RPC + price | a session user's on-chain tier (degrades to Member) |
| `verifyTierPass(token)` | none (pure HMAC) | a presented signed pass — no RPC, zero latency |

**Signed tier passes** ([`signTierPass` / `verifyTierPass`](../api/_lib/three-tier.js))
seal a resolved `{ wallet, level, usd }` into a 10-minute HMAC token (`HOLDER_PASS_SECRET`).
A service that can't run a Solana RPC — the multiplayer/Colyseus server, an edge worker —
gates on the pass alone. Because the pass is pure-HMAC, a holder presenting one is **never
wrongly blocked during an RPC or price outage**.

---

## Enforcing a gate

One helper turns the registry into an actual gate:
[`requireFeatureAccess`](../api/_lib/require-three.js). It mirrors `cors()`/`method()`
semantics — on a blocked request it writes the response itself; on an allowed request it
writes nothing:

```js
import { requireFeatureAccess } from './_lib/require-three.js';

const gate = await requireFeatureAccess(req, res, 'forge.high', { body });
if (!gate.ok) return; // 402 three_hold_required already sent
// ...gate.access, gate.level, gate.wallet are available here
```

Resolution is **comp-first, then pass-first**: a comped account (below), then a signed
tier pass (header `x-three-tier-pass` or `body.tier_pass`), then the session user's
on-chain tier, then anonymous Member. Every failure degrades to Member: a clean 402,
never a 500.

### Comped accounts

Some accounts are exempt from the ladder entirely: the owner's own accounts, and
creators/partners granted lifetime access. They clear **every** gated feature with no
wallet, no holding, and no payment.

The allowlist is [`api/_lib/comp-access.js`](../api/_lib/comp-access.js), and it is the
only place the exemption lives, because `requireFeatureAccess` is the single keystone
every enforced gate resolves through, one entry covers `forge.high`, `forge.gameready`,
and any gate added later. `GET /api/three/access` applies it too, so the UI renders those
features unlocked rather than showing a lock the API would let straight through; that
response carries `tier.comped: true` to explain why a $0 holder reads as entitled.

```js
import { isCompedUser, resolveCompAccess } from './_lib/comp-access.js';

const { comped } = await resolveCompAccess(req);  // from a request (session-aware)
if (isCompedUser(user)) { /* from an already-resolved user */ }
```

Grant access by adding a handle to `COMPED_ACCOUNTS` in that module, or by setting
`THREE_COMP_ACCOUNTS` to a comma-separated list of handles / emails / user ids. Env
entries are **merged** with the built-ins, never replace them, so an env typo cannot
silently revoke a comp granted in code.

Three properties keep it safe and cheap:

- **Only unique identifiers count.** `username`, `email`, and `id` are uniquely indexed
  on `users`, as is the handle in a platform-issued `<handle>@users.three.ws.local`
  address (minted by `handleRegister` for username registrations, which leave the
  `username` column null). `display_name` is deliberately **not** matched, because it is
  user-settable and not unique, so honoring it would let anyone comp themselves by
  renaming.
- **Anonymous requests pay nothing.** The lookup is guarded by `hasSessionCookie()`, so a
  request with no session never issues a query and the zero-latency anonymous free lane
  is untouched.
- **It fails closed on the perk.** An auth or DB hiccup resolves to "not comped", which
  simply means the normal hold-or-pay gate applies. It never fails the request.

A comp also lifts the free-lane rate multiplier to the top tier (`api/forge.js`,
`api/gpt-forge.js`). It does **not** bypass BYOK (a caller's own vendor key is still
their own key), nor the platform-wide spend ceilings that protect real vendor budget.

### The hold-or-pay 402

A blocked request returns a structured `402 three_hold_required` carrying everything the
UI needs to recover — no second round-trip:

```jsonc
{
  "error": "three_hold_required",
  "message": "High-quality generation requires holding $THREE (Bronze+) — or pay per use.",
  "feature": "forge.high",
  "reason": "insufficient_tier",   // or sign_in | link_wallet
  "held":     { "level": 0, "id": "member", "usd": 12.50 },
  "required": { "level": 1, "id": "bronze", "min_usd": 25 },
  "usd_to_go": 12.50,
  "acquire": { "mint": "Fe…pump", "symbol": "THREE", "swap_url": "…", "pump_url": "…" },
  "pay_per_use": { "action": "forge.high", "usd": 0.50 }   // null when hold-only
}
```

A feature with a `payPerUse` action lets a non-holder pay once in $THREE instead of
holding. A hold-only feature omits `pay_per_use`.

A handler that owns its own 402 (a pay-per-use action whose price depends on the request,
like pay-to-keep below) uses `checkFeatureAccess(req, res, featureId, { body })` from the
same module instead. It resolves the caller the same way (comp, pass, on-chain tier) but
only reports `{ eligible, level, wallet }` and writes no gate response.

---

## The perk registry

Source of truth: [`api/_lib/three-access.js`](../api/_lib/three-access.js). Each feature
maps to a minimum tier, a pay-per-use fallback (or `null`), and an **`enforced`** flag.

`enforced` is the integrity contract: it is `true` only when the gate is **wired and live
in the product** — a request for it is actually checked. `false` means the perk is
registered/planned but not enforced anywhere. The `/three` page reads this flag to mark a
feature **Live** vs **Planned**, so the platform never promises an unwired perk.

The same honesty applies to the prose perk lines on each tier card. `TIERS` carries two
lists: **`perks`** is what the hold buys today, and **`planned`** is what is registered
but not enforced yet. Every surface that renders the ladder (`/three`,
`GET /api/pricing`, `GET /api/three/tier`) serves both, and `/three` draws the `planned`
lines with the same Planned flag as the gated-feature rows. Keeping them in one list is
how an unbuilt feature ends up reading as a benefit, so when a gate ships, flip its
`enforced` here and move its line from `planned` to `perks` in the same change.
`tests/three-tier-honesty.test.js` fails if an unenforced feature's label reappears in a
`perks` list, and `npm run verify:three-gate` checks the same thing against the live
`/api/pricing` payload.

| Feature | Min tier | Status | Pay-per-use | Backend |
|---------|----------|--------|-------------|---------|
| `forge.high` — High-quality generation (200k poly + PBR) | Bronze | **Live** | yes | [`api/forge.js`](../api/forge.js) |
| `forge.gameready`: Game-ready export (Unity, Unreal, Godot, glTF) | Bronze | **Live** | yes | [`api/forge-gameready.js`](../api/forge-gameready.js) |
| `forge.keep`: Keep a Forge generation (original file) | Bronze | Off by default (`enforced: false`) | per-tier `forge.keep.<tier>` | [`api/forge-keep.js`](../api/forge-keep.js) |
| `worlds.private`: Private, invite-only worlds | Silver | **Live** | no (hold-only) | [`api/world/[action].js`](../api/world/[action].js), [`api/_lib/world-store.js`](../api/_lib/world-store.js) |
| `mcp.priority` — Priority MCP routing | Silver | Planned | — | not built (no shared queue) |
| `worlds.branded` — Branded worlds + custom environments | Gold | Planned | — | not built |
| `drops.early`: Early access to drops | Gold | **Live** | no (hold-only) | [`api/drops/[action].js`](../api/drops/[action].js), [`api/_lib/early-window.js`](../api/_lib/early-window.js) |
| `names.first_dibs`: First dibs on rare `*.threews.sol` | Genesis | **Live** (while `THREEWS_RARE_NAMES_PUBLIC_AT` is in the future) | `name.auction` | [`api/threews/subdomain.js`](../api/threews/subdomain.js) |

### Pay-to-keep (`forge.keep`)

[`api/forge-keep.js`](../api/forge-keep.js) is an optional gate on the original file of a
Forge generation. It is **off** unless `FORGE_PAY_TO_KEEP=on` (flip it with
`npm run forge:pay-to-keep -- on|off|status`, which uses `--update-env-vars`). While off,
every generation is keepable and the endpoint answers `enabled: false, kept: true`. While
on, generating and previewing on a free lane stays free, and the original file is released
once per creation to a Bronze+ holder, or against one settled $THREE payment for
`forge.keep.draft` ($0.05) or `forge.keep.standard` ($0.15). High needs no keep payment
because it is already held or paid for at generation time. Because the registry flag
describes a gate that is off by default, `forge.keep` stays `enforced: false` and `/three`
shows it as Planned. `GET /api/forge-quote` prices a generation (and the keep step) per
path, tier and options from the same tier and catalog code.

### Adjacent levers (live, not feature-gated)

- **Compute discount** — every fixed-price action is re-priced by the holder's
  `discountBps` in [`api/pricing.js`](../api/pricing.js) (`personalizedActions`).
- **Free-quota multiplier** — a verified tier pass lifts the anonymous free-generation
  ceiling by `rateMultiplier` in [`api/forge.js`](../api/forge.js) (`freeLaneMultiplier`),
  zero added latency. The MCP studio applies the same multiplier to its hourly quota, read
  from the signed-in account's linked wallet because an MCP client has no page to mint a
  pass ([`api/_mcp-studio/holder-quota.js`](../api/_mcp-studio/holder-quota.js)).
- **Charged-at tier on `/credits`**: every credit debit already applies the discount, and
  `GET /api/credits` reports the caller's resolved tier as `holder` (the same shape
  `/api/pricing` returns, degrading to `null` on an RPC hiccup rather than failing the
  balance read), so the [`/credits`](../pages/credits.html) page shows the tier you are
  actually being charged at and the next one up.

---

## Proving a holding from the browser

The server only ever sees what the page sends it, so a gated surface that mints its proof
from the wrong identity charges holders. **[`src/three-access.js`](../src/three-access.js)
is the one client module a gated surface may use.** It resolves both identities a holder
can arrive with:

| Identity | How the pass is minted | Prompt? |
|----------|------------------------|---------|
| Signed in, wallet linked to the account | `POST /api/three/tier-pass` with the session cookie | silent |
| Wallet connected, no account (Phantom, Seeker) | signs a domain-bound message, `POST { wallet, message, signature }` | one free signature |

Wire a gated request in three steps:

```js
import { getAccess, getTierPass, attachTierPass } from './three-access.js';

const { access } = (await getAccess('forge.gameready', { fresh: true })) || {};
// Interactive only when the read says this identity is eligible, so a non-holder is
// never asked to sign for something that could not unlock anything.
await getTierPass({ interactive: Boolean(access?.eligible) });
const res = await fetch('/api/forge-gameready', {
  method: 'POST',
  headers: attachTierPass({ 'content-type': 'application/json' }),
  body: JSON.stringify(payload),
});
```

Rules that keep the two identities from drifting apart:

- **Mint before the request, not on page load.** A pass lives 10 minutes; minting at the
  moment of the gated call is what guarantees the header is fresh.
- **Read access with `{ fresh: true }`, and re-read on `wallet:changed`.** Connecting or
  switching a wallet changes who is asking; the cached matrix is then the wrong identity's.
- **Never gate the UI on the client's answer.** The server is the only authority; the
  client read exists so the surface can state the viewer's real price up front instead of
  a generic pitch.

`src/three-tier-pass.js` is the earlier, session-only helper. It backs `<three-gate>`'s
access read and mints nothing for a connected wallet, so a surface that uses it to build
headers silently bills every account-less holder. Do not use it for a new gated request.

---

## Server balance gate (`checkThreeBalance`)

[`api/_lib/three-gate.js`](../api/_lib/three-gate.js) reads a wallet's raw $THREE balance for two callers: `GET /api/pump/check-three-balance` and the paid-skill executor gate (`meta.three_gate.enabled` on an agent). It **fails closed**. The read is attempted twice; if both fail the result is `{ balance: null, eligible: false, unavailable: true, reason: 'rpc_unavailable' }` and is never cached. The endpoint then answers `503 rpc_unavailable` with `Retry-After: 5` and no `eligible` field. The executor answers `503 three_gate_unavailable` with `retry: true` and leaves the payment intent unconsumed, so the caller retries without paying again. A real below-minimum read still answers `402 insufficient_three_balance`. Tests: `tests/api/three-gate-server.test.js`.

## Activation roadmap

Goal: **drive $THREE demand** by activating registered-but-dormant perks. A perk is only
worth gating when its backend genuinely exists — wiring a gate onto a missing feature
would be a fake perk, exactly what `enforced` guards against.

Priority order by demand value × backend readiness:

1. **`worlds.private` (Silver)**: live since 2026-11-04 (document reads), with the
   realtime room gated on 2026-11-13. See "How `worlds.private` works" below.
2. **`names.first_dibs` (Genesis)**: live. See "How the early windows work" below.
3. **`drops.early` (Gold)**: live. See the same section.
4. **`mcp.priority`, `worlds.branded`** — deferred: no backend (shared MCP queue / custom
   environments) exists to gate. Build the feature first, then the gate.

Each activation is the same shape: add the gate call, flip `enforced: true`, add a gate
test mirroring `tests/forge-high-gate.test.js`, add a changelog entry. Nothing else
changes — the access endpoint and `/three` pick it up automatically.

---

## How `worlds.private` works (live)

Worlds carry a `visibility` (`public` or `private`) and an `invitees` list of up to 50
user ids, stored on `world_docs` by the migration
`api/_lib/migrations/20261105040000_world_private_visibility.sql` (applied to production).
Existing worlds stay `public`.

- **Create or flip to private** (`save`, `visibility` action): gated by
  `requireFeatureAccess(..., 'worlds.private')`. Hold-only, Silver or above, 402
  `three_hold_required` otherwise. Going back to public is never gated, so a lapsed
  holder can always reopen their world.
- **Read** (`canReadWorld`): a private world loads for its owner, its invitees and the
  game server's service token. Everyone else gets **404, never 403**, so the world's
  existence does not leak.
- **Invites** (`invite`, `uninvite` actions): by username, resolved by
  `api/_lib/world-invites.js`. Only the owner can change access.
- **Realtime room** (`multiplayer/src/rooms/WalkRoom.js`): the game server reads every
  world with its service token (`multiplayer/src/persistence.js`), so a private world's
  build loads and saves like any other, and it learns the owner and invitee ids from
  the same read. Player identity on the game server is a wallet, not a three.ws
  account, so the browser asks the API for a **world-access pass**
  (`POST /api/world/access-pass`, signed by `api/_lib/world-access-pass.js`, verified
  by `multiplayer/src/world-access-pass.js`, 10-minute TTL). The API mints one only
  for the owner or an invitee, under the same `canReadWorld` rule, and answers 404 to
  everyone else. `onAuth` refuses a private world without a valid pass for that exact
  world whose account is still the owner or a current invitee (spectators included),
  with a `world_private` error. A live room re-reads access
  (`GET /api/world/load?fields=access`, the ids without the document) every two
  minutes and immediately when the owner's dialog sends `world-access`, and evicts
  anyone who lost access with close code 4404. The client retries once with a fresh
  pass (so an invitee who joined while the world was public stays), then shows "This
  world is private" and returns to the lobby.
- **UI**: the world builder has a Visibility button that opens
  `src/game/world-visibility.js` (public or private, invitee list, empty and error
  states, Silver upsell for non-holders).
- **Tests**: `tests/world-private-gate.test.js` (402 for non-holders, owner and invitee
  read, stranger 404, public unaffected) and `tests/world-room-access.test.js` (pass
  minting, the access-only read, the game server's token-carrying load and save, the
  room's join gate, eviction and mid-session pass binding).

---

## How the early windows work (live)

Both windows are time-boxed and end by themselves, so a perk never turns into a
permanent paywall on scarce supply.

- **Drops (`drops.early`, Gold).** Generative drops (`api/drops/[action].js`) carry
  `early_minutes` (the creator's choice, 0 to 10080, default `DROPS_EARLY_DEFAULT_MINUTES`
  or 15) and `public_opens_at`, stamped at publish as now + `early_minutes`. Until that
  instant `POST /api/drops/reveal` returns `402 three_hold_required` unless the caller
  holds Gold or higher (signed tier pass or on-chain tier). The creator is never locked out
  of their own drop. Drops published before the migration have a null `public_opens_at`
  and stay open to everyone. Pass `early_minutes: 0` at create for no window.
  Migration: `api/_lib/migrations/20261105090000_drops_early_window.sql` (apply with
  `npm run db:migrate` at deploy; read `npm run db:status` first).
- **Names (`names.first_dibs`, Genesis).** While `THREEWS_RARE_NAMES_PUBLIC_AT` (an ISO
  instant) is in the future, `POST /api/threews/subdomain` for any label above Common
  rarity (`priceName(label).free === false`) needs Genesis. Common labels are never gated.
  The name is minted to the request's `owner_wallet`, else the account's oldest agent with a
  Solana wallet, else a Solana wallet linked to the account (primary first). Accounts opened
  after the 2 December 2026 custody cutoff have no agent wallet, so they need a linked wallet;
  with none the call answers `409 no_wallet`.
  Unset the variable, or let the instant pass, and rare names are open to all.
  `GET /api/threews/subdomain?label=` reports `rarity` (`{ tier, label, free }`) and
  `holder_window` (`{ feature, public_opens_at, required }`, or `null` when the label is
  Common or no window runs), and answers `no-store` while a window is set so the edge
  never outlives a cache.
- **Window logic** lives in `api/_lib/early-window.js` (pure, injectable clock).
- **What the visitor sees.** `/drops/:slug` (`src/drop-collection.js`) and
  `/threews/claim` (`pages/threews-claim.html`) show a live countdown to public open and
  read the viewer's own access (`getAccess(feature, { fresh: true })`, re-read on
  `wallet:changed`). A skeleton shows while the tier resolves. After that an eligible
  holder sees **Early access**, anyone else sees the required tier with a link to `/three`,
  and a failed read shows a retry. Inside a window an eligible identity attaches a fresh
  tier pass to the reveal or mint; a `402` renders the tier needed, the USD still to go,
  and the `/three` link. Countdown text comes from `src/early-countdown.js`.
- **Tests**: `tests/drops-early-gate.test.js`, `tests/names-first-dibs-gate.test.js`,
  `tests/early-countdown.test.js`.

---

## Verifying the claims without buying anything

Every public statement about this system is checkable from outside, and none of the
checks require holding a token. Run them after any deploy that touches the gate:

```bash
npm run verify:three-gate                 # against https://three.ws
npm run verify:three-gate -- --no-forge   # skip the two free-lane generations
```

[`scripts/verify-three-gate.mjs`](../scripts/verify-three-gate.mjs) asserts five things
against the live site:

1. **The ladder matches what we publish.** The thresholds, discounts, and quota
   multipliers in `TIERS` are compared to the numbers used in public copy. A silent
   threshold change fails here before a holder discovers it.
2. **The deny path.** An anonymous `POST /api/forge {"tier":"high"}` and an anonymous
   Game-Ready export must return `402 three_hold_required` carrying the required tier,
   the `min_usd`, the acquire block, and the pay-per-use alternative.
3. **The allow path, read-only.** The script reads the mint's largest token accounts,
   resolves their owner wallets, and asks `GET /api/three/access?wallet=...` what each
   one is entitled to. Real wallets holding real $THREE must come back eligible. A
   balance read moves nothing and costs nothing, so the unlock side is provable
   without a purchase.
4. **The free floor.** Draft and standard generation must still be accepted with no
   account, no wallet, and no hold.
5. **Planned stays planned.** Every feature that is not wired must report
   `enforced: false`, which is exactly what draws the "Planned" flag on `/three`.
   A perk promoted to "Live" without a gate behind it fails this check.

What the script deliberately does not cover is a holder completing a High generation
end to end, because that needs an authenticated session. Use a
[comped account](../api/_lib/comp-access.js), which clears every gate with no hold, to
exercise that path; the gate treats a comp and a holder through the same
`requireFeatureAccess` branch.

Unit coverage for the same behavior lives in `tests/forge-high-gate.test.js`,
`tests/forge-gameready-gate.test.js`, `tests/three-require.test.js`, and
`tests/comp-access.test.js`.

---

## Configuration

| Env var | Required | Purpose |
|---------|----------|---------|
| `HOLDER_PASS_SECRET` | prod | HMAC key for signing/verifying tier passes |
| `FORGE_PAY_TO_KEEP` | no | `on` enables the pay-to-keep gate in `api/forge-keep.js` (default off) |
| `THREE_COMP_ACCOUNTS` | no | extra comped handles / emails / user ids, comma-separated (merged with the built-in allowlist) |
| `THREE_TOKEN_MINT` | — | $THREE mint (defaults to the canonical CA) |
| `THREE_TOKEN_DECIMALS` | — | token decimals (default 6) |
| `THREE_CREDIT_BONUS_BPS` | no | bonus credits for paying credits in $THREE, in basis points of the deposit's USD value (default 0: no bonus). Read live by `creditBonusBps()` in `api/_lib/token/config.js`; surfaced as `credit_bonus_bps` and in `/api/credits` `deposit.assets[].bonus_bps` |
| `SOLANA_RPC_URL` (+ provider keys) | — | RPC for on-chain balance reads (see `solana/connection.js`) |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | — | caches balance/tier lookups (optional, fail-safe) |

---

## Related

- [Validation](./validation.md) — the quality gate every model passes before publish.
- [Pricing catalog](../api/_lib/pricing/catalog.js) — fixed-price actions the discount applies to.
- [`/three`](../pages/three.html) — the holder-facing tier page that surfaces this ladder.

# Changelog

All notable changes to `@three-ws/x402-payment-modal` are documented here. This
project adheres to [Semantic Versioning](https://semver.org).

## 1.3.0

Not on npm yet.

### Security

- **The receipt no longer trusts the merchant's transaction id.** The settlement
  response (`X-PAYMENT-RESPONSE`) is supplied by the paid endpoint, and its
  `transaction` field was written into the receipt's HTML and its explorer link
  unescaped. A hostile endpoint could inject markup into the page hosting the
  modal. The id is now checked against the two shapes the modal can pay on (a
  Solana signature or an EVM transaction hash), linked only when it matches, and
  HTML-escaped in every case.

- **The price and the caps no longer use the merchant's decimals and token name.**
  Known tokens (USDC, USDT, THREE) are identified by address and always use the
  built-in symbol and decimals, so the amount shown and counted is the amount
  signed. Any other token is shown by its address and raw amount, never as USDC.
  A long raw amount wraps between its digit groups, so every digit stays visible.
  A network the modal does not know is labelled by its id, not by `extra.name`.
- **An `amount` must be a whole number in plain digits.** Strings such as `0b1` or
  `1e3` can be read as one number by the modal and another by the wallet, so the
  modal now stops with an error before a wallet opens.
- **Each wallet button names its own price when the offers differ.** The connect
  screen described one offer even when the Solana and EVM entries cost different
  things. The authorization line and the "Pay … instead" button now cover both.

### Fixed

- **`pay({ endpoint, body })` without a `method` is sent as POST.** The docs
  promised "GET, or POST when body is set", but only the HTML attribute path did
  that. The programmatic call went out as GET with a body, which `fetch` refuses
  before the endpoint is contacted, so the modal stopped at "Couldn't confirm
  the price". An explicit `method` still always wins.
- **A merchant's "payment rejected" is no longer shown as the buyer cancelling.**
  Any error containing the word "reject" was reported as "cancelled in wallet",
  so a server-side verify failure looked like the buyer had backed out of a
  transaction they had just signed. Only a wallet's own refusal (EIP-1193 code
  4001, `ACTION_REJECTED`, or the wallet's own phrasing) counts as a cancel now.

- **The authorization line follows the token picker.** It kept naming the first
  token after the buyer switched to another one.
- **`maxAmountRequired` is read when `amount` is absent.** The price used to show
  as "NaN USDC".
- **`solanaAccept()` no longer names an unnamed custom mint `USDC`.** The name
  falls back to the mint address.

### Changed

- **Spending caps refuse a token with no known dollar value.** Its raw units used
  to be counted as micro-USD. This includes THREE.
- **An EVM token outside the built-in table needs `extra.name`.** It used to be
  signed for as "USD Coin", which the token's contract would not accept.
- **Newer pinned crypto helpers.** The lazily loaded CDN modules moved to
  `@solana/web3.js` 1.99.0 and `@noble/hashes` 2.4.0 (`sha3.js` entry), with
  jsDelivr and unpkg fallbacks.

## 1.2.1

### Added

- **`version` named export.** `import { version } from '@three-ws/x402-payment-modal'`
  returns the library version, kept in lockstep with `package.json` by a test.

### Fixed

- **Importing the client entry off-browser no longer throws.** 1.2.0 read
  `location.origin` at module scope, so SSR frameworks and test runners crashed
  with `ReferenceError: location is not defined` on import. Every DOM and
  `location` read is now guarded, and a test imports the entry under plain Node
  to keep it that way.
- The npm tarball now excludes nested `node_modules` and lockfiles under
  `examples/`.

## 1.2.0

Hardening pass for scale and a UX/accessibility overhaul.

### Fixed

- **$THREE (and any Token-2022 mint) now settles.** `prepareSolanaCheckout`
  hardcoded the legacy SPL Token program, so building a $THREE payment threw
  `TokenInvalidAccountOwnerError`. The server now detects each mint's owning
  program (legacy vs Token-2022) and derives ATAs, the idempotent-create, and
  `transferChecked` against the right one.

### Added — wallets

- **Multi-wallet detection.** Solana now detects Phantom, Solflare, Backpack,
  Glow, and Coinbase Wallet (was Phantom-only); EVM uses **EIP-6963** multi-
  provider discovery (falling back to `window.ethereum[.providers]`) so a user
  with several wallets isn't stuck with whichever won the injection race. The
  connect screen lists every detected wallet; auto-connect only fires when
  exactly one is present.

### Added — developer experience

- **First-class React export** — `import { X402Button, useX402 } from
  '@three-ws/x402-payment-modal/react'`. `useX402()` exposes a
  `{ pay, status, result, error, reset, isPaying }` state machine; both are
  SSR-safe (the browser-only core is dynamically imported on first use). `react`
  is an optional peer dependency.

### Added — reliability & scale

- **RPC failover** — `prepareSolanaCheckout` / `handleCheckout` accept `rpcUrls`
  (and `devnetRpcUrls`); each is tried in order on a transient RPC error.
  Connections are reused per URL, and unset RPC now warns (the public RPC is a
  load footgun).
- **Faster, cheaper prepare** — the independent RPC reads (decimals, recipient
  ATA existence, blockhash) run in parallel; USDC/THREE/wSOL decimals + program
  are short-circuited; recipient-ATA existence and mint metadata are cached
  (LRU-bounded). Cluster-scoped caches survive RPC failover.
- **Resilient crypto-helper loading** — the on-demand `@solana/web3.js` /
  `@noble/hashes` import now falls back across multiple independent CDNs with a
  per-attempt timeout, and is pre-warmed when the modal opens. A single CDN
  outage no longer breaks Solana payments. Set `configure({ esm })` to self-host.
- **Idempotency key** — one key per payment, reused across every retry and "Try
  again", sent as `Idempotency-Key` so a server that honours it can settle a re-sent payment at most once.
- Unexpected checkout failures are now logged (root cause) instead of collapsing
  silently into a generic 502; pass `options.logger` to route them.

### Added — UX, UI & accessibility

- **Design-token theming** — the full palette is exposed as `--x402-*` CSS custom
  properties. `configure({ theme: 'light'|'dark'|'auto', cssVars, brand: { logo } })`
  forces a color scheme, brand-matches tokens at runtime, and shows a header logo.
- **Accessibility** — focus trap + focus restore, `aria-live` step announcements,
  `:focus-visible` rings, `prefers-reduced-motion` support, and WCAG-AA contrast.
- **Polish** — crisp inline SVG icons (close, lock, wallet, success check),
  an animated success receipt, step cross-fade, shimmer skeletons during
  discovery, a mobile bottom-sheet layout with safe-area insets, humanized error
  copy (no internal step ids), an install-a-wallet hint when none is detected,
  a "you authorize exactly X — nothing more" trust line, and prose rendering for
  string results.

## 1.1.0

### Added

- **Pay in USDC _or_ THREE on Solana.** When a 402 challenge offers more than one
  Solana token, the modal renders a token picker so the buyer chooses which to
  pay in; the headline price and the built transaction follow the choice. USDC
  and $THREE (`FeMb…pump`) are recognized by mint
  — correct symbol, decimals, and branding even when the `accept` omits
  `extra.name`/`extra.decimals`.
- **`solanaAccept()` server helper** — build a spec-shaped Solana `accept` from
  `token: 'usdc' | 'three'` (or an explicit `mint`) with the price as `uiAmount`
  (human) or `amount` (atomic). Exports `THREE_MINT`, `USDC_MINT_SOLANA`, and
  `WELL_KNOWN_SOLANA_TOKENS`.
- **`window.X402.tokens`** + client exports `THREE_MINT`, `USDC_MINT_SOLANA`,
  `KNOWN_SOLANA_TOKENS` for inline merchants composing challenges in the browser.

### Notes

- $THREE is not a stablecoin: the browser can't dollar-denominate
  it, so client-side spending caps apply to USDC only — enforce THREE caps
  server-side. Settlement is unchanged — the checkout endpoint already transfers
  any SPL mint named by the chosen `accept`.

## 1.0.0

Initial public release. Extracted from the three.ws platform as a standalone,
dependency-free package.

### Added

- **Drop-in payment modal** for any x402 paid endpoint — declarative
  (`data-x402-endpoint` auto-binding) and programmatic (`pay()` / `window.X402`).
- **Solana payments** via Phantom (USDC), backed by the bundled checkout server
  helpers (`prepare` / `encode`).
- **EVM payments** via any injected wallet (Base USDC, EIP-3009
  `transferWithAuthorization`) — signed entirely in the browser, no server call.
- **SIWX (Sign-In-With-X / CAIP-122) re-entry** — wallets that already paid can
  sign in instead of paying again, with automatic fallback to the pay flow.
- **Client-side spending caps** — per-call / hourly / daily limits enforced in
  `localStorage`, with rollback on failure.
- **`configure()` + script-tag `data-*` config** for checkout origin, branding,
  builder-code attribution, and esm.sh CDN URLs.
- **Framework-agnostic server module** with Express and Vercel adapters
  (`@three-ws/x402-payment-modal/server`).
- **Theming** — light + automatic dark mode, all classes overridable, `--x402-z`
  z-index custom property.
- **Automatic 429 throttle retry** — re-sends the same signed payment up to twice
  while an upstream rate limit resets (no double charge; payment isn't settled
  until the merchant call succeeds).
- TypeScript definitions, full docs (`docs/`), tutorial, and runnable examples
  (plain HTML, React, Express).

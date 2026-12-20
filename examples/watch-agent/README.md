# watch-agent

A 3D agent on your wrist. Talk to it to take a payment, see your money move around the dial, and top up with Apple Pay.

| Say | What happens |
| --- | --- |
| "Charge 12 dollars for a haircut" | Shows a code. The customer scans it and pays with Coinbase. |
| "Sell two croissants" | The same, from your catalog at its price. |
| "Did they pay?" | Checks with Coinbase. |
| "Show my payments" | Your wallet's real USDC payments, read from Solana. |
| "Top up 20 dollars" | Shows a code. Scan it with your phone, pay with Apple Pay, and USDC arrives in your wallet. |
| "Buy coffee beans when my USDC arrives" | Testnet. Signs the payment now; Base Sepolia holds it until your USDC covers it. See [below](#buy-when-a-condition-holds-testnet). |

**The dial is the day.** Midnight is at the top and noon at the bottom. Every payment from the last week is a dot at the hour it happened: green in, orange out, bigger for larger amounts, fainter with age.

There are two versions, sharing one server:

- **Web**, in [public/](./public). A watch on your screen, or the whole screen in a watch's own browser. Tested in Chromium.
- **Apple Watch**, in [watchos/](./watchos). Native SwiftUI, because watchOS apps cannot show web pages. **This code has not been built in Xcode yet**, so expect to fix something on the first build. See [watchos/README.md](./watchos/README.md).

## Run the web version

```bash
cd examples/watch-agent
npm install
cp .env.example .env
npm start                 # http://localhost:4030, and prints a pairing code
```

Type the pairing code on the watch. Each part works as soon as its setting is there:

| Setting | Turns on |
| --- | --- |
| `WALLET_ADDRESS` | The dial and the payments list. A public address; no key. |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` | Taking payments and Apple Pay. Same key as [coinbase-checkout-agent](../coinbase-checkout-agent). |
| `THREE_WS_AGENT_ID` | Your own three.ws avatar. |

Voice uses the browser's speech recognition, so it works in Chrome, Edge and Safari. Anywhere else, type.

## Real money

Everything is simulated until you set `COINBASE_ENV=live`. Then:

- **Taking payments** needs a Coinbase Business account.
- **Apple Pay** needs Coinbase to [approve your app for Onramp](https://support.cdp.coinbase.com/onramp-onboarding), and your domain added to their allowlist. Coinbase offers it to people in the US with a US phone number.
- `PUBLIC_URL` must be the https address your phone can open.

Coinbase must know the buyer's phone and email are theirs. Either Coinbase checks that itself (it has to switch this on for your account), or you set `OWNER_PHONE`, `OWNER_EMAIL` and `OWNER_PHONE_VERIFIED_AT` after verifying them with a one-time code.

**What the watch can do with money:** ask for it, and add to its owner's own wallet. "Send 50 dollars to Bob" is not a command. The one way it pays is buying ahead, which is off unless you give it a separate Base Sepolia testnet key, and then it pays only the one address in `BUY_AHEAD_PAY_TO`, only up to `BUY_AHEAD_MAX_USD`, and only after you confirm on the watch.

## Buy when a condition holds (testnet)

Say "buy coffee beans when my USDC arrives" (or "buy a bike pump for 12 dollars once I have 30 dollars"). The watch shows what it would pay, to whom, and when. Tap **Sign** (or say "confirm") and it signs a USDC transfer and hands it to Base with a condition attached: *this wallet holds at least the price in USDC*. Base keeps the payment out of every block until that is true, then puts it in the first block where it is, often the same block the money arrives in. Nobody has to be watching at that moment. The dial gets an orange ring while a payment is held, green when it lands, and the order screen links to the payment on Basescan. "Cancel" spends the payment's nonce on an empty transfer, so the signed payment can never land afterwards.

It uses Base's `base_sendRawTransactionValidity` ([base/base](https://github.com/base/base), `crates/execution/txpool`): the condition is a storage predicate on USDC's balance slot, and every submission also carries a block-number deadline and the sender's EIP-712 signature over the conditions ([src/conditional.js](./src/conditional.js)).

```bash
# .env, next to the rest
BUY_AHEAD_KEY_FILE=/home/you/.config/three-ws/watch-agent/buyer.key   # 0x key, chmod 600, Sepolia ETH for gas
BUY_AHEAD_PAY_TO=0x...                                                 # the shop you buy from
```

What to know first (checked 2026-12-20):

- **Testnet only, on purpose.** Base accepts conditional payments on mainnet too, but the signature on the conditions is not enforced yet: nodes run with `--validity-signature-mode off` by default, and on Base Sepolia a missing, wrong-key or zero signature was accepted alike. Until every ingress node runs `required`, anyone who sees the raw payment can drop the conditions and send it plain. For "pay when the money is there" that mostly means a payment that reverts for lack of funds, but it is still not a guarantee, so mainnet waits for enforcement. The code refuses chain 8453.
- **A minute at a time.** Base holds a conditional payment for at most 60 seconds. A longer wait (default 10 minutes, `BUY_AHEAD_WAIT_MINUTES`) is a run of windows: each one signs a new copy of the same payment under the same nonce, so at most one copy can ever land. The server has to stay running for the next window; inside a window, the chain decides on its own.
- **A held payment may be visible.** It is sent privately, but until Base's fix to keep private conditional transactions out of `txpool_content` ([base/base#7036](https://github.com/base/base/pull/7036), open on 2026-12-20) ships, a node operator may see it waiting. On a testnet that is fine.

`scripts/buy-ahead-sepolia.mjs` proves it on the real network with two of your own testnet wallets: one signs a payment it cannot afford yet, the other sends it USDC after 75 seconds, and the script checks the payment stayed out until then.

## What about Meta Pay?

We found no way for an outside app to accept Meta Pay (checked December 2026). What does work with Meta is the other direction: Meta's assistant, Muse, accepts remote MCP servers, so it can shop from this server at `/mcp`.

## How it works

| Path | What it is |
| --- | --- |
| [src/commands.js](./src/commands.js) | Turns a sentence into one action. A fixed grammar, so the same words always do the same thing. English only. |
| [src/assistant.js](./src/assistant.js) | Carries it out and answers in words. |
| [src/activity.js](./src/activity.js) | Reads USDC payments from Solana. |
| [src/topup.js](./src/topup.js) | Apple Pay through Coinbase's Onramp API. |
| [src/conditional.js](./src/conditional.js) | Conditional payments on Base: predicates, the EIP-712 signature, windows. |
| [src/buyahead.js](./src/buyahead.js) | Buy-ahead orders: propose, confirm, follow, cancel. |
| [src/pairing.js](./src/pairing.js) | One-time pairing codes. |
| [public/dial.js](./public/dial.js) | Where a dot goes. |
| [public/topup/](./public/topup) | The phone page that shows Apple Pay. |

The public Solana endpoint is often busy. For a real device, set `SOLANA_RPC_URL` to your own.

Restarting the server unpairs every watch and drops any held payment after its current window. `npm test` runs offline with Coinbase and Solana replaced by recorders and Base replaced by a small in-memory stand-in; the signing tests use base/base's own vectors.

Apple Pay and Apple Watch are trademarks of Apple Inc. Coinbase is a trademark of Coinbase, Inc. This is an independent example and is not endorsed by either.

# watch-agent

A 3D agent on your wrist. Talk to it to take a payment, see your money move around the dial, and top up with Apple Pay.

| Say | What happens |
| --- | --- |
| "Charge 12 dollars for a haircut" | Shows a code. The customer scans it and pays with Coinbase. |
| "Sell two croissants" | The same, from your catalog at its price. |
| "Did they pay?" | Checks with Coinbase. |
| "Show my payments" | Your wallet's real USDC payments, read from Solana. |
| "Top up 20 dollars" | Shows a code. Scan it with your phone, pay with Apple Pay, and USDC arrives in your wallet. |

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

**What the watch can do with money:** ask for it, and add to its owner's own wallet. It cannot send any. "Send 50 dollars to Bob" is not a command, and the server has no key that could do it.

## What about Meta Pay?

We found no way for an outside app to accept Meta Pay (checked December 2026). What does work with Meta is the other direction: Meta's assistant, Muse, accepts remote MCP servers, so it can shop from this server at `/mcp`.

## How it works

| Path | What it is |
| --- | --- |
| [src/commands.js](./src/commands.js) | Turns a sentence into one action. A fixed grammar, so the same words always do the same thing. English only. |
| [src/assistant.js](./src/assistant.js) | Carries it out and answers in words. |
| [src/activity.js](./src/activity.js) | Reads USDC payments from Solana. |
| [src/topup.js](./src/topup.js) | Apple Pay through Coinbase's Onramp API. |
| [src/pairing.js](./src/pairing.js) | One-time pairing codes. |
| [public/dial.js](./public/dial.js) | Where a dot goes. |
| [public/topup/](./public/topup) | The phone page that shows Apple Pay. |

The public Solana endpoint is often busy. For a real device, set `SOLANA_RPC_URL` to your own.

Restarting the server unpairs every watch. `npm test` runs offline with Coinbase and Solana replaced by recorders.

Apple Pay and Apple Watch are trademarks of Apple Inc. Coinbase is a trademark of Coinbase, Inc. This is an independent example and is not endorsed by either.

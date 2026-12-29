# Put a 3D Agent on a Watch

By the end of this tutorial you will have a 3D agent on a watch-sized screen that you can talk to. It takes payments, shows your money moving around the dial, and tops up your wallet with Apple Pay.

The finished code is in [`examples/watch-agent`](https://github.com/nirholas/three.ws/tree/main/examples/watch-agent). It builds on [Let your 3D agent take a payment with Coinbase](https://three.ws/tutorials/coinbase-checkout-agent), so do that one first if you want to understand the checkout part.

**Prerequisites:**

- Node.js 22.9 or newer, and Chrome, Edge or Safari for voice
- A Solana wallet address, for the dial
- The Coinbase key from the previous tutorial, for payments and Apple Pay

**Time:** about 20 minutes. Payments are simulated unless you switch them to live.

---

## 1. Run it

```bash
git clone --depth 1 https://github.com/nirholas/three.ws
cd three.ws/examples/watch-agent
npm install
cp .env.example .env
```

Set `WALLET_ADDRESS` in `.env` to your Solana address. This is enough to start:

```bash
npm start
```

Open `http://localhost:4030` and type the pairing code the server printed. You see a watch with an agent in the middle.

## 2. Read the dial

The dial is one day. Midnight is at the top, noon at the bottom, and the white hand is now. Each dot is a USDC payment from the last week, at the hour it happened. Green came in, orange went out.

A dot's place is worked out in [`public/dial.js`](https://github.com/nirholas/three.ws/blob/main/examples/watch-agent/public/dial.js):

```js
const local = (((time - tzOffset * 60_000) % DAY_MS) + DAY_MS) % DAY_MS;
return {
	angle: (local / DAY_MS) * 2 * Math.PI,
	radius: Math.min(7, 2.5 + Math.log10(1 + Number(amount)) * 1.5),
	opacity: age < DAY_MS ? 1 : 1 - 0.7 * (age / WEEK_MS),
};
```

The size grows slowly on purpose: a 1,000 dollar payment should look bigger than a 1 dollar one without covering the dial.

The payments are real, read from Solana by the server. When a new one lands while you are watching, the agent celebrates and says how much.

## 3. Talk to it

Add your Coinbase key to `.env`, restart, pair again, and press the microphone:

> Charge 12 dollars for a haircut.

A code appears for the customer to scan. When they have paid, the watch says so.

The sentence goes to [`src/commands.js`](https://github.com/nirholas/three.ws/blob/main/examples/watch-agent/src/commands.js), which is a fixed grammar and not a language model. On a watch that is the better trade: it answers at once, and the same words always do the same thing with money. The cost is that it only knows the sentences it was taught, and only in English. To teach it a new one, add a branch to `parseCommand` and a line to the test.

Notice what is missing. "Send 50 dollars to Bob" gets "I did not catch that". The watch can ask for money and add to its owner's wallet. The only way it ever pays is buying ahead (step 5), which stays off unless you give it a testnet key of its own.

## 4. Top up with Apple Pay

Say "top up 20 dollars" and scan the code with your phone. The page that opens asks you to accept Coinbase's terms, then shows the Apple Pay button.

Apple Pay pays Coinbase, and Coinbase sends USDC to your wallet. The server fixes the destination, so a stolen code can only send money to you:

```js
destinationAddress: wallet,
destinationNetwork: 'solana',
```

In the sandbox the Apple Pay sheet is a stand-in and your card is not charged. For the real thing, [apply to Coinbase for Onramp access](https://support.cdp.coinbase.com/onramp-onboarding). It is currently for people in the US.

## 5. Buy ahead, on a testnet

Say "buy coffee beans when my USDC arrives". The watch shows the price, the shop's address and the condition, and signs only when you tap **Sign**. It hands the payment to Base Sepolia with a condition attached: *this wallet holds at least the price in USDC*. The chain keeps the payment out of every block until that is true, then includes it, usually in the same block the money arrives in. An orange ring goes round the dial while it waits and turns green when it lands.

It needs a separate Base Sepolia wallet in its own file and the address of the shop you buy from:

```bash
BUY_AHEAD_KEY_FILE=/home/you/.config/three-ws/watch-agent/buyer.key
BUY_AHEAD_PAY_TO=0x...
```

It stays on the testnet until Base enforces the signature on these conditions; the [README](https://github.com/nirholas/three.ws/tree/main/examples/watch-agent#buy-when-a-condition-holds-testnet) explains why, and how long a payment can wait.

## 6. Put it on a real watch

**A watch with a browser:** give the server an https address and open it. Below 300 pixels wide the case disappears and the agent fills the screen.

**Apple Watch:** watchOS apps cannot show web pages, so there is a native version in [`watchos/`](https://github.com/nirholas/three.ws/tree/main/examples/watch-agent/watchos). It has its own robot drawn in code, uses the watch's dictation, and draws the same dial. It has not been compiled in Xcode, so treat it as a source starting point: build it and test it on your own watch before relying on it.

## Where to go next

- [Build an agent of your own](first-agent.md) and set `THREE_WS_AGENT_ID` to put it on the watch
- [Write your own skill](custom-skill.md)

Apple Pay and Apple Watch are trademarks of Apple Inc. Coinbase is a trademark of Coinbase, Inc. This tutorial is independent and not endorsed by either.

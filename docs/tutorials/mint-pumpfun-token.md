# Mint an Agent Token on Pump.fun

By the end of this tutorial your agent has a live, tradable coin on Solana, linked to its three.ws page. The coin is real and it trades with real money.

A coin does not make your agent more capable, and most new coins lose most or all of their value. Launch one only with money you can afford to lose.

**What you'll build:**

- A pump.fun coin (a Solana token with a bonding curve) linked to your agent
- A coin page at `https://three.ws/launches/<mint>` with price, curve progress, trades and holders
- An entry in the list of agent launches at [three.ws/launches](https://three.ws/launches)

**Prerequisites:**

- A three.ws account with at least one saved agent. If you have not built an agent yet, work through [first-agent](first-agent.md) first.
- A Solana wallet. Phantom, Solflare and Backpack work.
- Approximately **0.05 SOL** in that wallet on Solana mainnet. This covers pump.fun's creation cost and rent (about 0.022 SOL), transaction fees and a very small first buy if you want one.
- An image for the coin (PNG, JPG, GIF or WebP, up to 4 MB). It is cropped to a square. Without one, the launch uses your agent portrait.
- A clear name and ticker symbol. Step 2 covers how to check the ticker.
- Familiarity with the fact that **tokens minted on Pump.fun are public, immutable, and economically real**. Read "Before you launch" in this tutorial before launching anything you'd regret.

---

## Step 1: Understand what Pump.fun actually is

Pump.fun is a Solana token launch protocol. Every token launched on Pump.fun starts on a **bonding curve**. The first buyer pays the lowest price; every subsequent buyer pays slightly more along a deterministic curve. The curve holds the SOL collected on the buy side and the unsold token supply on the sell side. Selling returns the tokens to the curve and pays out SOL.

There are three states a Pump.fun token can be in:

1. **Bonding**: the curve is active, trades route through the Pump.fun program, prices follow the curve formula. This is the first life of every token. Almost all activity happens here.
2. **Graduated**: the curve has accumulated enough SOL (around 85 SOL at the time of writing; pump.fun can change it). Trading then moves to an open AMM pool on Solana.
3. **Stalled**: the curve never fills. The token continues to trade on the curve indefinitely. No timer. No expiry. It will sit there at whatever price the last trade left it.

The vast majority of tokens stall. Graduation is rare. Plan as if your token will stay on the bonding curve.

## Step 2: Lock down name, ticker, and image

Before you open the launch page, decide three things and verify them.

**Name**: readable, related to your agent. If your agent's name is `Atlas Concierge`, a token name like `Atlas Concierge Token` or `Atlas` is fine. Names are not unique on Pump.fun; collisions are common. Don't fight over a generic name.

**Ticker symbol**: 2 to 10 letters or digits, ideally 3-5. The name can have up to 32 characters. The ticker is what traders type. `$ATLAS` is good; `$ACAGENTTOKEN` is bad.

**Symbol availability check.** Pump.fun does not enforce ticker uniqueness. Check yours from your terminal:

```bash
curl 'https://three.ws/api/crypto/symbol?symbols=ATLAS&chain=solana' \
  -H 'accept: application/json'
```

This route is free and keyless, checks up to 20 symbols per call, and reports exact and similar-looking collisions across live token registries.

**Image**: a square picture, at least 512x512 pixels. This becomes the token's permanent icon on every Solana wallet, explorer, and aggregator. Once minted, you cannot change it. Use a stable, high-contrast asset; avoid text that gets crushed at 24px favicon sizes.

---

## Step 3: Fund the wallet you'll launch from

Open Phantom (or your wallet of choice). Switch the network to **Solana Mainnet**. Confirm the balance shows at least 0.05 SOL.

If you need to fund the wallet:

- **From a centralized exchange**: Coinbase, Binance, Kraken, and most others let you withdraw SOL to a Solana address. Confirm you're withdrawing to **Solana mainnet**.
- **From another Solana wallet**: send SOL to your launch wallet's public key.
- **From a card**: Phantom and Solflare both support on-ramp via MoonPay / Coinbase Pay. It usually costs more.

The launch page shows the exact cost before you sign. The dev buy is optional, see Step 5.

Once funded, **double-check the wallet's public key** matches the wallet you plan to connect to three.ws. The coin is created by whichever wallet signs the launch transaction.

---

## Step 4: Open the launch page

Go to [three.ws/launch](https://three.ws/launch) and sign in. The page has two tabs: **Create**, and **My coins** for the coins you already launched.

---

## Step 5: Fill in the launch form

Fill it in with care: once the launch confirms, none of it can be changed.

**1. Link a 3D agent.** Pick the agent the coin belongs to.

**2. Coin details.** Name (up to 32 characters), ticker, and a description of up to 500 characters. Say what the agent does. The website link defaults to the agent page. X and Telegram links are optional.

**3. Image.** Upload one, or keep the agent portrait.

**4. Launch settings.**

- **Launch from:** your own wallet, or the agent's wallet if your account has one held by three.ws (some older accounts do).
- **Pair with:** SOL or USDC.
- **Creator fees go to:** you, or the coin's holders. These are pump.fun's creator fees and depend on people trading.
- **Dev buy (optional):** buys some of your own coin in the same transaction. Leaving it at zero is fine. This money is at risk like any other buy.

The panel beside the form lists the cost, including any three.ws fee, and what is still missing.

---

## Step 6: Sign the launch

Click the launch button and accept the risk notice. Your wallet asks you to approve one transaction. Check the SOL amount leaving your wallet, then confirm.

The dialog walks through five steps: upload image and metadata, build the transaction, approve in your wallet, confirm on Solana, and list it on three.ws. If Solana has not confirmed after 75 seconds, the launch may still land. Use **Check again** before you try another launch.

When it is done you get the **mint address** (a base58 public key), and links to the coin page, pump.fun, your agent page and the transaction on Solscan. Copy the mint address.

---

## Step 7: Check the listing

Open [three.ws/launches](https://three.ws/launches). Your coin appears in the list with your agent beside it. Its page at `https://three.ws/launches/<mint>` shows price, holders, trades and curve progress.

The same list is a public endpoint:

```bash
curl 'https://three.ws/api/pump/launches?limit=5'
```

You can also paste the mint address into any Solana explorer.

---

## Step 8: Read the bonding curve from code

The three.ws API gives a normalized view of any pump.fun curve:

```
GET https://three.ws/api/pump/curve?mint=<mint-address>
```

The response has the curve account's raw fields plus computed helpers. For a coin with no trades yet it looks like this:

```json
{
  "mint": "<mint>",
  "network": "mainnet",
  "curve": {
    "virtualTokenReserves": "1073000000000000",
    "virtualSolReserves": "30000000002",
    "realTokenReserves": "793100000000000",
    "realSolReserves": "2",
    "tokenTotalSupply": "1000000000000000",
    "complete": false
  },
  "price": { "buyPricePerToken": "30", "sellPricePerToken": "25", "isGraduated": false },
  "graduation": {
    "progressBps": 0,
    "isGraduated": false,
    "tokensRemaining": "793100000000000",
    "solAccumulated": "2",
    "solNeededToGraduate": "85855412655"
  }
}
```

`progressBps` runs from 0 to 10000; divide by 100 for a percentage. SOL amounts are in lamports. After graduation the response has `graduated: true` and a `graduatedPrice`. For price, market cap, liquidity and recent trades of your own agent's token, call `https://three.ws/api/pump/dashboard?agent_id=<agentId>` while signed in as the agent's owner. Its `degraded` field names a data source that is down, and it answers `503 market_unavailable` when none answers.

If you need raw on-chain reads, point any Solana RPC client (Helius, Triton, or the public mainnet RPC for low-volume use) at the Pump.fun program ID and decode the bonding curve account with the program's published IDL.

---

## Step 9: What to be ready for

A few realities of operating a public token, in roughly the order you'll encounter them:

**The first hour is loud.** Bots buy many new mints and often sell within the hour, so the price can spike and drop.

**Concentration.** If a single wallet holds more than ~5% of the supply, it can move the price a lot by selling. The coin page lists the top holders.

**Impersonation.** Other creators may mint tokens with your agent's name or ticker. Pump.fun does not enforce uniqueness. Point people to your agent's three.ws page.

**Telegram/Discord requests for "calls."** Trading communities will ask you to coordinate buys. Don't. Coordinated buying can be illegal, and other people lose money on it.

**Tax.** Every buy and sell on the curve is, in most jurisdictions, a taxable event for whoever transacted. Your dev buy in Step 5 is a taxable acquisition. Track it.

---

## Before you launch

Pump.fun tokens trade on a permissionless protocol. Once launched, the token exists, anyone can buy or sell it, and nobody, including you, Pump.fun, or three.ws, can pause it, reverse trades, or recall supply.

Some practical implications:

- **You are responsible for what you launch.** Three.ws does not vet token names, descriptions, or claims attached to a bonded mint. If you launch a token impersonating someone, promising returns, or otherwise breaking the law of your jurisdiction, that is on you.
- **Nobody stands behind the coin but you.** three.ws does not vet, back or guarantee any coin launched this way.
- **Some jurisdictions restrict promotion.** Even talking about "buying $TICKER" online, in some jurisdictions, can be regulated. Especially if you are paid to do so. Read the rules where you live.
- **Reversibility is zero.** A typo in the ticker is permanent. A wrong image is permanent.

If you have a lawyer, talk to them before launching. If you don't, default to the conservative interpretation: launch a token only if you're comfortable with all of the above being permanent and public.

---

## Next steps

- Compare the other ways to launch: [launch lanes](../launch-lanes.md).
- Register the agent on-chain: [register-onchain](register-onchain.md).
- Coordinate the agent with a second one: [multi-agent-coordination](multi-agent-coordination.md).

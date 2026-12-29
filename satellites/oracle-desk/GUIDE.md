# Oracle Desk

Oracle Desk is a trading bot you run on your own computer. It watches new pump.fun launches, reads the
scores the [three.ws Oracle](https://three.ws/oracle) publishes for them, and decides what to buy and
sell. It starts in paper mode: prices are real, but nothing is signed and no money moves.

## Run it

You need Node 22.20 or newer. From this folder:

```bash
npm install
npm start
```

Open http://127.0.0.1:4180. Paper mode begins with a 5 SOL balance and needs no account or API key.
Stop it with `Ctrl+C`. Progress is saved in `data/`; add `--reset` to begin again:

```bash
node bin/oracle-desk.js run --reset
npm run status      # print the results so far
```

## How it decides

1. **Radar** collects new launches and Oracle scores.
2. **Research** compares each score with four strategies, called seats. Each seat has its own limits,
   such as a minimum score or a maximum rug risk.
3. **Risk** can refuse any trade: it caps the size, the number of open positions, entries per hour and
   the loss per day.
4. **Execution** gets a price from the bonding curve or the PumpSwap pool, runs safety checks on the
   token, and later sells through stop-loss, take-profit and time limits.
5. **Audit** grades finished trades and tightens the limits of a seat that lost.
6. **Treasury** pauses buying after a large drop in the balance.

A head desk reviews the seats every hour. It gives the best one more budget and resets one that keeps
losing.

## Settings

- `desk.config.json` holds the strategies, risk limits and selling rules.
- [`.env.example`](.env.example) lists the environment variables.

## Trading with real money

Live mode signs real transactions with your own key, on your machine. Most new tokens lose all their
value, and a stop can fill far below its price. Read the `risk` limits in `desk.config.json` first and
only fund the wallet with money you can lose. To turn it on, set these in `.env`:

```bash
DESK_MODE=live
DESK_LIVE_ACK=I_UNDERSTAND_REAL_FUNDS
SOLANA_PRIVATE_KEY=<your key>        # or DESK_KEYPAIR=/path/to/id.json
SOLANA_RPC_URL=<a dedicated mainnet RPC>
```

This is software, not financial advice.

## Test it

```bash
npm test
```

Licensed under Apache-2.0. The bundled fonts use the SIL Open Font License, see
[`web/fonts/OFL.txt`](web/fonts/OFL.txt).

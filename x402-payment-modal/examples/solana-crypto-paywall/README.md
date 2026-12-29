# Solana crypto paywall

A small Express server that charges $0.01 USDC on Solana for live crypto prices. The page uses [`@three-ws/x402-payment-modal`](../../) to connect Phantom, sign the payment and show the receipt.

> This uses **Solana mainnet and real USDC**. Each unlock costs the buyer $0.01.

## Run it

You need Node 22.9 or later, a Solana address to be paid to, and Phantom with a little USDC to pay with.

```bash
npm install
cp .env.example .env
# open .env and set PAY_TO to your Solana address
npm start
```

Open <http://localhost:4021>, pick some coins and choose **Pay & get live prices**.

The buyer does not need SOL. The facilitator pays the network fee.

## How it works

1. The page calls `POST /api/paid/crypto`. Without a payment, the server answers `402` with the price and the payout address.
2. The modal builds the USDC transfer through `/api/x402-checkout`, and Phantom signs it.
3. The page repeats the call with the signed payment in the `X-PAYMENT` header.
4. The server asks the [PayAI](https://facilitator.payai.network) facilitator to verify the payment, fetches the prices from CoinGecko, then asks the facilitator to settle.
5. The prices are returned only after the payment settles. If CoinGecko is down, the server stops before settling and the buyer is not charged.

## Settings

Set these in `.env`.

| Setting | Default | What it is |
| --- | --- | --- |
| `PAY_TO` | none, required | The Solana address that receives the USDC |
| `SOLANA_RPC_URL` | public mainnet RPC | Used to build the transfer |
| `X402_FACILITATOR_URL` | `https://facilitator.payai.network` | Verifies and settles payments |
| `X402_FACILITATOR_TOKEN` | none | Sent as a bearer token, if your facilitator needs one |
| `X402_FEE_PAYER_SOLANA` | PayAI's public address | The account that pays the SOL fee |
| `HOST` | `127.0.0.1` | Address to listen on |
| `PORT` | `4021` | Port to listen on |

The price is set by `PRICE_USD` in `server.mjs`.

## Endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /api/config` | Payout address, price and coin list for the page. Read only |
| `POST /api/paid/crypto` with `{ "ids": ["bitcoin"] }` | The paid resource |
| `POST /api/x402-checkout` | Builds and encodes the Solana transfer for the modal |

## Before you use this for real

- The payout address comes only from `PAY_TO`. Do not add a way to change it from the web.
- Each payment buys one response. The server remembers used payments in memory, so use a shared store if you run more than one copy.
- Put it behind HTTPS and add rate limits.
- The modal loads Solana's web3 library from esm.sh in the buyer's browser. If your site has a content security policy, allow `https://esm.sh`.

## Files

- `server.mjs`: the server and the paid endpoint
- `facilitator.mjs`: the verify and settle calls
- `public/index.html`: the page

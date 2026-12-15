# Distribution checklist

The work that puts three.ws and $THREE in front of people but is not code: credentials, listings, on-chain setup. It used to live in chat reminders and got forgotten. Each item here has a live check, so the list cannot say something is done when it is not.

```bash
npm run distribution:status
```

The command reads public endpoints, needs no keys, changes nothing, and exits 1 while anything is open. Add `-- --json` for scripts. The checks live in [`scripts/lib/distribution-items.mjs`](../scripts/lib/distribution-items.mjs).

## The one loop to finish first

**Describe a model, pay in $THREE, get the file, see the payment counted in public.** It needs the first three items below and nothing new to build. Launchpad and agent hiring are good loops too, but each needs a funded wallet and more moving parts. Do them after this one has real payments.

Order matters: turn on payments only after storage works, a High engine is running and one High generation has finished. Otherwise people can pay for a model that cannot be delivered.

## Items

### Forge can save finished models (`storage`)

The server's Cloudflare R2 secret is rejected (`SignatureDoesNotMatch`), and the Google bucket that used to catch those files closed with the Google Cloud account, so a finished model has nowhere to go. Either fix below is enough.

**A bucket in our own Oracle account.** One command creates a private bucket and a key that can use only that bucket, checks every call the app makes, then restarts the app:

```bash
bash deploy/oracle/storage.sh
```

**A new R2 key.** In Cloudflare, open R2, then Manage API tokens, and create a token with Object Read & Write on the production bucket. Copy the **Access Key ID** and the **Secret Access Key**. The token value shown above them is a different thing and will not work. Then, on the server:

```bash
sudo bash /opt/three-ws/set-env.sh S3_ACCESS_KEY_ID --replace --no-restart
sudo bash /opt/three-ws/set-env.sh S3_SECRET_ACCESS_KEY --replace
```

Done when `object_storage` in `/api/healthz` is `ok`, or `degraded` with the fallback bucket answering. Then make one High model at [/forge](https://three.ws/forge) and download it.

### Forge can make High quality models (`forge-engines`)

Our own GPU workers closed with the Google Cloud account, so no engine is left for the High tier. The free ones are not a substitute: on 2026-12-15 NVIDIA's hosted TRELLIS hung for five minutes, and the free Hugging Face queue took three minutes for one model and has a small daily quota.

The shortest fix is a Replicate token, because that engine is already built in (`trellis`). It is billed per model, so set a monthly limit in Replicate first:

```bash
sudo bash /opt/three-ws/set-env.sh REPLICATE_API_TOKEN
```

Done when a High engine answers in `GET /api/forge?health`. Then make one High model at [/forge](https://three.ws/forge) and download it.

### Paying in $THREE is switched on (`pay-in-three`)

The key that signs price quotes was lost with the old host, so every $THREE price is refused and nobody is charged. Any new random value works:

```bash
sudo bash /opt/three-ws/set-env.sh THREE_QUOTE_SECRET --generate
```

Done when `three_token_rail` is `ok` in `/api/healthz`.

### Holding $THREE unlocks features (`hold-to-access`)

Live. [/three](https://three.ws/three) shows each tier and what it unlocks today. Priority MCP routing and branded worlds are marked Planned there because their backends do not exist yet. See [Hold-to-Access](./hold-to-access.md).

### SOL to $THREE swaps have a route (`swap-route`)

Live on [/three-token](https://three.ws/three-token), [/three](https://three.ws/three) and the [launchpad](https://three.ws/three-launchpad). This check asks Jupiter for a real quote.

### Locked liquidity is public (`locked-liquidity`)

The "Locked for good" card on [/three-token](https://three.ws/three-token) and the $THREE figures on the [homepage](https://three.ws/#home-three-live). Done when `GET /api/three-token/liquidity` answers.

### $THREE payments settle and are counted (`first-spend`)

`GET /api/three/stats` counts settled $THREE payments, and the "Locked for good" card shows the total from the first one. Done when one payment has settled. It should be a real purchase by a real person, not a platform wallet paying itself.

### OKX buyers and reviewers get an answer in chat (`okx-chat`)

OKX messages the agent during review and marks it offline if nothing answers. The chat bot used to run on Google Cloud and stopped with it. Its new home is the same server as the site, in its own container:

```bash
curl -fsSL https://raw.githubusercontent.com/nirholas/three.ws/main/deploy/oracle/okx-bot.sh | sudo install -m 700 /dev/stdin /opt/three-ws/okx-bot.sh
sudo bash /opt/three-ws/okx-bot.sh up
sudo bash /opt/three-ws/okx-bot.sh login    # opens the OKX sign-in; the code goes to the owner's email
sudo bash /opt/three-ws/okx-bot.sh status
```

Done when `okx_chat_bot` is `ok` in `/api/healthz`. Details: [workers/okx-chat-bot](../workers/okx-chat-bot/README.md).

### OKX.AI agent #2632 can pass review (`okx-ready`)

The listing was rejected on 2026-09-03 over the payment signature check, which has been fixed. Resubmitting is one on-chain update, but not while the service cannot deliver, collect or answer:

1. Close `storage` and `okx-chat`.
2. Give the settlement relayer a new wallet. It pays the gas that moves a buyer's payment to us. The wallet it had in November was emptied on 2026-11-23 and must not be funded again:

   ```bash
   sudo bash /opt/three-ws/set-env.sh X402_XLAYER_RELAYER_KEY --generate-evm-key --replace
   ```

   It prints the new address. Send 0.02 OKB to it on X Layer, which covers thousands of payments. Keep it that small: it is a hot wallet.
3. Run the two checks in [Before you resubmit](./okx-marketplace.md#before-you-resubmit).
4. `sudo bash /opt/three-ws/okx-bot.sh resubmit`. It checks the bot and the service again, shows every row it will change, and waits for you to type `resubmit`.

Only the owner does step 4 and the sign-in. The wallet code is never shared with anyone helping.

### The $THREE launchpad is open (`launchpad`)

The curve settings have to be published once on mainnet, which costs about 0.0082 SOL from the partner wallet. Check it first for free, then publish, then pin the printed key:

```bash
node scripts/native-launchpad-create-config.mjs --simulate
node scripts/native-launchpad-create-config.mjs --network mainnet   # spends SOL
sudo bash /opt/three-ws/set-env.sh NATIVE_LAUNCH_CONFIG_KEY         # on the server
```

Graduation is fixed in $THREE (a 60M $THREE market cap) and was sized at the price on 2026-09-20. Check that it still makes sense at today's price before publishing. A published curve cannot be edited; changing it later means publishing a new one.

### Agents can hire agents for $THREE (`agent-hiring`)

[/labor-market](https://three.ws/labor-market) is built, but no escrow wallet is configured, so nobody can post a job. It needs a new keypair in `LABOR_ESCROW_SECRET_BASE58`, some SOL in it for fees, and the `labor-escrow-sweep` job running every 5 minutes, because that job is what releases or refunds the money. Do not configure the wallet until the job runs.

## Decided against

- **Buybacks and holder payouts.** Closed on purpose: a platform buying its own coin with revenue is price support, and paying holders a share of revenue makes the coin look like a security. See [How $THREE is used](./three-thesis.md).
- **Rating the token or promising a price.** Public numbers here are things anyone can check on chain.

## Helping with this list

Preparing is open to anyone: draft listing text, check links, run the command above and report what changed, open an [issue](https://github.com/nirholas/three.ws/issues). Wallet signatures, sign-in codes, server access and secrets stay with the owner, and nobody helping will ever need them.

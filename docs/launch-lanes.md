# Launch lanes

A lane is one way to launch a coin from three.ws. Solana is the default lane. The EVM paired
lane (a coin on Robinhood Chain) signs from the agent's own wallet.

The wizard at [/launch](https://three.ws/launch) links to a comparison of every lane, and the paired wizard
([/launch/paired](https://three.ws/launch/paired)) shows it
too. All of it reads `GET /api/launches/lanes`, which reads the launchers themselves, so a fee changed on a
contract shows up without a deploy.

## Compared

The figures in the tables below are examples. The endpoint is authoritative and fees can change, so read it before you
launch. The endpoint also returns the terms of the three.ws launchpad lane, which is not in these tables.

### Lane comparison

| Lane | Chain | Signs with | Supply | Creator share | Graduation | Liquidity |
| --- | --- | --- | --- | --- | --- | --- |
| **pump.fun** (default) | Solana | Your wallet, or your agent's wallet | 1,000,000,000 | Creator fee set by pump.fun, claimable on three.ws | Trades on a bonding curve until it fills, then moves to an open AMM pool on Solana. | Held by pump.fun's program |
| **four.meme** | BNB Smart Chain (56) | Your agent's wallet, or your own wallet | 1,000,000,000 | n/a | Trades on a bonding curve until 24 BNB raised on the curve (80% of supply), then PancakeSwap. | Held by four.meme until graduation, then added to PancakeSwap |
| **flap.sh** | BNB Smart Chain, Base, Robinhood Chain | Your agent's wallet, or your own wallet | 1,000,000,000 | The buy and sell tax you pick, on every trade | Trades on a bonding curve until 80% of supply sold on the curve, then moves to a DEX pool. | Held by the flap.sh portal until graduation |
| **Paired coin** | Robinhood Chain (4663) | Your agent's wallet | 1,000,000,000 | 70%: Share of every swap fee, in every pool | There is no graduation. The coin trades on its bonding curves for good, up to five at once, and liquidity never migrates. | Held by the launchpad contract, which has no withdraw function. |

### pump.fun: every fee

| Fee | When | Paid by | Amount | Note |
| --- | --- | --- | --- | --- |
| three.ws launch fee | launch | creator | 1% | Charged on the opening buy only. A launch with no opening buy pays nothing. |
| pump.fun protocol fees | launch and trade | creator and traders | Set by pump.fun | Account rent, creation cost and trade fees are pump.fun's and shown in the wallet prompt. |
| Network fee | launch | creator | SOL, a fraction of a cent | Paid to Solana validators. |

### four.meme: every fee

| Fee | When | Paid by | Amount | Note |
| --- | --- | --- | --- | --- |
| four.meme launch fee | launch | creator | 0 BNB | Read live from four.meme's TokenManager2 contract. |
| four.meme trading fee | trade | traders | 1% | Also charged on the creator's opening buy. |
| three.ws launch fee | launch | creator | None | three.ws takes nothing from a four.meme launch. |
| Gas | launch | creator | Estimated in the quote | Paid to BNB Chain validators, in BNB. |

Contract: `0x5c952063c7fc8610FFDB798152D69F0B9550762b`

### flap.sh: every fee

| Fee | When | Paid by | Amount | Note |
| --- | --- | --- | --- | --- |
| Buy and sell tax to the creator | trade | traders | 1%, 2%, 3%, 5%, 10% | You pick it at launch (default 1%). It is paid to the signing wallet on every trade. |
| flap.sh protocol fees | trade | traders | Set by flap.sh | Charged by the flap.sh curve on each trade. |
| three.ws launch fee | launch | creator | None | three.ws takes nothing from a flap.sh launch. |
| Gas | launch | creator | Estimated in the quote | Paid to the chain in its native coin. |

### Paired coin: every fee

| Fee | When | Paid by | Amount | Note |
| --- | --- | --- | --- | --- |
| Launch fee | launch | creator | 0.0005 ETH | Flat, paid in ETH. |
| Swap fee | trade | traders | 1% | Charged in each pool's quote asset. |
| Gas | launch | creator | Estimated in the quote | Paid to the chain, in ETH. |

Contract: `0x6a546350f79DE0Fc83ADfCe99233183aA090fa15`

## Quote, then launch

**The second call spends real funds.** It signs and sends a transaction from the agent's wallet, and it cannot be
undone. Quote first.

```bash
# Every fee, the wallet balance and anything blocking. Signs nothing.
curl -X POST https://three.ws/api/agents/$AGENT_ID/paired/quote \
  -H "authorization: Bearer $THREEWS_API_KEY" -H "content-type: application/json" \
  -d '{"name":"Chip Stack","symbol":"CHIPS","markets":["WETH"]}'

# The same body to /launch signs and sends it.
curl -X POST https://three.ws/api/agents/$AGENT_ID/paired/launch \
  -H "authorization: Bearer $THREEWS_API_KEY" -H "idempotency-key: $(uuidgen)" \
  -H "content-type: application/json" \
  -d '{"name":"Chip Stack","symbol":"CHIPS","markets":["WETH"]}'
```

Every field is in [paired-coins.md](./paired-coins.md).
Launching needs a signed real-funds agreement on the account. The wizard shows a confirmation table with
sender, launcher, chain, amount and every fee, and signs only after an explicit yes. MCP clients get the same
steps as `paired_launch_quote`, `paired_launch`, `launch_lanes` and
`launch_status`, and the tool descriptions say that a launch spends funds.

## Idempotency and status

The paired lane persists a launch record before anything is signed.

- Send an `Idempotency-Key` header (8 to 128 printable ASCII characters). The key is scoped to your account.
- A retry with the same key and the same body returns the same launch: HTTP 200 with `idempotent-replay: true`
  once it finished, 202 while it is in flight. Nothing is signed twice.
- The same key with a different body (or agent) is refused with 422 `idempotency_key_reused`.
- A launch that failed is closed (HTTP 409 with the error). Retrying needs a new key, because the failure may
  have been a refusal you should change something about.
- Without a header the launch still gets a record you can follow, but retries are not deduplicated.
- If the connection drops after the transaction was sent, the record stays `submitted` and is settled from the
  transaction receipt the next time you read it.

`GET /api/launches/:id` (owner only) returns the record:

```json
{
  "data": {
    "id": "7f0c…",
    "lane": "paired",
    "chain": "robinhood",
    "status": "finalized",
    "finalized": true,
    "stages": [{ "stage": "accepted", "at": "…" }, { "stage": "policy_checked", "at": "…" }],
    "tx_hash": "0x…",
    "token": "0x…",
    "result": { "token": "0x…", "urls": {} },
    "error": null
  }
}
```

`status` moves `pending`, `submitted`, `confirmed`, `finalized`, or ends at `failed`. Poll until `finalized` is
true or the status is `failed`. A record with no transaction that nobody finished is failed after 10 minutes.

## Related

- [Paired coins](./paired-coins.md)
- [MCP server](https://three.ws/docs/mcp)

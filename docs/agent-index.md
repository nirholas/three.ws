# The agent index

three.ws keeps its own index of what happens to agents on-chain, Solana first,
EVM alongside it. This page explains what it records, how to read it, and how to
tell whether what you are reading is current.

Without an index, "show me this agent's history" means scanning a chain from a
browser: slow on Solana, impossible on twenty-two EVM chains at once, and
unreliable on rate-limited public RPC endpoints. So the platform crawls into
one table and serves the result to everyone. Check
[`indexLag`](#reading-it) before you rely on an answer.

## What it records

One row per on-chain event, one table for every chain. Each row carries the
**absolute on-chain timestamp** the event happened at (EVM block timestamp,
Solana `blockTime`), never the time the crawler saw it. An event whose on-chain
time cannot be read is rejected rather than stamped with the current time,
because a fabricated timestamp corrupts every timeline and every freshness
number computed from the table.

Strings that came off a chain are arbitrary bytes, so a NUL is stripped and a
lone surrogate is replaced with U+FFFD in every text field before the row is
written.

Seven event classes:

| Class | What it means | Where it comes from |
| --- | --- | --- |
| `registration` | An agent was minted or registered in a registry | ERC-8004 `Registered`; Metaplex `RegisterIdentityV1`, `UnregisterIdentityV1` |
| `metadata` | The agent URI or a metadata key changed | ERC-8004 `URIUpdated`, `MetadataSet`; `SetAgentUriV1`, Core `UpdateV1` |
| `transfer` | Ownership moved between accounts | ERC-8004 `Transfer`; Metaplex Core `TransferV1`, `BurnV1` |
| `token_launch` | An SPL or ERC-20 token was bound to the agent | Metaplex `SetAgentTokenV1` |
| `reputation` | Feedback, stake, or a review attestation | ERC-8004 `NewFeedback`, `FeedbackRevoked`, `ResponseAppended`; `threews.feedback.v1`, `threews.stake.v1`, `threews.review.v1` memos |
| `validation` | A validation request or response | `threews.validation.v1` memos |
| `delegation` | Execution rights delegated to another account | Metaplex `DelegateExecutionV1`, `RevokeExecutionV1` |

## Reading it

`GET /api/agents/onchain-history` is public, read-only, and cached for a minute.
Identify the agent one of three ways:

```bash
# Solana, by agent account
curl 'https://three.ws/api/agents/onchain-history?asset=<agent account>'

# EVM, by chain and agent id
curl 'https://three.ws/api/agents/onchain-history?chain=11155111&id=12115'

# Either, by the index's own key
curl 'https://three.ws/api/agents/onchain-history?ref=11155111:12115'
```

Optional `&class=token_launch` filters to one class, and `&limit=` takes 1 to
500 (default 100).

The shape of an answer (addresses and signatures are placeholders):

```json
{
  "ref": "<agent account>",
  "chain": "solana",
  "count": 1,
  "counts": { "token_launch": 1 },
  "indexLag": {
    "lastIndexedAt": "2026-08-13T23:41:02.000Z",
    "lagMinutes": 6,
    "crawled": true,
    "error": null
  },
  "events": [
    {
      "chain": "solana",
      "network": "mainnet",
      "eventClass": "token_launch",
      "eventName": "SetAgentTokenV1",
      "tx": "<signature>",
      "blockNumber": 438961707,
      "occurredAt": "2026-08-13T05:55:41.000Z",
      "indexedAt": "2026-08-13T23:41:02.000Z",
      "actor": "<wallet>",
      "payload": { "mint": "<mint>" },
      "explorerUrl": "https://solscan.io/tx/<signature>"
    }
  ]
}
```

Two fields deserve attention.

**`occurredAt` vs `indexedAt`.** The first is when the chain says it happened.
The second is when we saw it. Both are always present, so you never have to
guess which one you are sorting by.

**`indexLag`.** An empty `events` array means one of two very different things,
and this field is how you tell them apart. `crawled: false` means this agent has
never been looked at, so "no history" is not a claim about the agent.
`crawled: true` with a small `lagMinutes` means we looked recently and there
genuinely is nothing. `error` carries the crawler's last failure for that agent,
when it had one.

Every event also carries `explorerUrl`, so nothing here has to be taken on
trust: follow the link and check the transaction against the chain.

Human-readable version: the **On-chain history** panel on any agent's page under
`https://three.ws/discover/a/` renders the same data as a timeline.

## How current it is

Read `indexLag` on the answer itself. Overall freshness is published on
[/status](https://three.ws/status) and `https://three.ws/api/healthz` under the
`agent_index` subsystem.

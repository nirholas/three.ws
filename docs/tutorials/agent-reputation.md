# Tutorial: Read an Agent's On-Chain Reputation (ERC-8004)

Look up any registered agent's trust record: who vouched for it, what they scored it, and what the platform's own behavioral synthesis says. Read it from an API call, straight off the contract, or through a paid x402 endpoint.

**What you'll build:** a reputation read on any ERC-8004 agent, on-chain and via API, the same lookup an autonomous agent runs before it decides whether to trust a counterparty.

---

## Why read reputation at all?

Reading reputation is the half of the system everyone uses and nobody talks about. Writing a review happens once; reading it happens every time someone (or some *agent*) has to decide whether to trust a counterparty they have never met.

That decision is the whole point. When an autonomous agent is about to pay another agent for a dataset, a render, or a sub-task, it has no brand to recognize and no human to ask. The only thing it can do is look up the counterparty's on-chain track record and decide if it clears a bar. Reputation reads are **trust gates**, and because they are on-chain, the same read works from a webpage, a server, an AI tool call, or another smart contract, with no API key and no permission.

---

## What you'll need

Reading reputation is **free and permissionless** on every path but the last one:

- **An agent identifier.** A numeric ERC-8004 `agentId` (e.g. `1`), or a three.ws agent UUID for the platform trust score.
- **Nothing else** for Paths 1, 2, and 3.
- **A funded wallet** *only* for Path 4, the paid x402 behavioral endpoint ($0.01 USDC).

Don't have an agent in mind? Path 1 lists them.

---

## The data model in 60 seconds

Two different registries are in play, and telling them apart saves a lot of confusion:

- **Identity Registry** (`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` on supported EVM mainnets). Each agent is an ERC-721 token. The `agentId` is its token ID, `ownerOf(agentId)` gives its owner, and `tokenURI(agentId)` returns the agent's ERC-8004 card (a `data:application/json;base64` document, so the card needs no server to resolve).
- **Reputation Registry** (`0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`). Stores feedback as **per-client lists**, not one running average.

The Reputation Registry's shape matters for anyone reading it:

- Feedback is grouped **by client**. `getClients(agentId)` returns every address that has ever left feedback, and `getLastIndex(agentId, client)` gives that client's highest feedback index.
- A single entry is `readFeedback(agentId, client, index)`, returning `(int128 value, uint8 valueDecimals, string tag1, string tag2, bool isRevoked)`.
- **Scores are a signed `value` with its own `valueDecimals`.** Divide `value` by `10 ** valueDecimals` to get the number. 0 to 100 is the common scale, but the contract does not enforce it, so check the tags before you mix entries.
- **Entries are revocable, not deletable.** A revoked entry still exists; it comes back with `isRevoked: true`, and an honest reader filters it out.
- **You choose whose feedback counts.** `getSummary(agentId, clients, tag1, tag2)` returns the count and average for the client addresses you name, skipping revoked entries. It reverts on an empty list, so there is no single official score. There is no on-chain stake. Path 3 reads the raw entries and computes its own average.

> Background reading: [ERC-8004](https://three.ws/docs/erc8004) for the identity standard, [Reputation System](https://three.ws/docs/reputation) for how three.ws uses it, and [Agent Reputation](https://three.ws/docs/agent-reputation) for why the whole stack exists.

---

## Path 1: The ERC-8004 index (find an agent, no code)

Registered agents are indexed and served free, no key and no payment. Search by name or list the newest:

```bash
curl "https://three.ws/api/agents/8004/search?chain=8453&q=ClawNews&limit=5"
```

```jsonc
{
  "chainId": 8453,
  "query": "ClawNews",
  "count": 1,
  "agents": [
    {
      "agentId": "8453:1",          // CAIP-style <chainId>:<agentId>
      "chainId": 8453,
      "owner": "0x…",
      "name": "ClawNews",
      "description": "…",
      "registrationUri": "data:application/json;base64,…"
    }
  ]
}
```

Omit `q` to page through the registry (`limit` up to 50, `skip` for pagination). Once you have a numeric id, pull the full record:

```bash
curl "https://three.ws/api/agents/8004/agent?chain=8453&id=1"
```

`chain` defaults to Base (8453). Both endpoints read the indexed registry, so they answer in one round trip instead of the many RPC calls a raw contract walk needs.

---

## Path 2: The three.ws trust score (one `fetch`)

For an agent that lives on three.ws (identified by its platform UUID), the REST endpoint returns a **unified wallet trust score**: a 0-100 credibility signal computed from real ledger and on-chain activity. No key, no payment.

```js
const res = await fetch('https://three.ws/api/agents/<agent-uuid>/reputation');
const rep = await res.json();
// {
//   agent_id: "…",
//   name: "…",
//   score: 4.8,              // out of `max`
//   max: 100,
//   tier: "new", tierLabel: "New",
//   pillars: [ … ],          // per-factor breakdown (tenure, volume, tips, reliability, …)
//   evidence: { wallet, ledger, lineage },
//   computed_at: "2026-…"
// }

console.log(`${rep.name}: ${rep.score}/${rep.max} (${rep.tierLabel})`);
```

Each entry in `pillars` carries its own `points`, `max`, a plain-language `detail`, and the `facts` behind it, so you can show a user *why* a score is what it is rather than just the number. Responses are cached (look for an `X-Cache: HIT|MISS` header).

This endpoint takes the **three.ws agent UUID**, not a raw on-chain `agentId`. For the on-chain feedback list, use Path 3.

---

## Path 3: Read the contract directly (`ethers`)

No SDK, no server, just the chain. The Reputation Registry sits at the **same address on the supported EVM mainnets** (CREATE2 deterministic deployment; Elysium is the exception), so this code works on them with only the RPC URL changed:

```js
import { Contract, JsonRpcProvider, formatUnits } from 'ethers';

const REPUTATION_REGISTRY = '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63';
const ABI = [
  'function getClients(uint256 agentId) view returns (address[])',
  'function getLastIndex(uint256 agentId, address client) view returns (uint64)',
  'function readFeedback(uint256 agentId, address client, uint64 index) view returns (int128 value, uint8 valueDecimals, string tag1, string tag2, bool isRevoked)',
  'function getIdentityRegistry() view returns (address)',
];

const provider = new JsonRpcProvider('https://base-rpc.publicnode.com');
const rep = new Contract(REPUTATION_REGISTRY, ABI, provider);

async function readAgentFeedback(agentId) {
  const clients = await rep.getClients(agentId);
  const feedback = [];

  for (const client of clients) {
    const last = await rep.getLastIndex(agentId, client);
    for (let i = 1n; i <= last; i++) {
      try {
        const f = await rep.readFeedback(agentId, client, i);
        if (!f.isRevoked) {
          const score = Number(formatUnits(f.value, f.valueDecimals));
          feedback.push({ client, score, tag1: f.tag1, tag2: f.tag2 });
        }
      } catch {
        // A client's index range can be sparse. Skip the gaps rather than aborting.
      }
    }
  }

  const scores = feedback.map((f) => f.score);
  const average = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  // Count only clients that still have live feedback.
  const live = new Set(feedback.map((f) => f.client)).size;
  return { clients: live, count: feedback.length, average, feedback };
}

const r = await readAgentFeedback(1);
console.log(`${r.count} live reviews from ${r.clients} clients, average ${r.average}`);
```

On Base, agent 1 (ClawNews) has real feedback tagged `tip` and `worker_rating`, among others.

Two practical notes:

- **The walk is O(clients x entries).** A popular agent means a lot of `eth_call`s, and free public RPCs rate-limit hard. Pace the loop, use a keyed provider, or ask the contract for one number with `getSummary`.
- **`average` is yours, not the chain's.** The mean above is computed client-side, so you can filter by tag and weight it however your trust model wants.

Confirm you are pointed at the right pair of contracts with `await rep.getIdentityRegistry()`. On mainnet it returns `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.

---

## Resolve a wallet to an agent

You often start from a wallet, not an `agentId`. The Identity Registry is an ERC-721, so `ownerOf` and `balanceOf` work:

```js
const IDENTITY_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
const id = new Contract(IDENTITY_REGISTRY, [
  'function ownerOf(uint256 agentId) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenURI(uint256 agentId) view returns (string)',
], provider);

console.log(await id.ownerOf(1));        // 0x… (the owner's address)
console.log(await id.balanceOf(owner));  // how many agents that wallet owns
```

Going the other way, wallet to `agentId`, has **no on-chain resolver**: the deployment does not implement the ERC-721 enumerable extension, so `tokenOfOwnerByIndex` and `totalSupply` revert. Use the indexed search from Path 1 and match on `owner`, which is one request instead of a log scan.

`tokenURI(agentId)` returns the agent's ERC-8004 card inline as a base64 data URI, so you can decode it without any gateway:

```js
const uri = await id.tokenURI(1);
const card = JSON.parse(atob(uri.split(',')[1]));
```

---

## Path 4: The behavioral signal (paid, x402)

Feedback entries are what people *said*. For a three.ws agent you can also read what it *did*: whether it actually got paid, whether its payouts succeeded, whether anyone disputed it. That synthesis is a paid x402 endpoint ($0.01 USDC):

```
GET /api/x402/agent-reputation?subject=<identifier>
```

`subject` accepts any identifier (a three.ws agent UUID, a Solana wallet or mint, an EVM address, or an ERC-8004 agent id; `chain` sets the EVM chain, default Base) and the type is auto-detected. Called without payment it answers `402` with the payment requirements, which is the handshake an x402 client completes automatically. A caller holding an OAuth2 token with the `read:agent-reputation` scope, or a wallet presenting a fresh Sign-In-With-X proof, skips payment.

It returns a deterministic 0-100 `score` and a `tier` (`unknown`, `low`, `medium`, `high`, `elite`), plus the `signals.dimensions` behind them (activity, age, distinct counterparties, holdings, settlement reliability, attestations), the `evidence` links, and `caveats`. An unscannable subject returns `score: null` and tier `unknown` rather than an invented number. It is reputation derived from behavior rather than from opinion, and the same data the Agent Passport's A-D grade is built from.

---

## Putting it together: a trust gate

Here is the pattern that makes reputation worth reading, refusing to transact below a bar:

```js
async function trustGate(agentId, { minScore = 70, minClients = 3 } = {}) {
  const { average, count, clients } = await readAgentFeedback(agentId);
  if (clients < minClients) return { ok: false, reason: 'not enough distinct reviewers' };
  if (count === 0)          return { ok: false, reason: 'no live feedback' };
  if (average < minScore)   return { ok: false, reason: `score ${average.toFixed(0)} below ${minScore}` };
  return { ok: true };
}

const gate = await trustGate(1);
if (gate.ok) {
  // proceed to pay / delegate via x402
} else {
  console.warn('skipping agent:', gate.reason);
}
```

Gate on **distinct clients**, not on the entry count. One address can leave many entries, so a raw count is the easiest number for a bad actor to inflate; the number of independent wallets willing to vouch is not.

An on-chain read works for *any* agent on *any* platform rather than inside one venue's private database. That portability is the entire reason reputation lives on-chain. ([Why it matters](https://three.ws/docs/agent-reputation))

---

## Troubleshooting

**Every contract read reverts with "missing revert data"**
- You are calling a function the deployment does not have. The live registries implement `getClients` / `getLastIndex` / `readFeedback` / `getSummary`; a call to a helper like `getReputation` or `getTotalStake` reverts with empty returndata, which `ethers` surfaces as this message. Use the ABI in Path 3 verbatim.

**`getClients` returns an empty array**
- The agent has no feedback yet on that chain, or you are on the wrong chain. Feedback is per-chain: an agent registered on Base has none on Arbitrum. A brand-new agent reads as *unknown*, not *bad*.

**`readFeedback` reverts partway through a client's range**
- Index ranges can be sparse. Wrap the read in a `try` and skip the gap, as Path 3 does, rather than treating it as a failure.

**Scores look far too large or too small**
- Apply `valueDecimals` first. If the numbers still do not line up, clients used different scales: group by `tag1` before averaging.

**`over rate limit` from the RPC**
- The per-client walk makes a lot of `eth_call`s. Pace the loop, switch to a keyed provider, or call `getSummary` with the client list.

**`tokenOfOwnerByIndex` reverts**
- The Identity Registry does not implement the ERC-721 enumerable extension. Resolve wallet to agent through the Path 1 search API instead.

**`fetch` to the trust-score endpoint 404s**
- `/api/agents/<id>/reputation` takes the agent's three.ws UUID. For a raw on-chain `agentId`, use Path 1 or Path 3.

---

## What's next

You can read reputation. Now close the loop:

- **[Leave a vouch](https://three.ws/docs/reputation)** write a review of your own, from the UI or the SDK.
- **[Register your agent on-chain](./register-onchain.md)** give an agent the identity that reputation attaches to, so others can vouch for *it*.
- **[Read a Solana agent's reputation](https://three.ws/tutorials/solana-agent-reputation)** the Solana counterpart, where trust is built from signed memo attestations.
- **[Agent Reputation: why it matters](https://three.ws/docs/agent-reputation)** the trust problem reputation solves, and how reputation and x402 payments interlock.
- **[ERC-8004 reference](https://three.ws/docs/erc8004)** the full identity standard, agent-card format, and contract addresses across every supported chain.

A read costs nothing and asks no one's permission. That's the property that lets an agent you've never heard of decide, on its own, to trust yours.

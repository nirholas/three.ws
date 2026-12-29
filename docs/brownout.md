# Brownout

Every three.ws API response that touches an instrumented upstream says where its
data came from and how fresh it is. The fallbacks in the registry have been
executed for real, with the provider they protect against genuinely refusing.

The live registry and its proof receipts are at [/brownout](https://three.ws/brownout).
The client library is [`@three-ws/brownout`](https://www.npmjs.com/package/@three-ws/brownout).

## Why this exists

A fallback is code that only runs when something is broken, which makes it the
least-tested code in any codebase. Two failures follow from that:

- **A degraded answer that passes for a fresh one.** An hour-old price can look
  exactly like a live one, because a degraded response and a live one are the
  same bytes.
- **A fallback nobody has ever run.** Unit tests stub `fetch` and prove the stub
  was called. They cannot prove that a page renders when a provider 429s,
  because the stub replaces the very layer whose behaviour is in question.

Brownout is the answer to both: make the degradation visible, and make the
failure reproducible on demand.

## Reading a response

Two headers, single-line ASCII, stable:

```http
x-brownout: v=1;tier=stale;sources=3;ok=1;failed=2;ms=512;degraded=1
x-brownout-trace: birdeye;o=429;t=412, tokens-xyz;o=timeout;t=8000, dex;o=ok;t=88
```

`x-brownout` is present on any response that touched an instrumented upstream.
`x-brownout-trace` appears only when something degraded, so a healthy response
pays one short header and no per-source cost. Both are exposed via
`Access-Control-Expose-Headers`, so a browser can read them.

### Freshness is a lattice

| tier | meaning |
| --- | --- |
| `live` | came off the wire during this request |
| `cache` | a cache hit inside its intended lifetime |
| `stale` | older than that, because an upstream could not answer |
| `fallback` | a different provider, or a different method, answered |

A response reports the **worst** tier that contributed to it. A page assembled
from one live read and one half-hour-old reading is not live, and reporting the
best tier would be worse than reporting nothing: a confident lie.

`degraded=1` means the answer is worse than the endpoint intends to give:
something failed over, or the answer is stale. **An ordinary cache hit is not
degraded.** That distinction is load-bearing: almost every response on a healthy
service is a cache hit, so counting those would flag the whole platform and train
every reader to ignore the field.

## Declared contracts, and proving them

A contract declares what must still happen when a given upstream fails: the
endpoint, the fault and the expected answer. The [/brownout](https://three.ws/brownout)
page and `GET /api/brownout` list each one with the date it was last proven.

```json
{
  "id": "token-page-survives-dexscreener",
  "endpoint": "/api/ca2x402/resolve",
  "query": { "mint": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump" },
  "break": { "dexscreener:tokens": "http:429" },
  "expect": {
    "status": [200, 404, 503],
    "exercised": ["dexscreener:tokens"]
  }
}
```

### `not_exercised` is not a pass

The verdict that matters most is neither pass nor fail. A fault can be accepted
and still never reach the code, because a warm cache answered before any
upstream call happened. A prover that called that a pass would be certifying a
fallback nothing ran, turning an unknown into a false assurance.

So every contract declares which sources must appear as **failed** in the
response trace, and a run that cannot show them reports `not_exercised`.

## Client library

```bash
npm install @three-ws/brownout
```

```js
import { withChaos, assertDegraded } from '@three-ws/brownout';

const brokenFetch = withChaos({ 'dexscreener:tokens': 'http:429' }, { token });
const res = await brokenFetch('https://three.ws/api/ca2x402/resolve?mint=...');

assertDegraded(res, {
  status: 200,
  tier: ['stale', 'fallback'],
  exercised: ['dexscreener:tokens'],
});
```

`assertDegraded` refuses to pass when the upstream under test never actually
failed, for the same reason the prover does.

## Related

- [/brownout](https://three.ws/brownout), the live registry and its receipts
- [`packages/brownout/`](../packages/brownout/README.md), the client library's full reference

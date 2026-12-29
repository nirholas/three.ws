# Fact Check: sourced verdicts with cryptographic attestations

Fact Check submits a claim and returns a verdict, `supported`, `contradicted`, `mixed`, or `insufficient`, backed by live web search and LLM stance analysis, cited sources, a confidence score, and a SHA-256 attestation over the result you can recompute. It ships with a published, checkable accuracy benchmark instead of an asserted quality number, and a live free-check box on the page. The first 3 checks a day per IP run the exact same real chain for free; after that it is $0.10 USDC per check via x402 on Solana or Base. No account, no API key.

Page: [/fact-check](https://three.ws/fact-check)

API: `POST /api/x402/fact-check` (the check), `GET /api/fact-check-benchmark` (the published accuracy benchmark).

## Why it exists

An agent that makes claims needs a way to check claims, and a fact-checker only earns trust if you can audit both its answers and its overall accuracy. Most tools give you neither: no sources, no confidence, no track record. Fact Check is built to be auditable end to end. Every verdict carries the sources it was built from, the stance it read from each, a confidence score, and a content hash you can reproduce. And the whole service publishes a fixed benchmark, 40 curated claims scored against the real chain, so the accuracy number on the page is a measurement, not a marketing claim. It is a paid x402 service that any agent can discover and pay, with a free daily lane so a human can try it with zero setup.

## How it works

The page shows three cards: the accuracy benchmark, a "try one free check" box, and pricing. The check itself is `POST /api/x402/fact-check`, a free-daily-lane endpoint that meters overage onto x402.

The request routing:

- A `POST` with a valid `claim` and free quota remaining runs the real chain and returns `200` with `lane: "free"` and `free_remaining_today`.
- Once the free quota is exhausted, or if a payment header is present, the request falls through to the x402 rail: a `402` challenge for $0.10 USDC (100,000 atomics), payable on Solana (listed first) or Base, and a paid run returns `lane: "paid"`.
- Malformed JSON or a present-but-invalid claim returns a hard `400`; a body with no `claim` at all falls through to a valid 402 so discovery probes get a proper challenge.

The fact-check pipeline:

1. Generate exactly 3 search queries with an LLM.
2. Search across several web search sources, with Wikipedia full-text and DuckDuckGo Instant Answer as always-available fallbacks, and take the top 5 unique results.

   The Wikipedia source returns the paragraphs of each ranked article that discuss the claim, not the article's opening summary. A lead section says what a page is about, so it carries the fact only when the claim is about the page's subject; a claim about an attribute is covered further down. So each article is read in full and its paragraphs are ranked by TF-IDF over the claim's own vocabulary. Citation and See-also sections are skipped, since their entries match query terms while asserting nothing. Widening the intros into full articles is best-effort and bounded by the caller's own search deadline: when there is no time for it, each source keeps the intro the ranked search already returned.
3. Run LLM stance extraction on each of the 5: an excerpt plus a stance of `supports`, `contradicts`, `partial`, or `neutral`. `partial` is a source that engages the claim and finds it true in one respect while wrong, overstated, or only conditionally true in another (right about the fact, wrong about its scale, cause, exclusivity or universality). It is deliberately narrow: hedged prose, thin coverage, or an extractor that is merely unsure is `neutral`, not `partial`.
4. Weight each source by an authority score, adjusted by strictness (`high` halves low-authority weights, `low` floors them, `medium` is the default).
5. Compute the verdict over the stance-bearing evidence only, so tangential results cannot drown a clear answer. Fewer than 2 sources, zero weight, or no source that took a stance at all is `insufficient`, and so is a lone stance-bearing source lost in otherwise-silent evidence (under 30 percent coverage): evidence that never engages the claim is absence of evidence, not disagreement. Otherwise direction is judged over stance-bearing weight alone, 70 percent or more one way is `supported` or `contradicted`, and anything else is `mixed`. `partial` weight is stance-bearing but takes neither side, so it dilutes dominance: a claim every source calls half-true reaches `mixed` on its own, without needing the sources to disagree with each other. Confidence blends dominance with coverage, so a unanimous verdict read off thin engagement scores lower than one read off broad engagement; for `mixed` the dominance term is how strongly the evidence establishes mixedness (partial weight, plus opposed stances counted as the joint evidence of a split that they are), not how lopsided the split was.
6. Build a cost breakdown and the attestation.

Results are cached for 7 days keyed by a hash of the claim, strictness, and any image URL, so an identical claim (on either lane) never re-runs the live chain.

**The attestation** is a tamper-evident content digest: `sha256:` followed by the SHA-256 of a JSON object of `{ verdict, confidence, claim, source URLs }`. It is returned as a string field you can recompute to confirm the verdict was not altered. Note that this is a content hash, not an on-chain record; it is distinct from the platform's [SAS credentialed attestations](https://three.ws/docs/sas-attestations) and [3D provenance anchoring](./provenance.md), which do write to Solana.

**The benchmark** (`GET /api/fact-check-benchmark`) scores a 40-claim fixture (10 per verdict class, deliberately time-stable and non-partisan) against the real chain. The API never fabricates a score: with no run available, `ran` is false and `report` is null, and the page renders a designed "not yet run" empty state.

## Walkthrough

1. Open [/fact-check](https://three.ws/fact-check). The Accuracy benchmark card loads the current published score, per-class breakdown, and last-run time.
2. In the "Try one free check" box, type a claim (5 to 1000 characters) and click Run free check.
3. Read the verdict pill with its confidence, the cited sources with their stances, and the SHA-256 attestation string.
4. After your 3 free checks for the day, the box tells you the paid x402 lane ($0.10 USDC) picks up from there, and to come back tomorrow for more free checks.

## Examples

Free lane (no payment, subject to the 3-per-day-per-IP quota):

```bash
curl -X POST 'https://three.ws/api/x402/fact-check' \
  -H 'content-type: application/json' \
  -d '{"claim":"Solana uses a proof-of-history mechanism to order transactions."}'
```

A free-lane response looks like:

```json
{
  "verdict": "supported",
  "confidence": 0.86,
  "claim": "Solana uses a proof-of-history mechanism to order transactions.",
  "strictness": "medium",
  "sources": [
    { "url": "https://...", "title": "...", "excerpt": "...", "stance": "supports", "weight": 0.9 }
  ],
  "costBreakdown": { "searchCalls": 3, "llmTokens": 1400, "totalUsdc": "0.100350" },
  "attestation": "sha256:...",
  "lane": "free",
  "free_remaining_today": 2
}
```

Read the published benchmark:

```bash
curl 'https://three.ws/api/fact-check-benchmark'
```

Once the free quota is spent, the same POST returns `402` with an x402 challenge; pay it with any x402 client (for example `@three-ws/x402-fetch`) and retry. See [x402](https://three.ws/docs/x402).

## States and limits

- **Free quota.** 3 checks per day per IP, running the identical real chain (`lane: "free"`). The limiter is critical: a cache or limiter outage fails closed to the paid rail rather than opening unlimited free checks.
- **Paid lane.** $0.10 USDC (100,000 atomics) per check, on Solana or Base (Solana first in the 402), discoverable in the x402 bazaar. Quota exhaustion or a payment header routes here.
- **Input validation.** Claim 5 to 1000 characters (else `400`), strictness one of `high`, `medium`, `low` (default `medium`), and an optional image URL that must be http(s) and under 2048 characters.
- **Errors.** No search results returns `422 no_results`; a search failure `502 search_failed`; a provider failure `502 provider_error`; malformed JSON `400`; a body over 32 KB `413`.
- **Benchmark.** The score shown is the last measured run. One run got 16 of 40 claims right and none of the 10 `mixed` ones, so check the current score and read the sources before you rely on a verdict.
- **Idempotency.** A 7-day cache is shared across both lanes, so repeated identical claims are cheap and consistent.

## Related

- [x402: paid agent skills](https://three.ws/docs/x402): the payment rail the $0.10 lane rides
- [API reference: Fact Check API](./api-reference.md): the endpoint's full request and response reference
- [SAS credentialed attestations](https://three.ws/docs/sas-attestations) and [3D provenance](./provenance.md): the platform's on-chain attestation primitives (distinct from this content-hash attestation)
- Pages: [/fact-check](https://three.ws/fact-check) · [/x402](https://three.ws/x402)

# AEO actions

Ranked by how much each one moves what buyers are told, highest first. Each
links to the finding it answers (`findings.md`). Fix wrong facts before
chasing new visibility: a wrong fact is quoted to every buyer who asks.

## Done

1. **Pricing and home pages state the real facts** (finding 1). Free plan:
   unlimited agents, 10 custom avatars, 110+ animation clips; Pro: 500 custom
   avatars; a 2.5% platform fee on paid skills and marketplace sales in the
   cards, table, FAQ and FAQPage JSON-LD. The home page fee claims ("0% during
   beta", "keep 100%") now say 2.5%. The fee cells refresh from
   `/api/pricing` on load, so a change to `PLATFORM_FEE_BPS` shows without a
   copy edit. `scripts/build-animations.mjs` now patches the clip count on
   both pages from the manifest, and `tests/pricing-facts.test.js` fails if
   any of these facts drifts from the code that enforces it. Live after the
   next deploy.
2. **Tool set recorded on every answer**, so a report can no longer claim a
   clean tool set it did not use (finding 3).

## Owner decisions

3. **Platform fee policy** (finding 1). The copy now matches the fee the code
   charges (2.5%). If the intent is a 0% beta, set `PLATFORM_FEE_BPS=0` on
   the Cloud Run service instead; the pricing fee cells follow it
   automatically, and the static copy plus the test then move to 0%.
4. **Collect or stop recording the fee on direct x402 and agent API sales**
   (finding 1). Those two paths write a 2.5% fee into the ledger but pay the
   owner in full. Either add the on-chain fee leg that marketplace purchases
   already have, or record those sales with no fee.
5. **State who owns Forge and avatar output** (finding 7). Add a clause to
   `/legal/tos` section 6 on ownership and commercial use of generated
   models, then one plain sentence on `/forge` and `/pricing`. Comparison
   answers mark it against us as "not stated" today. This is a legal call
   (upstream model licences differ), so it needs the owner's wording.

## Next, on our own pages

6. **A machine-readable pricing page.** Publish `/pricing.md` (and list it in
   `llms.txt`) with the plan limits, the fee and per-generation prices in
   plain text, generated from the same sources the test reads. B04 r2: the
   pricing page "gives no per-generation prices and no monthly generation
   limits." (findings 1, 7)
7. **Answer the listicle searches directly** (finding 4). One honest
   comparison page per top job, built from real runs with prompts, timings,
   outputs and prices side by side: "free text-to-3D generators that export
   GLB" (Q01, Q02), "rigged avatar from a selfie or a prompt" (Q05) and "MCP
   servers that generate 3D" (Q11). These are the pages the AI retrieved for
   competitors; we have none.
8. **Say what Forge runs on and what it exports** (finding 7). Name the model
   behind each Forge lane and list the export formats on `/forge` and
   `/docs/forge`. If formats beyond GLB are available through the GLB tools,
   say so on the Forge page.
9. **State the account rule once, clearly** (finding 7). Whether a draft
   needs an account, in one sentence on `/forge`, so the third-party claim has
   something to lose against.

## Next, off our own pages

10. **Get onto the pages the AI already reads** (findings 4, 5, 6, 8). The
    list is in `outreach.md`, ranked. The Q11 MCP roundups and the x402
    directories are the quickest, because three.ws fits their format today.
11. **Independent reviews** (finding 5). Q09 recommends three.ws but hedges
    "almost everything I found about it was written by three.ws". Reviews on
    sites not owned by three.ws (dev.to, Hugging Face community posts by
    users, YouTube walkthroughs) are what remove the hedge.
12. **Reclaim `github.com/three-ws/three.ws`** (finding 5). The search index
    still returns it and it 404s. A public repo at that path whose README
    points to `github.com/nirholas/three.ws` turns a dead result into a link
    to the canonical repo. Creating it is an external action that needs the
    owner's yes.

## Measure

13. **Weekly run against this baseline.** `npm run aeo:collect` then
    `npm run aeo:analyze -- --date <today> --baseline 2026-12-05`. Read the
    branded section first. Run `manual.md` monthly on ChatGPT, Gemini,
    Perplexity and Copilot.

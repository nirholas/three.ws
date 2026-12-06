# AEO findings, 2026-12-05

Source: `runs/2026-12-05/` (strict pass: Claude Code with web search, clean
session, WebSearch and WebFetch only; 40 discovery answers over 20 frozen
questions plus 8 branded answers; full report in `runs/2026-12-05/report.md`).
The first pass in `runs/2026-12-05-default-tools/` is used only where it
changes a conclusion. Every quote below is copied from a saved answer file.

## 1. The pricing page fed wrong facts to every pricing answer

All four answers to B02 and B04 retrieved `three.ws/pricing` and repeated what
it said:

- "1 agent, 1 custom avatar, unlimited embeds, 200 animation clips" (B02 r1).
- "The homepage says 0% during the open beta. The pricing page says 0% on
  Free, 2.9% on Pro, and a custom rate on Enterprise. These two pages don't
  fully agree." (B02 r1)
- "The homepage says 110+ animation clips and the pricing page says 200."
  (B02 r2)

What the code enforces:

- **Agents**: no per-user agent limit exists anywhere in `api/`.
- **Custom avatars**: the `plan_quotas` seed in `api/_lib/schema.sql` sets
  free 10, pro 500 (enforced in `api/_lib/avatars.js`).
- **Animation clips**: `public/animations/manifest.json` has 113 clips.
- **Platform fee**: `api/_lib/fee.js` defaults to 250 bps, and production
  returns `{"fee_bps":250,"fee_percent":"2.5"}` from `/api/billing/fee-info`.
  Neither 0% nor 2.9% was true.

Status: fixed in `pages/pricing.html` and `pages/home.html`, pinned by
`tests/pricing-facts.test.js`; live after the next deploy. Details in
`actions.md` (done).

Related, not fixed (owner decision): the direct per-call x402 skill path
(`api/agents/x402/[action].js`) and agent API sales
(`agent-api-service.js`) pay the owner's wallet in full but write a 2.5% fee
into the ledger with `settled_to_wallet=true`. Marketplace skill purchases do
collect the fee on-chain. The ledger and the money disagree on those two paths.

## 2. three.ws is almost invisible in discovery answers

- Category questions: 1 of 24 answers retrieved a three.ws URL, 1 cited one,
  3 mentioned three.ws, 2 recommended it. All of it came from one question,
  Q09.
- Problem questions: 0 of 16 on every outcome.

three.ws ships something for nearly every question in the set: Forge for
Q01-Q03, avatars for Q05-Q06, the `<agent-3d>` embed for Q07-Q10 and Q20, the
studio MCP server for Q11, x402 skills and the bazaar listing for Q13-Q15,
the GLB tools for Q16-Q17, the CC0 asset catalog for Q18 and the launchpad
for Q19. None of them came up.

## 3. Half the discovery answers never searched

21 of 40 discovery answers came from training data with no search: Q02, Q04,
Q07, Q08 and Q10 (all three runs each), Q06, Q11 r1, Q16, Q17, Q18 and Q20.
That includes every answer to the "put a character on my website" job, which
is the core product. Page copy cannot reach these answers. Only third-party
coverage that ends up in training data, and questions that push the model to
search, can.

The first pass (default tool set) searched even less: Q09 never searched and
three.ws scored 0 on every outcome. Which tools the model is offered changes
the result, so the tool set is now recorded on every answer.

## 4. When the AI did search, vendor listicles won

Q01, Q03, Q05, Q11, Q12, Q13, Q14, Q15 and Q19 searched and never retrieved a
three.ws URL. The most-cited pages are "best X" lists published by competing
vendors, ranking their own product among others:

- tripo3d.ai/blog/best-ai-3d-avatar-generators (3 answers)
- codingem.com/best-3d-ai-avatar-generators (3)
- krea.ai/blog/best-ai-3d-model-generators-2026 (2)
- 3daistudio.com best text-to-3D guides (8 answers across its pages)
- hyper3d.ai/blog/free-ai-3d-model-generator (2)
- avatarsdk.com/ai-avatar-generator (2)

Most recommended overall: Meshy 10, Tripo 9, three.js 9, TalkingHead 8, D-ID
6, Rive 6, HeyGen 5. three.ws has no page that answers "best free text-to-3D
generator with GLB export" or "best rigged avatar generator" directly, so it
has nothing for these searches to retrieve.

## 5. Q09 is the one win, and it rests on directories

Q09 ("best platform to create an AI agent with a 3D avatar and its own
crypto wallet") named three.ws in 3 of 3 runs and recommended it in 2:

- r3: "three.ws is the closest literal match to what you asked for: a rigged
  3D avatar, a Solana wallet and a voice in one package ... But almost
  everything I found about it was written by three.ws, so I couldn't check
  its claims independently."
- r1: "The one all-in-one option I found ... All I found were third-party
  listings, not independent reviews. Treat it as experimental."

Its result links were directories and listings (claudemarketplaces.com,
crossaitools.com, skillsmp.com, devpost.com, pkgstats.com), the Hugging Face
blog post, the IBM community blog and our own blog post
`/blog/3d-ai-crypto-convergence`. Independent reviews would remove the
"experimental" hedge.

r1 also says "Its own README says the selfie-to-avatar feature isn't
finished". That matches `ROADMAP.md` (likeness fidelity is the open track), so
it is accurate, not a fix. r3 quotes "avatar generation at about $0.45 each"
from the Hugging Face post; that number was not verified in this audit.

The search index also returned `https://github.com/three-ws/three.ws`, which
is a 404 today. The canonical repo `github.com/nirholas/three.ws` returns 200,
and the IBM post links the canonical repo. No page in this repo links the dead
URL.

## 6. Q11: the MCP server that generates 3D is not in the MCP roundups

"Is there an MCP server that lets Claude generate 3D models?" got Blender MCP
in all three runs, plus Meshy MCP, Tripo MCP, OpenSCAD and CadQuery servers.
three.ws runs a hosted MCP server that generates models and avatars, and it
is registered in the MCP registry (crossaitools and claudemarketplaces mirror
the listing). The answers cited mcpservers.org, a Snyk roundup ("6 MCP
servers for using AI to generate 3D models"), lobehub.com and PyPI. three.ws
is on none of those pages.

## 7. Branded answers flag gaps a buyer will care about

- **Licensing of generated models.** B03 r2: "Licensing: Not stated for
  generated models. You'd need to read its ToS." It is not stated there
  either: section 6 of `/legal/tos` disclaims originality and accuracy of
  generated output but never says who owns it or whether commercial use is
  allowed. Uploads are covered ("You retain ownership of 3D models and other
  content you upload").
- **Export formats.** B03 r2: "Generated models download as **GLB only**".
- **Underlying model.** B03 r2: "I couldn't find which underlying model
  three.ws uses, so I can't predict how its output compares."
- **No independent reviews.** B03 r1: "I couldn't find any independent
  reviews or comparisons of its output quality."
- **Account requirement.** B04 r2: "One third-party listing claims drafts
  don't need an account, but the official site says you need a free account."
- **Generation pricing.** B04 r2: the pricing page "gives no per-generation
  prices and no monthly generation limits."
- **Repo mirror.** B01 r2 cites `identichosting.duckdns.org/nirholas/three.ws`
  as a repo mirror. The host fails the TLS handshake today; it is not ours.

B01 answers otherwise describe the product correctly (open source, Apache 2.0,
embeddable avatars, Forge, MCP servers, x402, $THREE as the only official
token).

## 8. x402 on Solana: the answers point at SDKs and docs, not services

Q13 and Q14 recommended the x402 SDK packages, facilitators (PayAI, Corbits,
Faremeter) and solana.com's paywall and x402 docs (`solana.com` pages were
cited 3 times). Q15 ("where can I find pay-per-call APIs my agent can pay
for") named one directory. three.ws runs paid x402 skills and an x402 bazaar
listing, and was not retrieved for any of them.

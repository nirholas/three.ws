# Partner ecosystem

`three.ws/partners` is the public map of the cloud, AI, hardware, infrastructure, and media programmes three.ws takes part in. This doc is the developer-facing companion to that page: for each surface it says what the integration actually **is**, at the status the page and the per-partner docs claim, and links the doc that goes deeper.

Page source: [`pages/partners.html`](../pages/partners.html). Partnership enquiries go to **partners@three.ws** (the page's "Become a partner" call to action). Press and brand requests go to **partnerships@three.ws**, covered in [Press kit](./press-kit.md).

**Read the status labels literally.** Each card carries a short tier chip that is a category, not a rank: Select Partner, Strategic, Marketplace, Cloud, Inception, Grok for Startups, Media, Infrastructure. Nothing on the page grants an endorsement, and several of the docs below carry explicit "this is not an endorsement" language that must survive any rewrite.

---

## The ten cards, in page order

| Partner | Chip on the card | Card links to | Deeper docs |
|---|---|---|---|
| OpenAI | Select Partner | `/openai` | [MCP 3D Studio (free)](./mcp-studio.md), [3D Studio (paid)](./mcp-3d-studio.md), [Custom GPT config](./chatgpt-3d-studio-gpt.md), [AR in ChatGPT](./chatgpt-ar.md), [Spatial MCP](./spatial-mcp.md) |
| IBM | Strategic | `/blog/three-ws-ibm-business-partner` | [IBM watsonx and Granite](./ibm.md), [IBM Granite x402 MCP](./ibm-x402-mcp.md), [IBM visibility map](./ibm-visibility-map.md) |
| Microsoft | Marketplace | `/microsoft` | [three.ws and Microsoft](./microsoft.md), [Listings and distribution](./listings.md) |
| Amazon Web Services | Cloud | `/aws` | [AWS Marketplace](./aws-marketplace.md), [listing kit](./aws-marketplace-listing-kit.md), [partner spotlight](./aws-partner-spotlight.md) |
| Google Cloud | Cloud | `/blog/three-ws-google-cloud-partnership` | [Production runbook](./ops/gcp-production.md), [credits plan](./ops/gcp-credits-plan.md), [model workers](./ops/gcp-model-workers.md) |
| Alibaba Cloud | Cloud | `/blog/three-ws-alibaba-cloud-partnership` | [Listings and distribution](./listings.md), [the model router](./brain.md) |
| NVIDIA | Inception | `/nvidia` | [NVIDIA Inception](./nvidia-inception.md), [NVIDIA models](./nvidia-models.md), [Nemotron spotlight](./nvidia-nemotron-spotlight.md) |
| xAI | Grok for Startups | `/grok` | [three.ws for Grok](./grok.md), [Grok Bot connector reference](./grok-bot.md), [LLM lanes](./ops/llm-lanes.md), [Grok for Startups build and co-marketing plan](./partners/xai-grok-startups-plan.md), [co-marketing kit](./partners/xai-comarketing-kit.md) |
| HackerNoon | Media | `/blog/three-ws-hackernoon-partnership` | [Syndication](./syndication.md), [Listings and distribution](./listings.md) |
| Quicknode | Infrastructure | `/blog/three-ws-quicknode-startup-program` | [Solana integration](./solana.md), [Listings and distribution](./listings.md) |

The page's stat bar reads 10 partners, 22 chains, and an infinity glyph for scale. It is a `<dl>` and is read out to screen readers like any other content, so the two numbers have to stay true: the partner count is reconciled against the number of cards in the DOM on load, and the chain figure is hard-coded in the markup and meant to match the number of chains in `REGISTRY_DEPLOYMENTS` in [`src/erc8004/abi.js`](../src/erc8004/abi.js). Check the two when either changes: the registry reached 23 chains on 2026-12-02 (Elysium, chain 99901, added as an immutable port) while the page still reads 22. The infinity glyph is framing, not a metric; it is announced as "Unbounded".

## The footer row

The shared site footer ([`public/footer.html`](../public/footer.html), styles in [`public/footer.css`](../public/footer.css)) carries a **Partners and programs** row with the same ten partners, in the same order, each linking to the same destination as its `/partners` card (one exception today: Microsoft links to its announcement post in the footer and to `/microsoft` on the card), plus an "All partners" link to `/partners`. Adding or removing a card means updating this row too.

- **Marks are monochrome by design.** Each logo is a CSS mask filled solid `#fff`; only the text labels are muted at rest and brighten on hover. Never fade the marks themselves to a translucent grey: OpenAI's logomark may appear only in solid black or solid white, and every mark in the row shares one treatment. The footer is always dark, so white is the only fill.
- **Where the files come from.** OpenAI uses the verbatim logomark at [`public/partners/openai/openai-logomark.svg`](../public/partners/openai/openai-logomark.svg) (see [badge usage](../marketing/openai-select-partner/badge-usage.md)). Quicknode's wordmark is the path Quicknode serves on its own site header. IBM and AWS come from Simple Icons 11.15.0 and 13.21.0 (both marks were later withdrawn from the set at the brands' request, so do not "update" them from a newer release). NVIDIA, Microsoft, Google Cloud, Alibaba Cloud and HackerNoon come from Simple Icons. All live in [`public/partners/logos/`](../public/partners/logos/) with the viewBox cropped to the painted glyph, so each mark's `--h` (optical height) and `--ar` (aspect ratio) in the markup size it correctly.
- **Wordmarks carry no text label; glyph marks do.** IBM, AWS and Quicknode are wordmarks, so their links use `aria-label` instead of visible text.
- **xAI is text only.** Simple Icons carries no xAI mark and x.ai serves no fetchable brand kit, so the xAI entry is the plain "xAI" label with no mask. Add a mark only from an official xAI asset, cropped like the others.
- **The independence line is required.** The footer states that partner and program logos are trademarks of their owners and imply no endorsement. It sits beside the NVIDIA attribution line and must stay whenever the row is shown.
- **NVIDIA appears twice on purpose.** The row shows the NVIDIA mark as a partner-map entry; the separate white-plate NVIDIA Inception badge in the brand column is the unmodified member badge the program supplies, with its own attribution line.
- **The footer mascot stands on the row.** `.h-footer-avatar` lives inside `.h-footer-partners`, anchored to the row's top hairline, so it never drifts over the logos at any width.

---

## OpenAI

**What the page claims.** three.ws is an OpenAI Select Partner in the OpenAI Partner Network. The free three.ws 3D Studio connector gives ChatGPT eleven 3D tools: text to model, rigged avatars, conversational refinement, a look at the finished model from several angles, and a living agent body, all rendered interactively inline in the conversation. Making a model needs a free three.ws account. Card tags: Apps SDK, MCP, Custom GPT, Spatial MCP.

**What the integration is.**

- **The free connector** at `https://three.ws/api/mcp-studio` is a free MCP server exposing only 3D generation tools: no payment, no wallet, no token. Making, rigging, refining or rendering a model needs a free three.ws account (OAuth sign-in or an API key); status lookups, the asset catalog and docs search stay open. `/api/mcp-chatgpt` is the ChatGPT-specific front door over the same handler. That is the surface submitted to the ChatGPT App Directory. See [MCP 3D Studio](./mcp-studio.md).
- **The paid sibling** at `https://three.ws/api/mcp-3d` is a separate server with rigging, animation, retexturing, and analysis, authenticated by OAuth 2.1 or paid per call over x402. It shares none of the free server's surface. See [3D Studio MCP](./mcp-3d-studio.md).
- **The custom GPT** in the GPT Store calls an Actions contract served from `/.well-known/3d-studio-openapi.yaml`. Its builder configuration is checked in, because the GPT itself is configured by hand: [Custom GPT config](./chatgpt-3d-studio-gpt.md).
- **AR handoff** works from any of these: every generation carries a place-in-your-room link, and the place-in-your-room page opens for anyone with the link, so it is not ChatGPT-exclusive. See [AR in ChatGPT](./chatgpt-ar.md).
- **Spatial MCP** is the open, CC0 response shape that makes a 3D scene a native MCP result instead of a URL in text. three.ws is the reference implementation; the shape is renderer-agnostic and carries no payment, wallet, or coin surface. See [Spatial MCP](./spatial-mcp.md).

**2026 program year.** API and ChatGPT/Codex benefits are provisioned through 2027-06-30 and are restricted to approved partner activities: [openai-partner-benefits-2026.md](./partners/openai-partner-benefits-2026.md).

**Saying it correctly.** Write the status as "OpenAI Select Partner". three.ws is an independent member of the network at the Select tier: not an OpenAI product, and not endorsed by OpenAI beyond the partner designation. Badge rules, the required independence line, and every asset are in [`marketing/openai-select-partner/badge-usage.md`](../marketing/openai-select-partner/badge-usage.md); the graphics cleared for editorial use are in [Press kit](./press-kit.md). The pre-submission verification pack is [`prompts/finish/_context/openai-pr-00-START-HERE.md`](../prompts/finish/_context/openai-pr-00-START-HERE.md).

---

## IBM

**What the page claims.** three.ws 3D agent identity and x402 payment rails integrate with IBM watsonx and IBM Granite. Agents run enterprise AI models while maintaining on-chain identity and executing real micropayments, all from a single agent profile. Card tags: watsonx.ai, Granite, x402, MCP.

**What the integration is.** Agents can think on IBM Granite foundation models served through IBM watsonx.ai, using your own IBM Cloud credentials. On top of that runtime sit the Granite-backed API surfaces (avatar brain, Guardian trust layer, TimeSeries forecasting, digital twin, semantic discovery, vision) and an MCP server, all documented in [IBM watsonx and Granite](./ibm.md). [IBM Granite x402 MCP](./ibm-x402-mcp.md) covers the pay-per-call path: an MCP client reaches Granite inference and settles per call in stablecoin from a wallet it already controls, with no IBM Cloud account of its own.

**The caveat that must not be dropped.** [`docs/ibm.md`](./ibm.md) states it plainly: three.ws is an IBM Business Partner, but the public showcase is not the partnership. The `/api/ibm/*` tools are an independent set of developer tools built on IBM's publicly available Granite models. They are not official IBM partnership deliverables, not IBM products, and not endorsed by IBM. The formal partnership work is being built on the IBM platform and is not yet public. Never present the public demos as that work.

Live product surfaces: `three.ws/ibm/hello` (the partnership page) and `three.ws/ibm/x402-demo` (the x402 live demo).

---

## Microsoft

**What the page claims.** three.ws is available on Microsoft Marketplace (the card no longer says "partnership"; the announcement lives in the blog post and [three.ws and Microsoft](./microsoft.md)). Microsoft customers can find and procure open-source 3D AI agents through the storefront they already use, and TRELLIS.2 from Microsoft Research already powers the default image-to-3D lane. Card tags: Marketplace, TRELLIS.2, ONNX Runtime, Enterprise.

**What the integration is.** Two things, kept apart the same way the NVIDIA section keeps membership and the hosted lane apart:

- **The partnership and the listing.** Announced in October 2026 and covered by two CoinMarketCap articles. The three.ws publisher profile is live on [Microsoft Marketplace](https://marketplace.microsoft.com/en-us/partners/d11c4453-6e12-499d-8dfe-48fcbaa22e2f/overview), the storefront that unified Azure Marketplace and Microsoft AppSource.
- **Microsoft open source already in the stack.** TRELLIS.2 (the default image-to-3D lane on the GPU fleet), ONNX Runtime Web (on-device speech-to-text and wake-word detection), Adaptive Cards (the Glance agent cards), TypeScript and Playwright. These are dependencies used under their own licenses, not partnership deliverables.

The full record, coverage links, and what is still in flight (the Copilot MCP certification package) are in [three.ws and Microsoft](./microsoft.md).

---

## Amazon Web Services

**What the page claims.** Deployed on AWS infrastructure as an AWS Partner, and the card says plainly that the AWS Marketplace listing is in preparation and not yet published. Card tags: AWS Partner, EC2. The card's link label reads "How we run on AWS" and points at `/aws`, the internal partner page. It used to read "View on AWS Marketplace", which promised an external listing the link never opened; the Marketplace listing itself is covered in [AWS Marketplace](./aws-marketplace.md).

**What the integration is.** The AWS Marketplace SaaS contract is implemented and deployed: a fulfillment endpoint that exchanges the marketplace token for a customer identifier via `ResolveCustomer`, a signature-verified SNS webhook for subscribe and unsubscribe lifecycle events, account linking after the post-subscribe redirect, and daily metering plus entitlement checks. The subscription itself is a free front door: it links an AWS account to a three.ws account and issues an x402 access key, and usage is then paid per call in stablecoin over x402. AWS Marketplace does not meter or bill the usage. Code lives in `api/aws-marketplace/` and `api/_lib/aws-marketplace.js`; the reference is [AWS Marketplace](./aws-marketplace.md).

**Status wording differs across surfaces, so quote the surface you are on.**

- The `/partners` card says three.ws is an AWS Partner whose production stack uses AWS services, and that the Marketplace listing is in preparation and not yet published.
- The `/aws` page badge says "AWS Partner, Software Path" and its hero says "Marketplace listing coming soon".
- [`docs/listings.md`](./listings.md) records three.ws as an AWS Partner and the Marketplace listing as not yet created. On 2026-09-16 AWS Marketplace search returned no three.ws product and production `POST /api/aws-marketplace/subscription` answered `503 not_configured`.
- [`docs/aws-marketplace-listing-kit.md`](./aws-marketplace-listing-kit.md) says the backend integration is built and deployed but the listing itself has not yet been created in the AWS Marketplace Management Portal.

The `/aws` hero once told buyers they could subscribe with AWS credits, bill usage to their AWS invoice, and count it toward EDP commitments. None of that is true of a free subscription with usage paid over x402; the stale sentence was removed from the page and every locale on 2026-09-16. Do not reintroduce it.

Do not resolve that spread by picking the strongest claim. If you need one sentence, the safe one is the one the product page uses: three.ws is an AWS Partner, and the Marketplace listing is coming. Longer-form pieces written for AWS channels are [partner spotlight](./aws-partner-spotlight.md), [MCP agents](./aws-builder-center-mcp-agents.md), and [Marketplace metering in front of x402](./aws-builder-center-marketplace-x402.md).

---

## Google Cloud

**What the page claims.** three.ws is a member of the Google Cloud for Web3 Startups program. Production runs on Google Cloud, and Vertex AI lets agents use Gemini models alongside the three.ws identity and payment layer. Card tags: Vertex AI, Gemini, Cloud Run.

**What the integration is.** Production runs on Google Cloud: one Cloud Run service serves the static frontend, the route table, and every API handler, with the crons on Cloud Scheduler and the GPU model workers on their own services. Vertex AI provides the Gemini and image lanes. The operational detail is in [production runbook](./ops/gcp-production.md), [fleet and quota plan](./ops/gcp-credits-plan.md), and [model workers](./ops/gcp-model-workers.md).

**Programme status.** [`docs/listings.md`](./listings.md) records three.ws as a **member of Google Cloud for Web3 Startups**, with the programme backing compute and Vertex AI usage, and records Google Cloud Marketplace separately as **open to partnership** (no listing yet). The page card states the programme membership and the technical dependency, not a marketplace listing; keep those apart.

---

## Alibaba Cloud

**What the page claims.** three.ws is available on Alibaba Cloud Marketplace, and Qwen models are a lane in the three.ws multi-model brain router, reached through DashScope. Card tags: Qwen, MCP, APAC.

**What the integration is.** Qwen models are first-class lanes in the platform's multi-model brain router (`/api/brain/chat`), reached through DashScope alongside the other providers, so an agent can be pointed at a Qwen model the same way it is pointed at any other. See [the agent brain](./brain.md) for the router and the model ids.

**Listing status.** [`docs/listings.md`](./listings.md) records the Alibaba Cloud International Marketplace listing as **Live**, with a product listing, a storefront, and an editorial feature published on the Alibaba Cloud Marketplace blog. That doc holds the canonical links; treat it as the source of truth rather than restating URLs here.

---

## NVIDIA

**What the page claims.** three.ws is a member of NVIDIA Inception, NVIDIA's program for startups building on accelerated computing. Every 3D generation lane already runs on NVIDIA silicon: text to 3D, photo to avatar, auto-rigging, and motion capture, plus the free hosted NIM lane behind the forge. Card tags: NIM, Inception, GPU.

**What the integration is.** Two distinct things, and the docs keep them distinct:

- **Inception membership**, accepted July 2026. [NVIDIA Inception](./nvidia-inception.md) states what membership adds (GPU credits, hardware access, engineering support) and where it shows up in the product.
- **The free hosted inference lane.** A large share of platform AI runs on NVIDIA-hosted models unlocked by a single `NVIDIA_API_KEY`, a rate-limited free tier with no per-model billing and no SLA, which is why the platform always keeps a fallback behind it. [NVIDIA models](./nvidia-models.md) is the canonical map of which model does what and where it is wired. Membership does not change that lane; it is how the platform scales past free-tier limits without giving up the free-first design.

[Nemotron spotlight](./nvidia-nemotron-spotlight.md) is a published community piece on building the text-to-3D pipeline on NIM. It is a developer-blog showcase, not a partnership document.

---

## xAI

**What the page claims.** three.ws is in xAI's Grok for Startups program. Grok is one of the model lanes an agent can think on, and the three.ws Grok connector gives Grok Bot, Grok connectors, and the xAI API a 3D studio that turns text or an image into a textured, rigged model. Card tags: Grok API, MCP connector, Grok Build.

**What the integration is.** Two distinct things, kept distinct the same way as NVIDIA:

- **Grok for Startups membership**, admitted 2026-11-20. The program grants credits across the Grok API, Grok and Grok Build, released 20% on approval and 80% after onboarding, and they expire six months after they are applied unless the approval email says otherwise. The tracker row (`xai-grok-for-startups` in [`data/partner-programs.json`](../data/partner-programs.json), rendered in [big-tech programs](./partners/big-tech-programs.md)) holds the dates and the benefit ledger. Do not publish the credit amount or the team ID.
- **The Grok surfaces three.ws already ships.** The remote MCP server at `https://three.ws/api/mcp-grok`, the Grok Build plugin and the Grok skill file are documented in [three.ws for Grok](./grok.md) and the [Grok Bot connector reference](./grok-bot.md). The Grok brain rung and its key handling are in [LLM lanes](./ops/llm-lanes.md); membership credits are what fund the platform rung there, which a caller's or agent owner's own xAI key still leads.
- **Co-marketing.** Who on X amplifies third-party Grok builds, the startups-team emails, the case study and one post draft per build are in the [xAI co-marketing kit](./partners/xai-comarketing-kit.md).

---

## HackerNoon

**What the page claims.** three.ws syndicates its posts to HackerNoon: tutorials, deep-dives and developer guides published to HackerNoon's audience with canonical links back to three.ws. Card tags: Publishing, Developer content.

**What the integration is.** Mechanical, and worth knowing if you write posts here: HackerNoon auto-imports from `https://three.ws/rss/announcements.xml`, polls roughly hourly, pulls every new item into the drafts queue, and publishes with canonical URLs pointing back to three.ws. There is no per-post action. Setup steps and the author-profile claim flow are in [Syndication](./syndication.md); the listing row is in [Listings and distribution](./listings.md).

---

## Quicknode

**What the page claims.** three.ws is a member of the Quicknode Startup Program with approved infrastructure credits. Quicknode's globally distributed RPC endpoints add capacity and redundancy to the chain access behind agent wallets, x402 settlement verification, and live Solana market data. Card tags: Solana RPC, Streams, Multi-chain. [`docs/listings.md`](./listings.md) records the programme as **accepted (2026-07)** with approved free infrastructure credits.

**What the integration is.** A rung in the Solana RPC failover chain, not the whole chain. Server-side calls build a chain across an explicit primary, keyed providers, operator-supplied fallbacks, keyless public endpoints, and a paid reserve tried last, rotating past anything rate-limited. [Solana integration](./solana.md) documents it, including the trap that matters operationally: never name the same endpoint as both the primary and the last-resort reserve, because the chain dedupes by URL and keeps the first occurrence, so the "reserve" silently absorbs all traffic.

---

## What the page does not claim

Worth stating, because partner claims drift upward when nobody writes the boundary down:

- **No Intel or Oracle programme appears on `/partners`.** Microsoft does, since the October 2026 partnership and Marketplace listing; see [three.ws and Microsoft](./microsoft.md). Third-party model or component names that appear in the stack (for example the image-to-3D backends listed in [3D Studio MCP](./mcp-3d-studio.md)) are technical dependencies, not partnerships.
- **No tier is claimed beyond the chips on the cards.** "Strategic", "Cloud", "Media", and "Infrastructure" are groupings three.ws chose for its own page. Only three named programme statuses come from the partner: OpenAI Select Partner, NVIDIA Inception member, and xAI Grok for Startups member. The Microsoft card's "Marketplace" chip names the listing, not a Microsoft partner tier; do not attach a Microsoft programme name to it until the owner confirms one.
- **No endorsement is claimed anywhere.** OpenAI, IBM, and NVIDIA all carry explicit independence language in their docs. Reproduce it.

---

## Why partner with three.ws

The page closes with four reasons, useful as the short pitch when someone asks: global distribution to developers and enterprises building AI agents; a verifiable on-chain identity for every agent; x402 payments so partners can monetise API surface through agent-to-agent micropayments; and a first-class MCP server that agents can discover and call natively inside three.ws. The page's own next steps are `partners@three.ws` and `/integrations`.

---

## Related

- [Big-tech partner programs](./partners/big-tech-programs.md): every partner program at the largest tech companies, scored and waved into a plan, with our submissions log and the benefits we hold
- [AI company partner programs](./partners/ai-programs.md) and [motion partner programs](./partners/motion-programs.md): the same tracker for AI labs, agent frameworks and MCP directories, and for motion capture, animation library and avatar companies
- [Global brand partner programs](./partners/brand-programs.md): the same tracker for household names outside technology, from carmakers and space companies to studios, leagues and luxury houses
- [Moonshots](./partners/moonshots.md): the easiest door into every household-name company we track, and the impossible-looking partnerships we already hold
- [Who promotes partners](./partners/promotion-programs.md): every open program across the sector trackers that offers co-marketing, social posts, blog posts, case studies, featured placement or press, ranked by what it is worth to ask
- [Partner prospects](./partners/prospects.md) and [the outreach plan](./partners/outreach-plan.md): who we approach next, and how
- [Press kit](./press-kit.md): marks, announcement graphics, boilerplate, and the rules for all of it
- [Listings and distribution](./listings.md): marketplaces, ecosystem directories, and media partners with per-listing status
- [Integrations](./integrations.md): the catalog of ways to put an agent on a site you do not control
- [x402](./x402.md): the payment rail behind the agent-to-agent micropayments every partner surface references

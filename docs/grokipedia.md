# Grokipedia

How Grokipedia takes new articles, what it accepts and rejects, where three.ws stands there, and the suggestion submitted for a three.ws article.

First researched 2026-12-19, then a second, deeper pass the same day. The status and next step are tracked in the [listings registry](./listings-registry.md) (entry `grokipedia`).

## Where three.ws stands

**Suggestion submitted on 2026-12-19, now waiting for Grok's review.** The owner submitted the topic `three.ws` with the brief below (the version from commit d14bfb5). Follow it on `https://grokipedia.com/activity` while signed in. It moves from "in review" to "approved" or "rejected", then to "implemented" once the article is published.

Before submitting, on 2026-12-19:

- Search (`/search?q=three.ws`): "0 results".
- Typeahead (`/api/typeahead?v=2&query=`): nothing for `three.ws`, `three ws`, `threews`, `Three Ws`.
- Full-text search (`/api/full-text-search?query=`): no article body mentions `three.ws`, `threews` or `nirholas`.
- `/page/Three.ws`: HTTP 404.
- Wikidata has no `three.ws` item, and Wikipedia has no article on it.

Every neighbouring topic already has an article: `model-context-protocol`, `erc-8004`, `x402_payment_protocol`, `x402_ecosystem`, `x402scan`, `Metaplex`, `Agent2Agent_protocol`, `Three.js`, `GlTF` and `Grok_for_Startups`. None of them mentions three.ws.

## How Grokipedia takes new articles

Nobody writes Grokipedia articles directly. A signed-in user suggests a topic, and Grok decides whether to research it, write it and publish it.

1. Open `https://grokipedia.com/suggest?q=three.ws`. The `?q=` parameter pre-fills the topic.
2. **Topic** (`title`, 50 characters max).
3. **Anything Grok should know?** (`description`, optional, 5,000 characters max). The placeholder asks for "Key facts, people, dates, why it matters".
4. Submitting needs a SpaceXAI (xAI) account. Until you sign in, the button reads "Sign in to suggest". The draft is kept in the browser's localStorage while you sign in.
5. The page describes the pipeline as "Grok researches and writes", then "Checked, then published: facts are verified against sources before it goes live". You follow the suggestion on **Your activity** (`/activity`).

Under the hood, the form sends `POST /api/create-article-request` with JSON `{ "title", "description" }` and the session cookie. A 401 or 403 sends you to sign in, and success returns `{ "success": true }`. There is no public API key, so nobody but the account owner can submit it.

### What Grokipedia asks for in a suggestion

Grokipedia's own pages, [How to create a Grokipedia article](https://grokipedia.com/page/How_to_create_a_Grokipedia_article) and [Grokipedia Content Guidelines](https://grokipedia.com/page/Grokipedia_Content_Guidelines), describe what a suggestion should contain. Both are Grok-written articles, the closest thing to official guidance the site publishes.

- **Four parts:** "an exact topic name, brief summary, explanation of value, and any supporting sources", not "vague or unsupported descriptions". The topic should be specific ("CRISPR gene editing" rather than "Biology").
- **Notability** means lasting significance, shown by sustained coverage in reliable sources. Single events and narrow aspects of a bigger subject get merged into existing articles. In borderline cases, Grok weighs source volume.
- **No promotional or advocacy content.** The neutrality rules call for conflict-of-interest disclosure where personal ties could compromise impartiality.
- **Titles** use the most common name in reliable sources, in sentence case. A parenthetical qualifier is added only when two subjects share a name.
- **Review:** Grok checks a suggestion with live web search, and it checks Grokipedia's existing coverage for overlap before deciding.

The brief follows that structure: topic and disambiguation, a short summary, why it's worth an article, sources (independent first), and a one-line disclosure. Marketing phrasing such as the tagline was removed.

### What review looks like in practice

- **Requests move through statuses.** Grokipedia's own article says a suggestion moves from "in review" to "approved" or "rejected", then to "implemented", and every article keeps a public log of its suggestions.
- **Grok can fold a narrow suggestion into an existing article.** The same article says Grok "may fold redundant or narrow article suggestions into edits to existing entries". For us, the risk is that three.ws ends up as a paragraph in `x402_ecosystem` or `erc-8004` instead of getting its own page. The brief therefore argues for a standalone article.
- **Review is running now.** The public edit feed (`/api/list-edit-requests`, used by `/live`) showed the latest 100 decisions all dated 2026-12-19: 64 approved, 30 rejected and 6 still in review. 1,328,450 edits had been approved in total. Review stalled from about 25 April to late September 2026, leaving 13,002 suggestions in review, and resumed with version 0.3 on 30 September 2026. The public article counter (6,092,140) has not moved since January 2026, so it says nothing about whether new articles are still being created.
- **Why edits get rejected.** Of 100 recent rejections, most (69) were for content already in the article. About 12 were for promotional content and 15 for claims that couldn't be verified. Rejected examples include a matchmaking site added to "Bangladesh" and a betting operator linked from "Online betting fraud". In both cases the reason noted that the supporting pages were the company's own marketing. Inserting a product into a neighbouring article is the pattern Grok rejects.

### What gets an article

The bar for small products is low, but the sources have to be readable. The comparable is [3D-Agent](https://grokipedia.com/page/3D-Agent), a small commercial Blender plugin that connects Claude to Blender over MCP. It has a full multi-section article ("Fact-checked by Grok", about nine months old). Its typeahead record has `creationSource: 3`, the same value as `erc-8004`, `luma-ai` and `Grok_for_Startups`. That value looks like the code for suggested articles, though this is inferred, not documented. Almost every citation in it is the product's own site, two dev.to posts by its founder, a Peerlist project page and a Blender Artists forum thread.

So Grok leans heavily on the project's own pages, as long as a plain fetch can read them. That matters for us:

| Page | Text without JavaScript | Use as a source? |
|---|---|---|
| `three.ws/` (home) | about 20,000 characters | Yes |
| `three.ws/what-is` (`/about` redirects here) | about 4,000 | Yes, it's the best plain-language summary |
| `three.ws/press` | about 7,500 | Yes |
| `three.ws/blog` and its posts | 1,500 to 14,000 | Yes, the dated announcements |
| `three.ws/llms.txt` | about 18,000 | Yes |
| GitHub README and `docs/*.md` | Full | Yes |
| `three.ws/docs/*` | about 550 (client-rendered) | No. Cite the GitHub copy of the doc instead |
| `three.ws/changelog`, `three.ws/discover` | under 1,000 | No |
| Alibaba Cloud product page and blog feature | none (JavaScript only) | Only behind a readable source |

`robots.txt` lets every crawler, xAI's included, read every public page. Requests with xAI-style user agents got HTTP 200.

### Name collision

"Three Ws" is also the West Indies cricket trio (Weekes, Worrell and Walcott), and Wikipedia has a "Three Ws Oval". Grokipedia has no article on either yet. The topic stays `three.ws`, written exactly that way, and the brief's first line separates the two.

### Corrections after publication

Once the article exists, any signed-in reader can select a passage and choose **Suggest an edit**. The form takes the corrected text, a "Why this change?" note (1,500 characters max) and source URLs, and sends `POST /api/create-edit-request`. Use it only to correct facts on three.ws's own article, with a source each time.

### Rules for this listing

- Submit the topic once. Duplicate suggestions do not help.
- Do not add three.ws to other articles (x402 ecosystem, ERC-8004, Three.js, glTF, MCP and so on) through edit suggestions. That is exactly the "product inserted into a neighbouring article, sourced to its own marketing" pattern Grok rejects. Wait until independent sources discuss three.ws in that context, and let Grok link the articles itself.
- Say "program member" or "listed on", never "partner", for xAI, NVIDIA and the marketplaces. IBM's own name for its program is "IBM Business Partner", so the brief uses it only as the program's name.
- Every claim in the brief is checked against a source a plain fetch can read. Keep it that way when updating it.

## The suggestion (paste-ready)

**Topic:**

```text
three.ws
```

**Anything Grok should know?** (2,830 characters; paste everything inside the block):

```text
Topic: three.ws, the open-source 3D AI agent platform at https://three.ws (not the "Three Ws" West Indies cricketers).

Summary
three.ws is an open-source (Apache-2.0), browser-based platform for 3D AI agents, developed since January 2026. Users generate a 3D model from text, a photo or a sketch, or upload a glTF/GLB file; rig and animate it as an avatar; connect it to a large language model; optionally register it on-chain (ERC-8004 on EVM chains, Metaplex Core on Solana); and embed it in a web page with an <agent-3d> HTML tag. Rendering runs in the browser with three.js and WebGL. It also publishes MCP servers in the official MCP Registry, npm packages (@three-ws/sdk, @three-ws/mcp-server) and a Claude Code plugin, and supports x402 payments on Solana and EVM chains.

Why it is worth an article
- Coverage from several outlets across 2026 (listed below), not a single news event.
- It sits where several existing Grokipedia topics meet (Three.js, glTF, Model Context Protocol, ERC-8004, x402), and no article covers a platform combining them.
- Verifiable milestones: listed on Alibaba Cloud International Marketplace and BNB Chain's DappBay (May 2026) and Microsoft Marketplace (October 2026); joined IBM's Business Partner program (May 2026), the Quicknode Startup Program and NVIDIA Inception (July 2026), and xAI's Grok for Startups program (November 2026). On 1 June 2026 IBM's official X account replied to a three.ws announcement: "We're super excited about this."

Independent coverage
- Simply Wall St on Yahoo Finance, 3 Jun 2026: https://finance.yahoo.com/sectors/technology/articles/ibm-extends-ai-narrative-three-010650764.html
- The Menon Lab, 17 Sep 2026: https://themenonlab.blog/blog/three-ws-browser-native-3d-ai-agents/
- RuntimeWire, 29 Aug 2026: https://runtimewire.com/article/three-ws-open-source-3d-ai-agent-stack
- HackerNoon, 28 May 2026: https://hackernoon.com/threews-earns-a-781-proof-of-usefulness-score-by-building-embeddable-3d-ai-agents
- TechIntelPro, 6 Jun 2026: https://techintelpro.com/AI/Enterprise-AI/ibm-threews-partner-on-ai-powered-3d-agents
- IBM on X, 1 Jun 2026: https://x.com/IBM/status/2061418285896269952

Primary sources
- Source code: https://github.com/nirholas/three.ws
- Overview: https://three.ws/what-is
- Technical write-up: https://huggingface.co/blog/three-ws/building-3d-ai-agents-end-to-end
- Press release (GlobeNewswire via AiThority), 4 Jun 2026: https://aithority.com/technology/three-ws-and-ibm-announce-strategic-partnership-to-advance-ai-powered-3d-agent-technology/
- Microsoft Marketplace: https://marketplace.microsoft.com/en-us/product/three-ws.three-ws
- MCP Registry: https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/three.ws
- Dated announcements: https://three.ws/blog

Disclosure: suggested by the three.ws team.
```

### Decided: facts only, nothing about the token or the team

The owner decided on 2026-12-19 that the brief covers only the platform, as the sources show it today:

- **No team or founder line.** RuntimeWire names the founder and gives a team size, so Grok may mention them on its own. We don't add them.
- **No $THREE line.** The README, the Menon Lab review and an HTX news item mention the token, so Grok may find it. We don't add it.

Either can be added later through **Suggest an edit** on the live article, when someone thinks it's worth adding and has a source for it. The article grows the same way: as new coverage appears, suggest a sourced edit to three.ws's own article.

### How the sources were chosen

Grok drafts the article from public sources and checks every fact against them, so each source has to pass four tests:

1. **Grok can read it.** A plain fetch (no JavaScript) has to return the text. Pages that render only in a browser are cited through a readable copy, or left out.
2. **It is about three.ws.** Pages that only name-check the project add nothing.
3. **Independent where possible.** Grok rejects content backed only by a company's own marketing, so outside coverage is listed first and labelled. Press releases and three.ws's own pages are labelled as such.
4. **Facts only.** Every claim in the brief is checked against one of these sources. The brief doesn't describe the token or the team (owner decision, 2026-12-19). It uses "partnership" only where a source's own title does.

Each candidate was checked on 2026-12-19:

| Source | Readable | Verdict |
|---|---|---|
| IBM on X, 1 Jun 2026: "We're super excited about this" ([2061418285896269952](https://x.com/IBM/status/2061418285896269952)) and "🤝" ([2061488909264040194](https://x.com/IBM/status/2061488909264040194)) | Through X's public APIs; Grok reads X natively | **In.** IBM's own words, about 436,000 views. Only the post with text is cited. |
| Simply Wall St on Yahoo Finance, 3 Jun 2026 | Yes, about 11,000 characters | **In.** Independent finance coverage of the IBM announcement. |
| AiThority (GlobeNewswire press release), 4 Jun 2026 | Yes | **In, labelled as a press release.** The NatLawReview copy now returns 404. |
| Microsoft Marketplace product page `three-ws.three-ws` | Yes, about 4,000 characters | **In.** Replaces the publisher-profile link. The `en-sa` and `en-nz` pages are the same listing, so one URL is enough. |
| x402scan server page | Title and description only | **In,** as a listing link backing "listed on x402scan". |
| three.ws home page and `/what-is` | Yes | **In.** |
| Forge launch post (`/blog/text-to-3d-is-live`), 12 Jun 2026 | Yes | Used for the Forge launch date. |
| Menon Lab, RuntimeWire, HackerNoon, TechIntelPro | Yes | **In** (RuntimeWire is paywalled after its first paragraph). |
| Hugging Face technical overview, 29 Aug 2026 | Yes | **In,** as a primary source. |
| Crunchbase `organization/three-ws` | No (Cloudflare blocks automated fetches) | **Out** for now. The contents couldn't be checked, and Grok may be blocked too. Add it once someone has confirmed what the profile says. |
| Odaily / Foresight News, 4 Jun 2026 | Yes | **Out.** It's about the token's price. |
| IBM Community blog "Inside three.ws", 11 Jun 2026 | Yes | **Out.** It opens with the token's contract address, and the author's link to IBM is unknown. |
| AWS Builder Center "The Agentic Economy Is Here" | Yes | **Out.** The page credits no author, so it can't be cited as AWS writing about three.ws. |
| AWS Marketplace | | **Out.** three.ws/news says it launched there (27 May), but [listings.md](./listings.md) records that the product was never created and public search finds nothing. |
| Alibaba Cloud product page and blog feature | No (JavaScript only) | Listing and date kept, backed by the readable three.ws/blog posts. |
| CoinMarketCap community posts | Yes | **Out.** User-submitted, not editorial. |

### Other things left out

- **Hosting.** Production moved off Google Cloud in December 2026, so older pages that say "runs on Cloud Run" are out of date.
- **The ERC-8004 deployment chain count.** Sources disagree: 12 mainnets in the Hugging Face post, 15 in the SDK README.
- **Whether Forge needs an account.** The README and /forge say a free account; /what-is and the launch post say no account is needed. The brief says "a free tier".

Before submitting, refresh the Forge and agent counters from `https://three.ws/api/home-stats` and the star count if the date has moved on.

## Owner checklist

Steps 1 to 4 were done on 2026-12-19.

1. Open `https://grokipedia.com/suggest?q=three.ws` and check the topic box says `three.ws`.
2. Paste the brief, unchanged, into "Anything Grok should know?".
3. Choose **Sign in to suggest** and sign in with the three.ws xAI account. The draft survives the sign-in.
4. Submit, then check **Your activity** for the status.
5. When the article is live, send the URL back so the registry entry `grokipedia` can move to `live`.
6. If Grok rejects it or folds it into another article, record the reason in the registry entry. Resubmit only after new independent coverage exists.

## Levers that raise the odds (optional, not needed to submit)

What search engines show for three.ws (which is what Grok finds when it researches the topic) is in [seo-serp-check-2026-12-19.md](./seo-serp-check-2026-12-19.md).

- **Server-render the docs.** `three.ws/docs/*` sends almost no text without JavaScript, so a plain fetcher reads an empty page. Server-rendering them would make our deepest pages citable, for Grokipedia and for every other AI index. This is an engineering task, not a listing step.
- **A Wikidata item.** Grokipedia cites Wikidata (its own article does), and there's no three.ws item. Creating one needs a Wikidata account and at least one serious independent reference (Menon Lab, RuntimeWire or HackerNoon qualify). It's the owner's call: it's a public edit under the owner's name.
- **Independent write-ups.** Most of 3D-Agent's citations were founder posts on dev.to and Peerlist. More third-party articles about three.ws, especially ones that read without JavaScript, help both the first draft and any later edits.

## Tracking

The registry entry is `grokipedia` in [data/listings.json](../data/listings.json): category `ai-directory`, status `pending` (Submitted, pending) since the submission on 2026-12-19, with `submit_url` set to the suggest page.

When the article goes live, set `url` to the article page itself, not the search page. The search page repeats the query, so it always "contains" three.ws, and `npm run listings:verify` would pass even with no article. Then run `npm run listings:build`.

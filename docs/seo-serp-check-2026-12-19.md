# Search results check: three.ws, 2026-12-19

What search engines show for three.ws and for the categories it competes in, checked on 2026-12-19. It was done alongside the Grokipedia listing ([grokipedia.md](./grokipedia.md)), because Grok researches a suggested topic on the open web, and these result pages are what it finds.

## How it was checked

| Engine | Result |
|---|---|
| Bing | 32 queries fetched. The brand queries `three.ws` and `three ws` look genuine. Several later queries came back identical or nonsensical (for example `embeddable 3d ai avatar` returned Mayo Clinic pages), a sign Bing serves degraded pages to automated clients. Only results that held up on a slow, cookie-holding retry are used below. |
| DuckDuckGo | `three.ws` fetched; it matched Bing's top 10 exactly (DuckDuckGo uses Bing's index). Later queries hit its bot check. |
| A third index (the web search tool used in this session) | 8 queries. It is not Bing, so it is a second opinion. |
| Google | Not measurable from a server: it requires JavaScript. Brave returned HTTP 429, and Yahoo, Mojeek, Startpage and Yandex blocked automated queries. **Google Search Console is the only reliable Google view.** |

Rankings change daily and by location (these are US English). Treat positions as a snapshot.

## Brand: "three.ws"

Bing and DuckDuckGo (identical):

| # | Result | Ours? |
|---|---|---|
| 1 | three.ws (home) | Yes |
| 2 | three.ws/login | Yes, but a sign-in page in the second-best slot. **Fixed in this commit** (see below) |
| 3 | Microsoft Marketplace product page | Listing |
| 4 | github.com/nirholas/three.ws | Yes |
| 5 | CoinGecko token price | Token |
| 6 | x.com/trythreews | Yes |
| 7 | w3schools.com | Unrelated |
| 8 | blockchain.com token price | Token |
| 9 | threejs.org | Unrelated |
| 10 | Coinbase token price | Token |

In the third index, the home page did not appear in the top 9 at all. The order there was the Microsoft Marketplace page, X, CoinGecko, the npm org `~three-ws`, an IBM Community forum post, cryptorank (token), then Wikipedia's Everton Weekes (the "Three Ws" cricketers) and two other unrelated "Three" pages.

**Read:** the brand query is ours on Bing, but three of the top 10 are token price pages. The name collides with the cricket "Three Ws" and with "Three" companies (mobile carrier, MLM). In the third index, the main site isn't on the first page for its own name.

## Brand plus a word

| Query | What ranks |
|---|---|
| `three.ws forge` (third index) | Strong: the three-ws-forge repo, the Forge 0.5.0 release, the Menon Lab review, /forge-desktop, home, /forge, the Claude plugin hub, the launch post. On Bing the query collapses to the word "three" (carriers, Wikipedia). |
| `three.ws scam OR review` (third index) | **#2 is fraudcoins.com, "Is three.ws a Scam? Risk & Holder Analysis".** It says it does not allege a scam and scores the token 42/100 (medium risk) from market data alone. The other results are about unrelated "Three" companies. No user reviews of the platform exist anywhere. |
| `threews`, `trythreews` (Bing) | Nothing relevant (Google Translate, Microsoft support). The X handle doesn't rank for its own name on Bing. |

## Categories

| Query | three.ws | Who ranks instead |
|---|---|---|
| `3D AI agent platform browser embed avatar` (third index) | Most of page one: the **qpmd/three.ws fork at #1**, Microsoft Marketplace #2, Menon Lab, atlasrepo, MCP Market, /what-is, /pitch | Convai, talking-avatar.dev |
| `give your AI agent a 3D body` (third index) | GitHub repo #1, awesome-3d-agents, Menon Lab, /create-agent, /pitch, home | embodied-agent-studio, Clawatar, Hermes Morph |
| `3D avatar MCP server Claude` (third index) | avatar-agent-mcp #1, threews-avatar-mcp #3, two plugin-hub pages, a /news post | clo3d-mcp, Glama listings, Meshy MCP |
| `free AI 3D model generator text to 3D GLB` (third index) | **Absent** | Meshy (twice), image-to-3d.ai, mint.gg (twice), the3dai, 3daimaker, meshyai.pro, Innerscene, Tripo |
| `ai 3d model generator` (Bing, checked twice) | **Absent** | fast3d, Meshy, Tripo, triverse, meshgpt, Krea, neural4d, aito3d |
| `ERC-8004 3D agent avatar` (third index) | **Absent** | ERC-8004 tutorials and registries. The search found nobody describing 3D avatars for ERC-8004 agents, so the niche is open. |

**Read:** three.ws wins the searches that use its own phrasing ("3D AI agent", "a 3D body", "avatar MCP"). It's invisible for the high-volume generator searches where Forge competes ("AI 3D model generator", "text to 3D"), even though /forge is titled "Forge: AI 3D Model Generator".

## Site signals

- **Sign-in pages were indexable and in the sitemap.** /login, /register and /forgot-password carried `index, follow` and were listed in `sitemap/core.xml`. /login ranked #2 for the brand. **This commit sets them to `noindex, follow` and `indexable: false` in [data/pages.json](../data/pages.json).** `scripts/audit-page-index.mjs` passes ("Every page submitted for indexing is crawlable and index-allowed"). It takes effect after the next deploy, and after search engines recrawl.
- **/pitch (investor deck) is indexed** and ranks for the category queries. That may be intended. Set it to noindex if the deck shouldn't be a search landing page.
- **Docs pages are client-rendered.** `three.ws/docs/*` returns about 550 characters of text without JavaScript, so crawlers that don't run JavaScript (including AI fetchers) see an almost empty page.
- **Forks outrank the canonical repo.** github.com/qpmd/three.ws, a 0-star fork, is #1 for the category query above. Forks copy the README; the canonical repo should keep collecting the links (site, docs and listings all point to nirholas/three.ws).
- The home page canonical, robots.txt and the sitemap index are in order.

## Claims search engines and Grok will surface

The third index summarised these from three.ws's own pages and X posts. They sit next to the Grokipedia suggestion, so each should be either backed by a source or corrected:

- **AWS Marketplace.** three.ws/news and /blog say three.ws "launches on AWS Marketplace" (27 May 2026), but [listings.md](./listings.md) records that the AWS product was never created and public search finds none.
- **"Named an OpenAI Partner" and "featured in Vogue's Photo Vogue"** (attributed to @trythreews posts). The press kit also ships an `openai-select-partner-badge.svg`. If there is no public source from OpenAI or Vogue, Grok can't verify these, and an article that repeats them unverified is a liability.

## What to do, in order

| # | Action | Owner |
|---|---|---|
| 1 | Deploy the noindex change for /login, /register and /forgot-password | Owner OK to deploy |
| 2 | Correct the AWS Marketplace launch posts, or confirm the listing exists and update listings.md | Owner decision |
| 3 | Confirm or remove the OpenAI-partner and Photo Vogue claims, with a public source for each that stays | Owner |
| 4 | Look at Google Search Console: queries, positions and indexed pages for three.ws. It's the only Google data that can be trusted | Owner (has the account) |
| 5 | Forge in "AI 3D model generator" searches: get it into the "best free AI 3D generators" roundups that rank (Meshy and Tripo own them), and add plain-text comparison and FAQ content on /forge | Marketing |
| 6 | Server-render /docs so crawlers and AI fetchers can read them | Engineering |
| 7 | Claim the unclaimed third-party profiles that rank or feed knowledge panels: Crunchbase, MCP Market, Glama (see [listings-registry.md](./listings-registry.md)) | Owner |
| 8 | Submit the Grokipedia article, and consider a Wikidata item, so the brand query gets a neutral reference page that isn't a token price page | Owner ([grokipedia.md](./grokipedia.md)) |

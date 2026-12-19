# Grokipedia

How Grokipedia takes new articles, what it accepts and rejects, where three.ws stands there, and the paste-ready suggestion for a three.ws article.

First researched 2026-12-19, then a second, deeper pass the same day. The status and next step are tracked in the [listings registry](./listings-registry.md) (entry `grokipedia`).

## Where three.ws stands

**No article yet, and no mention anywhere on Grokipedia. The suggestion is ready to submit.**

Checked on 2026-12-19:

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

**Anything Grok should know?** (4,358 characters, under the 5,000 limit; paste everything inside the block):

```text
Topic: three.ws, the open-source 3D AI agent platform at https://three.ws (not the "Three Ws" West Indies cricketers). It is a distinct software project with its own repository, packages, marketplace listings and press coverage, so it warrants its own article rather than a mention inside x402, ERC-8004 or MCP articles.

three.ws (written lowercase) is an open-source, browser-native platform for 3D AI agents, licensed Apache-2.0. Tagline: "Give your AI a body." A user generates a 3D model from text, a photo or a sketch, or brings a glTF/GLB file; turns it into a rigged, animated avatar; gives it a large language model "brain" with memory and tools; optionally registers it on-chain; and embeds it in any web page with one <agent-3d> HTML tag. Rendering runs in the browser on WebGL using three.js.

Key facts
- Code: https://github.com/nirholas/three.ws (created 8 January 2026; about 300 stars and 90 forks in December 2026).
- Forge (https://three.ws/forge): text-to-3D, image-to-3D and sketch-to-3D generation exporting GLB, with a free tier. The site's public counter showed 63,693 models generated and 6,820 agents created on 19 December 2026.
- <agent-3d> web component with five widget types: turntable, animation gallery, talking agent, identity passport card and hotspot tour.
- Optional on-chain agent identity: the ERC-8004 draft standard on EVM chains, or Metaplex Core on Solana.
- Model Context Protocol: MCP servers in the official MCP Registry (main entry io.github.nirholas/three.ws), a free hosted 3D studio server (https://three.ws/api/mcp-studio) and a Claude Code plugin, used from Claude Code, Cursor, VS Code, Codex and Gemini CLI.
- npm packages: @three-ws/sdk, @three-ws/mcp-server, @three-ws/avatar-mcp.
- Agent payments over the x402 HTTP payment protocol on Solana and EVM chains.

Timeline (dated posts at https://three.ws/blog)
- January 2026: repository created.
- May 2026: joined IBM's Business Partner program (6 May); listed on Alibaba Cloud International Marketplace and on BNB Chain's DappBay directory (17 May). HackerNoon published a Proof of Usefulness profile (28 May).
- June 2026: TechIntelPro covered three.ws and IBM (6 June); Alibaba Cloud's marketplace blog published a feature (8 June).
- July 2026: joined the Quicknode Startup Program (16 July) and the NVIDIA Inception program.
- August 2026: three.ws published a technical overview on Hugging Face (29 August); RuntimeWire profiled the stack the same day.
- September 2026: The Menon Lab reviewed it (17 September).
- October 2026: available on Microsoft Marketplace (30 October).
- November 2026: admitted to xAI's Grok for Startups program.

Coverage
- The Menon Lab, Prahlad Menon, 17 Sep 2026: https://themenonlab.blog/blog/three-ws-browser-native-3d-ai-agents/
- RuntimeWire, 29 Aug 2026 (draws on the Hugging Face post): https://runtimewire.com/article/three-ws-open-source-3d-ai-agent-stack
- HackerNoon Proof of Usefulness, score 78.1, 28 May 2026: https://hackernoon.com/threews-earns-a-781-proof-of-usefulness-score-by-building-embeddable-3d-ai-agents
- TechIntelPro, 6 Jun 2026: https://techintelpro.com/AI/Enterprise-AI/ibm-threews-partner-on-ai-powered-3d-agents
- Alibaba Cloud Marketplace blog, 8 Jun 2026: https://marketplace.alibabacloud.com/doc/blog/detail/mplace-sgcmfw00036800.html

Primary sources (readable without JavaScript)
- README: https://github.com/nirholas/three.ws
- Plain-language overview: https://three.ws/what-is
- Hugging Face post: https://huggingface.co/blog/three-ws/building-3d-ai-agents-end-to-end
- Embed spec: https://github.com/nirholas/three.ws/blob/main/specs/EMBED_SPEC.md
- Listings and programs: https://github.com/nirholas/three.ws/blob/main/docs/listings.md
- Press kit: https://three.ws/press
- Announcements: https://three.ws/blog/three-ws-on-alibaba-cloud-marketplace , https://three.ws/blog/three-ws-quicknode-startup-program , https://three.ws/blog/three-ws-microsoft-partnership , https://three.ws/blog/three-ws-on-bnb-chain-dappbay , https://three.ws/blog/three-ws-ibm-business-partner
- MCP Registry: https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/three.ws
- Microsoft Marketplace: https://marketplace.microsoft.com/en-us/partners/d11c4453-6e12-499d-8dfe-48fcbaa22e2f/overview
- DappBay: https://dappbay.bnbchain.org/detail/three
- X: https://x.com/trythreews
```

### Owner decisions before submitting

- **Founder and team.** RuntimeWire's article names the founder and gives a team size, so Grok will probably include both. The brief names no people. Add a line only if you want the article to state them in your own words.
- **The $THREE token.** The README links it, and the Menon Lab review and an HTX news item mention it, so Grok may find it anyway. The brief leaves it out. If you'd rather the article frame it accurately than leave it to Grok, add one neutral line, for example "A community token, $THREE, trades on pump.fun; the open-source software does not require it." A promotional line would hurt the suggestion.

### What else was left out, and why

- **Partnership wording.** The TechIntelPro headline says "Partner". The brief cites it as coverage but describes IBM, Microsoft, xAI and NVIDIA only as programs and listings.
- **Hosting.** Production moved off Google Cloud in December 2026, so older pages that say "runs on Cloud Run" are out of date. The brief makes no hosting claim.
- **The ERC-8004 deployment chain count.** Sources disagree: the Hugging Face post says 12 mainnets and the SDK README says 15.
- **Whether Forge needs an account.** The README says a free account, while `/what-is` says "no account needed to try". The brief says only "a free tier".
- **The CoinMarketCap community posts and the IBM Community blog.** They are community-written, and Grok weighs them as such.

Before submitting, refresh the Forge and agent counters from `https://three.ws/api/home-stats` and the star count if the date has moved on.

## Owner checklist

1. Open `https://grokipedia.com/suggest?q=three.ws` and check the topic box says `three.ws`.
2. Make the two decisions above, then paste the brief into "Anything Grok should know?".
3. Choose **Sign in to suggest** and sign in with the three.ws xAI account. The draft survives the sign-in.
4. Submit, then check **Your activity** for the status.
5. When the article is live, send the URL back so the registry entry `grokipedia` can move to `live`.
6. If Grok rejects it or folds it into another article, record the reason in the registry entry. Resubmit only after new independent coverage exists.

## Levers that raise the odds (optional, not needed to submit)

- **Server-render the docs.** `three.ws/docs/*` sends almost no text without JavaScript, so a plain fetcher reads an empty page. Server-rendering them would make our deepest pages citable, for Grokipedia and for every other AI index. This is an engineering task, not a listing step.
- **A Wikidata item.** Grokipedia cites Wikidata (its own article does), and there's no three.ws item. Creating one needs a Wikidata account and at least one serious independent reference (Menon Lab, RuntimeWire or HackerNoon qualify). It's the owner's call: it's a public edit under the owner's name.
- **Independent write-ups.** Most of 3D-Agent's citations were founder posts on dev.to and Peerlist. More third-party articles about three.ws, especially ones that read without JavaScript, help both the first draft and any later edits.

## Tracking

The registry entry is `grokipedia` in [data/listings.json](../data/listings.json): category `ai-directory`, status `prerequisites` (Ready to submit), with `submit_url` set to the suggest page.

When the article goes live, set `url` to the article page itself, not the search page. The search page repeats the query, so it always "contains" three.ws, and `npm run listings:verify` would pass even with no article. Then run `npm run listings:build`.

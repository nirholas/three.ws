# Grokipedia

How Grokipedia takes new articles, where three.ws stands there, and the paste-ready suggestion for a three.ws article.

Researched 2026-12-19. Status and next step are also tracked in the [listings registry](./listings-registry.md) (entry `grokipedia`).

## Where three.ws stands

**No article yet. The suggestion is ready to submit.**

On 2026-12-19:

- `https://grokipedia.com/search?q=three.ws` returned "0 results for three.ws".
- The typeahead API (`/api/typeahead?v=2&query=`) returned no results for `three.ws`, `three ws` or `threews`.
- `https://grokipedia.com/page/Three.ws` returned HTTP 404.
- Grokipedia's `/api/stats` reported 6,092,140 pages.

## How Grokipedia takes new articles

Nobody writes Grokipedia articles directly. You suggest a topic, and Grok decides whether to write it.

1. Open `https://grokipedia.com/suggest?q=three.ws`. The page reads "Suggest an article. What should we cover next?"
2. **Topic** (`title`, 50 characters max). The `?q=` parameter pre-fills it.
3. **Anything Grok should know?** (`description`, optional, 5,000 characters max). The placeholder asks for "Key facts, people, dates, why it matters".
4. Submitting needs a signed-in xAI account (the page says "You'll sign in with your SpaceXAI account; your draft is kept"). Without one, the button reads "Sign in to suggest". The draft is kept in the browser's localStorage while you sign in.
5. The page states the pipeline as: "Grok researches and writes: sources are gathered and the article is drafted", then "Checked, then published: facts are verified against sources before it goes live." Suggestions are followed from **Your activity** (`/activity` in the footer).

Under the hood the form sends `POST /api/create-article-request` with JSON `{ "title", "description" }` and the session cookie. A 401 or 403 sends you to sign in. On success it returns `{ "success": true }`. There is no public API key, so it can't be submitted from a script without the owner's xAI session. Submitting it by hand is the intended route.

Approval is not guaranteed: Grok can decline a suggestion. Third-party guides report review times from a few hours to a few days, and give the statuses In Progress, Processing, Created and Rejected. These are unofficial, and the interface changed when Grokipedia resumed updates in September 2026, so treat them as rough.

What Grok checks a draft against is public sources, so the suggestion carries its own source list. Independent coverage weighs more than our own pages.

### Corrections after publication

Once an article exists, any reader can select a passage and choose **Suggest an edit**. The form takes the corrected text, a "Why this change?" note (1,500 characters max) and source URLs. It sends `POST /api/create-edit-request` and also needs a signed-in account. Use it only to correct facts about three.ws on its own article, with a source.

### Rules for this listing

- Submit the topic once. Duplicate suggestions do not help.
- Do not add three.ws to other Grokipedia articles (three.js, glTF, MCP, ERC-8004 and so on) through edit suggestions. That is self-promotion, and Grok is likely to reject it.
- Say "program member" or "listed on", never "partner", for xAI, NVIDIA and the marketplaces. The brief below follows this.
- Every claim in the brief can be checked at a linked source. Keep it that way when updating it.

## The suggestion (paste-ready)

**Topic:**

```text
three.ws
```

**Anything Grok should know?** (3,815 characters, under the 5,000 limit; paste everything inside the block):

```text
three.ws (written lowercase) is an open-source, browser-native platform for 3D AI agents, released under the Apache-2.0 license. Its tagline is "Give your AI a body." A user can generate a 3D model from text, a photo or a sketch, or bring their own glTF/GLB file; turn it into a rigged, animated avatar; give it a large language model "brain" with memory and tools; optionally register it on-chain; and embed it in any web page with one <agent-3d> HTML tag. Rendering runs in the browser on WebGL using three.js, with no plugins or installs.

Key facts
- Website: https://three.ws. Source code: https://github.com/nirholas/three.ws (repository created 8 January 2026, Apache-2.0, about 300 GitHub stars and 90 forks in December 2026).
- Forge (https://three.ws/forge): text-to-3D, image-to-3D and sketch-to-3D generation that exports GLB files, with a free draft tier. The site's public counter (https://three.ws/api/home-stats) showed 63,693 models generated and 6,820 agents created on 19 December 2026.
- <agent-3d> web component: one tag embeds an interactive 3D agent. Widget types include a turntable, an animation gallery, a talking agent, an identity "passport" card and a hotspot tour.
- Agent identity: optional on-chain registration using the ERC-8004 draft standard on EVM chains, or Metaplex Core on Solana.
- Model Context Protocol (MCP): three.ws publishes MCP servers in the official MCP Registry (main entry io.github.nirholas/three.ws), a free hosted 3D studio server at https://three.ws/api/mcp-studio, and a Claude Code plugin, so AI coding assistants such as Claude Code, Cursor, VS Code, Codex and Gemini CLI can create 3D models and rigged avatars.
- npm packages: @three-ws/sdk, @three-ws/mcp-server and @three-ws/avatar-mcp.
- Payments: agents can pay and be paid per request over the x402 HTTP payment protocol on Solana and EVM chains.

History
- January 2026: GitHub repository created.
- By June 2026: listed on the Alibaba Cloud International Marketplace. Alibaba Cloud's marketplace blog published a feature on 8 June 2026.
- July 2026: joined the NVIDIA Inception startup program and the Quicknode Startup Program.
- October 2026: publisher profile live on Microsoft Marketplace.
- November 2026: admitted to xAI's Grok for Startups program.
- Also listed on BNB Chain's DappBay directory.

Suggested sections: Overview; History; Features (Forge, avatars and animation, the agent-3d web component, agent runtime, MCP servers, on-chain identity, x402 payments); Distribution and programs; Coverage.

Independent coverage
- The Menon Lab, "three.ws: Give Your AI a Body" (Prahlad Menon, 17 September 2026): https://themenonlab.blog/blog/three-ws-browser-native-3d-ai-agents/
- RuntimeWire profile of the open-source stack: https://runtimewire.com/article/three-ws-open-source-3d-ai-agent-stack
- HackerNoon, Proof of Usefulness profile (score 781): https://hackernoon.com/threews-earns-a-781-proof-of-usefulness-score-by-building-embeddable-3d-ai-agents
- Alibaba Cloud Marketplace blog feature: https://marketplace.alibabacloud.com/doc/blog/detail/mplace-sgcmfw00036800.html
- TechIntelPro on IBM and three.ws: https://techintelpro.com/AI/Enterprise-AI/ibm-threews-partner-on-ai-powered-3d-agents

Primary sources
- README and docs: https://github.com/nirholas/three.ws and https://three.ws/docs
- Project write-up: https://huggingface.co/blog/three-ws/building-3d-ai-agents-end-to-end
- Press kit and naming rules: https://three.ws/press
- MCP Registry: https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/three.ws
- npm: https://www.npmjs.com/package/@three-ws/sdk
- Marketplace listings: https://marketplace.alibabacloud.com/products/56724001/sgcmfw00036800.html and https://dappbay.bnbchain.org/detail/three
- Official X account: https://x.com/trythreews
```

### What was left out, and why

- **The $THREE token.** The README links it and the Menon Lab review mentions it, so Grok may find it anyway. The brief is about the open-source platform; whether to describe the token is the owner's call.
- **Partnership claims** (IBM, Microsoft). The TechIntelPro article is cited as coverage. The brief itself says "listed on" and "program", not "partner".
- **The founder's name and the legal entity.** Public sources name only the GitHub account `nirholas`.
- **Hosting.** Production moved off Google Cloud in December 2026, so older docs that say "runs on Cloud Run" are out of date. The brief makes no hosting claim.
- **The ERC-8004 deployment chain count.** Sources disagree (12 in the Hugging Face post, 15 mainnets in the SDK README).

Before submitting, refresh the Forge and agent counters from `https://three.ws/api/home-stats` and the star count from GitHub if the date has moved on.

## Owner checklist

1. Open `https://grokipedia.com/suggest?q=three.ws` and check the topic box says `three.ws`.
2. Paste the brief above into "Anything Grok should know?".
3. Choose **Sign in to suggest** and sign in with the three.ws xAI account (the one used for Grok for Startups, if it's the same login). The draft survives the sign-in.
4. Submit, then check **Your activity** on Grokipedia for the status.
5. When the article is live, send the URL back so the registry entry `grokipedia` can move to `live` (set `url` to the article page; see below).
6. If Grok declines it, record the reason in the registry entry. Resubmit only after new independent coverage exists.

## Tracking

Registry entry `grokipedia` in [data/listings.json](../data/listings.json): category `ai-directory`, status `prerequisites` (Ready to submit), `submit_url` set to the suggest page.

When it goes live, set `url` to the article page itself, not the search page: the search page echoes the query, so it would always "contain" three.ws and `npm run listings:verify` would pass even with no article. Then run `npm run listings:build`.

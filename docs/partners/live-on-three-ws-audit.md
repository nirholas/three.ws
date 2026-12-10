# "Live on three.ws": the integration post audit

Every third-party MCP server, API and tool that a three.ws agent can reach is a possible post
of the form "X is live on three.ws", with a short demo filmed against production. This page
lists all of them, says which can be filmed today, which need an account or a deploy first,
which have already been announced, and what order to post them in.

Audited on 2026-12-10 against the code, [data/mcp-catalog.json](../../data/mcp-catalog.json),
[data/listings.json](../../data/listings.json) and the partner registry in
[data/x-content/partners/](../../data/x-content/partners/). Nothing here has been posted.
Posting is an owner-approved step.

Part two of this audit covers market-data, on-chain and wallet vendors. It names third-party
crypto projects, so it waits for the owner's approval before it is committed.

## The short version

| Bucket | Count | Can it be filmed today? |
|---|---|---|
| Free lookups at public sources (new on 2026-12-10) | 19 tools, 18 organisations | After the next deploy. No account needed. |
| Third-party MCP servers with no sign-in | 14 hosted, 10 local | 5 hosted ones are on production now, 9 more after the next deploy. |
| Third-party MCP servers that need your account at the vendor | 60 by OAuth, 8 by key | Yes, once someone signs in with a real account at that vendor. |
| AI vendors inside the product (models, speech, images, 3D, search, mail) | 30 | Only where a lane demonstrably serves. See the rule in that section. |
| Free public sources behind the paid services and the globe | 19 | Yes. They are on production. |
| three.ws MCP servers that wrap one vendor | 9 | Yes for the hosted ones. |
| The mirror post, "three.ws is live on X" | More than 40 integrations built | Only the ones whose listing is live. Most wait on an owner step. |

Four findings matter more than the table:

1. **The first Solana post is ready to film after one deploy.** The Solana Developer MCP
   server, run by the Solana Foundation, is in the catalog with no sign-in. It is the right
   opener: the home chain, a keyless demo, and an organisation whose audience is ours.
2. **Three of the new integrations belong to companies already in the daily partner series.**
   OpenAI Docs, Microsoft Learn and AWS Knowledge are official, keyless MCP servers from
   OpenAI, Microsoft and AWS. They can run as new features inside the existing spotlight
   series, which already has the wording rules for each company. Microsoft Learn and AWS
   Knowledge are on production today.
3. **"Live on three.ws" is accurate for a vendor's own MCP server, and needs care for a public
   API.** See the wording rule below. Getting this wrong is the one way this series can hurt.
4. **Several things the site already claims are not true yet** and should be fixed before any
   post points at them. They are listed under "Fix before posting".

## The wording rule

A post of this kind makes one claim: an agent on three.ws can use this vendor's server or
data, and here is a film of it doing so. It never claims a relationship.

| Situation | Say | Never say |
|---|---|---|
| The vendor publishes an official MCP server and it is in the catalog | "Stripe's MCP server is live on three.ws" | "Stripe partners with three.ws", "Stripe on three.ws" with their logo |
| A three.ws tool reads the vendor's public API | "three.ws agents can now read GitHub", "GitHub lookups are live on three.ws" | "GitHub is live on three.ws" (it reads as if GitHub shipped something) |
| The source is a government or an international body | "CVE records from the NIST vulnerability database" | Anything that reads as endorsement, and never a tag |
| The data reaches us through another party's API | Name the data and the carrier: "European Central Bank reference rates" | "The ECB is live on three.ws" (the rates arrive through Frankfurter, an open-source service) |
| The vendor is in the partner registry | Use that partner's designation word for word and its `forbidden` list | Anything outside the registry file |

Rules that apply to every post:

- **Film it first.** The series only announces what it has watched working against
  production, the same rule as the [daily partner spotlight](../x-partner-series.md).
- **Names in text, no logos**, unless the vendor's brand page allows the use. Each vendor
  publishes one.
- **No tag unless the owner decides to tag.** A tag puts our name next to theirs.
- **Carry the source's own terms.** The ones that apply here:
  - NIST asks every user of its API to show: "This product uses the NVD API but is not
    endorsed or certified by the NVD."
  - The FDA's label data comes with its disclaimer: it is reference text, not medical advice.
  - NASA's media rules forbid any suggestion that NASA endorses a product, and its insignia
    is not for third-party use.
  - Wikipedia and Stack Overflow text is licensed CC BY-SA, so a film that shows it shows
    the link to the article or question.
  - Hacker News search is Algolia's HN Search API. Apple's source is the App Store search
    API, so the post is about App Store search, not about Apple.
- **One coin.** A demo never features a token other than $THREE.

## Bucket 1: free lookups at public sources

Shipped on 2026-12-10 ([docs](../public-data-tools.md)). Nineteen tools in agent chat and on
the hosted MCP server, with no account, key or payment. They reach production with the next
deploy. Each row is one post; rows that share a vendor can be one post.

| Post subject | Tool | Demo prompt to film | What the film proves |
|---|---|---|---|
| GitHub | `github_repo`, `github_search` | "Compare the stars, open issues and latest release of three.js and Babylon.js." | Two live repository records, side by side |
| npm | `npm_package` | "How many downloads did three get last week, and what is its licence?" | Live registry record and a weekly download count |
| Python Package Index | `pypi_package` | "What Python does the latest requests release need?" | Version, date and required Python |
| Hugging Face | `huggingface_models` | "Which image-to-3D models have the most downloads?" | Ranked models with downloads and licences |
| Docker | `docker_image` | "What are the newest nginx tags, and do they support arm64?" | Tags with architectures and pull count |
| Stack Overflow | `stack_overflow_search` | "Find the accepted answer on loading a glTF file in three.js." | Questions with score and accepted status |
| Hacker News | `hacker_news` | "What is on the front page of Hacker News about AI agents?" | Today's stories with points and links |
| Google OSV.dev | `package_vulnerabilities` | "Does django 5.2.0 have known vulnerabilities, and which version fixes them?" | Advisories sorted by severity with fixed versions |
| NIST vulnerability database | `cve_lookup` | "Is Log4Shell on the CISA known-exploited list?" | CVSS score, vector and the exploited flag |
| Google Public DNS | `dns_lookup` | "What are the MX and TXT records for example.com?" | Live records with TTLs and the DNSSEC result |
| Wikipedia | `wikipedia` | "Summarise the article on photogrammetry, with the link." | Lead summary, link and last edit time |
| US National Library of Medicine | `pubmed_search` | "Find recent trials on semaglutide and heart failure." | Papers with journal, date and DOI |
| US Food and Drug Administration | `drug_label` | "What does the label for ibuprofen warn about?" | The official label sections |
| NASA | `nasa_images` | "Show me photographs from Apollo 11." | Real photographs with dates and centres. The best-looking reel of the set. |
| World Bank | `world_bank_indicator` | "Compare GDP per person in Japan, Germany and Brazil over five years." | A small table of official figures |
| US Treasury | `us_national_debt` | "What is the US national debt today, and how much did it change this month?" | The figure to the penny with the change |
| European Central Bank reference rates | `fx_rates` | "Convert 250 US dollars to euros and yen at today's reference rate." | Dated rates and the conversion |
| App Store search | `app_store_search` | "What is the rating of Signal on the App Store?" | Publisher, rating and rating count |

Reach and credibility are different things here. The developer sources (GitHub, npm, Hugging
Face, Docker, Stack Overflow, Google OSV.dev) have developer-relations accounts that share
integrations, so they are reach posts. The government and international sources will never
share a post, and are still worth one each: "an agent that cites the FDA label" is a
credibility claim few agent platforms can film.

## Bucket 2: third-party MCP servers with no sign-in

These are the cleanest demos in the catalog: open [/mcp-integrations](/mcp-integrations),
press Connect, ask a question, and the agent calls the vendor's own server. Documentation:
[MCP integrations](../mcp-integrations.md).

| Server | Run by | On production now? | Demo prompt |
|---|---|---|---|
| Solana Developer | Solana Foundation | After the next deploy | "How do I close a token account safely in an Anchor program?" |
| OpenAI Docs | OpenAI | After the next deploy | "What changed in the Responses API for tool calls?" |
| Claude Docs | Anthropic | After the next deploy | "How does prompt caching price a cache write?" |
| xAI Docs | xAI | After the next deploy | "How do I call live search from the xAI API?" |
| Model Context Protocol Docs | Model Context Protocol | After the next deploy | "What does the specification say about tool annotations?" |
| LangChain Docs | LangChain | After the next deploy | "How do I add a checkpoint store to a LangGraph agent?" |
| Wikidata | Wikimedia Deutschland | After the next deploy | "Which programming languages were first released in 1995?" |
| Manifold Markets | Manifold | After the next deploy | "What probability does Manifold give for a crewed Moon landing before 2030?" |
| Kiwi.com Flights | Kiwi.com | After the next deploy | "Find the cheapest flight from Lisbon to Singapore next month." |
| Microsoft Learn | Microsoft | Yes | "How do I deploy a container to Azure Container Apps?" |
| AWS Knowledge | Amazon Web Services | Yes | "Which regions have Bedrock AgentCore?" |
| Cloudflare Docs | Cloudflare | Yes | "How do Durable Objects handle alarms?" |
| DeepWiki | Cognition | Yes | "Explain how the renderer in mrdoob/three.js is structured." |
| GitMCP | GitMCP (community) | Yes | "Read the README of a public repository and summarise the install steps." |

Ten more entries run on the user's own machine (Filesystem, Git, Fetch, Time, Memory,
Sequential Thinking, Playwright from Microsoft, MongoDB, Brave Search, Kubernetes). They need
the desktop app, so the film is harder and the audience smaller. Playwright and MongoDB are
the two worth a post.

## Bucket 3: third-party MCP servers that need an account at the vendor

Sixty-eight entries. Every one is the vendor's own official server, so "X's MCP server is live
on three.ws" is accurate for all of them. The film needs a real account at the vendor, signed
in by a person. Use a test workspace: the film shows the account's data.

Ordered by how far a post is likely to travel and how clean the demo is:

| Tier | Vendors | Why |
|---|---|---|
| First | GitHub, Stripe, Notion, Linear, Figma, Slack, Sentry, Supabase | Large developer audiences, test modes or free tiers, and a one-sentence demo each ("open an issue", "create a payment link in test mode", "turn this Figma frame into a 3D scene") |
| Second | Atlassian (Jira and Confluence), Vercel, Netlify, Cloudflare (four servers), PostHog, Canva, Zapier, HubSpot, PayPal, Airtable, Hugging Face (key) | Big names with a slower or less visual demo |
| Third | Neon, Prisma, Grafana Cloud, Honeycomb, Axiom, PagerDuty, Amplitude, Mixpanel, GitLab, Buildkite, Semgrep, Socket, Pulumi, Miro, Gamma, Webflow, Wix, Sanity, Square, Plaid, Intercom, Resend, Attio, Close, monday.com, ClickUp, Asana, Todoist, Box, Dropbox, Cal.com, Granola, Fireflies.ai, Krisp, Jam, Apify, Tavily, Globalping, Stytch | Worth one roundup post per category rather than one each |
| By key | Context7 (Upstash), Ref, Postman, Firecrawl, Exa, Render, Mercado Pago | The same, with a pasted key instead of a sign-in |

Six of these (GitHub, Slack, HubSpot, PagerDuty, Box and Asana) do not let a client register
itself. Their sign-in button appears only when the deployment holds a three.ws app at that
vendor, set as `MCP_OAUTH_<VENDOR>_CLIENT_ID`. Check the button on
[/mcp-integrations](/mcp-integrations) before planning a film around one. GitHub and PagerDuty
also accept a pasted token, so they can be filmed either way.

The strongest demos in this bucket are the ones only three.ws can film: an avatar that reads
a Figma frame, a 3D agent that opens a Linear issue by voice. Lead with the agent's body, not
with the tool call.

## Bucket 4: AI vendors inside the product

These are not connections a user makes. They are what the product runs on, so the honest post
is "what answers when you talk to an agent", and it is only true for a lane that serves.

| Layer | Vendors in the code |
|---|---|
| Agent chat models | Anthropic, Google (Vertex AI and Gemini), OpenAI, xAI, Groq, Cerebras, OpenRouter, NVIDIA NIM, SambaNova, Mistral, Z.ai, Hugging Face, Kilo Code, OVH AI Endpoints, Cloudflare Workers AI, Pollinations, LLM7, SiliconFlow, IBM watsonx |
| Search and reading | Google Search grounding through Vertex AI, DuckDuckGo, and optional Brave, Exa, Serper and Tavily in the fact checker |
| Speech | NVIDIA Magpie (speech out) and NVIDIA Riva (speech in), with Google as the fallback |
| Images | NVIDIA FLUX, Google Imagen, Hugging Face, Pollinations, Replicate |
| 3D generation | Meshy, NVIDIA TRELLIS and Cosmos, Hyper3D Rodin, Stability AI, Tripo, plus the self-hosted engines |
| Mail and domains | Resend, Google Cloud Domains |

**Rule for this bucket: measure before posting.** "The default is configured as X" is not
proof that X serves. A post names a model or engine vendor only with a number read from
production that day (requests served, median latency), the way the partner series quotes its
reads. NVIDIA, Google Cloud, OpenAI and IBM are already in the partner registry and their
posts go through it. For the rest, the best post is one roundup: "nineteen model providers
stand behind every three.ws agent, and it keeps answering when any of them is down", filmed
with the provider health view.

## Bucket 5: free public sources already in the product

On production now. The first group is sold per call through the paid services; the second
feeds the globe for free. Both can be filmed today.

| Source | Where it shows up | Access |
|---|---|---|
| Project Gutenberg, Gutendex, Open Library | Book search and reading | Paid per call |
| UK National Grid ESO carbon intensity | Carbon now, best time to run a job | Paid per call |
| RDAP and the IANA registry | Domain availability | Paid per call |
| GDELT | News wire pulse and query, and the globe | Paid per call, and free on the globe |
| OpenStreetMap (Overpass) | Place search and detail | Paid per call |
| Crossref, Semantic Scholar, arXiv | Research search, papers, bibliographies | Paid per call |
| MBTA | Transit planning and delays | Paid per call |
| US National Weather Service, Open-Meteo | Weather forecast and go or no-go decisions | Paid per call |
| USGS earthquakes, NASA EONET, GDACS, IODA (Georgia Tech), World Bank | [The globe](/globe) | Free |

Post angle: these are the "an agent paid a tenth of a cent for this answer" demos. One film
per service family, showing the question, the payment receipt and the answer. They show the
payment rail on Solana doing real work, which no free-tool post can.

## Bucket 6: three.ws MCP servers built around one vendor

| Server | Vendor | State |
|---|---|---|
| `ibm-x402-mcp` (hosted at `/api/ibm-mcp`) and `@three-ws/ibm-watsonx-mcp` | IBM watsonx and Granite | In the partner series |
| `@three-ws/alibaba-cloud-mcp` | Alibaba Cloud (Qwen on your own key) | In the partner series |
| `@three-ws/audio-mcp`, `@three-ws/vision-mcp` | NVIDIA (Audio2Face lipsync, vision models) | In the partner series |
| `/api/mcp-studio`, `/api/mcp-chatgpt` | OpenAI (ChatGPT app and Apps SDK) | In the partner series |
| `/api/mcp-grok` | xAI (Grok Bot connector) | xAI posts of 2026-11-25 and 2026-11-27 |
| `@three-ws/home-mcp` | Home Assistant | Changelog only. A good film: an avatar turns the lights off. |
| `@three-ws/blender-mcp` | Blender, Poly Haven | Changelog only. Confirm the listing state first (see below). |
| `@three-ws/brain-mcp` | One router over seven model vendors | No post yet |

## Bucket 7: the mirror post, "three.ws is live on X"

More than forty integrations are built that put three.ws inside someone else's product. Most are
finished in the repository and wait for one owner step (a store submission, an account, a
pull request). [Listings and distribution](../listings.md) and the
[pipeline](./opportunities.md) track each one, so this page only sorts them by what can be
posted.

| State | Integrations |
|---|---|
| Listing is live, post is accurate today | Microsoft Marketplace, Alibaba Cloud Marketplace, the official MCP Registry, PulseMCP, Glama, LobeHub MCP, MCP Market, Claude Marketplaces, Hugging Face (organisation), Visual Studio Marketplace and Open VSX (publisher pages), Home Assistant (custom repository) |
| Built, one owner step from a post | Zapier, Make, n8n, Slack, Notion, Linear, Airtable, Basecamp, Supabase, Docker MCP Catalog, Cursor, Gemini CLI, Dify, Hermes, Raycast, Zed, Poe, ClawHub, EmDash, Modly, Framer, Webflow, WordPress, Premiere Pro, NVIDIA Omniverse, LiveKit, Pipecat, Chrome, Edge and Firefox extensions, the Microsoft 365 and Power Platform set, the iOS app |
| State unclear, confirm before any post | Blender extension, ComfyUI node pack, Figma plugin |

Each row in the second line is a ready post the day its listing goes live. They are the
highest-reach posts on this page, because the platform has a reason to share them.

## Already announced

Do not present these as new. A second post needs a new feature and a new film.

| Company | Where |
|---|---|
| IBM, Alibaba Cloud, AWS, Google Cloud, Microsoft, NVIDIA, OpenAI, HackerNoon | Blog post each, and a file in the partner registry |
| xAI | Grok for Startups posts of 2026-11-25 and 2026-11-27 |
| GitHub | Open Source Friday |
| The official MCP Registry | Blog post |

Mentioned in a changelog title only, never given a post: Zapier, Make, n8n, Supabase, Linear,
Notion, Airtable, Basecamp, Slack, Hermes, Cursor, Dify, the Docker MCP Toolkit, Raycast,
Premiere Pro, Omniverse, LiveKit, Pipecat, WordPress, Framer, Webflow, Modly, Home Assistant,
ElevenLabs, LobeChat and the Power Platform. No announcement of any kind: Figma, ComfyUI, Zed,
Poe, the Gemini CLI extension, the Hugging Face Space, Cloudflare and Replicate.

## The first ten posts

Ordered by reach, by how clean the film is, and with the home chain first.

| # | Post | Film | Blocked on |
|---|---|---|---|
| 1 | The Solana Foundation's developer MCP server is live on three.ws | Connect it, ask the Anchor question, show the answer citing the Solana docs | Next deploy |
| 2 | three.ws agents can now read GitHub | The three.js and Babylon.js comparison, spoken by an avatar | Next deploy |
| 3 | Microsoft Learn, in the partner series | Connect, ask the Azure question | Nothing. A new feature in `microsoft.json`. |
| 4 | AWS Knowledge, in the partner series | Connect, ask the regions question | Nothing. A new feature in `aws.json`. |
| 5 | OpenAI Docs, in the partner series | Connect, ask the Responses API question | Next deploy, then a new feature in `openai.json` |
| 6 | Agents that check before they install: Google OSV.dev and the NIST database | "Does django 5.2.0 have known vulnerabilities?" then the Log4Shell question | Next deploy |
| 7 | Hugging Face lookups are live on three.ws | The image-to-3D ranking, then generate a model with one of the open engines | Next deploy |
| 8 | Stripe's MCP server is live on three.ws | An agent creates a payment link in test mode | A Stripe test account |
| 9 | The package desk: npm, PyPI and Docker Hub | Three questions, three live answers, one take | Next deploy |
| 10 | An agent that shows its sources: NASA, Wikipedia, the FDA, the World Bank | Four questions, each answer naming its source | Next deploy |

After these: Notion, Linear and Figma (one each, with test workspaces), the docs desk roundup
(Anthropic, xAI, LangChain and the Model Context Protocol docs servers), and one paid-service
film per family from bucket 5.

## Running the series

The daily partner spotlight is the model: a registry file per subject, a scenario filmed
against production, facts with evidence, and a lint that rejects overstatement
([how it works](../x-partner-series.md)). Two routes from here:

- **Posts 3, 4 and 5 fit the existing series as it is.** Add one feature to the partner's
  file in [data/x-content/partners/](../../data/x-content/partners/) with the catalog page as
  its surface, run `npm run x:partners -- check`, then
  `npm run x:partners -- one --partner <id> --feature <id> --dry-run`. That series releases
  posts by policy behind the veto window, so adding a feature is itself a publishing decision
  and is left to the owner.
- **Everything else needs its own series**, because the partner series requires a programme
  designation and these subjects have none. The registry shape is the same with one change:
  `designation` is replaced by `relationship`, one of `official-server` (the vendor's own MCP
  server) or `public-api` (a three.ws tool reads their public API), and the lint enforces the
  wording table above for each. The slot, the reel pipeline, the claims ledger and the
  approval step are reused unchanged. It should start in owner-approved mode, not released by
  policy.

Nothing in bucket 1 or the nine new servers can be filmed until production has them. They
ship with the next deploy.

## What to add next

Forty-nine free, keyless APIs from well-known organisations were probed on 2026-12-10.
Forty-one answered. Nineteen became tools. The rest:

| Source | Probe result | Decision |
|---|---|---|
| Google deps.dev (dependency graphs, licences, scorecards) | Answered | Next. Pairs with `package_vulnerabilities`. |
| CISA known exploited vulnerabilities catalogue | Answered (2 MB file) | Next, as a cached list. `cve_lookup` already reports the flag per CVE. |
| Internet Archive Wayback Machine | Answered in 7.6 s | Next, with a longer timeout. "What did this page say in 2019?" is a strong demo. |
| OpenAlex, arXiv, Open Library, Open-Meteo, the National Weather Service, USGS | Answered | Left to the paid services and the globe, which already cover them |
| European Central Bank data portal | Answered in 6.4 s | Not used. The reference rates come through Frankfurter in half a second. |
| NASA picture of the day (shared demo key) | Timed out | Not used. `nasa_images` covers NASA. |
| IMF data | Refused automated access (403) | Not used |
| Google Books | Shared quota exhausted (429) | Not used without a key |
| The Metropolitan Museum of Art | Gone (410) | Not used |
| Library of Congress, crt.sh, SpaceX | Timed out | Not used |
| US SEC EDGAR | Not built | Out of scope for the product |

A source qualifies when a trusted organisation runs it, it needs no key, its terms allow
automated use, and it answered reliably. The recipe for adding one is in
[Public data tools](../public-data-tools.md#add-a-tool-to-the-family). For third-party MCP
servers the bar is in [MCP integrations](../mcp-integrations.md): official, vetted live by
`node scripts/vet-mcp-integrations.mjs`, and inside the catalog's scope.

## Fix before posting

Fixed during this audit:

| Problem | Fix |
|---|---|
| Socket's server had started to demand sign-in while the catalog listed it as keyless, so Connect failed | The entry now offers Socket's sign-in. It passes the live vetting again. |
| Asana retired the address the catalog pointed at (it answered 410) | The entry points at Asana's current server. That server needs a three.ws app registered at Asana before Connect is offered, so Asana is not filmable until the app exists. |
| The server count was 55 in [docs/mcp.md](../mcp.md) and 56 in [STRUCTURE.md](../../STRUCTURE.md) | Both now read the checked count: 56 (11 hosted, 45 on npm). |
| [docs/mcp.md](../mcp.md) said every server is in the MCP registry | `hq-mcp` has no registry manifest. The page now says so. |

Still open:

| Problem | Where | Why it matters |
|---|---|---|
| A changelog title says three.ws is listed on Smithery and mcp.so | [data/changelog.json](../../data/changelog.json), against [data/listings.json](../../data/listings.json) | The registry records both as not listed. The live directories are the official MCP Registry, PulseMCP, Glama, LobeHub MCP, MCP Market and Claude Marketplaces. A post should name only those. |
| Blender and ComfyUI: the READMEs say published, the structure map says in-repo | [integrations/blender](../../integrations/blender), [integrations/comfyui](../../integrations/comfyui) | Confirm the listing pages before either is announced. |
| The Figma plugin folder holds a manifest and nothing else | [integrations/figma](../../integrations/figma) | It is not a finished integration. Figma's own MCP server (bucket 3) is the Figma post. |

## Related

- [The daily partner spotlight](../x-partner-series.md): the series these posts extend.
- [Partner shoutout playbook](../partner-shoutout-playbook.md): how to earn a share without asking for one.
- [Partnership and listing pipeline](./opportunities.md): the next action on every listing.
- [Public data tools](../public-data-tools.md) and [MCP integrations](../mcp-integrations.md): the two surfaces behind buckets 1 to 3.

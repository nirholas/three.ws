# Co-marketing push, December 2026

The IBM Partner Plus playbook, applied to every other program: find the route a partner uses to get promoted, write the ask, and send it with the application or membership it rides on. This page has the asks we can send now: 19 programs new to the tracker on 2026-12-10, plus promotion routes for 7 programs we already belong to. Every route was checked on the program's own pages on 2026-12-10. If a route came only from a third party, the entry says so.

The tracker holds the scores and statuses: [big-tech-programs.md](./big-tech-programs.md), [ai-programs.md](./ai-programs.md), [motion-programs.md](./motion-programs.md) and the cross-sector [promotion-programs.md](./promotion-programs.md). Record each send with `npm run programs -- --log <id> --action "..." --status submitted`.

## Before sending anything

- **Production must answer 200.** On 2026-12-10, `https://three.ws/` and `/.well-known/agent-card.json` returned 503 because the GCP billing account is closed. Nearly every ask below links a live URL, and the A2A list, Khronos and three.js reviewers will open those links. Reopen billing first, then check with `curl -sI https://three.ws/.well-known/agent-card.json`.
- **Fill the `[refresh: ...]` fields on the day you send.** `npm run partners:proof` prints the current numbers.
- **Never claim a tier, designation or membership we do not hold.** three.ws runs on Google Cloud, so never write that it runs on AWS or Azure. Use the safe AWS sentence in [docs/partners.md](../partners.md#amazon-web-services): three.ws is an AWS Partner, and the Marketplace listing is coming.

## Send order

Free routes, sorted by score and then by date. "Owner" means only the owner can send it: it is a post, a form or an email from the company.

| # | Program | Route | Promotion | Tracker id |
|---|---|---|---|---|
| 1 | AGNTCon + MCPCon NA 2027 CFP | Sessionize, **closes 2027-01-18** | Stage at the main MCP and A2A event | `agntcon-mcpcon-na-2027-cfp` |
| 2 | A2A protocol partners list | GitHub PR, prepared below | Listing on a2a-protocol.org | `a2a-protocol-partners-list` |
| 3 | Khronos glTF Ecosystem Explorer | Web form | Official glTF tools directory | `khronos-gltf-ecosystem-explorer` |
| 4 | Khronos glTF Industry Support | Email | Logo on khronos.org/gltf | `khronos-gltf-industry-support-list` |
| 5 | three.js forum Showcase | Forum post | Considered for the threejs.org homepage | `threejs-showcase-forum` |
| 6 | Khronos guest blog | Email pitch | Byline post plus Khronos social | `khronos-guest-blog` |
| 7 | GitHub MCP catalog and Open Source Friday | Discussion post and issue | github.com/mcp listing, livestream | `github-mcp-registry` |
| 8 | Metaverse Standards Forum | Free Participant sign-up | Directory, Speakers Bureau | `metaverse-standards-forum-participant` |
| 9 | Hugging Face | Self-serve link, then email | Spaces of the Week, social | `hugging-face-hugging-face-org-spaces-and` |
| 10 | E2B for Startups | Email | Featured startups, guide | `e2b-e2b-for-startups` |
| 11 | Google for Startups Cloud | Startup Success Manager | Success story, social | `google-for-startups-cloud` |
| 12 | Alibaba Cloud Marketplace | BDM email | Home-page logo, co-branded posts | `alibaba-cloud-marketplace` |
| 13 | AWS APN Demand Center | Partner Central | Co-marketing campaigns, MDF | `aws-partner-central-demand-center-mdf` |
| 14 | Sketchfab | Help Center | Staff Picks, Partners Directory | `sketchfab-sketchfab-data-download-and-viewer-apis` |
| 15 | Meta Quest Browser new tab | fb.me/ntp form | Four weeks at the top of the WebXR shelf | `meta-quest-browser-new-tab-webxr` |
| 16 | Google ADK recipes and Agent Garden | Proposal issue, CLA | Agent Garden gallery | `google-adk-recipes-agent-garden` |

Gated on a step we have not taken: Google Cloud AI Agent Ecosystem and Gemini Enterprise validation (needs Partner Network enrolment), Microsoft for Startups co-marketing (needs Founders Hub), Microsoft Reactor (needs a Microsoft contact), Google ISV Startup Springboard (needs funding that meets its thresholds), AWS Startup Showcase (needs Activate Credits and an AWS-hosted product), Google Cloud Next 2027 and GitHub Universe 2027 (no call is open yet).

Paid decisions for the owner: Khronos Associate membership (USD 220 per employee, minimum USD 4,000 a year), AAIF membership (official price not published; third parties report about USD 10,000 for Silver under 100 employees), Alibaba co-sell (needs Marketplace exclusivity and 3 customer wins) and Frontier Accelerate Premium (USD 1,550 a year).

## 1. AGNTCon + MCPCon North America 2027 talk

Submit at https://sessionize.com/agntcon-mcpcon-north-america-2027/ by **2027-01-18**. The page shows the deadline as PST, but Sessionize shows PDT, so submit a day early. The event runs 2027-04-28 to 29 at Moscone Center in San Francisco. The CFP bans sales pitches, so the talk covers what we learned building on the protocols. Accepted speakers get a pass and two guest passes.

**Format:** 5 minute live demo (also submit the 25 minute session; each person can submit up to three).

**Title:** Serving rigged 3D agents over MCP and A2A: what the protocols needed

**Abstract:**

> Most MCP and A2A servers return text. Ours returns bodies: a prompt or a photo goes in, and a rigged, animated glTF avatar comes out, ready to embed on any web page. Building that on both protocols raised problems that text agents never meet. A model takes minutes to generate, so the work runs as a long task rather than one call. A finished avatar is a large binary artifact, not a message. A free tool and a paid tool share one server. One agent card has to serve A2A 1.0 and 0.3 clients at the same time. This session walks through the open-source implementation: how the A2A skills reuse the MCP studio server's generation client and safety checks, how the agent card advertises both protocol versions, how we validate glTF before a client renders it, and what we would change in each spec. Live demo: an MCP client asks for a character, and the same skill is called again from an A2A client.

**Track:** Agent Interfaces and Interaction (alternate: the A2A project track).

**Proof links:** https://three.ws/docs/a2a-agent, https://github.com/nirholas/three.ws (Apache-2.0), registry entries `io.github.nirholas/threews-3d-studio-free` and `io.github.nirholas/three.ws`.

## 2. A2A protocol partners list (PR prepared)

The list is at https://a2a-protocol.org/latest/partners/ (source: `a2aproject/A2A`, `docs/partners.md`). The partner guide in open PR #2450 asks for a public A2A proof, an agent card that advertises A2A 1.0 and the `a2a` CLI command used to check it. Our card meets that today: `a2a` v0.5.0 (the official CLI, release v0.5.0, checksum verified) read the repo's `public/.well-known/agent-card.json` on 2026-12-10 and reported `JSONRPC (A2A v1.0)` as its first interface, `JSONRPC (A2A v0.3.0)` second, streaming enabled, and five skills. The only thing missing is a production card URL that answers 200.

Run this once production serves the card (it needs the owner's yes, because it opens a public PR):

```bash
export PATH=$HOME/.local/bin:$PATH
a2a card get https://three.ws        # must print the card, not a 503
gh repo fork a2aproject/A2A --clone=false
git clone --depth 1 https://github.com/nirholas/A2A /tmp/a2a-partner && cd /tmp/a2a-partner
git checkout -b add-three-ws-partner
python3 - <<'PY'
p = 'docs/partners.md'
lines = open(p).read().split('\n')
entry = '- [three.ws](https://three.ws/docs/a2a-agent)'
items = [i for i, l in enumerate(lines) if l.startswith('- [')]
at = next((i for i in items if lines[i][3:].lower() > 'three.ws'), items[-1] + 1)
lines.insert(at, entry)
open(p, 'w').write('\n'.join(lines))
PY
git diff
git commit -am "docs: add three.ws to partners list"
git push origin add-three-ws-partner
gh pr create -R a2aproject/A2A --head nirholas:add-three-ws-partner --title "docs: add three.ws to partners list" --label no-issue --body-file - <<'MD'
Adds **three.ws** to the partners list.

three.ws is an open-source (Apache-2.0) platform for 3D AI agents. Its A2A agent generates 3D models from text, validates and inspects glTF/GLB files, searches a public avatar gallery and serves a paid service catalog over A2A JSON-RPC.

- Public proof of A2A usage: https://three.ws/docs/a2a-agent (source: https://github.com/nirholas/three.ws/blob/main/docs/a2a-agent.md)
- Agent card: https://three.ws/.well-known/agent-card.json (A2A 1.0 interface, 0.3.0 kept as a secondary interface for existing clients)
- Card check: `a2a card get https://three.ws` with a2a CLI v0.5.0

- [x] My company builds a product or service on A2A.
- [x] My landing page is public and explains my A2A services.
- [x] I have a public proof of A2A usage (docs).
- [x] My agent card resolves and advertises A2A 1.0.
- [x] I added one line to `docs/partners.md`, in alphabetical order.
- [x] Every link in the change returns an accepted status.
MD
```

The line goes between `- [The artinet project]` and `- [Think41]`. The script finds that spot itself, because the list is case-insensitive alphabetical. Reviewers mark a PR stale after 14 days without a reply, so watch it with `gh pr view -R a2aproject/A2A <n>`. After it merges, run `npm run programs -- --log a2a-protocol-partners-list --action "Listed on a2a-protocol.org/latest/partners" --status member --ref <pr url>`.

## 3. Khronos: three free routes

**Ecosystem Explorer.** Submit at https://ecosystem.khronos.org/submit/. The form blocked our fetcher (HTTP 403), so open it in a browser. Suggested entry:

- Name: three.ws
- Type: application, web component, MCP server
- Tasks: generate, view, rig, animate, validate, export
- Description: Open-source platform that turns a prompt or photo into a rigged, animated glTF avatar, renders it in the browser through an embeddable `<agent-3d>` web component built on three.js, and validates and inspects glTF/GLB files over MCP and A2A.
- License: Apache-2.0. Repo: https://github.com/nirholas/three.ws. Site: https://three.ws

**Industry Support logo.** Email `webservices@khronosgroup.org` with the subject `glTF Supporter Request`:

> Hello, three.ws would like to be listed among the organizations that support glTF. glTF is our native format end to end: every model and avatar we generate is written as GLB, compressed with meshopt, rigged with a glTF skin and animated with glTF animation channels. Our viewer loads glTF directly, and our MCP and A2A servers expose a public glTF validation and inspection tool. The project is open source under Apache-2.0 at https://github.com/nirholas/three.ws. Our logo is attached (SVG and 512 px PNG). Thank you, [name], three.ws

Attach `public/brand/three-full.svg` and `public/brand/three-ws-app-icon-512.png`.

**Guest blog.** Email `blog@khronos.org` with a topic and an abstract. Posts are capped at 800 words and must be brand-agnostic. The guidelines page is undated, so the first email also asks whether that address still takes pitches.

> Hello, would the Khronos blog be interested in a guest post titled "From a prompt to a rigged glTF avatar: what skins and animation channels made possible"? Abstract: generative 3D usually stops at a static mesh. To make the output usable as a character, we write every result as GLB with a glTF skin, retarget motion onto it as glTF animation channels and compress it with meshopt, so any glTF viewer can play it without a custom runtime. The post (about 600 words) covers the three parts of glTF that made this work, the two places where we had to work around the format, and how we validate files before a browser renders them. It is a technical story, not a product pitch. Is blog@khronos.org still the right address for pitches? Thank you, [name], three.ws

## 4. three.js forum Showcase

Post once at https://discourse.threejs.org/c/showcase/7. The category says showcase posts are considered for the threejs.org homepage. Post one thread per project, and update that thread for later releases.

**Title:** three.ws: text or photo to a rigged, talking 3D agent you embed with one tag

> three.ws is an open-source (Apache-2.0) platform built on three.js. Describe a character, or upload a photo, and it becomes a textured, rigged and animated glTF avatar that runs in the browser. The `<agent-3d>` web component drops it into any page with one line of HTML: it renders with three.js, plays retargeted animation clips, talks, and reacts to the page around it. There is also a WebXR and AR viewer and a public glTF validator.
>
> Live: https://three.ws  Embed docs: https://three.ws/docs/embedding  Source: https://github.com/nirholas/three.ws
>
> [attach a 20 to 30 second clip: prompt, generated avatar, embed on a plain page]
>
> Happy to answer questions about the rigging and retargeting pipeline or the embed component.

## 5. Member programs: the promotion asks

Each ask goes to the route the tracker's `promo_note` names. None of them asks for a guarantee.

### GitHub: MCP catalog and Open Source Friday

**Catalog.** github.com/mcp is curated by hand, and the route is a post in `github/github-mcp-server` Discussion #1257. On 2026-12-10, `api.mcp.github.com` listed 0 of our servers.

> Onboarding request for github.com/mcp. Registry name: io.github.nirholas/threews-3d-studio-free, version 1.0.1, remote https://three.ws/api/mcp-studio. Repository: https://github.com/nirholas/three.ws, Apache-2.0. It is a 3D studio MCP server: text or photo to rigged, animated GLB avatars and models, with a free tier. Registry check: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/threews-3d-studio-free"` returns [refresh: paste output, confirm status active and latest]. We will onboard our other servers only if you ask. Thank you, [name]

**Open Source Friday.** Open a guest-invite issue in `githubevents/open-source-friday` (template `osf-guest-invite.yml`). We meet the criteria: code of conduct, license, contributing guide, outside contributions and 100+ stars.

> three.ws (https://github.com/nirholas/three.ws, Apache-2.0) is an open-source platform for 3D AI agents: text or photo to rigged, animated glTF avatars, an embeddable `<agent-3d>` web component, and MCP servers listed in the official MCP Registry. It has a code of conduct, a contributing guide and a license, and it welcomes outside contributions. As of [refresh: date] it has [refresh: stars] stars and [refresh: contributors in the last 90 days] contributors. On stream we can demo avatar generation and the MCP tools, and walk newcomers through the repo layout. Any Friday at 1 PM ET works with two weeks' notice. Thank you, [name]

### Hugging Face

First, link the `three-ws/avatar-viewer` Space to the `three-ws/avatars` model repo so it shows as an author-owned Space. Then email `press@huggingface.co`. Spaces of the Week is curated, and org blog posts reach the main /blog page only on a Team or Enterprise plan with 30 or more seats.

> Hello Hugging Face team, three.ws publishes on the Hub as the three-ws organization: the Avatar Viewer Space (three-ws/avatar-viewer), the avatars model repo (three-ws/avatars) and two community articles, the latest "Inside three.ws" (2026-08-29). The Space renders rigged GLB avatars in the browser, and the platform is Apache-2.0 on GitHub. As of [refresh: date] the Space has [refresh: likes] likes and the repo [refresh: downloads] downloads. We know Spaces of the Week and social highlights are editorial, so we are not asking for a guarantee. Is the Space a fit for a Spaces of the Week review or a mention from the Hugging Face accounts, and should anything in the Space or model card change first? Thank you, [name], three.ws

### E2B for Startups

Email `hello@e2b.dev`, and optionally post the use case in Discord `#guides`. Our obligations under the terms (a public post within 7 days and the E2B badge) were both met on 2026-12-10. Until `E2B_API_KEY` is set on production, describe the backend as built, not serving. A case-study proposal and draft are in [e2b-case-study.md](e2b-case-study.md).

> Hello E2B team, three.ws joined E2B for Startups on 2026-12-10. We announced it the same day, tagging @e2b (https://x.com/trythreews/status/2131156045049610682), and the E2B badge is in our README and docs. We built an E2B backend for our agent sandbox: each agent program runs in its own Firecracker microVM with no network except our tool bridge, and it fails over to our own runner so no program runs twice. Could we be listed among the featured startups on e2b.dev/startups, or contribute a short guide or use case for Discord #guides or the blog? We can provide a technical write-up and a diagram. Thank you, [name], three.ws

### Google for Startups Cloud Program

Send this to the Startup Success Manager if the welcome email names one; otherwise use Contact us on cloud.google.com/web3 or cloud.google.com/contact. It goes in the same message as the Scale AI tier question already in the tracker.

> Hello, three.ws joined the Google for Startups Cloud Program (Web3 tier) on 2026-08-04. We are an open-source (Apache-2.0) platform for 3D AI agents: text or photo to rigged, animated GLB avatars, MCP servers and an embeddable `<agent-3d>` web component. Production runs on Google Cloud: Cloud Run, GPU services and Vertex AI. As of [refresh: date] that is [refresh: Cloud Run services], [refresh: monthly Vertex AI requests] and [refresh: GPU jobs served]. Does the program have a route to a Google for Startups success story, a mention from the Google for Startups social accounts, or a Web3 community slot? Please tell us what you would need from us (quotes, metrics, a short demo). Thank you, [name], three.ws

### Alibaba Cloud Marketplace

Send this to our Business Development Manager, or to `contact.us@alibabacloud.com` if we have none. The owner reads the co-sell exclusivity and customer-win terms before signing anything.

> Hello, three.ws is a live ISV on the Alibaba Cloud International Marketplace (storefront 3247293), and the Marketplace blog has published an editorial about us. We build open-source 3D AI agents and publish @three-ws/alibaba-cloud-mcp, an MCP server for Qwen on DashScope. Could you confirm our current ISV tier, and which of these we can join now: the Startups & SMB co-sell track, the AI Alliance GTM Accelerator, Marketplace marketing resources and a co-branded LinkedIn post? Please also send exactly what the co-sell agreement requires, including the exclusivity and customer-win terms, so we can assess it before signing. Thank you, [name], three.ws

### AWS Partner Network (Software Path)

Open a Partner Central support case, or write to our Partner Development Manager. Demand Center replaced Partner Marketing Central on 2026-11-20. Do not ask for a Foundational Technical Review or a Partner Solutions Finder listing: both need a live Marketplace product with an AWS-hosted architecture.

> Hello, three.ws is an APN member on the Software Path. Our AWS Marketplace SaaS integration (entitlement, metering and lifecycle events) is built, and the product listing is [refresh: not created / in review / live]. Most of our platform runs on Google Cloud, so we want any co-branded material to say only what is true. Could you tell us: (1) whether we can use Demand Center and Market Development Funds at our current stage, and what a Partner Business Plan must include; (2) which partner marketing benefits (co-branded campaigns, social amplification, an APN Blog guest post, Partner Spotlight) open before and after a Marketplace listing; (3) the right route to request each? We can share a draft joint marketing plan. Thank you, [name], three.ws

### Sketchfab

Send through help.sketchfab.com Contact Support. Staff Picks has no form, and the Partners Directory states no application route.

> Hello Sketchfab team, three.ws publishes AI-generated 3D models to its Sketchfab account through the Data API v3. Each one carries the "Created With AI" tag your AI-generated content policy requires, with the generation prompt in the description. As of [refresh: date] the account has [refresh: models published] models and [refresh: total views] views. Two questions. After the KitBash transition, is there a contact for API developers and integration partners, and a way to be considered for the Partners Directory or an API showcase? And since Staff Picks has no form, could your editorial team tell us whether models tagged Created With AI are eligible, and what quality bar applies? Thank you, [name], three.ws

## 6. Smaller free routes

- **Metaverse Standards Forum:** join free as a Participant at https://metaverse-standards.org/members/, join the 3D Assets and AI x Metaverse domain groups, and ask the Outreach WG about the Speakers Bureau.
- **Meta Quest Browser new tab:** pick one WebXR avatar experience that opens directly, not a landing page, and test it on a Quest. Then submit it at https://fb.me/ntp. Accepted experiences stay at the top of the shelf for four weeks.
- **Google ADK recipes:** propose a small recipe that calls the three.ws MCP studio server (text to rigged avatar) in a google/adk-recipes issue, sign the Google CLA, and build it to the contrib/ rules: a Dockerfile, manifest.yaml, .env.example, a README of 100+ words, a runnability test, and a Gemini model set through an env var.

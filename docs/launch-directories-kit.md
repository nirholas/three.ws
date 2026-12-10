# Launch directories kit

A worked plan for the 50 launch platforms and tool directories in a widely shared founder list
(posted on X on 2026-12-04). Each one is sorted by how much it can do for three.ws, with its
submit URL and the copy to paste. The shared review-site profile already holds the facts every
directory asks for, so this kit points to it and adds only what launch boards need on top.
A second 50-site list went round on 2026-12-09. Its new sites, plus two suggested in the replies, are
triaged in [Second list](#second-list-2026-12-09) below. The rest overlap with existing kits.

**Status (2026-12-05): nothing here is submitted.** Every submission creates an account and
publishes under the company name, so the owner sends each one (external-channel gate in
`CLAUDE.md`). The copy, the order, the tracking links and the registry entries are all ready.

Every directory is tracked in [`data/listings.json`](../data/listings.json) (rendered at
[listings-registry.md](./listings-registry.md)): 36 new entries are marked "ready to submit",
5 are marked as not a fit, and 9 entries that already existed were updated or left as they were.

## How to run it

1. **Do tier 1 properly, one or two a week.** A launch that gets a real first comment and
   replies does more than forty silent ones. Product Hunt and Show HN each get their own day.
2. **Batch tier 2, three to five a day.** These are mostly backlinks and indexing (they help
   search and AI-answer citations), so speed matters more than polish. Paste the same copy
   everywhere.
3. **Take the free path by default.** Most of these sites sell a "skip the queue" or featured
   slot. Paying is a spend decision for the owner, never a default.
4. **Badges.** Several free tiers want a badge or backlink on three.ws in return. Do not add
   third-party badges to the product pages. If a site's free tier needs one, skip that site
   unless the owner approves its paid path.
5. **One account identity.** Sign up with a `@three.ws` address so a teammate can take over
   later, and claim the listing wherever a site offers it.
6. **Use the tracking link** for that directory (below), never the bare domain.
7. **Record it the day it goes live.** Set the entry to `live` in `data/listings.json` with the
   public URL only after opening the page and seeing three.ws on it, then run
   `node scripts/listings.mjs --verify --id <id>` and `npm run listings:build`.

## Which ones send real users

The reply under the original post asked the right question: which of these send users, not
just a link. Every submission uses its own tracking link, so the answer comes from data:

```
https://three.ws/?utm_source=<registry-id>&utm_medium=directory&utm_campaign=launch-2026-12
```

The home page records `utm_source` on its `LANDING_VIEWED` event
([`src/acquisition-analytics.js`](../src/acquisition-analytics.js)), so after two weeks each
directory has a visitor count and an activation rate in PostHog. Drop any directory that sends
nothing from the next round of updates.

## Copy

### Shared facts

Product name, company, logo, tagline, 160-character and long descriptions, pricing, categories,
features, integrations, public links and the six 1920x1080 screenshots are in the
[shared profile](../marketing/review-sites/README.md#shared-profile). Use them verbatim so every
site agrees. Re-read the live model count with `curl -s https://three.ws/api/home-stats` on the
day you submit (`forge_models` was 62,287 on 2026-12-05).

### Taglines by length

- **Up to 40 characters:** `3D AI agents for any website`
- **Up to 60 characters:** `Give your AI a body: 3D AI agents for any website.`
- **Up to 80 characters:** `Prompt to rigged 3D avatar with a voice and a brain, embedded with one tag`

### One sentence (for "what does it do" fields)

> three.ws turns a text prompt into a textured 3D model or a rigged, talking avatar, and puts it
> on any website with one script tag.

### Tags

`3d`, `ai`, `text-to-3d`, `avatar`, `ai-agents`, `3d-modeling`, `developer-tools`, `open-source`,
`mcp`, `webxr`, `no-code`, `generative-ai`

### AI directory categories

When a directory has one category list, pick in this order: 3D generation or 3D modeling,
AI avatars, AI agents, developer tools. Directories that allow several should get all four.

### Alternatives to list

AlternativeTo and SaaSHub rank products as alternatives to better-known ones. List three.ws as
an alternative to Meshy, Tripo, Luma AI, Spline and Sketchfab. These are the 3D generation and
3D publishing tools people search for.

### Maker comment (daily launch boards)

Post this as the first comment on launch day. It runs to about 120 words.

> Hi, I build three.ws. It started as a way to give an AI assistant a body you can see: you type
> a prompt, get a textured 3D model or a rigged avatar a few minutes later, give it a persona and
> a voice with lip-sync, and drop it on a page with one `<agent-3d>` tag.
>
> Text-to-3D is free on a free account, and the viewer, runtime and web component are open
> source (Apache-2.0) at github.com/nirholas/three.ws. Coding agents can use the same tools
> through our MCP server.
>
> What I would love feedback on: how quickly the first avatar feels like yours, and what you
> would want it to do once it is on your site.

### Indie Hackers

Create the product page with the shared profile, then post the build story in the "Building in
public" group. Lead with one specific lesson, not the product: the free text-to-3D lane and what
it took to keep a GPU fleet affordable is the strongest one (the details are in
[google-cloud-community-post.md](./google-cloud-community-post.md)). Link the product page at the
end. Reply to every comment the same day.

## Tier 1: worth doing properly

Real audiences who try products. Space these out and be present on launch day.

| # | Directory | Submit at | Notes |
|---|---|---|---|
| 1 | Hacker News (Show HN) | news.ycombinator.com/submit | Title, URL and first comment are written in [short-form-venue-kit-2026-09.md](./short-form-venue-kit-2026-09.md#1-show-hn). |
| 2 | Product Hunt | producthunt.com/posts/new | Tuesday to Thursday, 00:01 PT. Draft in [short-form-venue-kit-2026-09.md](./short-form-venue-kit-2026-09.md#2-product-hunt). A forum post exists. A product page does not. |
| 3 | Indie Hackers | indiehackers.com/products | See the Indie Hackers section above. |
| 4 | Peerlist Launchpad | peerlist.io/launchpad | Weekly board. Needs a Peerlist profile first. |
| 5 | Uneed | uneed.best/submit-a-tool | The free waiting line works, but a free launch has to reach Uneed's launch-day upvote score to stay published and keep its dofollow link. |
| 6 | Open Launch | open-launch.com/projects/submit | Open-source launch platform, so the Apache-2.0 repo is a natural fit. $0 tier. |
| 7 | AlternativeTo | alternativeto.net | The account must be 7 days old before it can add software. Create it now. |
| 8 | SaaSHub | saashub.com/services/submit | Free. Verify ownership after it is approved. |
| 9 | There's an AI for That | theresanaiforthat.com/submit | Paid listing. Owner decides the spend. |
| 10 | Futurepedia | form linked from futurepedia.io | Large AI-tool audience. |
| 11 | Future Tools | futuretools.io/submit-a-tool | Free. Submit Forge, which has no waitlist. Waitlisted tools are rejected. |
| 12 | Toolify | toolify.ai/submit | Paid listing. Owner decides the spend. |

## Tier 2: batch for backlinks and indexing

Sites that showed a $0 tier on their submit or pricing page on 2026-12-05 are marked "$0 seen".
The rest still need their terms checked at submission.

| # | Directory | Submit at | Free path |
|---|---|---|---|
| 13 | Fazier | fazier.com/submit | check |
| 14 | Twelve Tools | twelve.tools/submit | $0 seen |
| 15 | Dang AI | dang.ai/submit | $0 seen |
| 16 | Startup Fame | startupfa.me/submit | check |
| 17 | Smol Launch | smollaunch.com/submit | check |
| 18 | TinyLaunch | tinylaunch.com/submit | check |
| 19 | PeerPush | peerpush.com/submit | $0 seen |
| 20 | OpenHunts | openhunts.com/projects/submit | $0 seen |
| 21 | StartupBase | startupbase.io/launch | $0 seen |
| 22 | Launch Llama Tools | tools.launchllama.co/submit | $0 seen |
| 23 | Nick Launches | nicklaunches.com/submit/ | check |
| 24 | Turbo0 | turbo0.com/submit | $0 seen |
| 25 | LaunchIgniter | launchigniter.com/submit | $0 seen |
| 26 | Findly Tools | findly.tools/submit | $0 seen |
| 27 | ToolPilot | toolpilot.ai/pages/submit-your-ai-tool | check |
| 28 | ToolFame | toolfame.com/submit | $0 seen |
| 29 | ShowMeBest.ai | showmebest.ai/submit | $0 seen |
| 30 | Neeed Directory | neeed.directory/submit | $0 seen |
| 31 | Aura++ | auraplusplus.com/projects/submit | check |
| 32 | Tiny Startups | tinystartups.com/submit | check |
| 33 | FoundrList | foundrlist.com | check |
| 34 | ScrollLaunch | scrolllaunch.com/dashboard/products/new | $0 seen |
| 35 | Startup Fast | startupfa.st/submit | $0 seen |
| 36 | NxGn Tools | nxgntools.com/launching | check |
| 37 | OpenTools | opentools.ai/friends/launch-tool | check |
| 38 | MagicBox.tools | magicbox.tools/submit | check |
| 39 | PitchWall | pitchwall.co/submit | check |
| 40 | Versily | versily.com (sign up, then add a product) | check |
| 41 | Uno Directory | uno.directory/submit | check |

## Covered by the review-site kit

These four are business-software review sites. They run on the shared profile and the review
playbook in [marketing/review-sites/README.md](../marketing/review-sites/README.md):

- **SourceForge (42):** commercial directory at sourceforge.net/software/vendors/new. New pages
  can wait more than four weeks for review, so submit early.
- **GetApp (43):** handled through the G2 profile, which also covers Capterra and Software Advice.
- **SoftwareSuggest (44):** free vendor listing at softwaresuggest.com/vendors.
- **SoftwareWorld (45):** blocks automated fetches. List it from the shared profile by hand.

## Skip

Not a fit for three.ws, so not worth an account:

- **BetaList (46):** pre-launch early access, and three.ws is live.
- **TrustMRR (47):** a marketplace for buying and selling startups on verified revenue.
- **SideProjectors (48):** a marketplace for selling side projects.
- **StartupBlink (49):** a startup-ecosystem ranking map, not a place people find products.
- **Clutch (50):** a directory of agencies and service providers.

## Second list (2026-12-09)

Another founder list of 50 launch sites was posted on X on 2026-12-09. Each new site was checked
on 2026-12-10 the same way as the first list: home, submit and pricing pages fetched, product URL
patterns probed. None had a three.ws page. Nothing is submitted. The same owner gate applies.

### Already covered

32 of the 50 need nothing new. Use the existing row:

- **This kit, tier 1:** Hacker News, Product Hunt, Indie Hackers, Peerlist, Uneed, AlternativeTo,
  SaaSHub, There's an AI for That, Futurepedia, Future Tools.
- **This kit, tier 2:** Launch Llama Tools, TinyLaunch, StartupBase, FoundrList, PeerPush,
  Twelve Tools, Tiny Startups, Nick Launches, Fazier, Startup Fame, PitchWall.
- **Review-site kit:** G2 and Capterra (one G2 profile covers both), SourceForge.
- **Already skipped:** BetaList, SideProjectors.
- **Other kits:** Reddit and LinkedIn are drafted in
  [short-form-venue-kit-2026-09.md](./short-form-venue-kit-2026-09.md). Dev.to and Medium are in
  [publishing-program-2026-09.md](./publishing-program-2026-09.md). X is live as @trythreews.
  The Slack Marketplace is built and has its own submission kit in
  `integrations/slack/SUBMITTING.md` (registry id `slack-marketplace`).

### New, worth submitting

Discoverly and LetsPublic were suggested in replies to the post rather than in the list itself.

| Directory | Submit at | Tier | Free path (seen 2026-12-10) |
|---|---|---|---|
| DevHunt | devhunt.org (GitHub sign-in) | 1 | Free listing with a nofollow link. A $49 launch week adds the newsletter and a dofollow link: owner spend decision. |
| What Launched Today | whatlaunched.today/submit | 2 | Free standard queue with a lifetime dofollow link. Skip the $19 quick launch and the paid 100-directory submission service. |
| Launching Next | launchingnext.com/submit/ | 2 | Free, but editors choose what is published. $99 buys a one-day review. |
| Better Launch | betterlaunch.co/submit | 2 | Free Monday queue. The link is nofollow unless you add their badge, and the badge rule above says no, so take the nofollow link. |
| SaaSCity | saascity.io (Editorial Pool) | 2 | Free editorial pool, no badge, 4 to 8 weeks if approved. |
| Discoverly | discoverly.tech | 2 | Free, no badge. The daily top 3 get a dofollow link. Live only since 2026-10-29. |
| LetsPublic | letspublic.com | 2 | Free. Paid plans only add a badge and priority review. |

DevHunt is the one to do properly. Its audience is developers, and three.ws ships an open-source
web component, an SDK, a CLI and an MCP server. Lead there with the developer angle, not the
avatar:

- **Tagline (60 characters):** `Text-to-3D and talking avatars as one web component and MCP`
- **One sentence:** three.ws gives any site or coding agent a text-to-3D pipeline and rigged,
  talking avatars, through one `<agent-3d>` tag, an SDK, a CLI and an MCP server, with the runtime
  open source under Apache-2.0.

Launch it in a different week from Product Hunt and Show HN, and use the maker comment above.

### Review sites

- **TrustRadius:** a business-software review site, so it runs on the
  [shared profile](../marketing/review-sites/README.md#shared-profile). It blocks automated fetches,
  so search it by hand for an existing page before you create or claim one.
- **Slashdot:** Slashdot and SourceForge are both Slashdot Media sites, and their business-software
  directories share product profiles. The SourceForge vendor submission covers it. Once SourceForge
  approves the page, find the Slashdot copy and record its URL (registry id `slashdot-software`).
- **Crunchbase:** already in the registry as unverified (bot check). Confirm by hand that the
  company profile is current.

### Owner decisions, not submissions

- **AppSumo:** a lifetime-deal marketplace. Listing means selling a discounted lifetime plan on a
  revenue share, so it is a pricing decision first.
- **Microlaunch:** its submit link went to the paid plans ($39 and up) and no free path was shown.
- **500.tools:** a subscription only ($1 the first month, then $5 a month).

### Skip

- **AI Directories (aidirectori.es):** not a directory. It is a paid service ($199 to $249) that
  submits to other directories, and this kit already lists the ones worth doing by hand.
- **TikTok, Instagram, Pinterest, Quora, Flipboard, Hashnode:** these are channels, not launch
  directories. Each needs an ongoing content habit (short 3D clips, answers, cross-posts) rather
  than a one-time submission, so they are left out of this kit. If Hashnode is ever used, treat it
  like dev.to: a rewritten opening with a canonical link back to three.ws.

## How this list was checked

On 2026-12-05 each site's home page, submit page and pricing page were fetched, and the common
product URL patterns (`/tool/three-ws`, `/products/three-ws`, `/startups/three-ws` and similar)
were probed. None had a three.ws page. Thirteen sites block automated fetches behind a bot check
(Product Hunt, Indie Hackers, AlternativeTo, SaaSHub, There's an AI for That, Peerlist, Toolify,
Startup Fame, SourceForge, GetApp, SoftwareWorld, StartupBlink, Clutch), so search those by hand before submitting
in case a page already exists to claim. The Product Hunt forum post at
producthunt.com/p/three-ws-2 is live and is not a product page.

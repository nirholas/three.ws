# Triage of the "50 free backlinks" directory list, 2026-12-05

A list of 50 directories went around X on 2026-12-04 (82K views), billed as "50 free backlinks to
get ranked on Google, Bing and AI search". This page sorts every site on it for three.ws: where we
already are, where a kit is ready and only the owner's submission is missing, and which entries are
not worth the time. Every account creation and submission is owner-gated (CLAUDE.md gate 2), so
nothing here has been submitted.

Read [docs/ops/backlinks.md](../../docs/ops/backlinks.md) first. Its conclusion holds for this list
too: Ahrefs DR4 counts links from sites with real search traffic and discounts directories, so
almost nothing below moves domain rating. What the good entries do is put a three.ws profile on
the pages people and AI assistants read when they compare tools. That is the reason to do Tier 1,
and it is the only reason.

## How each site was checked (2026-12-05)

- Every domain was fetched with a browser user agent. All 50 resolve. 22 answered with a Cloudflare
  or Vercel bot challenge (G2, Capterra, GetApp, Software Advice, TrustRadius, GoodFirms, SaaSHub,
  SelectHub, SaaSworthy, AlternativeTo, Product Hunt, Peerlist, There's An AI For That, TopAI.tools,
  SourceForge, StackShare, index.dodopayments.com and the rest marked "browser only" below), so
  their terms and our presence there need a browser.
- "Not listed" means the site's own search or the expected profile URL returned no three.ws entry
  on that date.
- On the reachable launch boards, the homepage copy was read for price and badge terms. Prices
  quoted are what the page showed on 2026-12-05.

## Who wrote the list

The author runs whatlaunched.today (entry 5) and sells a paid "we submit you to 100+ directories"
service from it. aidirectori.es (entry 14) replied under the post selling the same service. Neither
is a reason to skip the big sites on the list, but the long tail is padded with launch boards that
sell the same thing.

## Tier 1: do these (real traffic, cited by AI assistants, free to list)

| Site | three.ws status | What to do | Kit |
| --- | --- | --- | --- |
| github.com | Live: [nirholas/three.ws](https://github.com/nirholas/three.ws) | Nothing | |
| huggingface.co | Live: [three-ws org](https://huggingface.co/three-ws) | Nothing | |
| g2.com, capterra.com, getapp.com, softwareadvice.com | Not submitted | One job since G2 bought the other three: create the G2 profile and the reviews count on all four | [marketing/review-sites/README.md](../review-sites/README.md) |
| sourceforge.net | Not submitted | Submit the commercial software page early: the review queue has run past four weeks | [marketing/review-sites/README.md](../review-sites/README.md) |
| producthunt.com | Launched 2026-05-28; product page unverified (browser only) | The six-month relaunch window opened 2026-11-28, so a relaunch is allowed now | [docs/publishing-program-2026-09.md](../../docs/publishing-program-2026-09.md) |
| crunchbase.com | `/organization/three-ws` unverified (403 to scripts) | Open it in a browser and claim it, or create it. Crunchbase is a common `sameAs` source for entity recognition, so add it to [data/listings.json](../../data/listings.json) once live | Shared profile in the review-sites kit |
| alternativeto.net | Not listed (2026-10-11) | The account must be 7 days old before it can add software, so create the account first, then list three.ws as an alternative to the text-to-3D and avatar tools people compare | Shared profile in the review-sites kit |
| saashub.com | Not listed (2026-10-11) | Free submission, then verify ownership | Shared profile in the review-sites kit |
| futuretools.io | Not listed (site search, 2026-12-05) | Free form. Over 75% of submissions are rejected and waitlist tools are refused, so submit Forge, which works with no waitlist | Short description in the review-sites kit |
| mcp.so | Not listed (site search: "No servers match", 2026-12-05) | Submit the remote server `https://three.ws/api/mcp-studio` (answers `initialize` with no auth) and the npm server `npx -y @three-ws/mcp-server` | [docs/aibase-mcp-listing.md](../../docs/aibase-mcp-listing.md) has the same form values |
| rapidapi.com | Ready to submit | Owner creates the two Studio projects and sets `RAPIDAPI_PROXY_SECRET` | [distributions/rapidapi/README.md](../../distributions/rapidapi/README.md) |
| theresanaiforthat.com | Browser only | The largest AI tool directory by traffic. Its submission has been paid in the past: read the current terms before paying anything | Shared profile in the review-sites kit |

## Tier 2: worth an hour once Tier 1 is done

| Site | three.ws status | Why it is lower |
| --- | --- | --- |
| trustradius.com | Browser only | B2B review site with a free vendor profile. It needs reviews to show anything, so do it after the G2 review push |
| wellfound.com | `/company/three-ws` returns 404 | Startup and hiring profile. Useful the day three.ws hires |
| stackshare.io | Browser only | Developer stack profiles. A three.ws tool page gives the SDK and MCP server a place developers look |
| peerlist.io | Browser only | Free Launchpad that opens every Monday; the weekly top 3 get a newsletter feature |
| microlaunch.net | Not listed | Free regular launch; the site showed 938 daily visitors in September |
| dev.to, hashnode.com | No three.ws account found on either (2026-12-05) | Publishing platforms, not directories. Cross-post the existing Hugging Face articles with the canonical URL set to the original, so they add readers without competing for the same search |
| startupstash.com | Not listed (site search, 2026-12-05) | Long-running curated directory; most of its outbound links are nofollow |
| f6s.com, goodfirms.co, softwaresuggest.com, selecthub.com, saasworthy.com | Not checked (bot walls) | Secondary review aggregators. SoftwareSuggest marks every outbound link on its homepage nofollow. Fill them from the shared profile only if a buyer mentions one |
| gravatar.com | No `threews` profile | Two minutes: set a Gravatar for support@three.ws so the brand mark shows on comments and commits |

## Tier 3: skip

| Site | Why |
| --- | --- |
| whatlaunched.today, aidirectori.es | Run by the people selling submission services in this thread |
| topsaas.space, startupslab.site, randomsaas.com, betterlaunch.co, stackboo.com, peerpush.com, twelve.tools, dropyoururl.app, listbulb.com, capylaunch.com, smollaunch.com, shipnlaunch.com, topai.tools | Launch boards whose pitch is the backlink. On 2026-12-05 the paid tiers ran from $5 (ShipNLaunch, discounted) to $229 (PeerPush 30-day promotion), and most offer the followed link in exchange for a badge on our site. A link swapped for a badge is the reciprocal-link pattern Google's spam policy names, DR4 discounts these domains anyway, and every badge adds an outbound link to a low-quality site from three.ws |
| linkcentre.com, brownbook.net | General web and local-business directories. No audience for a 3D and AI agent product |
| sideprojectors.com | A marketplace for selling side projects |
| starterstory.com | Founder interviews that need revenue disclosure. An editorial pitch, not a listing |
| gitlab.com | A mirror of the GitHub repo adds a duplicate code host to keep in sync and no audience |
| index.dodopayments.com | Browser only. A product index run by a payments company, which suggests it is for its own merchants, and three.ws does not use it |

## After a listing goes live

Add or update its entry in [data/listings.json](../../data/listings.json) (status `live` only after
the page was fetched and showed three.ws), then run `npm run listings:build`. If the page links to
three.ws, add it to [backlink-placements.json](./backlink-placements.json) and confirm the link type
with `npm run seo:backlinks -- --url <page>`.

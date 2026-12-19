# X post drafts

Ready-to-paste X (Twitter) announcement copy and the video prompts that go with it. Internal
staging only: nothing here is posted automatically, and posting is owner-gated per
[`CLAUDE.md`](../../CLAUDE.md) (`git push` / publishing / posting to external channels needs
explicit approval). Each file states what it's for and what has already been verified true.

> **`@nichxbt` is suspended (reported 2026-08-27).** Nine of the drafts below pair a
> `@trythreews` post with a personal-voice quote tweet from `@nichxbt`, and that second half
> cannot be posted right now. Post the `@trythreews` half as written and hold the other one;
> do not move its copy onto the platform account. [`x-accounts.md`](../x-accounts.md) has the
> account status and the full rule.

## How these are written

- **Paste-ready, not outlines.** No placeholders, no "insert link here". Every link in a draft
  resolved when it was written. The one class that has since rotted is links into `@nichxbt`
  posts, which now serve X's suspension interstitial; check any `x.com/nichxbt/status/...` link
  before you paste a draft.
- **Character counts are measured, not guessed**, against X's rule that any URL counts as 23
  characters regardless of length. Where a draft states a count, it was computed.
- **Each file opens with a verified-claims block** and, where it matters, a "do not claim" list.
  That list is the useful part: it records what someone could disprove in ten minutes.
- **No em-dashes and no emoji**, matching the repo's writing rules.

## Product and infrastructure launches

| File | What it announces |
| --- | --- |
| [`onchain-agent-wallets-x-post.md`](onchain-agent-wallets-x-post.md) | Agent wallets with an on-chain spending allowance instead of a private key: SPL Token delegation, guardrails, x402, revocable custody |
| [`grok-bot-everything-x-post.md`](grok-bot-everything-x-post.md) | Grok Bot can use all of three.ws: signed-in agents and read-only Solana market intel, the scheduled `market-brief`, events waking Grok routines, and the Grok Build plugin |
| [`mcp-registry-fleet-x-post.md`](mcp-registry-fleet-x-post.md) | The fleet as a whole: 72 MCP servers under one namespace in the official registry, all current |
| [`metaplex-agent-mcp-launch.md`](metaplex-agent-mcp-launch.md) | The open-source agent infrastructure announcement covering `@three-ws/metaplex-agent-mcp` and `@three-ws/onchain-agent-wallets`, and why the integrations are bullish for $THREE |
| [`metaplex-agent-mcp-x-post.md`](metaplex-agent-mcp-x-post.md) | The MCP server that mints an agent into the Metaplex Agent Registry with its own wallet and EIP-8004 identity |
| [`metaplex-agent-deployer-x-post.md`](metaplex-agent-deployer-x-post.md) | The browser deployer at nirholas.github.io/metaplex-agent-mcp |
| [`3d-ar-studio-launch.md`](3d-ar-studio-launch.md) | 3D AR Studio, the AR studio extracted from three.ws and published as an open-source package |
| [`ar-quick-look-fix-x-post.md`](ar-quick-look-fix-x-post.md) | AR Forge and AR Studio now open real Apple Quick Look / Google Scene Viewer on a phone, matching what `/avatars/:id/ar` already did. On `main`, deploy status unconfirmed: do not post until verified live on a real iPhone |
| [`threews-avatar-launch.md`](threews-avatar-launch.md) | The three.ws avatar pipeline launch copy |
| [`oracle-trading-mcp-x-post.md`](oracle-trading-mcp-x-post.md) | The oracle trading MCP server launch |
| [`sperax-staking-in-chat-x-post.md`](sperax-staking-in-chat-x-post.md) | SperaxOS chat-native staking, balance, and buy-SPA tool calls. The embedded `/staking` page is not working yet: do not announce until the blockers in the file clear |
| [`news-archive-x-post.md`](news-archive-x-post.md) | The news archive |
| [`proof-of-life-x-post.md`](proof-of-life-x-post.md) | A shipping-evidence post for the platform account: what landed this week, with public verification links. Names nothing about the personal account |
| [`pumpfun-article-x-post.md`](pumpfun-article-x-post.md) | The pump.fun article |
| [`android-app-launch.md`](android-app-launch.md) | The Android app: signed APK now, Solana dApp Store listing as a second beat once approved |
| [`github-100-stars.md`](github-100-stars.md) | The 100-star GitHub milestone, in two versions with the banner images |
| [`open-source-ecosystem.md`](open-source-ecosystem.md) | Copy to announce the "100 Stars" open-source ecosystem X Article |
| [`the-first-19-weeks.md`](the-first-19-weeks.md) | Copy to announce the "three.ws: The First 19 Weeks" founding roundup |
| [`nvidia-forum-audio2face-x-post.md`](nvidia-forum-audio2face-x-post.md) | The NVIDIA Developer Forums Audio2Face write-up, live since 2026-09-22 |

## Companion threads for the AWS Builder Center articles

Long-form threads that stand on their own and pair with a draft in
[`aws-builder-center.md`](../aws-builder-center.md). Each ends with a labeled reply to add once its
article is live on the Builder Center, and each lists the preconditions that must hold before it posts.

| File | What it covers |
| --- | --- |
| [`universal-retargeting-thread.md`](universal-retargeting-thread.md) | One clip library on any humanoid skeleton: name canonicalization, rest poses, the A-pose re-aim. Hold until the re-aim is deployed (the file has the check) |
| [`immutable-embed-releases-thread.md`](immutable-embed-releases-thread.md) | Write-once versioned URLs and SRI pins for the `<agent-3d>` script, and the incident that taught us why |
| [`claims-ledger-thread.md`](claims-ledger-thread.md) | The publishing pipeline that refuses a claim it cannot prove: evidence, probes, proof reels, content-hash reviews |
| [`open-weight-3d-forge-thread.md`](open-weight-3d-forge-thread.md) | How a prompt becomes a textured GLB on open-weight models: the lane router, the failover ladder, cold starts, and what the generation log says |

## Grok for Startups threads and replies

Dated drafts. Each file states its own status and the live checks it was written against. The [Grok Bot post](grok-bot-everything-x-post.md) is listed under launches above.

| File | What it covers |
| --- | --- |
| [`2026-11-21-catch-up-plan.md`](2026-11-21-catch-up-plan.md) | Five posts ordered across 21 to 23 November 2026, written while auto-publish was still off, with the lint and claim checks each one passed |
| [`2026-11-25-grok-for-startups-announcement.md`](2026-11-25-grok-for-startups-announcement.md) | The corrected Grok for Startups thread of 2026-11-27, which replaced the 2026-11-25 original, with its correction note and a source for every claim |
| [`2026-11-27-grok-for-startups-repost.md`](2026-11-27-grok-for-startups-repost.md) | The repost thread (thirteen posts plus a companion X Article) carrying the Grok work built since, with its live checks |
| [`2026-11-27-grok-bots-crew-reply.md`](2026-11-27-grok-bots-crew-reply.md) | A reply to the Grok Bots "specialized roles" post, and the Grok Bot studio crew it commits us to |
| [`2026-11-27-grok-toolkit-reply.md`](2026-11-27-grok-toolkit-reply.md) | A reply to the "14 free GitHub repos" Grok post, linking [docs/grok-toolkit.md](../grok-toolkit.md) |
| [`2026-12-grok-talk-a-world-clip.md`](2026-12-grok-talk-a-world-clip.md) | The 30 second one-take clip of the Grok Voice world builder and the post that carries it |
| [`2026-12-grok-voice-tutorials-x-posts.md`](2026-12-grok-voice-tutorials-x-posts.md) | Two threads for the new Grok tutorials: talking to an avatar with Grok Voice, and narrating a demo video with Grok, with the shot list for a clip narrated by the pipeline itself |

## Post-quantum and the oracle study

| File | What it covers |
| --- | --- |
| [`2026-12-03-ibm-post-quantum-reply.md`](2026-12-03-ibm-post-quantum-reply.md) | A reply to @IBM's post-quantum thread, with what was live and not live when it was written |
| [`2026-12-03-yimily-pqc-correction-reply.md`](2026-12-03-yimily-pqc-correction-reply.md) | The correction reply that fixed the ML-DSA-87 wording of the IBM reply |
| [`post-quantum-five-layers-x-post.md`](post-quantum-five-layers-x-post.md) | The "five layers already in production" card post, with its media in [`media/`](media/) |
| [`ibm-community-post-quantum-x-posts.md`](ibm-community-post-quantum-x-posts.md) | Posts promoting the IBM Community post-quantum write-up, with the deadlines card |
| [`nsa-post-quantum-article.html`](nsa-post-quantum-article.html) | The paste-ready X Article on the NSA's six post-quantum actions |
| [`2026-12-09-oracle-x-impact-x-post.md`](2026-12-09-oracle-x-impact-x-post.md) | A hand-written post for the [/oracle/x-impact](../../pages/oracle-x-impact.html) study; not in the queue, owner decision needed |

## Video and narration scripts

| File | What it covers |
| --- | --- |
| [`metaplex-agent-mcp-veo-script.md`](metaplex-agent-mcp-veo-script.md) | Shot-by-shot Veo (image-to-video) prompts for the agent infrastructure clip, built from a three.ws 3D avatar as the reference frame |
| [`metaplex-agent-deployer-video-script.md`](metaplex-agent-deployer-video-script.md) | Spoken narration for the deployer clip |
| [`threews-avatar-video-script.md`](threews-avatar-video-script.md) | Shot list for the avatar clip |
| [`3d-ar-studio-video-script.md`](3d-ar-studio-video-script.md) | Narration and shot prompts for the AR Studio launch video |

## Events and community

| File | What it covers |
| --- | --- |
| [`osf-issue-reply.md`](osf-issue-reply.md) | The reply to Andrea Griffiths closing the loop on the Open Source Friday request (open-source-friday#254), in a Premium-length and a 280-character form |
| [`event-x-posts.md`](event-x-posts.md) | Event campaign copy, split by account (`@trythreews` institutional, `@nichxbt` personal) |
| [`x-meetup-posts.md`](x-meetup-posts.md) | The in-platform community meetup announcement |
| [`ibm-skillsbuild-x-post.md`](ibm-skillsbuild-x-post.md) | The IBM SkillsBuild badge |
| [`fomo-verified-x-post.md`](fomo-verified-x-post.md) | FOMO verification |

## Conventions

Posting from this folder is manual and owner-gated: nothing here is on an automated lane. Treat every
file as copy waiting for a human to send. (Changelog entries are a separate, automatic lane:
`/api/cron/changelog-push` posts each one as its own post, the text the Telegram channel gets
without its "Update:" lead, ranked and timed by what drew the most response to past posts
(`data/changelog-x-priority.json`, from [the post study](../x-archive/trythreews-volume-impact.md)):
partnership news first, posted 15:00 to 18:00 UTC. Preview
it with `npm run changelog:x:preview`, or the whole queue with `-- --rank=40`.)

Not registered in `data/pages.json`, and doesn't need to be: `scripts/audit-docs.mjs` only checks
direct `docs/*.md` files for a page entry, not files under a `docs/` subdirectory, so a nested
folder like this one is the convention for internal drafts that shouldn't be crawlable. When a
draft moves in here from the top level, drop its slug from `UNPUBLISHED_DOCS` in that script: the
entry is dead once the file is no longer routed.

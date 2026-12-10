# E2B for Startups: announcement

Status: two X threads posted 2026-12-10 on @trythreews (the acceptance, then a follow-up on the grant); LinkedIn draft below, not posted.

The [program terms](https://e2b.dev/startups/terms) (section 6) ask accepted teams to "share positive words about the program and E2B within 7 days of being approved". three.ws was approved on 2026-12-10, so the deadline was 2026-12-17; the X thread tagging `@e2b` meets it. Every claim below is true of the shipped code; see [docs/ops/e2b-credits.md](../ops/e2b-credits.md).

## X thread (@trythreews), posted

Thread: https://x.com/trythreews/status/2131156045049610682

It is the queue item `e2b-startups` in [data/x-content/queue.json](../../data/x-content/queue.json), with its claims ledger and a command probe that runs the sandbox tests behind each claim. The review record is [data/x-content/reviews/e2b-startups.json](../../data/x-content/reviews/e2b-startups.json): every fact, probe, link and mention check passed. The AI editor could not run (GCP billing was closed, which blocks Vertex and the Secret Manager keys of every fallback editor), so the copy was edited by hand against the house voice and posted from the operator machine with the same publisher client the queue uses. The item is marked `posted`, so the queue never sends it again.

![E2B for Startups card](../../public/x-media/e2b-startups/card.png)

The card ([public/x-media/e2b-startups/card.png](../../public/x-media/e2b-startups/card.png), 2400x1350) is a pure black ground with our lockup beside the name E2B set in type, one headline, and the program badge in E2B's badge colors. Re-render it with `node scripts/e2b-startups-card.mjs`.

1. We were accepted into the @e2b for Startups program: $20K in E2B credits plus E2B Pro Tier. We are putting it to work in our agent sandbox, where agents write and run their own code. *(card attached)*
2. We built an E2B backend for the sandbox. Each program an agent runs gets its own E2B Firecracker microVM and runs as an unprivileged user with no network. Its only way out is our bridge, which reaches the agent's own tools and the hosts its owner allows.
3. E2B and our own Cloud Run runner back each other up. If one cannot start a program, the other runs it, and a program never runs twice. Files a program writes come back to the agent's workspace, and the owner sees every program, its output and its cost.
4. Thanks to @e2b for handling the sandbox infrastructure so we can focus on agents. Early-stage startups can check whether they qualify: https://e2b.dev/startups

The thread carries no three.ws link: production answered 503 while GCP billing was closed, and the queue allows one link per post.

## Follow-up X thread (@trythreews), posted

Thread: https://x.com/trythreews/status/2131164509238919347

The first thread's head drew 374 impressions, so the follow-up leads with the grant amount, explains why the grant matters, shows how far the platform has come, and lists the programs we are part of and the platforms we are live on. $THREE appears only after the head post. It is the queue item `e2b-startups-hype`, review record [data/x-content/reviews/e2b-startups-hype.json](../../data/x-content/reviews/e2b-startups-hype.json): every claim, the probe, the link, both mentions and the spell check passed, and the AI editor could not run for the same billing reason, so it was posted by hand like the first thread.

Left out on purpose: applications still pending (positive only), and crypto-sector programs, which need owner approval before they appear in a committed post.

Corrected the same day. A claims audit found four errors in the first posts 3 to 6, so they were deleted and the corrected posts below went up as replies to post 2; the head and post 2 kept their engagement. The errors: 72 MCP servers (the registry lists 70 under our namespace), "motion-capture animations" (469 of the 3,343 clips are generated), a GitHub MCP Registry listing (github.com/mcp is curated and lists none of our servers), and "built in the open since April 14" (the relicense to Apache-2.0 landed in August). Also softened: "programs that have accepted us" became "programs we're part of", since three of them (Microsoft AI Cloud Partner Program, AWS Partner Network, IBM Partner Plus) are open enrollment.

![E2B for Startups grant card](../../public/x-media/e2b-startups/hype.png)

The card ([public/x-media/e2b-startups/hype.png](../../public/x-media/e2b-startups/hype.png)) puts the $20,000 front and center with three chips for what Pro Tier unlocks. It comes from the same script as the first card.

1. We're now part of @e2b for Startups. $20,000 in compute plus E2B Pro Tier, from the sandbox platform Hugging Face and Manus run on. 3B+ sandboxes started. 94 of the Fortune 100 signed up. This is a big one for us. Here is why. *(card attached)*
2. Our agents don't just chat. They write code and run it. We built that to run on E2B, where each program gets its own isolated microVM, a full computer of its own. Pro Tier gives us 100 sandboxes at once and sessions up to 24 hours: headroom for bigger jobs, longer jobs, and more agents working side by side.
3. It lands on a platform we have been shipping since our first commit on April 14. 19,878 commits. 4,138 changelog entries. 1,182 pages. 84 languages. 70 of our MCP servers in the official registry. 3,000+ animations and 100+ rigged characters, so agents get a 3D body that moves. Follow the build: https://github.com/nirholas/three.ws
4. E2B joins the programs we're part of: Google for Startups Cloud Program, Web3 tier; NVIDIA Inception; Microsoft AI Cloud Partner Program; AWS Partner Network; IBM Partner Plus; Grok for Startups. Each one adds compute, tools or reach to what our agents can do.
5. We're also live where builders already work: the official MCP Registry, Microsoft Marketplace, Alibaba Cloud Marketplace, Hugging Face, the GPT Store, AWS Builder Center, PulseMCP, LobeHub and Glama.
6. For $THREE holders: sandbox runs are paid from the same credit balance you top up with your tokens. It already pays for agent compute, and E2B is the upgrade we built for it. All of it goes back into the platform and the people building on it. Thank you @mlejva and the E2B team.

## Platform snapshot, 2026-12-10

The numbers the follow-up thread quotes, counted at commit d9e4664d4e (the registry count from its live API the same day). Re-run the commands to refresh them before reusing the copy.

| Number | What it counts | Command |
| --- | --- | --- |
| 19,878 commits | Commits on main since the first commit on April 14, 2026 | `git rev-list --count HEAD` |
| 4,138 changelog entries | Shipped, user-visible changes | `node -e "console.log(require('./data/changelog.json').entries.length)"` |
| 1,182 pages | Pages in the site index | sum of `sections[].pages` in `data/pages.json` |
| 84 languages | Locales the site ships in | `public/locales/manifest.json`, [docs/i18n.md](../i18n.md) |
| 70 MCP servers | Active servers in the official MCP registry under `io.github.nirholas/`, 51 of them from this repo | page through `https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas&limit=100` and count unique names |
| 3,000+ animations | Clips in the animation library: 3,343 at the last seeding run, of which 469 are generated and the rest motion capture | [docs/animation-seeding.md](../animation-seeding.md) |
| 100+ rigged characters | Characters in the character library (the 107th landed on R2) | `GET /api/avatars/library`, [src/character-library.js](../../src/character-library.js) |

## LinkedIn

> three.ws has joined the E2B for Startups program.
>
> three.ws gives AI agents a 3D body, a brain and tools. When an agent needs to compute something, it writes and runs code. That code now runs in an E2B Firecracker microVM, one per program:
>
> - The program runs as an unprivileged user with no network, inside the same namespaces and resource limits as our Cloud Run runner, with a VM boundary around all of it.
> - The VM's only way out is our bridge, which lets the program call tools its agent already owns and reach hosts on the owner's allowlist.
> - Files the program writes come back to the agent's workspace, and the owner sees every program, its output and its cost.
>
> E2B and our own runner back each other up: if one cannot start a program, the other runs it, and no program ever runs twice.
>
> Thank you to E2B for supporting early teams building agents.
>
> https://three.ws/docs/agent-sandbox

## Notes for whoever posts

- Post from the three.ws accounts, not a personal one, unless the owner decides otherwise.
- The badge obligation is met (README, docs/agent-sandbox.md). The first X thread met the post obligation; the follow-up and LinkedIn are extra.
- The copy says the backend is built, not that it is serving: true before `E2B_API_KEY` is set on production.
- The LinkedIn draft links three.ws/docs/agent-sandbox: check that it answers 200 before posting.
- Record any further post in the tracker: `node scripts/partner-programs.mjs --log e2b-e2b-for-startups --action "..." --ref <url> --date <day>`, then `npm run programs:build`.

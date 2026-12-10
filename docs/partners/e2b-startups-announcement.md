# E2B for Startups: announcement

Status: X thread posted 2026-12-10 on @trythreews; LinkedIn draft below, not posted.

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
- The badge obligation is met (README, docs/agent-sandbox.md). The X thread met the post obligation; LinkedIn is optional.
- The copy says the backend is built, not that it is serving: true before `E2B_API_KEY` is set on production.
- The LinkedIn draft links three.ws/docs/agent-sandbox: check that it answers 200 before posting.
- Record any further post in the tracker: `node scripts/partner-programs.mjs --log e2b-e2b-for-startups --action "..." --ref <url> --date <day>`, then `npm run programs:build`.

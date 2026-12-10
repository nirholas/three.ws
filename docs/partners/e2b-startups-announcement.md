# E2B for Startups: announcement drafts

Status: draft, not posted. Posting is an owner action.

**Deadline: 2026-12-17.** The [program terms](https://e2b.dev/startups/terms) (section 6) ask accepted teams to "share positive words about the program and E2B within 7 days of being approved". three.ws was approved on 2026-12-10. Tag `@e2b` on X and E2B on LinkedIn. Every claim below is true of the shipped code; see [docs/ops/e2b-credits.md](../ops/e2b-credits.md).

## X (main account)

> three.ws is in E2B for Startups.
>
> Agents on three.ws can now run their code in an @e2b Firecracker microVM: python, javascript and bash in a persistent workspace, no network but a bridge back to their own tools, and the result streamed back to the run.
>
> Thanks to the E2B team for backing us. https://three.ws/docs/agent-sandbox

## X (short, if the long one gets trimmed)

> Joined E2B for Startups. three.ws agents now execute code in @e2b microVMs, one per program, egress locked to a single host. https://three.ws/docs/agent-sandbox

## LinkedIn

> three.ws has joined the E2B for Startups program.
>
> three.ws gives AI agents a 3D body, a brain and tools. When an agent needs to compute something, it writes and runs code. That code now runs in an E2B Firecracker microVM, one per program:
>
> - The program runs as an unprivileged user with no network, inside the same namespaces and resource limits as our Cloud Run runner, with a VM boundary around all of it.
> - The VM can reach exactly one host: our bridge, which lets the program call tools its agent already owns and nothing that moves funds.
> - Files the program writes come back to the agent's workspace, and the owner sees every program, its output and its cost.
>
> E2B and our own runner back each other up: if one cannot start a program, the other runs it, and no program ever runs twice.
>
> Thank you to E2B for supporting early teams building agents.
>
> https://three.ws/docs/agent-sandbox

## Notes for whoever posts

- Post from the three.ws accounts, not a personal one, unless the owner decides otherwise.
- The badge obligation is already met (README, docs/agent-sandbox.md). The post is a separate obligation.
- After posting, record the post URLs in `data/partner-programs-ai.json` (entry `e2b-e2b-for-startups`, field `next`) and regenerate the tracker.

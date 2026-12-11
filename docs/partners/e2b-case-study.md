# E2B case study: pitch and draft

Status (2026-12-11): pitch ready to send; case study drafted, results section waits on production traffic.

E2B publishes customer stories at e2b.dev (Case studies), and they lead with production outcomes (Manus: instant starts at thousands of concurrent sessions; Hugging Face: hundreds of sandboxes per training run). The startup program has no case-study form ([promotion-programs.md](promotion-programs.md)), so the route is an email to `hello@e2b.dev`.

## What is true today, and what is not

| Claim | True? | Evidence |
| --- | --- | --- |
| three.ws is in E2B for Startups ($20,000 credit, Pro tier) | Yes, since 2026-12-10 | [docs/ops/e2b-credits.md](../ops/e2b-credits.md) |
| The E2B sandbox backend is built and tested | Yes | `api/_lib/sandbox/backends.js` (backend `e2b`), `tests/sandbox-e2b.test.js`, which drives the real runner code through the backend |
| Failover between E2B and the Cloud Run runner | Yes, in code and tests | `tests/sandbox-execute.test.js` |
| CAD Forge builds parts in E2B microVMs, failing over to and from Cloud Run | Yes, in code and tests (template not built yet) | `api/_lib/cad/e2b-builder.js`, `tests/cad-e2b-builder.test.js`; template via `npm run cad:e2b:template` |
| A text-to-CAD example ready for the E2B cookbook | Yes, type-checked and its runner verified on the real kernel; not submitted | [e2b-cookbook/](e2b-cookbook/README.md) |
| E2B serves production traffic | **No.** `E2B_API_KEY` is not on `three-ws-api` (checked 2026-12-11: 241 env vars, none for E2B or the sandbox template) | `gcloud run services describe three-ws-api` |
| Usage numbers (executions, VM hours, concurrency) | **None yet** | `npm run sandbox:e2b:usage -- --prod-env` failed on 2026-12-11: Secret Manager returns `BILLING_DISABLED` |

So: send the pitch now, because it proposes the story and asks how E2B wants to run it. Do not send the draft below as finished until the results table holds real numbers.

### Before the case study can go out

1. Turn the backend on: the owner steps in [docs/ops/e2b-credits.md](../ops/e2b-credits.md#turning-it-on-owner-steps) (key, templates and smoke test, `--update-env-vars E2B_API_KEY`, migration, deploy).
2. Let it serve for 30 days.
3. Run `npm run sandbox:e2b:usage -- --prod-env` and copy its 30-day figures into the results table. Cross-check against the E2B dashboard (Usage), which is the bill of record.
4. Owner signs off on the quote attributed to them.

## Pitch email (send now)

To: `hello@e2b.dev`. Subject: **Case study proposal: three.ws, AI agents that write and run code on E2B**

> Hello E2B team,
>
> three.ws joined E2B for Startups on 2026-12-10. We announced it the same day (https://x.com/trythreews/status/2131156045049610682) and the E2B badge is in our README and docs.
>
> We would like to write a case study with you. three.ws is an open-source (Apache-2.0) platform that gives AI agents a 3D body, a brain and tools. One of those tools is a code sandbox: agents write Python, JavaScript or shell and run it, and the files they produce come back to their workspace. We built an E2B backend for it:
>
> - Each program gets its own Firecracker microVM, booted from a template built from the same image as our own Cloud Run runner, so both backends run identical code.
> - Inside the VM the program runs as an unprivileged user with no network. VM egress is denied except to our tool bridge, through E2B's network allow and deny lists.
> - E2B and our runner fail over to each other before a program starts, and never after, so no program runs twice.
>
> The code is public: https://github.com/nirholas/three.ws/blob/main/api/_lib/sandbox/backends.js
>
> The backend is going live in production now. We propose to publish once we have 30 days of traffic, with real numbers from our metering and your dashboard. Would you like to feature it as a case study, a blog guide or a #guides post on Discord? Tell us the format and what you need (quotes, metrics, a diagram, a demo), and we will prepare it.
>
> Thank you,
> [name], three.ws

Fill in the sender name when sending. Sending is an owner action. After sending, log it: `node scripts/partner-programs.mjs --log e2b-e2b-for-startups --action "Case study proposal emailed" --ref <thread> --date <day>`, then `npm run programs:build`.

## Case study draft

Written for E2B's case-study page. The sections above the results are true today; the results wait on step 3 above.

### three.ws gives AI agents a computer of their own with E2B

**Company:** three.ws, an open-source platform for 3D AI agents. Each agent has an animated 3D body, a model-driven brain and a set of tools it can call from chat, from an embed on any website or over MCP.

**Use case:** agent code execution. Agents write programs and run them in a sandbox, then use the output and the files those programs write.

#### The challenge

Agents on three.ws do more than talk. When a task needs computation (parse a file, crunch numbers, transform a model, call an API the owner allows) the agent writes a program and runs it. That program is untrusted by definition: a model wrote it, often from a user's prompt.

We already ran these programs in our own runner on Cloud Run, with fresh user, mount, PID and network namespaces, an unprivileged uid and per-plan CPU, memory and wall-clock limits. Two gaps remained:

- **One provider.** Every program depended on a single compute provider. If it was down, agents lost their hands.
- **One boundary.** Namespaces in a shared container are strong, but a hardware-virtualized boundary per program is stronger.

Building and operating our own microVM fleet would have pulled engineers off the agent platform for months.

#### The solution

We added E2B as a second cloud backend behind the same interface as the runner:

- **One microVM per program.** Each execution boots an E2B Firecracker microVM from a template sized to the job: 1 vCPU and 1 GiB, 2 vCPU and 4 GiB, or 4 vCPU and 8 GiB.
- **The same code inside.** The templates are built from the runner's own Dockerfile, and the VM runs the runner's own executor. A program sees the same namespaces, uid 65534 and limits on either backend, now inside a VM.
- **No network but the bridge.** The program's namespace has no network at all. The VM's egress is denied except to the three.ws bridge, set through E2B's `allowOut` and `denyOut` controls. Through the bridge a program can call tools its agent already owns and reach only the hosts its owner allowlisted. The bridge token is minted per execution and dies with it.
- **Failover that never double-runs.** If the chosen backend cannot start a program (unreachable, every slot busy, a refused key, a missing template), the execution moves to the other backend once. A failure after a program may have started is never retried.
- **CAD parts too.** CAD Forge, where an agent turns a description into a STEP part, builds each model-written CAD program in its own warm E2B microVM. The template is snapshotted with OpenCascade already loaded, so no part waits for the kernel to import. If E2B cannot take a part, it fails over to the Cloud Run worker, and the other way round. A verdict from the kernel is never retried on the other builder. The UI names the builder that made each part.
- **The owner sees everything.** Every program's source, output, exit code, duration and cost show up in the owner's sandbox settings and in the agent's run replay, and the run record names the backend that actually ran it (`e2b+<mode>` for E2B).

E2B for Startups funds the backend: a $20,000 credit and the Pro tier, which gives us 100 concurrent sandboxes and sessions up to 24 hours. Users pay the same published per-execution price on either backend.

#### The results

Thirty days in production, from three.ws metering (`npm run sandbox:e2b:usage`) cross-checked with the E2B dashboard:

| Metric | Value | Source |
| --- | --- | --- |
| Programs run on E2B | measure after go-live | usage report, executions (30d) |
| MicroVM hours | measure after go-live | usage report, VM hours (30d) |
| Executions saved by failover | measure after go-live | runs whose recorded backend differs from the one chosen |
| Peak concurrent sandboxes | measure after go-live | E2B dashboard |
| Median start-to-first-output | measure after go-live | E2B dashboard or sandbox event timings |

Write the results paragraph from these numbers only. Do not estimate any of them.

#### Quote (owner to approve or rewrite)

> "Our agents write and run code all day, and a model-written program is untrusted by definition. E2B gave every program its own microVM without us building a VM fleet, and because it runs the same executor as our own runner, the two back each other up. Our engineers stay on the agents."
>
> [name], [title], three.ws

#### Links

- Sandbox docs: https://three.ws/docs/agent-sandbox
- Source: https://github.com/nirholas/three.ws
- Backend code: `api/_lib/sandbox/backends.js`
- CAD builder code: `api/_lib/cad/e2b-builder.js`
- Cookbook example: `examples/text-to-cad-js` (once merged upstream)

## Rules for this copy

- Until step 1 is done, say the backend is built and going live, never that it serves.
- No metric goes in without the command or dashboard that produced it.
- Keep crypto out of the case study. It is a sandbox and agent story for E2B's audience, and any crypto project other than $THREE needs owner approval before it is committed ([CLAUDE.md](../../CLAUDE.md), commit gate).

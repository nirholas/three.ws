# Design: three.ws tools for NemoClaw agents under an OpenShell policy

**Status:** built and tested on 2026-12-08, commits 7d4f23f64c, e682f208cc and 9212c7dcb6. Pushing and opening the community pull request are owner steps. Written 2026-11-26. Part of the [NVIDIA build plan](README.md).

## Result, 2026-12-08

What shipped: [`integrations/nvidia/nemoclaw/`](../../../integrations/nvidia/nemoclaw/README.md)
(config, policy, Hermes variant, verify script, worked example, host setup, run
records), the guide [docs/nemoclaw.md](../../nemoclaw.md), the community entry,
and the pull request text in
[docs/nvidia-nemoclaw-community-pr.md](../../nvidia-nemoclaw-community-pr.md).
No three.ws server code changed.

| Measure | Number |
|---|---|
| Versions | NemoClaw v0.1.0, OpenShell 0.1.10, OpenTofu v1.13.10, OpenClaw 2026.11.13, Hermes Agent v0.22.7 |
| `verify.sh --live` | 15 of 15 in OpenClaw, 15 of 15 in Hermes |
| Worked example, complete runs | 2: 452 s (6,102,172 bytes, 39,646 triangles) and 269 s (5,421,884 bytes, 32,892 triangles), each matched by `glbcheck.py` |
| Generations used | 5 of 5 (two partial runs found config problems, two complete runs, one run lost to a turn that ended while a job waited) |
| Refusals recorded | Denied tools (`search_docs`, `list_my_agents`, and `search_catalog` from the Hermes agent), an unlisted MCP method (`ping`), off-path `GET /api/gpt-forge` and `GET /api/catalog`, a foreign host (`example.com`) at DNS, writes outside `/sandbox` and `/tmp`, each with its OpenShell log line |
| Test host | One e2-standard-4 VM for 1 h 39 min, deleted at the end |

## What the design got wrong

- **"Generate, rig and fetch."** Least privilege means only the tools the job
  needs. The policy allows three tools (`forge_free`, `get_job`, `check_job`)
  and denies the other 18 by name, so rigging and catalog search are refused
  in this example. Moving a tool between the lists turns it on.
- **"Reach three.ws and nothing else."** The harness also needs the model
  endpoint. NemoClaw writes that rule itself, beside a REST rule for the
  integration. That generated `/api/mcp-studio/**` rule outranked our MCP rule,
  so the MCP inspection never ran until the path was written
  `/api/mcp-studi[o]`.
- **"One workspace directory" for writes.** OpenClaw does not start without a
  writable home, so writes are allowed in `/sandbox` and `/tmp`, and refused
  everywhere else.
- **A thin adapter if NemoClaw does not speak MCP.** It speaks MCP over
  streamable HTTP and holds the key in its gateway, so the integration is
  configuration only.
- **"Run three times."** Every invoke continues the runtime's one
  conversation, so an independent run needs a destroy and a fresh apply. The
  first runs found three config problems (OpenShell matches the resolved
  `python3.14`, not `python3`; a turn that ends while a job waits loses the
  session; the MCP path ranking above). Fixing them used the budget, which left
  two complete runs, not three.
- **"Low-poly."** The free lane makes 33,000 to 40,000 triangles whatever the
  prompt says. The guide says to decimate after download.
- **"Our existing skills work inside the Hermes blueprint."** They load and the
  allowed tools work, but under this policy only `generate-3d-model` can run.
  The other three skills are refused by design. Hermes also sends `ping`,
  which the allowlist refuses, and it reconnects without failing a turn.
- **"The VM deletes itself."** It had a 4-hour limit. It was deleted by hand
  after 1 h 39 min, when the work was done.

## What it is

NemoClaw is NVIDIA's package for running AI agents. OpenShell is the runtime
that limits what such an agent may touch: which hosts, which files, which
credentials. This build makes three.ws a ready-made capability for those
agents: install it, and a NemoClaw agent can generate, rig and fetch 3D models,
inside a policy that lets it reach three.ws and nothing else.

It also proves the integration we already ship for Hermes Agent inside NVIDIA's
"NemoClaw for Hermes Agent" blueprint.

## Why build it

- Agents are NVIDIA's largest push of 2026
  ([research, agents](../../nvidia-showcase-research.md#agents-are-the-center-of-gravity)).
  The partners it named are large enterprises. A small, working, well-documented
  community entry is how a startup shows up there.
- NVIDIA named exactly one third-party channel: the `NVIDIA/nemoclaw-community`
  repository.
- "3D generation as a tool for agents, safely sandboxed" is a clear, useful
  example for that repository.

## What exists today

| Piece | Where | What it does |
|---|---|---|
| The MCP servers | `api/_mcp-studio/`, [docs/mcp.md](../../mcp.md) | Hosted tools for generating and rigging models, on the free lane with a three.ws API key |
| The Hermes integration | [integrations/hermes/three-ws/](../../../integrations/hermes/three-ws/README.md) | `plugin.json`, `mcp.json` and four skills: create-3d-avatar, find-3d-assets, generate-3d-model, rig-a-model |
| Other NVIDIA integration | [integrations/nvidia/omniverse-kit-extension/](../../../integrations/nvidia/omniverse-kit-extension/README.md) | The neighbor directory this one sits beside |

## What is not known yet

These are read from NVIDIA's repositories in step 0, not assumed:

- How NemoClaw registers tools: MCP servers, a skill format, plugins or
  something else.
- The OpenShell policy file format.
- The licenses of both, and what the community repository accepts.

## Design

```
NemoClaw agent (hosted NVIDIA model endpoint)
    |
OpenShell policy
    |-- network: three.ws hosts the tools need + the model endpoint, nothing else
    |-- files:   one workspace directory, where GLBs are saved
    |-- secrets: the three.ws API key through the runtime's credential mechanism
    |
three.ws MCP server (unchanged)  ->  Forge  ->  GLB URL  ->  saved in the workspace
```

- **No three.ws server changes** unless a real protocol bug turns up, which is
  then fixed test-first. If NemoClaw speaks MCP, the integration is
  configuration. If it does not, the thinnest adapter in its native format
  calls the same public endpoints.
- **The policy must be shown to bite.** One run asks the agent to fetch an
  unrelated host and to write outside the workspace, and both are denied. A
  policy that was never seen to refuse anything proves nothing.
- **A worked example a real person would ask for:** "make a low-poly treasure
  chest, save it to the workspace, and tell me its triangle count and file
  size", run three times with transcripts kept.
- **Hermes inside NemoClaw.** The same policy, with our existing Hermes skills
  running inside NVIDIA's Hermes blueprint. Whatever breaks in our integration
  is fixed test-first.
- **Packaged for a stranger** as `integrations/nvidia/nemoclaw/`: README, config,
  policy explained line by line, the example, a verify script, and a test that
  validates the files against the documented formats.

## Phases

| Phase | Exit condition |
|---|---|
| 1. Run NemoClaw unmodified | Exact versions and commands recorded |
| 2. Connect three.ws | The agent lists and calls our tools |
| 3. Policy | Allowed calls work; a foreign host and an outside write are denied, with the output kept |
| 4. Worked example | Three end-to-end runs, transcripts stored with secrets removed |
| 5. Hermes blueprint | Our existing skills work inside it, or the blueprint is recorded as gone |
| 6. Package and community entry | Directory complete; pull request title and body prepared in `docs/nvidia-nemoclaw-community-pr.md`, not sent |
| 7. Docs | `docs/nemoclaw.md`, linked from the MCP doc, changelog |

## The numbers it leaves behind

Three recorded runs with time per run, the denied actions with their policy
output, and the versions everything was tested against.

## Cost

No new service. At most 5 generated models for the live runs. If a throwaway VM
is needed to install NemoClaw, it deletes itself.

## Risks and fallbacks

| Risk | What we do |
|---|---|
| NemoClaw does not speak MCP | A thin adapter in its native tool format over the same public endpoints |
| The community repository's rules exclude this kind of entry | The integration still ships in our repo and docs; the report says what the rules require |
| NemoClaw changes quickly | Versions are pinned in the README and the verify script fails loudly on a mismatch |

## Owner steps

Push. Open the maintainer discussion on `NVIDIA/nemoclaw-community` about the
location, name and provenance, then the pull request, with the prepared text.
Those are external posts, so they are always the owner's steps. The work order
is in [awaiting-owner](../../../prompts/awaiting-owner/874-nvidia-24-nemoclaw-openshell-integration.md).

## What we can say, and when

NemoClaw and OpenShell are things we integrate with, not technology running in
our production. The honest sentence is: "a NemoClaw agent can generate 3D models
through three.ws under a least-privilege OpenShell policy", with the code link.

# three.ws satellite repositories

This directory is the canonical source for focused repositories exported from the three.ws
monorepo. Each child is complete, independently testable, and intentionally smaller than the
main repository.

| Satellite | Purpose | Export target |
| --- | --- | --- |
| [`agent-starter`](./agent-starter) | One-click Codespaces introduction to an animated 3D agent | `nirholas/threews-agent-starter` |
| [`glb-quality-gate`](./glb-quality-gate) | GitHub Action that reviews changed GLB files in pull requests | `nirholas/glb-quality-gate` |
| [`oracle-desk`](./oracle-desk) | Autonomous pump.fun trading desk on the three.ws Oracle: six desks, a head that fires losing strategy seats, paper by default | `nirholas/oracle-desk` |
| [`vision-assistant`](./vision-assistant) | Voice and vision assistant for three.ws agents: share a camera, tab or screen and talk about it over the three.ws speech, chat, vision and voice APIs (Apache-2.0, derived from Convai's web assistant) | `nirholas/threews-vision-assistant` |
| [`threews-cli`](./threews-cli) | Go command line for the three.ws API: agents, runs, automations, skills, webhooks and every operation in the pinned OpenAPI contract, with a spend gate | `nirholas/threews-cli` |
| [`agent-evals`](./agent-evals) | Eval toolkit for three.ws agents: scenarios as JSON or CSV, a headless runner over the live chat, speech recognition and speech synthesis APIs, latency percentiles against SLAs, failure classes, an LLM judge, a CLI and a local web UI (Apache-2.0, derived from Convai Evals) | `nirholas/threews-agent-evals` |
| [`grok-3d-starter`](./grok-3d-starter) | Small Node web app: chat with Grok and get a textured 3D model on the page, with Grok calling the three.ws MCP server over the xAI Responses API (Apache-2.0) | `nirholas/grok-3d-starter` |

Build every publishable tree with:

```bash
npm run export:growth-satellites
```

The exporter is one-way. The monorepo is always the source of truth; exported repositories
must never be merged back into it.

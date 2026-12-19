# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository.

## What this is

three.ws 3D Studio is an MCP app that makes 3D models and the files teams need from them (AR links, turntables,
posters, game-ready LODs, rigged characters, printable STL and 3MF). This repository is the **plugin package**:
the MCP server entry, four agent skills, three Grok Bot templates, listing text, the demo and two test scripts.

The server is not here. It lives in [nirholas/three.ws](https://github.com/nirholas/three.ws)
(`api/mcp-studio/teams.js`, `api/_mcp-studio/teams/`) and is deployed at `https://three.ws/api/mcp-studio/teams`.
Changes to tool behavior, limits or the content policy belong there; this repo only describes them.

## Setup and commands

There is no `package.json` and nothing to install or build. The scripts are plain Node.js ES modules and use
only Node built-ins and `fetch` (`directory-check.mjs` also imports the TypeScript files it downloads, which is
why it runs under `tsx` or `--experimental-transform-types`).

```bash
# Directory submission checks against the deployed server (downloads cursor/community-plugins code at a pinned commit)
npx tsx scripts/directory-check.mjs                  # Node 26 and later
node --experimental-transform-types scripts/directory-check.mjs   # Node 22 to 25
npx tsx scripts/directory-check.mjs --local http://127.0.0.1:<port>/api/mcp-studio/teams   # a locally served handler

# Live run of the bot templates: calls the xAI API and the production studio, and spends money
set -a; . <xai key file>; . <three.ws key file>; set +a   # XAI_API_KEY, THREEWS_API_KEY
node scripts/live-bot-run.mjs [--model grok-4.7] [--only 3d-studio:1,game-asset-artist:4] [--budget 4.5] [--out tests/live-bots/results]
node scripts/live-bot-run.mjs --anonymous --out /tmp/live-bots   # no THREEWS_API_KEY: checks the first tool call only
```

`directory-check.mjs` rewrites `listings/directory-check.json` and exits 1 if a live check fails.
`live-bot-run.mjs` spends xAI credit and uses the studio's daily allowance. Don't run it unless the user asks, and
prefer `--only` for the starters you changed. Never pass keys on the command line; load them from files into the
environment.

The demo is rebuilt from a three.ws checkout; see [demo/README.md](demo/README.md).

## Code map

- `.mcp.json`: the MCP server entry (`three-ws-3d-studio`, the `?auth=oauth` URL)
- `.cursor-plugin/plugin.json`, `.grok-plugin/plugin.json`: plugin manifests for Cursor and Grok Build
- `skills/<name>/SKILL.md`: agent skills with `name` and `description` front matter; `three-ws-3d-studio` is the
  working loop the others build on
- `bots/*.md`: Grok Bot templates (fields table, description, instructions, conversation starters, rule check).
  `live-bot-run.mjs` reads the instructions and starters from these files.
- `listings/`: ready-to-paste submission text and screenshots; `directory-check.json` is generated
- `scripts/directory-check.mjs`: runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin`
- `scripts/live-bot-run.mjs`: plays Grok Bot with the xAI Responses API and the live studio's tool list; the
  `SCENARIOS` table holds each starter's simulated attachments and expected tools
- `tests/live-bots/`: fixtures, transcripts and summaries of the live runs
- `demo/`: the demo video and the scripts that built it
- `docs/BUILD-NOTES.md`: decisions, measurements, reviews and live results

## Conventions

- Keep `.cursor-plugin/plugin.json` and `.grok-plugin/plugin.json` identical.
- The tool names, argument names and reason codes in the skills and bot templates must match the server's tool
  list. Check the server reference (https://three.ws/docs/grok-bot-3d-studio) before changing them.
- Skills and bot instructions must not tell the bot to invent links, describe models it has not received, or end
  a reply on a promise of work. The live run checks for invented links.
- Each bot template has exactly five conversation starters (the live run checks this), and they line up by
  position with `SCENARIOS` in `scripts/live-bot-run.mjs`; change both together.
- Transcripts are redacted (`X-Amz-Signature`, `X-Amz-Credential` and other signatures). Never commit keys,
  unredacted presigned URLs or `tests/live-bots/.cache/`.
- Every number in the README and build notes comes from a run. Don't add claims that a script or test doesn't
  back.
- JavaScript and JSON use tabs. Prose is plain and specific: say what was measured and what was simulated.

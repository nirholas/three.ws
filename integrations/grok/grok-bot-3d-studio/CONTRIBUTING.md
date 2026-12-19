# Contributing

Thanks for helping improve three.ws 3D Studio.

## What lives where

This repository holds the plugin manifests, the skills, the Grok Bot templates, the listings, the demo and the test
scripts. The MCP server itself is in [nirholas/three.ws](https://github.com/nirholas/three.ws). A change to what a
tool does, the limits or the content policy is a change there; open an issue here if you aren't sure.

## Getting set up

There is nothing to install. With Node.js 22 or later:

```bash
npx tsx scripts/directory-check.mjs        # on Node 22 to 25: node --experimental-transform-types scripts/directory-check.mjs
```

The directory check needs no keys and costs nothing. The live bot run calls the xAI API and the production
studio, so it needs `XAI_API_KEY` and `THREEWS_API_KEY` and spends money. It stops before `--budget` dollars
(default 4.5). Use `--only` to run just the starters you changed:

```bash
set -a; . <xai key file>; . <three.ws key file>; set +a
node scripts/live-bot-run.mjs --only 3d-studio:2
```

## Pull requests

- Keep `.cursor-plugin/plugin.json` and `.grok-plugin/plugin.json` identical.
- Use the tool and argument names the server actually exposes.
- If you change a skill or a bot template, say which starters you ran with `live-bot-run.mjs` and what happened,
  or say that you didn't run it.
- If you change a conversation starter, update `SCENARIOS` in `scripts/live-bot-run.mjs` to match.
- Don't commit keys, unredacted presigned URLs or the `tests/live-bots/.cache/` folder.

## Reporting problems

Open an issue with the client you used (Grok Bot, Grok Build, Cursor or another MCP client), what you asked, the
tool that failed and the `reason` it returned. Remove links with signatures and any keys first. For security
problems, follow [SECURITY.md](SECURITY.md) instead.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).

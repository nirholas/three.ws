# grok-build.directory and the Grok Build plugin marketplace (owner actions)

## grok-build.directory

Submit at https://grok-build.directory/plugins/new (sign in with X, GitHub or Google), once the repo is public:

| Field | Value |
|---|---|
| Repository URL | `https://github.com/nirholas/grok-bot-3d-studio` |
| Name | three.ws 3D Studio (auto-detected from `.cursor-plugin/plugin.json`) |
| Description | auto-detected; or the one-line version below |
| Homepage | `https://three.ws/docs/grok-bot-3d-studio` |
| Keywords | three-ws, 3d-studio, three.ws 3d, glb, ar |
| Components | auto-detected: 1 MCP server (`three-ws-3d-studio`), 4 skills |

One line: `3D production from your agent: text, photos or a sketch to a 3D model, plus edits, AR links, turntable videos, posters, game-ready LODs, rigged characters and printable STL files.`

An app submitted on grok-bot.directory is stored as the same cursor.directory plugin, so it may appear here already after that submission; check before submitting twice (the directories refuse duplicates).

## xai-org/plugin-marketplace (optional, pull request)

The official Grok Build catalog takes a pull request adding one entry to `.grok-plugin/marketplace.json` with the repo URL and a pinned 40-character commit SHA, then the regenerated index. Its reviewers prefer sources from an organization rather than a personal account, and the queue is long (about 1,800 open PRs on 2026-12-18), so this is optional. Entry, once the repo is public:

```json
{
  "name": "three-ws-3d-studio",
  "source": { "source": "url", "url": "https://github.com/nirholas/grok-bot-3d-studio.git", "sha": "<40-char commit of main>" },
  "description": "3D production from your agent: text, photos or a sketch to a 3D model, plus edits, AR links, turntables, posters, game-ready LODs, rigging and printable STL.",
  "category": "media",
  "homepage": "https://three.ws/docs/grok-bot-3d-studio",
  "keywords": ["three-ws", "three.ws 3d"]
}
```
Then `python3 scripts/generate-plugin-index.py && python3 scripts/validate-catalog.py && python3 scripts/generate-plugin-index.py --check`.

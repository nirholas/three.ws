# grok-build.directory and the Grok Build plugin marketplace

## grok-build.directory

Submit at https://grok-build.directory/plugins/new (sign in with X, GitHub or Google). Same "Before submitting" lane check as in `grok-bot-directory.md`.

The form auto-detects from a GitHub URL, then shows Logo, Name and Description to edit; homepage and keywords come from the manifest (they are fields only in the manual mode). The site's code (cursor/community-plugins, `apps/cursor`) requires a name of at least 2 and a description of at least 10 characters, with no maximum.

| Field | Value |
|---|---|
| GitHub URL | `https://github.com/nirholas/three-ws-3d-studio` |
| Logo | auto-detected: `assets/logo.png` (512x512) |
| Name | three.ws 3D Studio (auto-detected from `.cursor-plugin/plugin.json`) |
| Description | auto-detected (259 characters); or the one-line version below (179 characters) |
| Homepage (from the manifest) | `https://three.ws/docs/grok-bot-3d-studio` |
| Keywords (from the manifest) | three-ws, 3d-studio, three.ws 3d, glb, ar |
| Components | auto-detected: 1 MCP server (`three-ws-3d-studio`), 4 skills |

One line: `3D production from your agent: text, photos or a sketch to a 3D model, plus edits, AR links, turntable videos, posters, game-ready LODs, rigged characters and printable STL files.`

An app submitted on grok-bot.directory is stored as the same plugin record grok-build.directory shows (both sites run on cursor/community-plugins), so it may appear here already after that submission; check before submitting twice (the directories refuse duplicates).

## xai-org/plugin-marketplace (optional, pull request)

xAI's Grok Build plugin catalog takes a pull request adding one entry to `.grok-plugin/marketplace.json` with the repo URL and a pinned 40-character commit SHA, then the regenerated index. Its reviewers prefer sources from an organization rather than a personal account, and the queue is long (1,813 open PRs on 2026-12-19), so this is optional. No entry exists yet. On 2026-12-19 the entry below, with `sha` set to `main` (73cc797d6ee79e73f6c1035c5358fe39e0320917), passed `validate-catalog.py`, `generate-plugin-index.py` and `generate-plugin-index.py --check` in a scratch copy of the catalog (index: 1 MCP server, 4 skills, version 1.0.0). Its guide asks for brand-scoped keywords; the entry's are, but the manifest's `glb` and `ar` are generic. Entry:

```json
{
  "name": "three-ws-3d-studio",
  "source": { "source": "url", "url": "https://github.com/nirholas/three-ws-3d-studio.git", "sha": "<40-char commit of main>" },
  "description": "3D production from your agent: text, photos or a sketch to a 3D model, plus edits, AR links, turntables, posters, game-ready LODs, rigging and printable STL.",
  "category": "media",
  "homepage": "https://three.ws/docs/grok-bot-3d-studio",
  "keywords": ["three-ws", "three.ws 3d"]
}
```
Then `python3 scripts/generate-plugin-index.py && python3 scripts/validate-catalog.py && python3 scripts/generate-plugin-index.py --check`.

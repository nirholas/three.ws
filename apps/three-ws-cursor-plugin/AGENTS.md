# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

This is `three-ws` 2.1.0, a Cursor plugin. The whole three.ws 3D suite for Cursor: generate models, avatars, CAD parts, materials and scenes; retexture, remesh, segment, rig and animate them; render, inspect, print-check and export to AR or OpenUSD; and search a free asset catalog.

## Source of truth

The plugin lives in the three.ws repository ([nirholas/three.ws](https://github.com/nirholas/three.ws)). Make changes there.

Every skill here is a byte-identical copy of the shared skill pack in `.agents/skills/` (a copy may leave out a skill's scripts). Edit the pack, then copy it in.

## Layout

| Path | What it is |
|---|---|
| `.cursor-plugin/` | the plugin manifest |
| `AGENTS.md` | this file |
| `CHANGELOG.md` | what changed in each version |
| `LICENSE` | the license |
| `README.md` | what users read: install, tools, disclosures |
| `SECURITY.md` | how to report a vulnerability |
| `assets/` | logo and screenshots |
| `commands/` | slash commands |
| `evals/` | review cases: prompts that should use the plugin and near misses that must not |
| `llms.txt` | an index of this repository for AI agents |
| `mcp.json` | the MCP server configuration |
| `rules/` | rules the client attaches when their description matches the task |
| `skills/` | agent skills, one folder per skill, each with a SKILL.md |

## Rules

- Bump `version` in `.cursor-plugin/plugin.json` for every release, and tag the release `v<version>`.
- The MCP server URL is the hosted three.ws studio. Never point it anywhere else, and never commit a key or token.

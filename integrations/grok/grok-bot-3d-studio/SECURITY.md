# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/nirholas/three-ws-3d-studio/security/advisories/new).
Include the steps to reproduce the problem and its impact.

## Scope

This repository is the plugin package for the three.ws 3D Studio MCP server. Problems that are in scope include:

- the plugin manifests or `.mcp.json` sending clients to a server other than `https://three.ws/api/mcp-studio/teams`
- skills or bot templates that lead an agent to leak data from a thread, invent links, or act outside the
  request
- `scripts/live-bot-run.mjs` leaking `XAI_API_KEY`, `THREEWS_API_KEY` or presigned upload signatures into
  transcripts or logs
- `scripts/directory-check.mjs` importing code from anywhere other than the pinned cursor/community-plugins commit

The server code lives in [nirholas/three.ws](https://github.com/nirholas/three.ws). Problems in the hosted
studio, such as one workspace reaching another's models or photos, OAuth scope or audience bypasses, SSRF through
model or photo URLs, bypassing the daily allowances, or getting around the content policy, can also be reported
here. Say that the report is about the server.

## Supported versions

Only the latest commit on `main` and the deployed server are supported.

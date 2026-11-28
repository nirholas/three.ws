# Hermes Agent plugin catalog listing

Target: `https://github.com/NousResearch/hermes-agent`, one new file `plugin-catalog/three-ws.yaml`.
A merged entry gets a page at `https://hermes-agent.nousresearch.com/marketplace/three-ws` (the
README at the pinned commit renders there) and installs with `hermes plugins install three-ws`.

Status 2026-11-28: everything is built and tested; the public mirror repo and the PR wait on the
owner's yes (they publish outside the repo). No three.ws entry or PR exists upstream yet, and the
name `three-ws` is free.

The earlier route in this file (`optional-mcps/three-ws/manifest.yaml`, `auth: {type: none}`) is
retired: generating now needs a free three.ws account, which that format cannot sign in to, and the
plugin catalog is the surface with the marketplace page.

## What ships

- Source: `integrations/hermes/three-ws/` (Agent Plugins v1: `plugin.json`, `mcp.json`, four skills
  kept byte-identical to `.agents/skills/` by `tests/hermes-plugin.test.js`).
- Mirror: `nirholas/three-ws-hermes-plugin`, built by
  `node scripts/export-plugin-repo.mjs --src integrations/hermes/three-ws --out dist/three-ws-hermes-plugin`.
  Hermes clones the whole repo on install, so the 2.9 GB monorepo cannot be the `repo`.
- Pinned export: `1f7224f4364fdd98ad03f8694aadba926b83b2cb` (three-ws 1.2.0, exported from monorepo
  `bd6ade212`). Re-exporting after any new monorepo commit yields a different SHA, because the
  export commit message names the monorepo HEAD; `scripts/submit-hermes-catalog.sh` refuses to run
  when the export and the entry disagree.
- Entry: [hermes-agent/three-ws.yaml](hermes-agent/three-ws.yaml). PR description, disclosures and
  test results: [hermes-agent/pr-body.md](hermes-agent/pr-body.md).

## The sign-in decision

A portable package's remote server carries only `type`, `url` and `headers`, so Hermes never runs
OAuth for it, and `https://three.ws/api/mcp-studio?auth=oauth` answered HTTP 401 with zero tools
(reproduced on Hermes v0.23.5 with the MCP SDK installed). Plugin 1.2.0 runs the pinned
`mcp-remote@0.1.49` over stdio instead, the shape the catalog already admitted for `adaptlypost`,
with its token folder moved into `${PLUGIN_DATA}/mcp-auth`. `requires_hermes: ">=0.21.6"` is the
first release whose portable loader expands `${PLUGIN_DATA}` in stdio `env` (checked at the tag).

## Verification (2026-11-28, Hermes v0.23.5)

- `hermes plugins validate --install-deps` on the export: passed, security scan safe, no Python.
- `scripts/validate_plugin_catalog.py` on the entry: valid.
- Installed with `--ref 1f7224f…`, fresh sign-in through the real three.ws consent screen, 21 tools,
  `search_catalog` and `forge_free` called through Hermes's dispatcher; `get_job` returned a 4.8 MB
  GLB. Unattended connect with no tokens gave up after 63.7 s with 0 tools and Hermes continued.
- Not runnable before the push: the catalog CI's pinned-source gate
  (`scripts/ci/catalog_validate_pinned_entries.py`) requires an `https://` repo URL. It runs the
  same `hermes plugins validate` that passed above.

Harness used (session scratch, reproducible from these notes): a Hermes tag checkout with
`uv sync --frozen --extra mcp`, a throwaway `HERMES_HOME`, a Python driver that calls
`tools.mcp_tool_discovery.register_mcp_servers` and `model_tools.handle_function_call`, and a
Playwright driver that reads the authorization URL from `$HERMES_HOME/logs/mcp-stderr.log`, signs in
with the QA account and clicks Allow.

## Owner step

With the owner's yes, one command creates the public mirror at the pinned commit, forks
`NousResearch/hermes-agent`, adds the entry on a branch and opens the PR with the prepared body:

```bash
git push threews main   # so the export commit's "Exported from .../tree/bd6ade212..." link resolves
bash scripts/submit-hermes-catalog.sh
```

After it opens: wait for the catalog CI job to go green, answer reviewer questions on the PR, and
bump the pin with a new PR (rule 4) whenever the plugin changes.

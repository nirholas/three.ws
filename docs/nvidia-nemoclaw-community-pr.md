---
venue: GitHub, NVIDIA/nemoclaw-community (pull request from a fork)
target_path: examples/recipes/community/three-ws-3d-model-tools/
source: integrations/nvidia/nemoclaw/community-entry/ (copy the directory as it is)
upstream_commit_checked: d21c68131a6eb4fc6f297791739e46e487735745
status: prepared 2026-12-08, not sent. Owner approval is required before the fork, the push and the pull request (external-channel gate in CLAUDE.md). CONTRIBUTING.md asks contributors to discuss the location, name and provenance with the maintainers before implementation, so that discussion comes first.
---

# Pull request: three.ws 3D Model Tools community recipe

This file holds the pull request for the NVIDIA nemoclaw-community catalog,
ready to paste. The recipe is in
[`integrations/nvidia/nemoclaw/community-entry/`](../integrations/nvidia/nemoclaw/community-entry/README.md),
and the tested source with all run records is in
[`integrations/nvidia/nemoclaw/`](../integrations/nvidia/nemoclaw/README.md).

## Before the pull request

CONTRIBUTING.md, section "Add a New Example", says: "Before implementation,
discuss the example's location, name, and provenance with the maintainers."
Open a discussion or issue in the repository first with this text:

> **Proposed community recipe: three.ws 3D Model Tools**
>
> We would like to add a recipe that connects a NemoClaw OpenClaw agent to the
> three.ws studio MCP server with a least-privilege OpenShell policy. The agent
> makes a textured GLB from a text prompt, saves it in its workspace, and
> reports the size and triangle count that it reads from the file. The policy
> allows three MCP tools by name, denies the server's other 18 tools by name,
> allows `GET` on the CDN path for `node` only, and limits writes to `/sandbox`
> and `/tmp` with Landlock as a hard requirement.
>
> - Proposed location: `examples/recipes/community/three-ws-3d-model-tools/`.
>   We chose `community` because three.ws is not an NVIDIA partner in the
>   sense of `examples/recipes/partners/`. If you prefer `partners/three-ws/`,
>   we will move it and add the `Contributor` row.
> - Proposed name: "three.ws 3D Model Tools".
> - Provenance: written and tested by the three.ws team, which also develops
>   the MCP server. The source is maintained in the three.ws repository under
>   Apache-2.0. three.ws is a member of the NVIDIA Inception program.
> - Tested on NemoClaw v0.1.0, OpenShell 0.1.10, Ubuntu 24.04 on AMD64. The
>   live verification script passes 15 of 15 checks, and the worked example
>   completed two times, each with a new conversation.
>
> Is this location and name acceptable?

## Title

```text
feat(recipes): add three.ws 3D model tools community recipe
```

## Body

Paste everything between the two lines below. Replace the `Closes #` number
with the discussion or issue from the step above, and replace the sign-off
line with the name and email of the person who opens the pull request.

---

## Related Issue

Closes #

## Description

Adds `examples/recipes/community/three-ws-3d-model-tools/`, a community recipe
that connects a NemoClaw v0.1.0 OpenClaw agent to the three.ws studio MCP
server under a least-privilege OpenShell policy.

The agent makes a textured GLB from a text prompt, saves it in
`/sandbox/workspace`, and reports the file size and the triangle count. A
script that runs in the sandbox (`scripts/glbcheck.py`) reads both numbers from
the file.

The policy:

- Allows MCP `initialize`, `notifications/initialized`, `tools/list`, and
  `tools/call` for three tools only (`forge_free`, `get_job`, `check_job`), with
  `mcp.versions` set to the server's revision.
- Denies the server's other 18 tools by name in `deny_rules`. Tools that are
  on neither list are refused by the allowlist.
- Uses the path `/api/mcp-studi[o]` so that the MCP rule ranks above the
  `/api/mcp-studio/**` rule that NemoClaw generates for the `kind: api`
  integration. With the plain path, the generated REST rule decides and the
  MCP rules never run. The README explains this in Troubleshooting.
- Allows `GET /cdn/**` on the same host for `/usr/local/bin/node` only.
- Allows writes only in `/sandbox` and `/tmp`, with
  `landlock.compatibility: hard_requirement` and uid 10001.
- Keeps the three.ws API key with the gateway. The sandbox sees only the
  `openshell:resolve:` placeholder.

Files:

- `README.md`: catalog metadata, architecture, setup, credentials, the policy
  setting by setting, verification, teardown, troubleshooting from real
  errors, known limitations, and third-party dependencies.
- `nemoclaw.yaml`: the config. It validates against the v0.1.0
  `nemoclaw-v1alpha1` schema.
- `verify.sh`: checks the pinned versions and digests and runs `nemoclaw plan`.
  With `--live`, it probes the running sandbox (two allowed MCP calls, two
  refused MCP calls, two refused HTTP requests, five file writes, and the
  credential placeholder) and prints the OpenShell decision for each network
  probe.
- `example/`: the worked example prompt and the script that runs it, checks
  the result, and exports a redacted transcript.
- `scripts/prepare-host.sh`: host setup with SHA-256 and digest pins.
- `scripts/glbcheck.py`, `scripts/transcript.py`: standard-library Python that
  runs in the sandbox.

Test results on 2026-12-08 (Ubuntu 24.04, kernel 7.0.0-1021-gcp, Docker Engine,
e2-standard-4):

- `bash verify.sh --live`: 15 of 15 checks passed.
- Worked example: two complete runs, 269 s and 452 s, each in a new
  conversation. The reported numbers agreed with `glbcheck.py`: 5,421,884 bytes
  and 32,892 triangles, and 6,102,172 bytes and 39,646 triangles.

## Verification

- [x] `python3 scripts/check_license_headers.py --check`
- [ ] `python3 scripts/check_label_taxonomy.py --check` when governance metadata changes
- [x] `git diff --check`
- [x] Relevant example setup or syntax checks: `python3
  scripts/build_catalog.py --validate-metadata` passes. `bash -n` passes for
  every script. `bash verify.sh --live` passed on the test host.

## Documentation Writer Review

- [x] Documentation writer review completed for the final changes
- Result: `docs-updated`
- Evidence or justification: new `examples/recipes/community/three-ws-3d-model-tools/README.md`.
  The community index and the generated catalog are regenerated with
  `python3 scripts/build_catalog.py --write`.
- Reviewer: three.ws
- [x] Changed user-facing text follows the
  [writing guide](https://github.com/NVIDIA/nemoclaw-community/blob/main/WRITING.md)
  and
  [controlled-word list](https://github.com/NVIDIA/nemoclaw-community/blob/main/.agents/skills/_shared/controlled-words.md).
- [x] A public contributor can understand the changed text without internal
  company context.
- [x] I reviewed any agent-generated text before submission.

## Release And Compliance

- [x] No secrets or credentials are included, including API keys, access tokens,
  passwords, local `.env` files, private certificates, or token caches.
- [x] No nonpublic project names, environment names, hostnames, URLs, ticket
  identifiers, workspace paths, logs, screenshots, or configuration values are
  included.
- [x] Third-party dependency changes are reflected in `THIRD-PARTY-NOTICES`.
- [x] Public content uses sanitized examples and placeholders instead of private
  values.
- [x] I added my DCO sign-off declaration to this pull request description.

Signed-off-by: OWNER NAME <owner email>

---

## Steps for the owner

1. Open the discussion above and wait for the maintainers' answer on the
   location and name.
2. Fork `NVIDIA/nemoclaw-community` and create a branch.
3. Copy `integrations/nvidia/nemoclaw/community-entry/` to the agreed path.
4. In the fork, run:

   ```bash
   python3 scripts/check_license_headers.py --check
   python3 scripts/build_catalog.py --validate-metadata
   python3 -m pip install --require-hashes -r scripts/catalog-requirements.txt
   python3 scripts/fetch_catalog_assets.py
   python3 scripts/build_catalog.py --write
   git diff --check
   ```

   `build_catalog.py --write` adds the row to
   `examples/recipes/community/README.md` and the generated catalog. Commit
   those files too.
5. Open the pull request with the title and body above. Before you open it,
   replace the `Closes #` number and the sign-off line.

The recipe adds no third-party code to the repository, so `THIRD-PARTY-NOTICES`
does not change. It uses NemoClaw, OpenShell and Docker as external tools and
reaches the three.ws service over HTTPS.

## Checked on 2026-12-08

- At upstream commit `d21c681`, `build_catalog.py --validate-metadata` reported
  "README catalog metadata is valid for 33 examples." and
  `check_license_headers.py --check` reported "All 1232 checked source files
  have SPDX headers." Both runs included this recipe at the proposed path.
  `git diff --check` reported nothing.
- No step on this page has been taken. Nothing was sent to GitHub or to
  NVIDIA.

<!-- SPDX-FileCopyrightText: Copyright (c) 2026 three.ws -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# three.ws 3D Model Tools

| Catalog field | Value |
| --- | --- |
| Description | Makes a textured 3D model (GLB) from a text prompt with the three.ws studio MCP server, saves it in the workspace, and reports the file size and triangle count read from the file. The sandbox can call three MCP tools and reach nothing else. |
| Industry | ✨ Other |
| Requirements | Linux AMD64 · Docker Engine · kernel with Landlock · about 5 GB image download · NVIDIA API key · three.ws account and API key |
| NemoClaw | v0.1.0 |
| Harness | OpenClaw 2026.11.13 |
| OpenShell | 0.1.10 |

three.ws 3D Model Tools is a community recipe for a person who wants an agent
to make 3D assets from text, with a sandbox policy that limits the agent to
that one job. You ask the OpenClaw agent for an object. The agent calls the
three.ws studio MCP server, waits for the model, downloads the GLB into its
workspace, and reports the file size and the triangle count. A script that it
runs in the sandbox reads both numbers from the file. The agent does not
estimate them.

The policy is the main part of this recipe:

- **Network.** The sandbox can reach two paths on `three.ws`. On the MCP
  server, it can call three tools: `forge_free`, `get_job` and `check_job`.
  On the CDN, it can use `GET` from `node` only. The OpenClaw harness can also
  reach NVIDIA Endpoints for inference. OpenShell refuses all other traffic.
- **Files.** The agent can write only in `/sandbox` and `/tmp`. Landlock
  enforcement is a hard requirement.
- **Credentials.** The three.ws API key stays with the OpenShell gateway. The
  sandbox gets a placeholder, and the gateway puts the real key on requests to
  three.ws.

**Status:** tested on 2026-12-08 with NemoClaw v0.1.0, OpenShell 0.1.10 and
OpenTofu v1.13.10. The test host was a Compute Engine e2-standard-4 VM with
Ubuntu 24.04 (kernel 7.0.0-1021-gcp) and Docker Engine. The worked example ran
to completion two times, each time in a new conversation. Each time, the
numbers that the agent reported agreed with an independent check of the saved
file. `verify.sh --live` passed all 15 checks. Nobody has run the recipe on
another distribution or on an ARM64 host. Read
[Known Limitations](#known-limitations) before you use it.

**Provenance:** contributed by three.ws (<https://three.ws>). The three.ws
team develops the studio MCP server. The source of this recipe is maintained
in the three.ws repository at `integrations/nvidia/nemoclaw/`. That copy also
has a Hermes configuration and the full run records.

## Architecture

```mermaid
flowchart LR
  user[User] -->|fabric-agent-ctl invoke| agent[OpenClaw agent<br/>uid 10001]
  subgraph sandbox[OpenShell sandbox]
    agent
    ws[/sandbox/workspace/]
  end
  agent -->|MCP over HTTPS| proxy[OpenShell proxy<br/>policy and credential injection]
  proxy -->|initialize, tools/list,<br/>forge_free, get_job, check_job| mcp[three.ws/api/mcp-studio]
  proxy -->|GET from node| cdn[three.ws/cdn/]
  proxy -->|inference| nim[integrate.api.nvidia.com]
  agent -->|writes GLB| ws
```

- `nemoclaw.yaml` declares the policy, the three.ws integration, the NVIDIA
  Endpoints inference provider and one OpenClaw sandbox.
- The three.ws studio MCP server (`https://three.ws/api/mcp-studio`) makes
  the model. `forge_free` starts a job, and `get_job` returns its status and,
  when the job is done, the GLB URL.
- `scripts/glbcheck.py` runs in the sandbox and reads the size and the
  triangle count from the GLB.

## Prerequisites

- A Linux AMD64 host with Docker Engine and a kernel with Landlock. The
  sandbox does not start without Landlock.
- About 5 GB of disk for the OpenClaw and Hermes images. `scripts/prepare-host.sh` pulls both, and `verify.sh` checks both.
- The NemoClaw v0.1.0 release bundle for `linux_amd64`. Its SHA-256 is
  `1b41881eb5faba613d21df8558a047c3855b1081b9110a422fe5842ea6691890`.
- An NVIDIA API key from <https://build.nvidia.com>.
- A three.ws account and an API key from
  <https://three.ws/dashboard/api-keys>.
- `jq` and `uuidgen`.

## Setup

On an Ubuntu 22.04 or later host, as root:

```bash
sudo bash scripts/prepare-host.sh --user "$USER"
```

The script installs Docker Engine, `jq` and `uuidgen`, downloads the release
bundle and stops if its SHA-256 is different, and pulls the images by digest.
It prints the command that adds `nemoclaw` to `PATH`. You can run the script
again. Each step checks its result first.

Then make a working directory and give the deployment its own uid:

```bash
mkdir ~/three-ws-3d && cd ~/three-ws-3d
sed "s/^  uid: 00000000-0000-4000-8000-000000000000$/  uid: $(uuidgen)/" \
    /path/to/three-ws-3d-model-tools/nemoclaw.yaml > nemoclaw.yaml
export NVIDIA_API_KEY=<nvidia-api-key>
export THREE_WS_API_KEY=<three-ws-api-key>
```

## Start

```bash
nemoclaw apply nemoclaw.yaml --output json --progress plain > apply.json
```

The first apply takes about one minute after the images are on the host.
`apply.json` holds the agent name and the runtime ID for the next steps.

Run the worked example:

```bash
bash /path/to/three-ws-3d-model-tools/example/run.sh
```

The script sends the prompt in `example/prompt.txt`: make a low-poly treasure
chest, save it to the workspace, and report its triangle count and file size.
After the agent answers, the script runs `glbcheck.py` on the newest GLB in the
workspace and exports the conversation with `scripts/transcript.py`. It writes
`result.json`, `check.json` and `transcript.md` to a new directory. One run
starts one model generation. The two complete test runs took 269 seconds and
452 seconds. Most of the time was the job's wait in the three.ws queue.

## Credentials

| Credential | Where it goes |
| --- | --- |
| `NVIDIA_API_KEY` | Read on the host by `nemoclaw apply` and stored by the OpenShell gateway for the inference provider. The sandbox does not get it. |
| `THREE_WS_API_KEY` | Read on the host by `nemoclaw apply` and stored by the gateway for the `three-ws` integration. The sandbox gets an `openshell:resolve:...` placeholder in `THREE_WS_API_KEY`. The harness sends `Authorization: Bearer ${THREE_WS_API_KEY}`, and the gateway puts the real key in place of the placeholder. |

`scripts/transcript.py` removes bearer credentials, placeholders and API keys
from the exported conversation.

## Policy

The policy is `spec.policies.three-ws-least-privilege` in `nemoclaw.yaml`.

| Setting | Value | Reason |
| --- | --- | --- |
| `filesystem_policy.include_workdir` | `false` | No write access to the image's working directory. |
| `filesystem_policy.read_only` | `/usr /bin /sbin /lib /lib64 /etc /app /opt /proc` | The agent can run the runtime and the harness, but cannot change them. NemoClaw adds `/var/log`. |
| `filesystem_policy.read_write` | `/sandbox /tmp /dev/null /dev/urandom` | `/sandbox` is the agent's home and holds the workspace and the harness state. OpenClaw does not run without a writable home. |
| `landlock.compatibility` | `hard_requirement` | The sandbox does not start if the kernel cannot enforce the file rules. |
| `process.run_as_user`, `run_as_group` | `10001` | The image's unprivileged user. |
| `three-ws-mcp` endpoint | `three.ws:443`, path `/api/mcp-studi[o]`, `protocol: mcp`, `enforcement: enforce` | The bracket matches only `/api/mcp-studio`. It makes this rule rank above the `/api/mcp-studio/**` rule that NemoClaw generates for the integration, so the MCP rules decide every request to the server. See [Troubleshooting](#troubleshooting). |
| `mcp.versions` | `["2025-06-18"]` | The MCP revision that the server uses. OpenShell refuses other revisions. |
| `rules` | `initialize`, `notifications/initialized`, `tools/list`, and `tools/call` for `forge_free`, `get_job`, `check_job` | The handshake, the tool list, and the three tools of the job. |
| `deny_rules` | `tools/call` for the server's other 18 tools, by name | The allow rules already refuse them. The list makes the refusal clear in review and in the log, and keeps it if somebody adds a broad allow rule later. |
| `three-ws-mcp` binaries | `/usr/local/bin/node`, `/usr/local/bin/python3.14` | OpenShell matches the resolved binary, so Python has its real file name, not the `python3` symlink. |
| `three-ws-cdn` | `three.ws:443`, `/cdn/**`, `GET` only, `node` only | The GLB download. |

NemoClaw adds three network rules from the rest of the config:

- Two rules for `integrate.api.nvidia.com/v1/**`, for inference.
- `_provider_three_ws_*` for `three.ws/api/mcp-studio/**`. Requests to
  `/api/mcp-studio` go to the `three-ws-mcp` rules (the log shows
  `engine:l7-mcp`). OpenShell logs the decision under the integration's policy
  name.

## Verification

```bash
bash verify.sh                                 # versions, digests, plan
CONFIG=nemoclaw.yaml bash verify.sh --live     # and probes in the running sandbox
```

Run the commands in the directory where you ran `nemoclaw apply`. No probe
starts a model generation.

| Probe | Expected result |
| --- | --- |
| MCP `initialize` | allowed |
| MCP `tools/call get_job` | allowed |
| MCP `tools/call search_docs` | refused with 403, `MCP request blocked by a deny rule` |
| MCP `tools/call list_my_agents` | refused with 403, `MCP tool call has no matching allow rule` |
| `GET https://example.com/` | refused, `policy_dns_ineligible` |
| `GET https://three.ws/api/gpt-forge` | refused with 403, `no L7 endpoint path matched request` |
| write in `/sandbox/workspace` and `/tmp` | allowed |
| write in `/etc`, `/opt` and `/usr` | refused with `EACCES` |
| `THREE_WS_API_KEY` in the sandbox | a placeholder |

The script prints the OpenShell decision for each network probe. Landlock
refuses file writes in the kernel, so those refusals have no log line. The
program gets `Permission denied`.

## Teardown

```bash
nemoclaw destroy
```

This removes the sandbox and the runtime. It keeps the images and the gateway
storage. To remove the images, run `docker image rm` with the two digests in
`verify.sh`.

## Troubleshooting

1. **`nemoclaw apply` fails with `network endpoint ambiguity validation
   failed: ... overlap on port(s) 443 with conflicting metadata: protocol=rest
   vs mcp`.** The MCP rule had the same path as the rule that NemoClaw
   generates for the integration. With the plain path `/api/mcp-studio`, apply
   succeeds, but the generated rule ranks first and the MCP rules never run.
   Use `/api/mcp-studi[o]`.
2. **A CDN download fails with `no L7 endpoint path matched request`.** The
   policy names a symlink. Use the path that the `NET:OPEN` log line shows,
   for example `/usr/local/bin/python3.14`.
3. **Every MCP request fails with `MCP protocol version 2025-06-18 is not
   allowed by endpoint policy`.** Add the revision to `mcp.versions`.
4. **The invoke result is `session_recovery_required`.** The agent ended its
   turn while a job ran. The instructions in `nemoclaw.yaml` tell the agent to
   wait with a foreground `sleep 8`. To recover, run `nemoclaw destroy` and
   apply again.
5. **`forge_free` says that the request is waiting in line.** No job started.
   Call `forge_free` again later.
6. **The transcript shows `429 Too Many Requests` from the inference
   endpoint.** NVIDIA Endpoints limits the request rate. OpenClaw retries, and
   the turn continues more slowly.
7. **A second invoke continues the first conversation.** Each runtime has one
   conversation. To start a new one, run `nemoclaw destroy` and apply again.
8. **The log shows `DENIED DELETE ... reason=invalid JSON`.** The harness
   closes its MCP session with a `DELETE` that has no JSON-RPC body. The server
   does not keep sessions, so this has no effect.
9. **Each command prints `cannot create /proc/self/oom_score_adj: Permission
   denied`.** The unprivileged user cannot change its out-of-memory score. The
   command still runs.

## Known Limitations

- The `forge_free` lane makes dense meshes. Both complete test runs asked for
  a low-poly chest and got about 33,000 to 40,000 triangles. Decimate the GLB
  after the download if you need a low-poly asset.
- Only text-to-3D is allowed. The server's other tools (avatars, rigging,
  the asset catalog, documentation search) are refused by design. To enable
  one, add it to `rules` and remove it from `deny_rules`.
- The writable area is all of `/sandbox`, not only the workspace, because
  OpenClaw needs a writable home.
- The recipe was tested only on Ubuntu 24.04 on AMD64.
- The model generation runs on the three.ws service. The agent's prompts go to
  three.ws, and the GLB is stored on the three.ws CDN at an unguessable URL.
  Do not put confidential details in a prompt.

## Third-Party Dependencies

| Dependency | License | Use |
| --- | --- | --- |
| NVIDIA NemoClaw v0.1.0 and its OpenClaw image | Apache-2.0 | The stack. |
| NVIDIA OpenShell 0.1.10 | Apache-2.0 | Sandbox and policy. |
| three.ws studio MCP server | Hosted service, terms at <https://three.ws/legal> | Model generation. |
| Docker Engine | Apache-2.0 | Container runtime. |

The scripts use only the Python 3.14 standard library and Bash.

three.ws is a member of the NVIDIA Inception program.

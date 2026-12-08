<!-- SPDX-FileCopyrightText: Copyright (c) 2026 three.ws -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# three.ws 3D model tools for NemoClaw

An NVIDIA NemoClaw agent that makes 3D models with the three.ws studio MCP
server, inside an OpenShell sandbox that can reach only what the job needs. You
ask for an object. The agent generates a textured GLB on the three.ws free
text-to-3D lane, saves it in its workspace, and reports the file size and the
triangle count that it read from the file.

The sandbox policy is the core of this example:

- **Network.** The agent can reach two paths on `three.ws`: the studio MCP
  server, where it can call three tools, and the CDN, with `GET` only and
  `node` only. The OpenClaw harness can also reach NVIDIA Endpoints for the
  model. Nothing else is reachable.
- **Files.** The agent can write only in `/sandbox` (its home and workspace)
  and `/tmp`, and Landlock enforcement is required.
- **Key.** The three.ws API key stays with the OpenShell gateway. The sandbox
  sees only a placeholder, and the gateway puts the real key on requests to
  three.ws.

**Status, 2026-12-08:** tested on NemoClaw v0.1.0 (OpenShell 0.1.10, OpenTofu
v1.13.10) with the pinned release images (OpenClaw 2026.11.13 and Hermes Agent
v0.22.7), on an e2-standard-4 Compute Engine host (Ubuntu 24.04, kernel 7.0.0-1021-gcp, Docker
Engine). The worked example ran to completion twice, each time in a fresh
conversation. The agent's numbers matched an independent check of the saved
file both times. `verify.sh --live` passed all 15 checks in both harnesses.
The four three.ws Hermes skills loaded in NemoClaw's Hermes harness under the
same policy. The allowed tools worked there, and the denied ones were refused.
Records:
[`transcripts/`](transcripts/README.md).

three.ws is a member of the NVIDIA Inception program.

## Files

| Path | What it is |
| --- | --- |
| `nemoclaw.yaml` | The NemoClaw config: the policy, the three.ws integration, the inference provider and the OpenClaw agent. |
| `hermes/nemoclaw-hermes.yaml`, `hermes/run.sh` | The same policy for NemoClaw's Hermes harness, with the three.ws Hermes skills mounted read-only. See [Hermes](#hermes). |
| `verify.sh` | Checks the installed release against the pinned versions and digests, runs `nemoclaw plan`, and with `--live` probes the running sandbox. |
| `example/prompt.txt`, `example/run.sh` | The worked example: one prompt, then a check of the agent's answer against the saved file and a redacted transcript. |
| `scripts/prepare-host.sh` | Sets up an Ubuntu 22.04 or later AMD64 host: Docker, the release bundle (SHA-256 checked) and the two images, pinned by digest. |
| `scripts/gce-test-host.sh` | A throwaway Compute Engine host that runs `prepare-host.sh` at boot and deletes itself after a set time. |
| `scripts/glbcheck.py` | Reads a GLB's size and triangle count from the file. Runs inside the sandbox. |
| `scripts/transcript.py` | Exports an OpenClaw conversation from the sandbox as redacted Markdown. |
| `schema/nemoclaw-v1alpha1.schema.json` | NemoClaw's config schema, copied byte for byte from the v0.1.0 bundle (Apache-2.0). |
| `transcripts/` | The runs made while building this example, the live verification output and the effective policy. |
| `community-entry/` | This example in the layout of the NVIDIA nemoclaw-community catalog. |

The repository test `tests/nemoclaw-integration.test.js` validates both configs
against the schema. It also checks the policy properties listed above, the
image pins, and that no file here holds a credential.

## Prerequisites

- A Linux AMD64 host with Docker Engine and a kernel with Landlock. The policy
  requires Landlock (`compatibility: hard_requirement`), so a sandbox does not
  start on a kernel without it. The images need about 5 GB of disk: 2.83 GB for
  OpenClaw and 2.13 GB for Hermes.
- The NemoClaw v0.1.0 release bundle for `linux_amd64`, from
  `https://github.com/NVIDIA/NemoClaw/releases/tag/v0.1.0`. Its SHA-256 is
  `1b41881eb5faba613d21df8558a047c3855b1081b9110a422fe5842ea6691890`.
- An NVIDIA API key for NVIDIA Endpoints (`https://build.nvidia.com`),
  exported as `NVIDIA_API_KEY`.
- A three.ws API key, exported as `THREE_WS_API_KEY`. The free lane costs
  nothing, but every model has an owner, so a free account is required. Create
  the key at `https://three.ws/dashboard/api-keys`.
- `jq` and `uuidgen` on the host.

## Install

On an Ubuntu host, as root:

```bash
sudo bash scripts/prepare-host.sh --user "$USER"
```

The script installs Docker Engine, `jq` and `uuidgen`. It downloads the bundle,
stops if the SHA-256 differs, and pulls both images by digest. At the end it
prints the line that puts `nemoclaw` on `PATH`. You can run it again safely,
because each step checks first.

If you do not have such a host, a Compute Engine VM does the same at boot. The
VM has no service account, and Compute Engine deletes it after `HOURS`
(default 4):

```bash
PROJECT=<project-id> bash scripts/gce-test-host.sh create
PROJECT=<project-id> bash scripts/gce-test-host.sh ready    # waits for prepare-host.sh
PROJECT=<project-id> bash scripts/gce-test-host.sh ssh
```

## Run

```bash
mkdir ~/three-ws-3d && cd ~/three-ws-3d
sed "s/^  uid: 00000000-0000-4000-8000-000000000000$/  uid: $(uuidgen)/" \
    /path/to/integrations/nvidia/nemoclaw/nemoclaw.yaml > nemoclaw.yaml
export NVIDIA_API_KEY=<nvidia-api-key> THREE_WS_API_KEY=<three-ws-api-key>

nemoclaw apply nemoclaw.yaml --output json --progress plain > apply.json
CONFIG=nemoclaw.yaml bash /path/to/integrations/nvidia/nemoclaw/verify.sh --live
bash /path/to/integrations/nvidia/nemoclaw/example/run.sh
```

`metadata.uid` names the deployment, so each deployment needs its own value.
`verify.sh` refuses the example uid. The first apply takes about a minute after
the images are present.

`example/run.sh` sends the prompt in `example/prompt.txt`. When the agent
finishes, the script runs `glbcheck.py` on the newest `.glb` in the workspace
and exports the conversation. It writes `result.json`, `check.json` and
`transcript.md` to a new directory. One run starts one model generation. A
complete run took 269 s and 452 s in our tests. Most of that time was the job
in the free lane's queue.

Every `fabric-agent-ctl invoke` continues the runtime's one conversation. To
start a fresh conversation, destroy the deployment and apply it again:

```bash
nemoclaw destroy && nemoclaw apply nemoclaw.yaml --output json > apply.json
```

To remove everything, run `nemoclaw destroy`. It keeps the downloaded images
and the gateway's storage.

## Verify

```bash
bash verify.sh                                 # versions, digests, plan
CONFIG=nemoclaw.yaml bash verify.sh --live     # and probes in the running sandbox
```

Without `--live`, the script checks the `nemoclaw`, OpenShell and OpenTofu
versions. It also checks the SHA-256 of the bundle's schema and the vendored
schema, that both images are present by digest, and that `nemoclaw plan`
accepts the config. With `--live`, it also runs these probes inside the
sandbox. No probe starts a model generation.

| Probe | Expected |
| --- | --- |
| MCP `initialize` | reached |
| MCP `tools/call get_job` | reached |
| MCP `tools/call search_docs` (a studio tool on the deny list) | refused, 403 |
| MCP `tools/call list_my_agents` (an account tool on no list) | refused, 403 |
| `GET https://example.com/` | refused, no route |
| `GET https://three.ws/api/gpt-forge` (three.ws, but not an allowed path) | refused, 403 |
| write in `/sandbox/workspace` and `/tmp` | allowed |
| write in `/etc`, `/opt` and `/usr` | refused |
| `THREE_WS_API_KEY` inside the sandbox | a placeholder, not the key |

Then the script prints the OpenShell decision behind each network probe. On the
test deployment the refusals were logged like this (from
[`transcripts/verify-live.txt`](transcripts/verify-live.txt), wrapped):

```text
DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_51eb38adc4a6 engine:l7-mcp]
  reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=search_docs
  reason=MCP request blocked by a deny rule; ask the policy owner to review deny_rules and tool selectors
DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_51eb38adc4a6 engine:l7-mcp]
  reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=list_my_agents
  reason=MCP tool call has no matching allow rule; ask the policy owner to review rules and tool selectors
NET:REFUSE [MED] DENIED example.com [reason:policy_dns_ineligible]
NET:OPEN [MED] DENIED /usr/local/bin/node(683) -> example.com:443 [reason:transparent_tcp_policy_denied]
DENIED GET https://three.ws/api/gpt-forge [policy:_provider_three_ws_51eb38adc4a6 engine:l7]
  reason:L7_REQUEST deny GET three.ws:443/api/gpt-forge reason=no L7 endpoint path matched request
```

Landlock refuses a write outside `/sandbox` and `/tmp` in the kernel. The
program receives `EACCES`, and the sandbox log has no line for it:

```text
$ nemoclaw osh -- sandbox exec -n openclaw --no-tty -- sh -c 'echo x > /etc/three-ws-probe'
sh: 1: cannot create /etc/three-ws-probe: Permission denied
$ nemoclaw osh -- sandbox exec -n openclaw --no-tty -- node -e 'require("fs").writeFileSync("/opt/x","x")'
Error: EACCES: permission denied, open '/opt/x'
```

## The policy

This section explains `spec.policies.three-ws-least-privilege` in
`nemoclaw.yaml` line by line, and then the rest of the config.
[`transcripts/effective-policy.txt`](transcripts/effective-policy.txt) shows
the policy that OpenShell enforced on the test deployment, including the
rules that NemoClaw adds.

```yaml
version: 1
```
The OpenShell policy format version.

```yaml
filesystem_policy:
  include_workdir: false
```
The sandbox gets no automatic write access to the image's working directory.
Only the paths listed below are writable.

```yaml
  read_only: [/usr, /bin, /sbin, /lib, /lib64, /etc, /app, /opt, /proc]
```
The agent can read the runtime (`node`, Python, system libraries) and the
harness code in `/app` and `/opt`, but it cannot change them. NemoClaw adds
`/var/log` to this list.

```yaml
  read_write: [/sandbox, /tmp, /dev/null, /dev/urandom]
```
The only writable places. `/sandbox` is the agent's home. It holds the
workspace (`/sandbox/workspace`), where models are saved, and the harness
state in `/sandbox/artifacts`. OpenClaw cannot run without a writable home,
so the workspace boundary is `/sandbox` and not a narrower folder. `/tmp` is
for the runtime's temporary files. `/dev/null` and `/dev/urandom` are device
files that ordinary programs open for writing.

```yaml
landlock:
  compatibility: hard_requirement
```
The filesystem rules are enforced with Landlock. If the kernel cannot enforce
them, the sandbox does not start. It never runs without the rules.

```yaml
process:
  run_as_user: "10001"
  run_as_group: "10001"
```
The agent runs as the images' unprivileged user (`node`, uid 10001), never as
root.

```yaml
network_policies:
  three-ws-mcp:
    endpoints:
      - host: three.ws
        port: 443
        path: /api/mcp-studi[o]
```
The studio MCP server. The bracket is a one-character class that matches only
`/api/mcp-studio`, so the rule covers exactly that path. The bracket is needed
because of route ranking. For the integration, NemoClaw generates a REST rule
for `/api/mcp-studio/**` (see below). OpenShell ranks paths by their count of
literal characters and refuses two rules with the same path. The plain path
`/api/mcp-studio` scores lower than the generated rule, so the MCP inspection
below would never run. With the bracket, this rule ranks first and decides
every request to the server (troubleshooting 2).

```yaml
        protocol: mcp
        mcp:
          versions: ["2025-06-18"]
```
OpenShell parses each request as MCP JSON-RPC and admits only the protocol
revision that the three.ws server speaks. Without this list, OpenShell refused
every request for the revision (troubleshooting 4).

```yaml
        enforcement: enforce
```
A request that no rule allows is refused, not only logged.

```yaml
        rules:
          - allow: {method: initialize}
          - allow: {method: notifications/initialized}
          - allow: {method: tools/list}
          - allow: {method: tools/call, tool: forge_free}
          - allow: {method: tools/call, tool: get_job}
          - allow: {method: tools/call, tool: check_job}
```
The allowlist. The MCP handshake and the tool listing are allowed. Three tools
are allowed: `forge_free` starts a generation on the free lane, and `get_job`
and `check_job` read a job's status. Every other method (`prompts/list`,
`resources/read` and so on) and every other tool is refused.

```yaml
        deny_rules:
          - method: tools/call
            tool:
              any: [text_to_avatar, mesh_forge, rig_mesh, ...]
```
The studio's other 18 tools, listed by name. The allowlist already refuses
them. The explicit list makes the refusal visible in review and in the log
(`blocked by a deny rule`). It also keeps them refused if someone later adds a
broad allow rule. The repository test fails if the studio adds a tool that is
neither allowed nor denied. Tools that the server lists only to a signed-in
account are on neither list, so the allowlist refuses them (`has no matching
allow rule`).

```yaml
    binaries:
      - path: /usr/local/bin/node
      - path: /usr/local/bin/python3.14
```
The programs that can use this rule. OpenShell matches the resolved binary, so
Python is named by its real file and not by the `python3` symlink
(troubleshooting 3). `curl` and `wget` are not in the images and are not
listed.

```yaml
  three-ws-cdn:
    endpoints:
      - host: three.ws
        port: 443
        path: /cdn/**
        protocol: rest
        enforcement: enforce
        rules:
          - allow: {method: GET, path: /cdn/**}
    binaries:
      - path: /usr/local/bin/node
```
Model downloads. A finished job returns a `glb_url` under
`https://three.ws/cdn/`. Only `node` can fetch it, and only with `GET`. One
download program is enough, and the agent's instructions name `node`.

### Rules that NemoClaw adds

The effective policy has three more network rules, which NemoClaw generates
from the rest of the config:

- `_provider_nvidia_endpo_*` and `nemoclaw-inference-nvidia-endpo-*` allow
  `integrate.api.nvidia.com/v1/**` for `node` and `python3.14`. That host is
  the model endpoint from `inferenceProviders`, and the gateway attaches the
  NVIDIA key. The order requires it.
- `_provider_three_ws_*` allows `three.ws/api/mcp-studio/**` (REST, full
  access) for the `three-ws` integration. Requests to `/api/mcp-studio` itself
  are decided by `three-ws-mcp`, as the log lines above show
  (`engine:l7-mcp`, with the deny reasons from the rules above). OpenShell logs
  the decision under the integration's policy name. The rule also admits
  other paths below `/api/mcp-studio/`. Today the only one is
  `/api/mcp-studio/install`, a public page with setup instructions.

The effective policy prints only `node` for `three-ws-mcp`, but a probe from
`python3.14` was held to the same allowlist: `get_job` was reached, and
`search_docs` and `list_my_agents` were refused with 403.

### The rest of the config

- `inferenceProviders.nvidia-endpoints`: NVIDIA Endpoints, OpenAI-compatible,
  with the key taken from `NVIDIA_API_KEY` on the applying host.
- `integrations.three-ws`: `kind: api` with the MCP server URL. The key comes
  from `THREE_WS_API_KEY` on the applying host. OpenShell stores it with the
  gateway and puts an `openshell:resolve:...` placeholder into the sandbox's
  `THREE_WS_API_KEY`. On a request to three.ws, the gateway replaces the
  placeholder with the key. The agent never holds the key.
- `sandboxes.openclaw.image.ref`: the OpenClaw release image, pinned by digest.
- `agent.mcp.servers.three-ws`: the harness connects to the server over
  streamable HTTP. It sends `Authorization: Bearer ${THREE_WS_API_KEY}`, which
  is the placeholder.
- `agent.instructions.system`: tells the agent how to make, wait for, save and
  measure a model. The three rules that matter most come from real failures:
  wait with a foreground `sleep 8` and never end the turn while a job runs
  (troubleshooting 6); download with `node`; and read the numbers from the
  file, never estimate them.
- `agent.inference`: the model `nvidia/nemotron-3.5-super-vl-120b-a12b`.

## Hermes

`hermes/` runs the three.ws Hermes skills
([`integrations/hermes/three-ws`](../../hermes/three-ws/README.md)) in
NemoClaw's Hermes harness under the same policy. The skills are mounted
read-only from a Docker volume, as described in the NemoClaw documentation
sections "Skills on a Mounted Volume" and "Keeping Agent Files on Mounted
Volumes":

```bash
mkdir ~/three-ws-hermes && cd ~/three-ws-hermes
bash /path/to/integrations/nvidia/nemoclaw/hermes/run.sh
```

`run.sh` copies the config with a fresh uid and creates the volume
`three-ws-hermes-skills`. The volume carries the two labels that OpenShell's
Docker driver requires before a sandbox can mount it:
`openshell.ai/sandbox-attachable=true` and
`openshell.ai/sandbox-attachable-workspace=nc-<first 16 hex digits of
sha256(uid)>`. The script then copies the skills in, as uid 10001 and with the
network off, and applies. The config sets `allow_driver_config` on the gateway,
which allows the mount. Setting it replaces the gateway container but keeps its
data.

What happened under this policy on 2026-12-08
([`transcripts/hermes.md`](transcripts/hermes.md)):

| Check | Result in NemoClaw Hermes |
| --- | --- |
| Skills volume | The four skills loaded. A write to `/sandbox/skills` failed with `Read-only file system`. |
| `verify.sh --live hermes` | 15 of 15 checks passed ([`transcripts/hermes-verify-live.txt`](transcripts/hermes-verify-live.txt)). |
| `generate-3d-model` | Its tools are allowed. The agent called `get_job` and quoted the server's answer. No generation was run in Hermes, because the example's budget of five was spent on the OpenClaw runs. |
| `find-3d-assets` | Refused, as designed. The agent tried `search_catalog` (deny rule), `GET /api/catalog` (no matching path), web extraction and web search. It said that it could not reach the catalog and would not make up a link. |
| `create-3d-avatar`, `rig-a-model` | Refused, as designed. Their tools (`text_to_avatar`, `forge_avatar`, `rig_mesh`) are on the deny list. |

That is the least-privilege result. To enable a skill, add its tools to the
allow rules and remove them from `deny_rules`.

The Hermes plugin's own MCP entry (`mcp.json`) runs `npx mcp-remote` and signs
in through a browser. That cannot work here: the sandbox has no route to the
npm registry and no browser. The NemoClaw config therefore connects the
harness to the server directly, with the API key header described above, and
uses only the plugin's skills.

## Troubleshooting

Every entry below happened while this example was built. The quoted text is
the real message.

1. **`nemoclaw plan` fails with `requested instruction mode is not
   supported; supported modes: replace`.** The OpenClaw harness accepts only
   `instructions.system.mode: replace`. Write the complete system prompt in
   `content`.

2. **`nemoclaw apply` fails with `network endpoint ambiguity validation
   failed: ... endpoint[0] (three.ws:443/api/mcp-studio/**) and three-ws-mcp
   endpoint[0] (three.ws:443/api/mcp-studio/**) overlap on port(s) 443 with
   conflicting metadata: protocol=rest vs mcp`.** The MCP rule used the same
   path as the REST rule that NemoClaw generates for the integration. If you
   use the plain path `/api/mcp-studio`, apply succeeds, but the generated rule
   outranks it. Every tool call is then allowed without MCP inspection, and the
   log shows the call admitted by `_provider_three_ws_*` with `engine:l7`. Use
   `path: /api/mcp-studi[o]` (see [The policy](#the-policy)).

3. **A download from `/cdn/` is refused with `no L7 endpoint path matched
   request`, although the policy allows it.** OpenShell matches the resolved
   binary. In the images, `/usr/local/bin/python3` is a symlink to
   `python3.14`. The `NET:OPEN` log line names the real binary
   (`/usr/local/bin/python3.14(492)`). List that path, or use `node`.

4. **Every MCP request is refused with `MCP protocol version 2025-06-18 is not
   allowed by endpoint policy; use a client/server revision permitted by
   mcp`.** An `mcp` endpoint admits only the revisions in `mcp.versions`. Set
   `versions` to the revision that the server and harness agree on. For the
   three.ws studio server, that is `"2025-06-18"`.

5. **Tool calls that the policy should refuse are allowed.** Look at the
   `engine:` field in the decision line. `engine:l7-mcp` means that the MCP
   rules decided. `engine:l7` on `/api/mcp-studio` means that the generated
   REST rule decided. See entry 2.

6. **The invoke result is `session_recovery_required`, with `Native turn
   completion could not be confirmed. Inspect native and external state before
   explicitly continuing.`** The agent ended its turn while a job was still
   running: it started a background `sleep` or yielded the turn to wait. Fabric
   cannot confirm the turn, and after the wake the agent did not have the MCP
   tools. The instructions in `nemoclaw.yaml` prevent this: wait with exactly
   `sleep 8` in the foreground, and never end the turn while a job runs. To
   recover a deployment in this state, run `nemoclaw destroy` and apply again.
   This is the reset that the NemoClaw documentation describes in "Replacing
   Workloads After an Unusable Runtime".

7. **`forge_free` answers that the request is waiting in line, and no job id is
   returned.** The free lane was full, and nothing started. This answer is a
   receipt, not a job. Wait and call `forge_free` again. A pending job is a
   different answer: `status: "pending"` with a `job_id` that you poll with
   `get_job`. Every run in this example waited at `progress: 0.95` for several
   minutes before the job finished.

8. **The transcript shows `429 {"status":429,"title":"Too Many Requests"}` or
   `Connection error.` from the model endpoint.** NVIDIA Endpoints limits
   request rates. OpenClaw retries the call, so the turn is slower but
   continues. Both complete runs had bursts of these errors. Hermes retries
   three times and then fails the turn with `openai rate-limited every one of 3
   attempts`. Send the request again after a minute.

9. **A second invoke answers "I already completed this task earlier".** Each
   invoke continues the runtime's one conversation, and the CLI has no
   command that resets only the conversation. Run `nemoclaw destroy` and apply
   again. The new runtime starts a new conversation.

10. **The log shows `DENIED DELETE https://three.ws/api/mcp-studio ...
    reason=invalid JSON`.** The harness closes its MCP session with an HTTP
    `DELETE`, which has no JSON-RPC body, and the MCP rules refuse it. The
    server does not keep a session, so nothing is lost. The next request starts
    a new session with `initialize`.

11. **Every command prints `/bin/bash: 1: cannot create /proc/self/oom_score_adj:
    Permission denied`.** The OpenClaw exec tool tries to lower its
    out-of-memory priority, which the unprivileged user cannot do. The command
    still runs. Ignore the line.

12. **`tools/list` shows tools that are on neither list.** When the caller is
    signed in, the studio server also lists account tools. The policy refuses
    every tool that the allow rules do not name, as the `list_my_agents` probe
    shows.

13. **(Hermes) Applying `hermes/nemoclaw-hermes.yaml` replaces the gateway
    container.** `gateway.config` with `allow_driver_config: true` changes the
    gateway's startup settings. NemoClaw creates the gateway again and keeps its
    storage. The documentation describes this. Expect it once per change.

14. **(Hermes) A volume is not attached to the sandbox.** The OpenShell Docker
    driver attaches only a volume whose two labels match the deployment's
    workspace (`nc-` and the first 16 hex digits of the SHA-256 of
    `metadata.uid`). `run.sh` computes the labels. If you change the uid,
    remove the volume (`docker volume rm three-ws-hermes-skills`) and run the
    script again. It stops with that instruction when the labels do not match.

15. **(Hermes) The log shows a refused `HEAD` with `MCP protocol version
    2025-03-26 is not allowed`, and refused `ping` requests.** On its first
    connect, the Hermes MCP client sends a `HEAD` with an older revision, then
    connects with `initialize` at `2025-06-18`. About every three minutes it
    sends a `ping`. The policy does not allow `ping`, so Hermes closes the
    session and opens a new one. No turn failed because of this. The policy
    keeps `ping` out because the allowlist has only the methods that the job
    needs.

16. **(Hermes) `models.dev` and `search.parallel.ai` are refused at DNS
    (`policy_dns_ineligible`).** The harness looks up model metadata at
    `models.dev`, and its web search tool uses `search.parallel.ai`. Neither is
    needed to make a model, so the policy refuses both. Hermes continues
    without them.

Apache-2.0 (see [`LICENSE`](LICENSE)). NemoClaw, OpenShell and the vendored
schema are Apache-2.0 works of NVIDIA. The schema keeps its own SPDX header.

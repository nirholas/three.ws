# three.ws in NVIDIA NemoClaw

[NemoClaw](https://github.com/NVIDIA/NemoClaw) runs an agent harness (OpenClaw
or Hermes) inside an [OpenShell](https://github.com/NVIDIA/OpenShell) sandbox.
OpenShell decides every network request, file write and process the agent
makes, from a policy you write. three.ws supports NemoClaw as an integration:
the example in
[`integrations/nvidia/nemoclaw/`](../integrations/nvidia/nemoclaw/README.md)
connects a NemoClaw agent to the free three.ws studio MCP server and limits it
to the three tools it needs to make a 3D model.

You ask the agent for an object. It generates a textured GLB on the free
text-to-3D lane, saves it in its workspace, and reports the size and the
triangle count that it read from the file.

## Connect

| | |
|---|---|
| **MCP server** | `https://three.ws/api/mcp-studio` ([studio guide](./mcp-studio.md)) |
| **Transport** | Streamable HTTP, MCP `2025-06-18` |
| **Auth** | A free three.ws account's API key, kept by the OpenShell gateway. The sandbox sees only an `openshell:resolve:` placeholder. |
| **Tools allowed** | `forge_free`, `get_job`, `check_job` |
| **Tools denied** | The studio's other 26 tools, by name |
| **Tested on** | NemoClaw v0.1.0, OpenShell 0.1.10, OpenClaw 2026.11.13, Hermes Agent v0.22.7 |

Create the key at [/dashboard/api-keys](https://three.ws/dashboard/api-keys) with the
**For an AI agent** preset. That preset cannot spend
([keys for AI agents](./api-reference.md#keys-for-ai-agents-the-connector-preset)).

## Quick start

On an Ubuntu host with Docker Engine:

```bash
cd integrations/nvidia/nemoclaw
sudo bash scripts/prepare-host.sh --user "$USER"   # bundle and images, pinned by sha256 and digest

mkdir ~/three-ws-3d && cd ~/three-ws-3d
sed "s/^  uid: 00000000-0000-4000-8000-000000000000$/  uid: $(uuidgen)/" \
    /path/to/integrations/nvidia/nemoclaw/nemoclaw.yaml > nemoclaw.yaml
export NVIDIA_API_KEY=<nvidia-api-key> THREE_WS_API_KEY=<three-ws-api-key>
nemoclaw apply nemoclaw.yaml --output json --progress plain > apply.json

CONFIG=nemoclaw.yaml bash /path/to/integrations/nvidia/nemoclaw/verify.sh --live
bash /path/to/integrations/nvidia/nemoclaw/example/run.sh
```

`verify.sh --live` probes the running sandbox and prints the OpenShell decision
for each probe: two allowed MCP calls, two refused MCP calls, two refused HTTP
requests, five file writes (allowed in the workspace and `/tmp`, refused
elsewhere), and the credential placeholder. `example/run.sh` runs the worked
example (one model generation) and checks the saved file with
`scripts/glbcheck.py`.

## The policy in short

- **Network.** Two rules on `three.ws:443`. The MCP rule inspects every
  JSON-RPC message, allows `initialize`, `notifications/initialized`,
  `tools/list` and the three tools, and denies the rest. The CDN rule allows
  `GET /cdn/**` from `node` only, so the agent can download the GLB. The
  harness also reaches NVIDIA Endpoints for the model. Every other host is
  refused at DNS.
- **Files.** Writes only in `/sandbox` and `/tmp`. Landlock is a hard
  requirement, so the sandbox does not start on a kernel without it.
- **Process.** Runs as uid 10001.

The MCP rule's path is written `/api/mcp-studi[o]`. NemoClaw generates an
`/api/mcp-studio/**` REST rule for the API integration, and OpenShell picks the
most specific path. The bracket matches the same literal path but ranks first,
so the MCP inspection decides every request. The
[README](../integrations/nvidia/nemoclaw/README.md#the-policy) explains each
setting, the rules that NemoClaw adds, and 16 troubleshooting entries taken from
real errors.

## Results

| Check | Result |
| --- | --- |
| `verify.sh --live`, OpenClaw | 15 of 15 passed |
| `verify.sh --live`, Hermes | 15 of 15 passed |
| Worked example | Completes end to end; generation takes several minutes, and the agent's reported size and triangle count match `glbcheck.py`. |
| Hermes skills | The three.ws Hermes skills load from a read-only volume. `generate-3d-model` reaches its tools. `find-3d-assets`, `create-3d-avatar` and `rig-a-model` are refused by this policy, and the agent says so instead of inventing a result. |

The free lane makes a dense mesh (about 33,000 to 40,000 triangles) even when
the prompt asks for low poly. Decimate the GLB after download if you need a
low-poly asset.

## Allowing more tools

To let the agent search the catalog or make an avatar, move the tool from
`deny_rules` to `rules` in both config files and run `nemoclaw apply` again.
A tool on neither list stays refused, because the policy allows only the tools it
names.

## Related

- [Hermes plugin](../integrations/hermes/three-ws/README.md#running-in-nvidia-nemoclaw): the same skills in NemoClaw's Hermes harness
- [3D Studio (free) MCP server](./mcp-studio.md)
- [NVIDIA models at three.ws](https://three.ws/docs/nvidia-models)

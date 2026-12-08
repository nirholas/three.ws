# Worked example runs, 2026-12-08

Every run of the worked example made while building this integration. Each run
sent the same prompt (`../example/prompt.txt`) to the OpenClaw agent on NemoClaw
v0.1.0, on a Google Compute Engine e2-standard-4 host (Ubuntu 24.04, Docker
Engine), with the model `nvidia/nemotron-3.5-super-vl-120b-a12b` on NVIDIA
Endpoints and the three.ws studio MCP server reached with an API key. The build
had a budget of five model generations on the three.ws free lane, and it used
all five.

Two runs are complete and independent: each made a fresh model in a fresh
conversation, saved it in the workspace and reported its size and triangle
count. An independent check, `../scripts/glbcheck.py`, read the same numbers
back from the saved file. The earlier runs found the three problems that the
current config fixes. The budget did not allow a third complete run.

| Run | Start (UTC) | Time | Conversation | Generations | Result |
| --- | --- | --- | --- | --- | --- |
| r01 | 06:45:00 | about 4 min | `a46ac12a` | 2 | Partial. The first job failed on the server, and the agent started a second one that succeeded. The download was then refused: the CDN rule named `/usr/local/bin/python3`, and OpenShell matches the resolved binary, `/usr/local/bin/python3.14`. The agent reported "File saved to workspace: No" and estimated no size. Fixed in the policy (README, troubleshooting 3). |
| r02 | 07:15:33 | 2 min | `190c3dac` | 0 | Partial. The first `forge_free` call answered that the request was waiting in line, so nothing started. The agent ended its turn to wait, and Fabric returned `session_recovery_required`. |
| r02b | 07:20:09 | 1 min | `190c3dac` | 1 | Partial. The same failure after a new job started. Fixed in the instructions: wait with a foreground `sleep 8` and never end the turn while a job runs (README, troubleshooting 6). |
| r03 | 07:27:39 | 452 s | `0fd129c3` | 1 | **Complete.** Saved `/sandbox/workspace/treasure-chest.glb`. The agent reported 6,102,172 bytes and 39,646 triangles. The check read the same: `{"bytes": 6102172, "magic": "glTF", "glb_version": 2, "triangles": 39646, "extensions": ["EXT_texture_webp"]}`. Transcript: `run-03-04.md`. |
| r04 | 07:36:26 | 18 s | `0fd129c3` | 0 | Not independent. The invoke continued the r03 conversation. The agent listed the workspace, found the r03 file and reported it again. A fresh conversation needs `nemoclaw destroy` and a new apply (README, troubleshooting 9). Transcript: the end of `run-03-04.md`. |
| r05 | 07:42:13 | 269 s | `39a792d8` | 1 | **Complete,** in a fresh conversation after destroy and apply. Saved `/sandbox/workspace/treasure_chest.glb`. The agent reported 5,421,884 bytes and 32,892 triangles. The check read the same: `{"bytes": 5421884, "magic": "glTF", "glb_version": 2, "triangles": 32892, "extensions": ["EXT_texture_webp"]}`. Transcript: `run-05.md`. |

Both complete runs ended with about 33,000 to 40,000 triangles, although the
prompt asks for a low-poly chest. The free lane makes a dense mesh whatever the
prompt says. The r05 agent pointed this out without being asked. For a real
low-poly asset, decimate the GLB after you download it.

## Files

- `run-03-04.md`, `run-05.md`: the conversations, exported from OpenClaw's own
  conversation store by `../scripts/transcript.py`. Removed: bearer tokens, the
  three.ws job tokens (they act as bearer tokens for days), OpenShell
  credential placeholders and API keys. Nothing else is removed. Consecutive
  identical model-endpoint errors are shown once with a count. The model's own
  em and en dashes are shown as hyphens.
- `verify-live.txt`: `bash verify.sh --live` on the r05 deployment, with the
  OpenShell log lines for every allowed and refused probe.
- `effective-policy.txt`: `nemoclaw osh -- policy get openclaw --full` on the
  same deployment. It is the policy that OpenShell actually enforced, including
  the rules that NemoClaw adds for the integration and the inference provider.
- `hermes.md`: the three asks to the Hermes agent under the same policy
  (`../hermes/nemoclaw-hermes.yaml`), with the agent's answers and the OpenShell
  decision for every request it made. No generation ran in Hermes.
- `hermes-verify-live.txt`: `bash verify.sh --live hermes` on the Hermes
  deployment.

The conversations of r01 and r02 were in runtimes that a later re-apply
replaced. The rows above come from those runs' invoke results and sandbox logs.

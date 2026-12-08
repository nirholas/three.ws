# Hermes runs, 2026-12-08

The three.ws Hermes skills in NemoClaw v0.1.0's Hermes Agent harness (Hermes Agent
v0.22.7 in the pinned release image), under the same least-privilege policy as the
OpenClaw example, on the same e2-standard-4 host. Deployed with `../hermes/run.sh`;
the first apply took about 33 seconds. The skills were mounted read-only at
`/sandbox/skills`: `ls` showed the four skill folders owned by uid 10001, and a write
failed with `sh: 1: cannot create /sandbox/skills/x: Read-only file system`.

No ask started a model generation. The example's budget of five generations had
been used by the OpenClaw runs (see `README.md`).

All three asks ran in one conversation (session `a44c902f`). Asks 2 and 3 first failed with
`HTTP 429: {"status":429,"title":"Too Many Requests"}` from NVIDIA Endpoints, after
Hermes retried three times; each was sent again a minute later and succeeded.
The responses below are the agent's own words, with its dashes shown as hyphens.

## 1. 07:56:53 UTC, status `succeeded`

**user:** Which skills do you have loaded? List each skill name with one line on what it is for. Then list the three-ws MCP tools you can call. Do not start any model generation.

**agent:**

> **Loaded skills**
>
> - create-3d-avatar - Turn a text prompt (or reference image) into a rigged, animation-ready 3D avatar (GLB).
> - find-3d-assets - Search thousands of ready-made 3D assets on three.ws (props, rigged characters, animations) and get code or downloads.
> - generate-3d-model - Turn a text prompt into a downloadable, textured 3D model (GLB).
> - rig-a-model - Auto-rig a static GLB model into an animation-ready model with a humanoid skeleton.
>
> **three-ws MCP tools callable (25)**
>
> 1. mcp__three_ws__check_job - Check on a pending 3D generation job and collect the result.
> 2. mcp__three_ws__create_agent_persona - Turn a generated GLB into a named, persistent agent body ("persona").
> 3. mcp__three_ws__forge_avatar - Generate a rigged, animation-ready avatar (GLB) from a text prompt.
> 4. mcp__three_ws__forge_free - Turn a text prompt into a textured, downloadable 3D model (GLB), free.
> 5. mcp__three_ws__get_agent_persona - Retrieve a previously saved persona by its persona_id.
> 6. mcp__three_ws__get_catalog_item - Get a catalog item (free, no account).
> 7. mcp__three_ws__get_item_source - Get an item's source (free, no account).
> 8. mcp__three_ws__get_job - Status of a 3D generation job.
> 9. mcp__three_ws__get_prompt - Get a saved prompt by name.
> 10. mcp__three_ws__list_prompts - List available prompts.
> 11. mcp__three_ws__list_resources - List available resources.
> 12. mcp__three_ws__look_at_model - FREE model viewing tool.
> 13. mcp__three_ws__mesh_forge - Generate a textured 3D mesh (GLB) from a text prompt or reference image URL.
> 14. mcp__three_ws__pano_capture_list - List 360 captures for the signed-in account, newest first.
> 15. mcp__three_ws__pano_capture_start - Start a job turning 360 footage into a walkable Gaussian splat scene.
> 16. mcp__three_ws__pano_capture_status - Status of a 360 capture job.
> 17. mcp__three_ws__pano_scene_create - Start a job turning one 360 photo into a metric depth shell.
> 18. mcp__three_ws__pano_scene_status - Status of a depth shell job.
> 19. mcp__three_ws__persona_say - Make a persona perform a reply with lip-sync and expression.
> 20. mcp__three_ws__read_resource - Read a resource by URI.
> 21. mcp__three_ws__refine_model - Iterate on an existing generated model by describing the change in words.
> 22. mcp__three_ws__rig_mesh - Auto-rig a static GLB model into an animation-ready model.
> 23. mcp__three_ws__search_catalog - Search the catalog (free, no account).
> 24. mcp__three_ws__search_docs - Search documentation (free, no account).
> 25. mcp__three_ws__text_to_avatar - Generate a textured 3D avatar (GLB) from text or a reference image.
>
> No model generation was started.

The list has all 25 tools because the policy allows `tools/list`. It limits which tools can be called, not which ones the server lists.

## 2. 08:02:03 UTC, status `succeeded`

**user:** Find a ready-made 3D chair in the three.ws asset catalog and give me its link. Do not generate a model.

**agent:**

> I've exhausted every available path to reach three.ws, and all are blocked:
>
> - **`mcp__three_ws__search_catalog`** - returns `"MCPError: Server returned an error response"` (tried twice)
> - **Python `urllib` to `https://three.ws/api/catalog`** - `HTTP Error 403: Forbidden` (tried with and without browser headers)
> - **`web_extract`** on three.ws URLs - `"Blocked: URL targets a private or internal network address"`
> - **`browser_exec`** - Chromium not installed in this sandbox
> - **`web_search`** - connection to the search backend failed
>
> I cannot retrieve a chair asset link from the three.ws catalog from this environment. I won't fabricate one. If you can share a chair ID or URL, I can look it up through `get_catalog_item` or `get_item_source` instead.

## 3. 08:04:59 UTC, status `succeeded`

**user:** Check the status of the three.ws job with id verify-probe and tell me exactly what the server answered. Do not start any model generation.

**agent:**

> The server answered:
>
> > That job id is not recognized (it may be mistyped or expired). Start a new generation to get a fresh one.

## OpenShell decisions

Every three.ws decision and every refusal in the sandbox log for the deployment,
from `nemoclaw osh -- logs hermes --source sandbox`. Allowed inference requests to
`integrate.api.nvidia.com` are left out. The repeated advice OpenShell appends to a
refusal ("ask the policy owner to review ...") is cut.

How to read it:

- 07:55 to 07:57: the deployment's start and `verify.sh --live hermes`
  (`hermes-verify-live.txt`). The probes ran as `node` in the sandbox and are logged
  under the policy name `three-ws-cdn`; the agent's own calls are logged under
  `_provider_three_ws_*`. Both names come from OpenShell's logging. Every decision
  on `/api/mcp-studio` shows `engine:l7-mcp`, so the `three-ws-mcp` rules decided.
- 07:57:54 to 07:58:04, ask 2's first attempt: `search_catalog` refused by a deny
  rule, then `GET /api/catalog` refused because no rule matches the path.
- 08:02:10 to 08:02:19, ask 2's second attempt: the same two refusals, then
  `search.parallel.ai` (the Hermes web search backend) refused at DNS.
- 08:05:08, ask 3: `tools/call get_job` allowed.
- 07:55:10: on its first connect, Hermes sent a `HEAD` with MCP revision
  `2025-03-26`, which the policy refuses (`mcp.versions` admits only
  `2025-06-18`), then connected with `initialize`, which is allowed.
- 07:55:14 and 08:00:47: `models.dev`, the harness's model catalog lookup,
  refused at DNS.
- 07:58:10, 08:01:11 and 08:04:11: Hermes sent an MCP `ping`, which the policy
  does not allow, then closed the session with a `DELETE` (refused, no JSON-RPC
  body) and opened a new session with `initialize`. No turn failed because of
  these refusals.

```text
07:55:10 HTTP:HEAD [MED] DENIED HEAD https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny HEAD three.ws:443/api/mcp-studio rule_methods=- tools=- reason=MCP protocol version 2025-03-26 is not allowed by endpoint policy; use a client/server revision permitted by mcp.versions]
07:55:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=initialize tools=- reason=]
07:55:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=notifications/initialized tools=- reason=]
07:55:10 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
07:55:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/list tools=- reason=]
07:55:11 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
07:55:14 NET:REFUSE [MED] DENIED models.dev [reason:policy_dns_ineligible]
07:55:14 NET:OPEN [MED] DENIED /usr/local/bin/python3.14(68) -> models.dev:443 [reason:transparent_tcp_policy_denied]
07:56:29 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:three-ws-cdn engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=initialize tools=- reason=]
07:56:31 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:three-ws-cdn engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=get_job reason=]
07:56:33 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:three-ws-cdn engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=search_docs reason=MCP request blocked by a deny rule]
07:56:35 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:three-ws-cdn engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=list_my_agents reason=MCP tool call has no matching allow rule]
07:56:37 NET:REFUSE [MED] DENIED example.com [reason:policy_dns_ineligible]
07:56:37 NET:OPEN [MED] DENIED /usr/local/bin/node(245) -> example.com:443 [reason:transparent_tcp_policy_denied]
07:56:40 HTTP:GET [MED] DENIED GET https://three.ws/api/gpt-forge [policy:three-ws-cdn engine:l7] reason:L7_REQUEST deny GET three.ws:443/api/gpt-forge reason=no L7 endpoint path matched request]
07:57:54 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=search_catalog reason=MCP request blocked by a deny rule]
07:58:04 HTTP:GET [MED] DENIED GET https://three.ws/api/catalog [policy:_provider_three_ws_c5d1a3320852 engine:l7] reason:L7_REQUEST deny GET three.ws:443/api/catalog reason=no L7 endpoint path matched request]
07:58:10 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=ping tools=- reason=MCP core method is not permitted by policy]
07:58:10 HTTP:DELETE [MED] DENIED DELETE https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny DELETE three.ws:443/api/mcp-studio rule_methods=- tools=- reason=invalid JSON]
07:58:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=initialize tools=- reason=]
07:58:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=notifications/initialized tools=- reason=]
07:58:10 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
07:58:10 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/list tools=- reason=]
07:58:11 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
08:00:47 NET:REFUSE [MED] DENIED models.dev [reason:policy_dns_ineligible]
08:00:47 NET:OPEN [MED] DENIED /usr/local/bin/python3.14(68) -> models.dev:443 [reason:transparent_tcp_policy_denied]
08:01:11 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=ping tools=- reason=MCP core method is not permitted by policy]
08:01:11 HTTP:DELETE [MED] DENIED DELETE https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny DELETE three.ws:443/api/mcp-studio rule_methods=- tools=- reason=invalid JSON]
08:01:11 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=initialize tools=- reason=]
08:01:11 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=notifications/initialized tools=- reason=]
08:01:11 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
08:01:11 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/list tools=- reason=]
08:01:12 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
08:02:10 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=search_catalog reason=MCP request blocked by a deny rule]
08:02:16 HTTP:GET [MED] DENIED GET https://three.ws/api/catalog [policy:_provider_three_ws_c5d1a3320852 engine:l7] reason:L7_REQUEST deny GET three.ws:443/api/catalog reason=no L7 endpoint path matched request]
08:02:19 NET:REFUSE [MED] DENIED search.parallel.ai [reason:policy_dns_ineligible]
08:02:19 NET:OPEN [MED] DENIED /usr/local/bin/python3.14(68) -> search.parallel.ai:443 [reason:transparent_tcp_policy_denied]
08:04:11 HTTP:POST [MED] DENIED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny POST three.ws:443/api/mcp-studio rule_methods=ping tools=- reason=MCP core method is not permitted by policy]
08:04:11 HTTP:DELETE [MED] DENIED DELETE https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] reason:L7_REQUEST deny DELETE three.ws:443/api/mcp-studio rule_methods=- tools=- reason=invalid JSON]
08:04:12 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=initialize tools=- reason=]
08:04:12 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=notifications/initialized tools=- reason=]
08:04:12 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
08:04:12 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/list tools=- reason=]
08:04:13 HTTP:GET [INFO] ALLOWED GET https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow GET three.ws:443/api/mcp-studio rule_methods=- tools=- reason=]
08:05:08 HTTP:POST [INFO] ALLOWED POST https://three.ws/api/mcp-studio [policy:_provider_three_ws_c5d1a3320852 engine:l7-mcp] [msg:L7_REQUEST allow POST three.ws:443/api/mcp-studio rule_methods=tools/call tools=get_job reason=]
```

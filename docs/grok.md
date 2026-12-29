# three.ws for Grok and Grok Bot

Give Grok a 3D studio and a body. One remote MCP server lets Grok Bot, Grok
connectors and the xAI API turn text or an image into a textured 3D model, a
rigged animation-ready avatar, or a named 3D persona that lip-syncs its replies.
The studio is free: nothing to pay. Making or rigging a model needs a free
three.ws account (OAuth sign-in or an API key), so every model has an owner and
stays unlisted until that owner publishes it. Signed in, the same URL also
manages your agents, their 3D bodies, memory and skills, without ever being able
to spend. A [three.ws webhook can start a Grok Bot routine](#wake-grok-bot-from-threews-events),
and [Grok Build](#grok-build) picks the same server up from a project
`.mcp.json`.

The connector works for everyone with no xAI key: Grok calls three.ws, not
the other way round. The features where three.ws calls xAI (Grok voice, Grok
text to speech, Grok Imagine references, Grok model reviews, materials by
prompt) run on **your own xAI key**, saved under Provider
keys at [/dashboard/account](https://three.ws/dashboard/account).

**Live page and demo:** [three.ws/grok](https://three.ws/grok)

**Connector reference** (exact fields per sign-in mode, the result and job contracts, limits, troubleshooting): [Grok Bot connector reference](./grok-bot.md)

**The open Grok toolkit** (what three.ws gives each of 14 open-source repositories built around Grok, from xAI's SDKs and plugin marketplace to MetaGPT and LiteLLM, with the command that checks each one): [Grok toolkit](https://three.ws/docs/grok-toolkit)

| | |
|---|---|
| **URL** | `https://three.ws/api/mcp-grok` |
| **Transport** | Streamable HTTP (JSON-RPC over `POST`) |
| **Auth** | A free three.ws account to make or rig a model: OAuth 2.1 at `https://three.ws/api/mcp-grok?auth=oauth`, or a connector API key. None needed to connect, search the catalog or check a job |
| **Protocol** | MCP `2025-06-18` |
| **Tools** | The full free studio: the same twenty-nine tools as [`/api/mcp-studio`](./mcp-studio.md). Signed in, also your [account's agent tools](#your-account-on-the-same-url) |

## Install

These are the same six tabs as the Install section on [three.ws/grok](https://three.ws/grok#install),
with the same values. Every route connects one URL,
`https://three.ws/api/mcp-grok?auth=oauth`, and signs in to a free three.ws
account the first time. Only the Cursor tab has a one-click install link; the
other tabs give the exact value to paste, with a copy button.

| Tab | Deep link on the page | What you paste |
|---|---|---|
| Grok Bot | [/grok#install-bot](https://three.ws/grok#install-bot) | The sentence below, or the URL in **Connect apps**, **Add a custom connector** (Type: Remote HTTPS) |
| grok.com | [/grok#install-grokcom](https://three.ws/grok#install-grokcom) | The URL in [grok.com/connectors](https://grok.com/connectors), **New Connector**, **Custom**, OAuth |
| Grok Build | [/grok#install-build](https://three.ws/grok#install-build) | `grok mcp add`, the plugin, or `.mcp.json` |
| Cursor | [/grok#install-cursor](https://three.ws/grok#install-cursor) | The **Add to Cursor** link, or `mcp.json` |
| Any MCP client | [/grok#install-any](https://three.ws/grok#install-any) | `claude mcp add`, `code --add-mcp`, or `.mcp.json` |
| xAI API | [/grok#install-api](https://three.ws/grok#install-api) | The `tools` entry in a Responses API request |

**Grok Bot.** Send this from chat (details in [Grok Bot](#grok-bot)):

```
Add a custom MCP server called three-ws-grok at https://three.ws/api/mcp-grok?auth=oauth with OAuth authentication
```

**grok.com.** The connector URL, with OAuth (details in [Grok connectors](#grok-connectors)):

```
https://three.ws/api/mcp-grok?auth=oauth
```

**Grok Build.** One command adds the server (`--scope project` shares it with a
repository); `grok mcp doctor` or `/mcps` confirms it:

```bash
grok mcp add --transport http three-ws-grok "https://three.ws/api/mcp-grok?auth=oauth"
```

The [plugin](../integrations/grok/README.md) adds ten 3D skills and four
commands. Plugins under `~/.grok/plugins/` are
trusted automatically:

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/nirholas/three.ws three.ws-src
git -C three.ws-src sparse-checkout set integrations/grok/three-ws
mkdir -p ~/.grok/plugins && cp -r three.ws-src/integrations/grok/three-ws ~/.grok/plugins/three-ws
```

Or commit a project `.mcp.json` (details in [Grok Build](#grok-build)):

```json
{
  "mcpServers": {
    "three-ws-grok": {
      "type": "http",
      "url": "https://three.ws/api/mcp-grok?auth=oauth"
    }
  }
}
```

**Cursor.** The install link follows the documented
[MCP install link](https://docs.grok.com/build/agents-window/mcp/install-links)
format, the server config as base64 JSON
(`{"url":"https://three.ws/api/mcp-grok?auth=oauth"}`). The same link installs
the server in Grok Build's Agents Window:

```
cursor://anysphere.cursor-deeplink/mcp/install?name=three-ws-grok&config=eyJ1cmwiOiJodHRwczovL3RocmVlLndzL2FwaS9tY3AtZ3Jvaz9hdXRoPW9hdXRoIn0%3D
```

Or add it by hand to `~/.cursor/mcp.json` (or a project's `.cursor/mcp.json`);
Cursor shows **Needs login** once, which opens three.ws sign-in:

```json
{
  "mcpServers": {
    "three-ws-grok": {
      "url": "https://three.ws/api/mcp-grok?auth=oauth"
    }
  }
}
```

**Any MCP client.** Claude Code, VS Code, or any client that reads `.mcp.json`
(VS Code documents the command and the file but no install link):

```bash
claude mcp add --transport http three-ws-grok "https://three.ws/api/mcp-grok?auth=oauth"
code --add-mcp '{"name":"three-ws-grok","type":"http","url":"https://three.ws/api/mcp-grok?auth=oauth"}'
```

Every other client, step by step: [Connect AI clients](https://three.ws/connect).

**Signed in?** [Dashboard, API & Embed](https://three.ws/dashboard/api) has a **Connect to Grok**
button with the same Grok Bot, grok.com, Grok Build and xAI API values, each
with a copy button and your key's prefix filled in where a key goes. It prefers
a **For an AI agent** key, which can never spend.

**xAI API.** The Responses API calls the server from xAI's side with a three.ws
API key; full request and SDK examples are in [xAI API](#xai-api).

## Grok Bot

Grok Bot adds a custom MCP server from chat. Send:

```
Add a custom MCP server called three-ws-grok at https://three.ws/api/mcp-grok?auth=oauth with OAuth authentication
```

Say "custom server" (the sentence above does), or Grok Bot may look for a
marketplace plugin instead. It shows the name and URL and asks you to confirm,
then opens three.ws sign-in once: approve it with your free account (or create
one there). Then ask for 3D
in any task, or attach the server with `@three-ws-grok`:

- "Make a 3D model of a reusable rocket booster with grid fins, then send me the viewer link and the GLB."
- "Give yourself a body: forge a friendly white robot, save it as your persona, and say hello to me with it."
- "Turn this photo into a rigged, animation-ready 3D avatar and save the GLB to my files."

Grok Bot works on its own cloud computer, so it can save the GLB to its files,
hand it to another tool in the same task, or run the request on a schedule.

Prefer the connector form to chat? [three.ws/connect?client=grok](https://three.ws/connect?client=grok)
lists the exact fields (name, transport Streamable HTTP, URL, authentication)
for whichever hosted server you pick, with a copy button for each URL. The URL
must be public: Grok Bot connects from xAI's cloud, so a `localhost` server
never works.

## Your account on the same URL

Making a model needs your free account, and the same credential lets Grok Bot
also work with **your** agents, their memory and skills, and your avatars (on a
schedule, say). Two ways to give it one:

- **Connector key (recommended for Grok Bot).** At [three.ws/dashboard/api](https://three.ws/dashboard/api) choose **New key**, then **For an AI agent (Grok Bot, schedules, CI)**, name it, and copy the key it shows once. Ask Grok Bot to add a custom MCP server at `https://three.ws/api/mcp-grok` with API key authentication, and store the key as a Bot secret. It is sent as `Authorization: Bearer sk_live_…`.
- **OAuth 2.1.** Use `https://three.ws/api/mcp-grok?auth=oauth` as the server URL with OAuth authentication. The `?auth=oauth` form answers an anonymous client with `401` and a `WWW-Authenticate` challenge, which is what makes an MCP client start sign-in; the plain URL serves anonymous clients and so never would. The connector registers itself, you approve the consent screen once, and every token it holds is refused the moment you revoke the app in [Connected apps](https://three.ws/dashboard/settings#connected-apps).

Signed in, `tools/list` adds these to the twenty-nine studio tools, each only when
the credential's scopes allow it and your [MCP tool settings](https://three.ws/settings/mcp-tools)
leave it on:

| Tool | What it does |
|---|---|
| `list_my_agents`, `attach_avatar_to_agent` | List the agents you own, and give one a body you generated with `forge_avatar`. |
| `identity_check`, `call_agent` | Screen an agent identity, or send another three.ws agent a message and get its reply. |
| `remember`, `recall` | Your agents' long-term memory. |
| `list_available_skills`, `import_community_skill`, `list_custom_skills`, `get_custom_skill`, `create_custom_skill`, `update_custom_skill` | Your agents' prompt-only skills. |
| `list_my_avatars`, `get_avatar`, `get_embed_code`, `render_avatar_image` | Your avatars, their embed snippets and rendered images. |

The Grok connector is about 3D and your agents, so it carries no coin, token,
price, trading or wallet material: the market reads, the account and wallet
resources, coin launches, domain prices and agent creation (a new agent gets a
wallet) stay on [`/api/mcp`](https://three.ws/docs/mcp), and the agent tools here leave out
wallet and chain fields.

**It never spends.** No wallet, payment, card, trading, launch or delete tool is
ever listed on this URL, whatever scopes the credential holds, and calling one by
name answers `unknown tool`. Those actions happen in a browser at
[three.ws/dashboard](https://three.ws/dashboard). The same tools run through the core server's
policy, scope checks and spend gate exactly as on `/api/mcp`, and the free tools
(catalog search, job status, docs) stay open to anonymous clients, and the
creator tools run as your account, so a model you make is yours, unlisted until
you publish it, and your generation caps key on your account.

A credential that no longer verifies (expired, revoked, or minted for another
server) is answered with `401` and the challenge rather than served anonymously,
so a connector re-authenticates instead of quietly losing your tools. An account
tool called without signing in answers JSON-RPC `-32002` with
`data.reason: "sign_in_required"`, the OAuth URL and the sign-in page; a creator
tool (making or rigging a model) answers a tool result with
`status: "sign_in_required"`, `sign_in_url` (the page a person opens,
[three.ws/api/mcp-grok?connect](https://three.ws/api/mcp-grok?connect), with the
steps for each app), `server_url` (the `?auth=oauth` connector URL, which is a
setting and not a page) and the API keys page. Opened in a browser, either URL
shows that page instead of the MCP endpoint's 405. Scopes and the exact spend
refusal: [API key scopes](https://three.ws/docs/mcp#api-key-scopes).

## Grok connectors

Connectors are available to every Grok user on grok.com, and a custom
connector takes any public MCP server URL, which this is. To add three.ws:

1. Go to [grok.com/connectors](https://grok.com/connectors).
2. Click **New Connector**, then select **Custom**.
3. Enter these values and finish the sign-in:

| Field | Value |
|---|---|
| Name (when the form asks) | `three-ws-grok` |
| MCP server URL | `https://three.ws/api/mcp-grok?auth=oauth` |
| Authentication | OAuth: Grok opens three.ws sign-in and you approve once with a free account (email, or Telegram) |

Grok then discovers the tools and uses them in any conversation: ask for a 3D
model and it answers with a viewer link and a GLB. The `?auth=oauth` form is
what starts sign-in (see [Your account on the same URL](#your-account-on-the-same-url)); without it the
connector stays anonymous and cannot make models. On Grok Business and
Enterprise, a team admin first provisions the connector in the xAI cloud
console before members can use it. See xAI's
[Connectors docs](https://docs.grok.com/grok/connectors).

## xAI API

The Responses API connects to remote MCP servers on xAI's side. Pass the server
as a tool ([xAI's Remote MCP docs](https://docs.grok.com/developers/tools/remote-mcp)),
with a three.ws API key from [Dashboard → API keys](https://three.ws/dashboard/api-keys) as its
authorization token, because making a model needs a free account:

```bash
curl https://api.grok.com/v1/responses \
  -H "Authorization: Bearer $XAI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "grok-4.7",
    "input": [{"role": "user", "content": "Make a 3D model of a lunar lander and give me the viewer link."}],
    "tools": [{
      "type": "mcp",
      "server_url": "https://three.ws/api/mcp-grok",
      "server_label": "three-ws-grok",
      "authorization": "'"$THREE_WS_API_KEY"'"
    }]
  }'
```

With the Python SDK (`pip install xai-sdk`):

```python
import os
from xai_sdk import Client
from xai_sdk.chat import user
from xai_sdk.tools import mcp

client = Client(api_key=os.environ["XAI_API_KEY"])
chat = client.chat.create(
    model="grok-4.7",
    tools=[
        mcp(
            server_url="https://three.ws/api/mcp-grok",
            server_label="three-ws-grok",
            extra_headers={"Authorization": f"Bearer {os.environ['THREE_WS_API_KEY']}"},
        )
    ],
)
chat.append(user("Make a 3D model of a lunar lander and give me the viewer link."))
print(chat.sample().content)
```

xAI's docs now use `https://api.grok.com/v1` as the API base; `api.x.ai`
answers the same requests. xAI connects over Streamable HTTP or SSE, and this
server speaks Streamable HTTP.

Add `allowed_tools` (`allowed_tool_names` in the Python SDK) to expose only the
tools a task needs, for example `["search_catalog", "forge_free", "get_job"]`.
A complete, zero-dependency Node script that also collects slow renders lives in
[examples/grok-remote-mcp](../examples/grok-remote-mcp/README.md).
Six more, in Python, Node, curl, X search, a talking avatar and Grok Build, are
indexed in [examples/grok](../examples/grok/README.md).

### Grok Voice realtime on a lip-synced avatar

[/voice/grok](https://three.ws/voice/grok) talks to a 3D avatar through xAI's speech-to-speech
model (`grok-voice-latest`) instead of the speech recognition, chat and speech
synthesis chain: the microphone streams up over one socket, the spoken reply
streams back, the avatar's mouth follows the reply audio as it plays, and the
visitor can talk over it. The xAI key stays on the server
(`POST /api/voice/grok/session` mints a short-lived
client secret for signed-in visitors), each turn reports measured response and
mouth latency. It runs on your own saved xAI key; without one, `POST /api/voice/grok/session` answers
`503 grok_voice_not_configured` and the page offers to save a key while it runs
the standard chain on the same avatar. Any embed opts in with `<agent-3d voice-provider="grok-realtime">`, and
the LiveKit and Pipecat plugins have Grok Voice examples. The full guide,
including the measured chain baseline, is [docs/voice-grok.md](voice-grok.md).

[/voice/grok/world](https://three.ws/voice/grok/world) builds on the same session: Grok
places real 3D props around its avatar as you talk ("put a lamp on the table",
"make it night"), looks things up on X or the web first when asked about the
news, and shares the finished scene as a link. Guide:
[The Grok Voice world builder](https://three.ws/docs/voice-grok-world).

Two tutorials walk through it: [Talk to your avatar with Grok Voice](https://three.ws/docs/tutorials/talk-to-your-avatar-with-grok-voice)
(your own xAI key, a live conversation, then a scene built by talking) and
[Narrate a demo video with Grok](https://three.ws/docs/tutorials/grok-demo-voiceover).

### Grok text to speech with exact lip sync

For one spoken line (an agent's reply, a caption), `POST /api/tts/grok` asks
Grok text to speech for the audio and the time each character is spoken, and
the avatar's mouth follows those times instead of guessing from loudness. Try
it on [/lipsync](https://three.ws/lipsync) (pick **Grok (exact timing)**), or opt any embed in
with `<agent-3d voice-provider="grok">`. It runs on your own saved xAI key; without one the route
answers `503 grok_tts_unavailable` with the standard voice as the fallback, and
the page says which voice is speaking. Details:
[Text to speech with exact lip sync](voice-grok.md#text-to-speech-with-exact-lip-sync).

## Grok Build

[Grok Build](https://github.com/xai-org/grok-build) is xAI's coding agent for
the terminal (`curl -fsSL https://x.ai/cli/install.sh | bash`). Per
[xAI's docs](https://docs.grok.com/build/features/skills-plugins-marketplaces) it
reads Claude Code's MCP servers, plugins, skills and marketplaces with no extra
setup, so the standard project file is all it needs:

```json
{
  "mcpServers": {
    "three-ws-grok": {
      "type": "http",
      "url": "https://three.ws/api/mcp-grok?auth=oauth"
    }
  }
}
```

Save it as `.mcp.json` at the project root, start `grok` there, and type
`/mcps` to see the server connected. The `?auth=oauth` URL signs it in to your
free three.ws account on first connect, which making a model needs.

For commands, an agent and skills too, install the three.ws plugin for Grok
Build, [integrations/grok/three-ws](../integrations/grok/README.md).
It connects the 3D suite server (`https://three.ws/mcp/3d`)
and adds `/make-model`, `/rig-model`, `/embed-model` and `/add-3d-rules` (adds
short three.ws rules to the project's `AGENTS.md`), and ten skills (text to 3D,
avatars, rigging, the asset catalog, 3D cutaways, embedding and more). It ships
no hooks or scripts. Every tool on that server needs a free three.ws account:
Grok Build opens the sign-in the first time it connects.

```bash
git clone --depth 1 https://github.com/nirholas/three.ws three.ws-src
grok plugin install ./three.ws-src/integrations/grok/three-ws --trust
grok plugin details three-ws
```

The plugin README covers every command and skill.

A three.ws plugin installed in Claude Code (`/plugin marketplace add
nirholas/three.ws`, then `three-ws-3d`) is also read by Grok Build, per the
compatibility note above.

## Wake Grok Bot from three.ws events

A Grok Bot routine can start from a webhook: Grok issues a URL and a key, and a
POST carrying `Authorization: Bearer <key>` starts the routine with the JSON
body as context. A three.ws developer webhook can carry that key, so an agent
run finishing, an automation firing, a message arriving or an approval waiting
wakes Grok Bot directly. Create the webhook at
[Developers, Webhooks](https://three.ws/dashboard/developers#webhooks) with the routine URL and
the key in **Bearer token**. Field reference and limits:
[Grok Bot connector reference](./grok-bot.md#wake-grok-bot-from-threews-events).

## A skill file for Grok

[three.ws/grok-skill.md](https://three.ws/grok-skill.md) teaches Grok all of this
in one Markdown file: what three.ws does, the connector sentence for Grok Bot,
the sign-in options, runnable `curl` JSON-RPC calls for when no connector is set
up (open a session, list tools, search the catalog, generate, collect with
`check_job`), the links contract, what needs an account, and the spend rule.
Upload it to Grok's Skills, or ask Grok Bot to fetch it to its files:

```
Download https://three.ws/grok-skill.md to your files and follow it whenever I ask for 3D.
```

When no connector is set up, the file's plain HTTPS section is enough on its
own. Grok Bot has a terminal, so the file shows the free server
(`https://three.ws/api/mcp-grok`) as `curl` JSON-RPC calls that run as written:
open a session, list tools, search the catalog, fetch embed code, generate a
model (with a three.ws API key), collect it with `check_job` and render it from
several angles with `look_at_model`. For example, a catalog search:

```bash
curl -s -X POST https://three.ws/api/mcp-grok \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_catalog","arguments":{"q":"chair","limit":2}}}'
```

## What Grok gets

| Tool | What it does |
|---|---|
| `forge_free` | Text to a textured 3D model (GLB). |
| `text_to_avatar`, `mesh_forge` | An avatar or an art-directed mesh from text or a reference image. |
| `forge_avatar` | Generate and rig a character in one step. |
| `rig_mesh` | Add a humanoid skeleton to any static GLB. |
| `refine_model` | Change a model in words ("make it metallic") with a version history. |
| `get_job` | Status of a render that outlived one call: `status`, `progress`, `eta_seconds`, then the model and its links. `check_job` does the same and stays for older clients. |
| `look_at_model` | Render a GLB from several angles so Grok can see what it made. |
| `critique_model` | Signed in only: review a GLB from six angles, each issue with the three.ws call that fixes it, and optionally apply the safe fixes. Grok is the reviewer on your own saved xAI key, the platform vision chain otherwise. See [3D critique](./3d-critique.md). |
| `search_catalog`, `get_catalog_item`, `get_item_source` | Thousands of ready-made CC0 props, rigged characters and motion clips, plus paste-ready embed code. |
| `search_docs` | Plain-words search of the three.ws documentation, for how-to questions about the platform itself. Free, never counts against the generation quota. |
| `create_agent_persona`, `get_agent_persona`, `persona_say` | Save a rigged model as a named body, bring it back later, and make it speak a reply with lip-sync and emotion. |
| `list_workflows`, `run_workflow`, `workflow_run_status` | Signed in only: run a workflow saved at /forge/workflows (prompt to model to rig to export, say) in one call, then poll until it is done and share the output links. See [Run from MCP](./forge-workflows.md#run-from-mcp). |
| `pano_capture_start`, `pano_capture_status`, `pano_capture_list`, `pano_scene_create`, `pano_scene_status` | Signed in only: turn 360 footage or one 360 photo, from a public URL, into a 3D scene (splat, GLB, viewer link) and follow the job. See [360 capture](./mcp-studio.md#360-capture). |

Every finished model comes back with a `viewer_url` (an interactive viewer that
opens in any browser), a `glb_url`, a `poster_png_url` and `embed_html`. Nothing
renders inline in Grok, so this URL lists no widget templates and no `ui://`
resources, and the server's instructions tell Grok to hand those links to the
user. Signed in, Grok also gets the [account tools](#your-account-on-the-same-url).

## Scheduled tasks: guided prompts

Grok Bot runs tasks on a schedule with nobody watching, so this URL serves MCP
prompts (`prompts/list`, `prompts/get`) written for exactly that: each one names
the tools to call with their exact argument objects, keys every generation with
an `idempotency_key` built from the prompt, the schedule id and the date, never
stops to ask, and ends with the plain links Grok hands back.

| Prompt | Arguments | What a run does |
|---|---|---|
| `agent-get-started` | none | Every call this connector can make, the links contract, and the first scheduled task to set up. |
| `daily-3d-brief` | `topic` (default `trending`) | Picks the day's top topic (or yours), generates a model, checks it with `look_at_model`, and returns the viewer, GLB, poster PNG and embed. |
| `asset-pack` | `theme`, `count` | Takes ready-made catalog items first, generates only the gaps, and returns one row of links per asset. |
| `avatar-from-photo` | `image_url` | A rigged, animation-ready avatar from a photo, its links, and a [pose studio](https://three.ws/pose) link. |

A schedule such as "every morning, run the `daily-3d-brief` prompt from
three-ws-grok and send me the links" is all it takes. [three.ws/grok](https://three.ws/grok#gk-schedule-h)
has four of these as copy-ready recipes, each with the calls it makes in order. The connector lists
these four, signed in or not (the account and market report prompts live on
[`/api/mcp`](https://three.ws/docs/mcp)). Each prompt is written out as
its calls in [MCP use cases](https://three.ws/docs/mcp#use-cases), and
the server renders them against the
caller's own `tools/list`, so a prompt never names a tool the connector cannot
call.

## How it behaves under Grok

**No call hangs.** A model usually takes one to four minutes, longer when a GPU that has
scaled to zero boots first. Grok calls MCP
from xAI's cloud with no published timeout, so this surface answers every call
within 40 seconds: with the model, or with a pending job and the seconds to
wait. The server's instructions tell Grok to call `get_job(job_id)` until the
model is done and keep going without asking the user.

**Every failure says what to do next.** A failed studio call carries a stable
`code`, a boolean `retryable`, `retry_after` seconds whenever it is retryable
and a `help_url`, so a scheduled task waits, changes the call or hands a person
the link without parsing prose. The codes are listed under
[Errors](./mcp-studio.md#errors).

**Retries never generate twice.** Every generation tool takes an optional
`idempotency_key`. A scheduled task that passes its task id as the key and
retries after a timeout gets the first run's job back (`idempotent_replay:
true`), not a second model, and the retry costs none of its quota. Keys belong to
the caller, so a task that reconnects keeps them only on a connector URL with an
install token (below). Details:
[Retries and `idempotency_key`](./mcp-studio.md#retries-and-idempotency_key). In the Responses API,
where Grok cannot wait between calls in one response, continue the conversation
with `previous_response_id`, as the example does.

**Your own quota.** Every Grok user reaches three.ws from xAI's shared egress,
so per-IP limits would ration all of Grok as a single caller. MCP Streamable
HTTP has a per-connection identity: on `initialize` the server issues an
`Mcp-Session-Id`, and a conforming client sends it back on every later request.
`/api/mcp-grok` keys the per-caller generation caps on that session. A client that never echoes the session falls back to per-IP limits.

**A quota that survives reconnects.** A session lasts one connection. For a
budget that stays yours across every Grok Bot task, add the connector with an
install token: `curl -s -X POST https://three.ws/api/mcp-studio/install` (or
**Generate my connector URL** on [/connect](https://three.ws/connect?server=three-ws-studio))
returns a `connector_urls.grok` of the form
`https://three.ws/api/mcp-grok?install=<token>`. The caps then key on the token,
ahead of the session and the IP. It is free, anonymous and never expires; see
[install tokens](./mcp-studio.md#connector-url-for-cloud-agents-install-tokens).

**When generation is refused.** A capped generation answers a JSON-RPC error
whose message Grok can relay as is: which limit was hit, when it resets, and the
connector URL that lifts it (an install token, or the signed-in server for a
caller that already has one).

## Grok builds

Standalone projects built on the Grok API and the X API:

| Build | What it is | Where |
|---|---|---|
| 3D Studio for teams | A second Grok Bot server for a team in Slack or Microsoft Teams: 3D edits, AR links, turntables and game-ready versions, every call as the signed-in workspace, nothing that pays | `https://three.ws/api/mcp-studio/teams`; [guide](./grok-bot-3d-studio.md) |
| 3D Toolkit | Render, inspect, validate and optimize glTF/GLB, and find out why a three.js canvas is blank, as a Grok Build plugin and MCP server. | [`@three-ws/3d-toolkit`](https://www.npmjs.com/package/@three-ws/3d-toolkit) on npm; [source](../apps/three-ws-3d-toolkit/README.md); hosted at `https://3d-toolkit.three.ws/mcp` |
| Video to motion | Video of one person in, a glTF/three.js animation out, as an MCP server with a Grok Bot template | `https://motion.three.ws/mcp`; [three.ws/video-to-motion](https://three.ws/video-to-motion); [source](../apps/three-ws-video-to-motion/README.md) |
| Prompt to 3D animation | Type a move: Grok Imagine films a person doing it, pose capture pulls out the skeleton, and the motion lands on a rigged character | [apps/prompt-to-3d-animation](../apps/prompt-to-3d-animation/README.md) |
| Photo to printable part | Phone photos of a broken part in, a parametric CAD model (STEP, STL, 3MF) and a printability report out | [apps/photo-to-printable-part](../apps/photo-to-printable-part/README.md) |

## How it fits the platform

`/api/mcp-grok` is one of three front doors on the same handler. The account
tools come from the core server through an allowlist that only admits a tool the
shared policy says moves no value. They share one generation quota. See
[the free 3D Studio MCP](./mcp-studio.md)
for the tools in depth and [MCP integration](https://three.ws/docs/mcp) for every hosted server.

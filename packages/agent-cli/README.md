# @three-ws/agent

**Run a three.ws agent on your own machine: the platform's tools and wallet over MCP, your files and shell in a sandbox, every risky call behind an approval gate.**

`@three-ws/agent` is a Node.js terminal agent and library that runs a three.ws agent loop locally, for developers who want an AI agent with file, shell and three.ws MCP tools on their own machine or VPS, with every write, shell and financial call gated behind approval.

This package is the local runtime behind `three-ws-agent`. It runs the same
agent loop the server uses ([@three-ws/agent-runtime](../agent-runtime)) on this
machine, with tools from two places:

- **local**: read, list, write and edit files inside the workspace, run shell
  commands in a resource-limited sandbox, fetch public web pages as Markdown;
- **remote**: every tool on the three.ws MCP servers (`/api/mcp-agent` and
  `/api/mcp` by default), mounted over Streamable HTTP with your account's key.

The model is either the metered three.ws endpoint (`<origin>/api/v1`, billed to
your account's credits) or any OpenAI-compatible base URL you point it at: a
local llama.cpp, Ollama or vLLM server, or a hosted lane with its own key.

## Status

Complete in this repository: the runtime core, the `three-ws-agent` command, the
Ink terminal UI with slash commands, SQLite sessions with full-text search,
parallel subagents, natural-language cron (local and three.ws server mode), the
Telegram gateway, and a test suite (`npm test` in this directory). Full user
guide: [docs/agent-cli.md](../../docs/agent-cli.md).

This README describes version 0.2.0 in this repository. The release currently on
npm is an older 0.1.x that predates the terminal UI and the commands below, so
install from a checkout as shown in the quick start to get everything described
here.

## Requirements

Node **`^22.20.0` or `>=24.5.0`** (the range in `package.json`): the session store uses the built-in `node:sqlite`, so there is
no native addon to compile and the same install works on Linux, macOS, Windows,
WSL and Termux.

## Quick start

```bash
npm install                                   # at the repo root
npm link --workspace @three-ws/agent          # puts three-ws-agent on PATH
three-ws-agent doctor                         # Node, config, key, model, MCP
three-ws-agent login                          # device link, approve in the browser
three-ws-agent                                # the terminal UI
```

| Command | What it does |
|---|---|
| `three-ws-agent [--resume <id>] [--agent <id>] [--model <id>] [--cwd <dir>] [--avatar <glb>]` | the TUI; `/help` inside lists the slash commands |
| `three-ws-agent login [--scope <s>]` / `logout` / `whoami` | the shared three.ws credential (`~/.config/three-ws`) |
| `three-ws-agent sessions [list \| search <q> \| export <id> [--out f]]` | past conversations |
| `three-ws-agent cron [list \| add "<when>" "<prompt>" [--server] \| rm \| mode \| on \| off \| run]` | schedules |
| `three-ws-agent gateway --allow <chat ids>` | answer an allowlisted Telegram chat (`TELEGRAM_BOT_TOKEN`) |
| `three-ws-agent doctor`, `--version`, `--help` | |

Other ways to run it: [Dockerfile](Dockerfile) and [docker-compose.yml](docker-compose.yml)
(the gateway as a service), [flake.nix](flake.nix) (`nix run`), and
[install.ps1](install.ps1) for Windows. Every command's `--help` prints its flags.

### Windows: one executable, no Node.js needed

Windows x64 and arm64 get a single self-contained `three-ws-agent.exe` with
Node.js 26 LTS built in, packaged for winget as `ThreeWs.Agent`:

```powershell
winget install ThreeWs.Agent        # once the package is merged into winget-pkgs
# until then, from a checkout (admin, once: winget settings --enable LocalManifestFiles)
winget install --manifest distributions\winget\manifests\t\ThreeWs\Agent\0.2.0
three-ws-agent --version
```

No Windows build has been released yet: `data/agent-cli-releases.json` lists no
releases, so the `winget` command above does not resolve until the first one is
published. On Windows today, use the Node install from the quick start.

The zips (exe, LICENSE, README) are in the write-once archive listed in
[data/agent-cli-releases.json](../../data/agent-cli-releases.json) with their
SHA256. [scripts/build-windows.mjs](scripts/build-windows.mjs) builds them
(esbuild bundle, `node --build-sea` into the official SHASUMS-checked
`node.exe`), [scripts/release-windows.mjs](scripts/release-windows.mjs)
archives them, and [distributions/winget](../../distributions/winget/README.md)
holds the manifests and the release steps.

## Example

Save as `agent-check.mjs` at the repo root and run `node agent-check.mjs`. It
needs no account: it loads the config, builds the local toolset, reads the
workspace, proves the approval gate and the sandbox's credential scrubbing, and
indexes a session for full-text search.

```js
import { loadConfig } from './packages/agent-cli/src/config.js';
import { databasePath, systemEnv } from './packages/agent-cli/src/paths.js';
import { openStore } from './packages/agent-cli/src/store.js';
import { localTools } from './packages/agent-cli/src/tools/local.js';
import { createToolset } from './packages/agent-cli/src/tools/registry.js';
import { gateCall } from './packages/agent-cli/src/loop.js';

const env = systemEnv();
const config = loadConfig(env);
console.log('origin', config.origin, 'model', config.model.provider, config.model.model);
console.log('db would live at', databasePath(env));

const toolset = createToolset({ local: localTools({ root: process.cwd(), config }), maxTools: config.mcp.maxTools });
console.log('tools', toolset.all().map((t) => `${t.name}:${t.toolClass}`).join(' '));
// read_file:read list_dir:read write_file:write edit_file:write shell:shell web_fetch:network

console.log(await toolset.get('list_dir').run({ path: 'packages/agent-cli', depth: 2 }));

// Shell is an `ask` class by default, and with nobody at the keyboard the gate refuses it.
const shell = toolset.get('shell');
console.log(await gateCall({ tool: shell, args: { command: 'ls' }, approvals: config.approvals, approve: null }));

// Run directly, the sandbox strips credentials from the child's environment.
const out = await shell.run({ command: 'echo "token=$THREE_WS_API_KEY sandbox=$THREE_WS_SANDBOX"' });
console.log(out.exitCode, out.stdout.trim()); // 0 token= sandbox=1

const store = openStore(':memory:');
const session = store.createSession({ title: 'readme check' });
store.appendMessages(session.id, [
	{ role: 'user', content: 'check the wallet balance' },
	{ role: 'assistant', content: 'The agent wallet balance covers this run.' },
]);
console.log(store.search('wallet balance').map((r) => r.snippet)); // [ 'check the [wallet] [balance]' ]
```

### One full turn with a model and the three.ws MCP tools

This needs either a three.ws key with the `inference` scope (`THREE_WS_API_KEY`,
or a signed-in credential store), or your own OpenAI-compatible model via
`THREE_WS_AGENT_BASE_URL` and `THREE_WS_AGENT_MODEL`.

```js
import { loadConfig } from './packages/agent-cli/src/config.js';
import { resolveCredential } from './packages/agent-cli/src/credentials.js';
import { createModel } from './packages/agent-cli/src/model.js';
import { connectMcp } from './packages/agent-cli/src/mcp.js';
import { localTools } from './packages/agent-cli/src/tools/local.js';
import { createToolset } from './packages/agent-cli/src/tools/registry.js';
import { runTurn } from './packages/agent-cli/src/loop.js';

const config = loadConfig();
const credential = resolveCredential();
const model = createModel(config, credential);
const remote = await connectMcp({ origin: config.origin, servers: config.mcp.servers, token: credential?.token });
for (const s of remote.servers) console.log(s.server, s.error || `${s.toolCount} tools`);

const toolset = createToolset({ local: localTools({ root: process.cwd(), config }), remote, maxTools: config.mcp.maxTools });
const messages = [
	{ role: 'system', content: 'You are a three.ws agent running on the owner\'s machine.' },
	{ role: 'user', content: 'How many lines are in packages/agent-cli/src/paths.js?' },
];
const turn = await runTurn({
	model,
	toolset,
	messages,
	query: messages.at(-1).content,
	approvals: config.approvals,
	budget: config.budget,
	onContent: (delta) => process.stdout.write(delta),
	onEvent: (e) => e.kind === 'tool_end' && console.error(`\n[${e.name} ${e.ms}ms]`),
});
console.log('\n', turn.usage, turn.toolsUsed, `$${turn.billedUsd}`);
await remote.close();
```

With no `approve` callback, any `ask`-class call (writes, shell, financial) is
refused with a message the model reads and routes around. A UI passes
`approve: async ({ tool, args }) => ({ ok: true })` after asking the person.

## How it works

### The loop ([src/loop.js](src/loop.js))

`runTurn` drives `AgentRuntime` from `@three-ws/agent-runtime`:

1. Call the model with this turn's tool list, streaming text through `onContent`.
2. Every planned tool call passes the runtime's `GuardChain` (with `TradeGuard`),
   then the approval gate for its class.
3. Allowed calls run concurrently; refused ones return an error result the
   model can read.
4. Repeat until the model answers, the turn's tool rounds (`budget.maxToolRounds`)
   are spent (the model is then asked to answer with no tools), the step budget
   (`budget.maxSteps`) ends it, or the `signal` aborts it (`InterruptedError`).

Tool output is capped at 24,000 characters per result. State is plain JSON: a
session's transcript is exactly `messages`.

### Approvals

Each tool belongs to one class, and `agent.json` sets a mode per class:

| Class | Default | Tools |
|---|---|---|
| `read` | `allow` | `read_file`, `list_dir`, MCP tools with policy tier `read` or `readOnlyHint` |
| `write` | `ask` | `write_file`, `edit_file`, MCP tools with tier `write` or no hint |
| `shell` | `ask` | `shell` |
| `network` | `allow` | `web_fetch` |
| `financial` | `ask` | MCP tools with tier `financial` or `destructiveHint` |

Modes are `ask`, `allow` and `deny`. **`financial` can never be `allow`**: a
config that says so is read as `ask`, so no tool that moves funds runs without a
person saying yes. Remote tools are classified from the
`_meta['three.ws/policy'].tier` block every three.ws MCP server stamps
([@three-ws/mcp-policy](../mcp-policy)).

### Tool selection ([src/tools/registry.js](src/tools/registry.js))

Local tools are always offered. The MCP servers expose far more tools than a
model should see at once, so each turn offers the top `mcp.maxTools` remote
tools by relevance to the request (the runtime's `ToolRelevanceScorer`), plus
every remote tool already used in the session. A name defined by two servers is
mounted once (first server in config order wins) and reported in
`remote.duplicates`. The platform's remote `web_fetch` supersedes the local one
when it is mounted.

### The sandbox ([src/tools/sandbox.js](src/tools/sandbox.js))

| Limit | How |
|---|---|
| Wall time | `sandbox.timeoutMs` (default 120 s, per-call up to 30 min); the whole process group is killed. |
| CPU time | `ulimit -t` (`sandbox.cpuSeconds`, default 60) on POSIX. |
| File size | `ulimit -f` (`sandbox.maxFileMb`, default 256) so a runaway write cannot fill the disk. |
| Output | stdout and stderr each capped at `sandbox.maxOutputBytes` (default 200,000). |
| Environment | Any variable whose name contains KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL, PRIVATE, MNEMONIC, SEED, COOKIE or SESSION is removed unless listed in `sandbox.passEnv`. `THREE_WS_SANDBOX=1` is set. |
| Paths | Every file tool resolves against the workspace root and refuses `..`, absolute paths elsewhere, and symlinks that point out. |

`web_fetch` refuses URLs that resolve to loopback, private, link-local or CGNAT
addresses unless `webFetch.allowPrivate` is `true`, and rechecks every redirect hop.

### Sessions ([src/store.js](src/store.js))

One SQLite file (WAL mode, so a UI, a scheduler and a gateway can share it)
holds sessions, their full transcripts exactly as the model saw them (tool calls
included, so a resumed session continues with full fidelity), an FTS5 index over
user and assistant text, subagent and cron runs with token usage and billed USD,
cron schedules (`local` or `server` mode, with an atomic claim so two processes
never run the same job), and a small key-value table. `exportSession(id)`
returns a portable `three-ws-agent-session` v1 JSON document.

## Configuration

### Files

| What | Path | Override |
|---|---|---|
| Settings | `~/.config/three-ws/agent.json` | `THREE_WS_AGENT_CONFIG`, or `XDG_CONFIG_HOME` |
| Credentials | `~/.config/three-ws/credentials.json` (shared with the `three-ws` CLI) | `THREE_WS_CREDENTIALS` |
| Data (sessions DB) | `~/.local/share/three-ws/agent/agent.db`, `%LOCALAPPDATA%\three-ws\agent` on Windows | `THREE_WS_AGENT_HOME`, or `XDG_DATA_HOME` |

`agent.json` holds only what you changed; `loadConfig` deep-merges it over the
defaults. A minimal file that points the agent at a local Ollama server and
turns shell approvals off:

```json
{
  "model": { "provider": "openai", "baseUrl": "http://localhost:11434/v1", "model": "llama3.1" },
  "approvals": { "shell": "allow" }
}
```

Defaults: origin `https://three.ws`; model provider `three-ws`, model
`three-ws/agent`, `maxTokens` 4096, `temperature` 0.3; MCP servers
`/api/mcp-agent` and `/api/mcp` with `maxTools` 24; budget 12 tool rounds and
40 steps per turn; subagents 8 rounds, 24 steps, 4 concurrent.

### Environment overrides

| Variable | Effect |
|---|---|
| `THREE_WS_ORIGIN` | API origin (staging, a local `npm run dev`). |
| `THREE_WS_AGENT_ID` | Agent id, sent as `x-three-agent` on model calls. |
| `THREE_WS_AGENT_BASE_URL` | Switches to provider `openai` at this base URL. |
| `THREE_WS_AGENT_MODEL` | Model id. |
| `THREE_WS_AGENT_API_KEY`, `OPENAI_API_KEY` | Key for provider `openai` (or name your own with `model.apiKeyEnv`). |
| `THREE_WS_API_KEY` | three.ws key; wins over the credential store. |

### Credentials ([src/credentials.js](src/credentials.js))

Resolution order: `THREE_WS_API_KEY`, then the store's `agent_key` slot, then
the `three-ws` CLI's `stdio_key`, then its `auth` (an API key, or an OAuth token
that has not expired). The agent keeps its own key in `agent_key`, so signing in
here never replaces the credential your MCP clients use, and one
`npx @three-ws/cli setup` is enough to start. Sign-in uses the device-link flow at
`<origin>/api/cli/link` and `/api/cli/token` (RFC 8628 polling) and asks for
`profile agents:read agents:write memory:read memory:write wallet:read inference`;
money-moving scopes are opt-in. Files are written atomically with mode `0600`.

## Module reference

| Module | Exports |
|---|---|
| `src/config.js` | `loadConfig`, `saveConfig(patch)`, `readConfigFile`, `deepMerge`, `enforceApprovalFloor`, `DEFAULTS`, `DEFAULT_ORIGIN`, `THREE_WS_MODEL`, `APPROVAL_MODES`, `TOOL_CLASSES` |
| `src/paths.js` | `systemEnv`, `configDir`, `configPath`, `credentialsPath`, `dataDir`, `databasePath` |
| `src/credentials.js` | `resolveCredential`, `hasScope`, `startDeviceLink`, `pollDeviceLink`, `saveAgentKey`, `clearAgentKey`, `readStoreFile`, `writeStoreFile`, `mask`, `DEFAULT_SCOPES` |
| `src/http.js` | `request`, `requestJson`, `errorOf`, `ApiError`, `VERSION`, `USER_AGENT` |
| `src/model.js` | `createModel(config, credential)` returning `{ target, label, round, listModels }`, `resolveModelTarget`, `readSse` |
| `src/mcp.js` | `connectMcp({ origin, servers, token })` returning `{ servers, tools, duplicates, call, close }`, `classifyMcpTool`, `flattenToolResult` |
| `src/loop.js` | `runTurn`, `gateCall`, `roundsThisTurn`, `serializeToolResult`, `InterruptedError`, `MAX_TOOL_OUTPUT_CHARS` |
| `src/store.js` | `openStore(file)` (sessions, messages, search, export, runs, crons, kv), `ftsQuery`, `newId` |
| `src/tools/local.js` | `localTools({ root, config, fetchImpl? })`, `resolveInWorkspace`, `htmlToText`, `WorkspaceError` |
| `src/tools/registry.js` | `createToolset({ local, remote, extra, maxTools })` returning `{ get, all, schemasFor, size }` |
| `src/tools/sandbox.js` | `runCommand(command, opts)`, `scrubEnv` |
| `src/tools/netguard.js` | `assertPublicUrl`, `isPrivateAddress` |
| `src/cli.js` | `main(argv)`, `parseCli`, `HELP`, `UsageError`: the `three-ws-agent` command; each command returns a result object and has a printer in `src/commands/` |
| `src/session.js` | `createAgentContext({ env, cwd, store, mcp, overrides })`, `createSession(ctx, opts)` returning `{ id, send(text, { approve, onContent, onEvent, signal }) }`, `runHeadless`, `systemPrompt` |
| `src/subagent.js` | `createSubagentPool(ctx, { maxConcurrent })`, `runSubagent`: child sessions with their own budget, capped concurrency |
| `src/scheduler.js` | `parseSchedule`, `addSchedule`, `setScheduleMode`, `removeSchedule`, `runDue`, `startScheduler`, `toUtcCron`, `ACCEPTED_FORMS`, `SERVER_MIN_GAP_MS` |
| `src/platform.js` | `createPlatform({ origin, credential })`: `me`, agents, wallet, skills, runs and `/api/v1/automations` |
| `src/gateway.js` | `startTelegramGateway`, `parseAllowlist`, `approvalText`, `telegramClient`, `GatewayError` |
| `src/approval.js` | `financialFacts(args)` (recipient, amount, token, chain), `summarizeArgs` |
| `src/tui/app.js`, `src/tui/slash.js` | the Ink `App`, the slash registry (`COMMANDS`, `complete`, `runSlash`) |

## FAQ

### How do I install and start it?

From a checkout of this repository, run `npm install` at the root, then `npm link --workspace @three-ws/agent` to put `three-ws-agent` on your PATH. Run `three-ws-agent doctor` to check Node, config, credential, model and MCP, `three-ws-agent login` to sign in through a browser device link, then `three-ws-agent` to open the terminal UI.

### Does it need a three.ws account?

Only for the default setup. The default model is the metered three.ws endpoint, which needs a key with the `inference` scope (from `three-ws-agent login` or `THREE_WS_API_KEY`) and bills your account's credits, and the remote MCP tools also use that key. If you point the agent at your own OpenAI-compatible model with `THREE_WS_AGENT_BASE_URL` and `THREE_WS_AGENT_MODEL`, the local file, shell and fetch tools work without a three.ws account.

### Can I use a local model such as Ollama or llama.cpp?

Yes. Set `model.provider` to `openai` with a `baseUrl` and `model` in `~/.config/three-ws/agent.json`, or set `THREE_WS_AGENT_BASE_URL` and `THREE_WS_AGENT_MODEL`. Any endpoint that speaks the OpenAI chat-completions wire format works, with an optional key from `THREE_WS_AGENT_API_KEY` or `OPENAI_API_KEY`.

### Will the agent run shell commands or move funds without asking?

Not by default. Writes, shell commands and financial MCP tools are in the `ask` class, so a person has to approve each call, and with nobody at the keyboard the gate refuses them. `financial` can never be set to `allow`: a config that says so is read as `ask`.

### Is the shell sandboxed?

Shell commands run with a wall-time limit, CPU and file-size `ulimit`s on POSIX, capped output, and a scrubbed environment: any variable whose name contains KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL, PRIVATE, MNEMONIC, SEED, COOKIE or SESSION is removed unless you list it in `sandbox.passEnv`. File tools refuse paths outside the workspace root, including symlinks that point out.

### Where are my sessions stored, and can I search them?

In one SQLite file at `~/.local/share/three-ws/agent/agent.db` (or the Windows and `THREE_WS_AGENT_HOME` equivalents), with an FTS5 full-text index. Use `three-ws-agent sessions search <words>`, resume with `--resume <id>`, and export with `three-ws-agent sessions export <id>`.

### Can it run on a schedule or answer me on Telegram?

Yes. `three-ws-agent cron add "every weekday at 9am" "<prompt>"` schedules a prompt in plain language, locally or with `--server` as a three.ws automation that runs while your machine is off. `three-ws-agent gateway --allow <chat id>` answers your own Telegram bot from this machine, using `TELEGRAM_BOT_TOKEN`, and refuses to start with an empty allowlist.

### Which Node version does it need?

Node `^22.20.0` or `>=24.5.0`. The session store uses the built-in `node:sqlite`, so there is no native addon to compile.

## Related

- [packages/agent-runtime](../agent-runtime): the loop, guards and tool scorer this runtime is built on.
- [packages/mcp-policy](../mcp-policy): the tool tiers the approval gate reads.
- [packages/three-ws-cli](../three-ws-cli) and [docs/cli.md](../../docs/cli.md): `npx @three-ws/cli setup` writes the shared credential store.
- [docs/mcp.md](../../docs/mcp.md): the MCP servers the agent mounts.

## License

Apache-2.0. See [LICENSE](LICENSE).

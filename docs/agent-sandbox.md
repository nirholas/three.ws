# Agent sandbox

Agents can run code, run terminal commands and edit files in a per-run workspace. The work happens in an isolated sandbox, never in the API process.

## What an agent can do

Four tools, available on the [agent MCP server](mcp-agent.md) (`/api/mcp-agent`) and to in-app agents: `execute_code` (python, javascript, bash), `terminal`, `read_file` and `write_file`. A workspace is persistent for the life of a run: files one program writes are there for the next one.

## Isolation

- The program runs in fresh user, mount, PID and network namespaces as an unprivileged user, with CPU, memory, process, file-size and wall-clock limits from the account plan.
- It has no network. Its only way out is the bridge, a unix socket that lets it call the read-only platform tools its run may use and, on paid plans, reach hosts on the owner's allowlist. Tools that move funds are refused.
- The bridge token is minted per execution, expires with the wall-clock limit and is refused once the execution finishes or the run is stopped.

## Owner controls

[/settings/sandbox](https://three.ws/settings/sandbox) lists every workspace with each program's source, output, exit code, duration and cost, offers file downloads, stops a workspace, shows plan limits and edits the host allowlist (`example.com` or `*.example.com`, up to 50 entries).

## Run replay

On an agent's Runs tab, each sandbox step shows inline what ran: the program (or terminal command), stdout and stderr, exit status, duration, cost and download links for the files it wrote. Output is escaped as untrusted text and file links are accepted only when they point at `/api/sandbox/file`.

## API (session auth, CSRF on mutations)

| Route | Purpose |
| --- | --- |
| `GET /api/sandbox/overview` | Plan, limits, settings, recent runs |
| `GET /api/sandbox/run?run=ID` | One run: programs (newest first) and workspace files |
| `POST /api/sandbox/run?run=ID` | `{ "action": "kill", "reason": "..." }` |
| `GET /api/sandbox/file?run=ID&path=P` | Download a file. Always an attachment, `nosniff`, sandboxed CSP |
| `PATCH /api/sandbox/settings` | `{ "allow_hosts": ["example.com"] }` |

A run that belongs to another account answers 404.

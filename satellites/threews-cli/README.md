# threews

The command line for the [three.ws](https://three.ws) API. Create and run agents, send them
messages, schedule automations, browse skills and market intelligence, and call any of the 224
operations in the three.ws OpenAPI contract from your terminal or a script.

- One static binary. Linux, macOS and Windows.
- Built from a pinned copy of `https://three.ws/openapi.json`, so every command has the route,
  auth, parameters and request body the API documents, and nothing is guessed.
- Never spends on-chain by default. Anything that pays, sends funds, signs or launches a coin
  prints exactly what it will do and needs `--yes`.
- Scriptable: JSON when piped, stable exit codes, `--all` to follow pagination.

## Install

Download an archive from the releases of the exported repository, or build from source with Go 1.27 or newer:

```bash
go install github.com/nirholas/threews-cli/cmd/threews@latest
```

From a checkout of the three.ws monorepo:

```bash
cd satellites/threews-cli
make build        # writes bin/threews
bin/threews version
```

## Sign in

Create an API key in the three.ws dashboard (`/dashboard/developers`), then either export it:

```bash
export THREE_WS_API_KEY=sk_live_...
```

or store it in the operating-system credential store (Keychain, Credential Manager, Secret
Service). The key is read from a hidden prompt, or from stdin in a pipe, and checked against
`GET /api/v1/me` before it is stored:

```bash
threews auth login
printf '%s\n' "$KEY" | threews auth login
threews auth status
threews auth logout
```

`THREE_WS_API_KEY` overrides a stored key and is the right choice for CI and containers. A stored
key is only ever sent to its own profile's origin. If you point a profile somewhere else with
`--api-url`, the stored key stays home and only `THREE_WS_API_KEY` travels.

## Examples

Public operations need no key:

```console
$ threews health check -o json
{
  "status": "ok",
  "service": "3d-agent",
  ...
}
$ threews skills list -o json
```

Everything else uses your key:

```console
$ threews me get -o json
$ threews agents list --limit 3 -o json
$ threews agents list --all --max 100 -o json
$ threews agents get <agent-id>
$ threews messages send <agent-id> --set content="Hello"
$ threews agents create --set name=Ada --set 'persona="Warm, concise guide"'
```

A wrong or revoked key fails with exit code 3 and a hint:

```console
$ THREE_WS_API_KEY=sk_live_notarealkey000000000 threews agents list
Error: HTTP 401 unauthorized: Authenticate with a three.ws API key ... (request ...)
The key was missing, expired or revoked. Create one in the three.ws dashboard, then run `threews auth login` or set THREE_WS_API_KEY.
```

### Every operation, not only the curated ones

`threews <group> <command>` covers the 54 commands people use most (`agents`, `messages`, `runs`,
`automations`, `skills`, `webhooks`, `me`, `intel`, `strategies`, `avatars`, `health`). The `api`
command reaches all 224:

```bash
threews api list pump                      # search by id, path, summary or tag
threews api describe agentsMessagesSend    # route, auth, scope, parameters, spend rules
threews api call agentsGet --path id=<agent-id>
threews api call agentsList --query limit=5 --all
threews api call agentsCreate --data @agent.json
```

Request bodies come from `--data` (a JSON literal, `@file`, or `-` for stdin) and `--set key=value`
(dotted keys nest, values that parse as JSON are sent as JSON). Bodies and query parameters are
checked against the pinned schema before anything is sent. `--dry-run` prints the request and
exits.

## Spend safety

The CLI never signs a transaction or pays an x402 invoice by itself. Operations that can spend
are marked in `threews api describe` and need `--yes`:

- paid operations (the contract carries `x-payment-info`) that settle over x402,
- operations that move funds, sign, swap, bridge, tip or launch a coin (listed in
  `api/catalog.yaml` under `risk.onchain`).

Without `--yes` the CLI prints the operation, the full request URL and body (recipient, amount,
token) and exits with code 2 before any request leaves your machine:

```console
$ threews api call x402_pump_launch --data '{"name":"Probe","symbol":"PRB"}'
This operation can spend money: it moves funds, signs or launches on-chain.
  operation  x402_pump_launch
  request    POST https://three.ws/api/x402/pump-launch
  effect     launches a coin on pump.fun
  price      5.00 USD per call, settled by three.ws
  body       {"name":"Probe","symbol":"PRB"}
```

A new operation whose name or path looks like a spend and that nobody classified makes the
generator, the drift check and the tests fail, so it cannot slip in unmarked.

## Output and exit codes

`-o table|json|yaml`. The default is a table on a terminal and JSON in a pipe.

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | failure |
| 2 | usage error, or a spend operation without `--yes` |
| 3 | missing or rejected key |
| 4 | not found |
| 5 | rate limited |
| 6 | payment required (the 402 requirements are printed) |
| 7 | server error |
| 8 | network error |

## Profiles

A profile pairs a name with a three.ws origin. The default profile points at `https://three.ws`.
Use another for a local or staging server:

```bash
threews profile add local --api-url http://localhost:3000
threews --profile local auth login
threews profile use local
threews profile list
```

Environment: `THREE_WS_API_KEY`, `THREE_WS_API_URL`, `THREE_WS_PROFILE`. Configuration lives in
the `threews` directory under your user config directory and holds no secrets.

## The pinned contract and drift

`api/openapi.json` is a vendored copy of the live document, locked by checksum in
`api/spec.lock.json`. `internal/api/operations.gen.go` is generated from it.

```bash
threews contract info          # source, pin date, checksum, operation count
threews contract check         # compare the pin with https://three.ws/openapi.json
threews contract check --file ./openapi.json
make contract-check            # the generated table still matches the pin
```

`contract check` exits 1 when a pinned operation was removed or its route, auth, parameters, body
or payment terms changed. New operations are listed and do not fail the check unless they look
like an unclassified spend. To refresh the pin after review, fetch the live document into
`api/openapi.json`, update the checksum in `api/spec.lock.json`, run `make generate`, then
`make test`.

## Development

```bash
make test            # go test ./...
make vet
make contract-check
make license-check   # THIRD_PARTY_NOTICES.txt is current
goreleaser release --snapshot --clean && make verify-release
```

## License

Apache License 2.0. See `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.txt`. This project is
derived from [Convai CLI](https://github.com/Conv-AI/convai-cli), Copyright Convai Technologies
Inc., and was modified for three.ws; `NOTICE` lists the changes.

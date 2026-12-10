# sandbox-runner

Cloud Run service that runs one untrusted program per request for the agent
sandbox (`execute_code`, `terminal`, `read_file`, `write_file`). The API side is
`api/_lib/sandbox/backends.js` (backend `cloudrun`); this is the other end of
its `POST /exec` call. The same image is also the E2B template the `e2b`
backend boots, one microVM per execution (see "E2B" below).

## Files

| File | Role |
| --- | --- |
| `server.mjs` | The Cloud Run HTTP server: auth, one job at a time, NDJSON streaming. |
| `execute.mjs` | One execution: workspace in, bridge socket, `exec-core.js`, changed files out. Shared by both entry points. |
| `exec-cli.mjs` | The entry point inside an E2B microVM: `node exec-cli.mjs <job.json> <result.json>`. |
| `Dockerfile` | The runner image, the docker backend's program image and the E2B template. |

## Contract

`POST /exec` with header `x-sandbox-token: $SANDBOX_RUNNER_TOKEN`:

```json
{
  "job": { "kind": "code", "language": "python", "code": "print(1)" },
  "workspace": { "files": [{ "path": "a.csv", "data_base64": "..." }] },
  "limits": { "wallSeconds": 60, "memoryMb": 1024, "cpu": 1, "fileBytes": 10485760, "outputBytes": 65536 },
  "bridge": { "url": "https://three.ws/api/sandbox/bridge", "token": "<per-execution token>" }
}
```

`workspace` may be `{ "gcs": { "bucket", "prefix" } }` instead of inline files
(a Cloud Run request body is capped at 32 MB); the runner then pulls the prefix
with its own service account.

The response is newline-delimited JSON: `started`, then `stdout` and `stderr`
chunks while the program runs, then one `result` (exit code, signal, timings,
capped output, changed files as base64, deleted paths) or an `error`.
`GET /healthz` reports the isolation mode and returns 503 when the host cannot
isolate a program (the runner then refuses every job).

## Isolation

`api/_lib/sandbox/exec-core.js` (shared with the API's local and docker
backends, not a copy): the program gets its own network, PID and IPC namespace
as uid 65534 with no capabilities and no-new-privs, plus kernel rlimits for CPU
time, file size and address space. The only way out is the bridge socket, which
the runner forwards to `/api/sandbox/bridge` with the per-execution token; the
API applies the tool tier, the host allowlist and the refusal of fund-moving
tools. The program's environment is built clean (`programEnv`), so no runner
credentials are visible to it. Concurrency is 1: a second request while one is
running gets 429.

## Run locally

```
SANDBOX_RUNNER_TOKEN=dev PORT=8080 node workers/sandbox-runner/server.mjs
```

On a Linux host without root the runner uses an unprivileged user namespace.
Tests: `npx vitest run tests/sandbox-runner.test.js`.

## Deploy (owner gate)

```
printf '%s' "$(openssl rand -hex 32)" | gcloud secrets create sandbox-runner-token --data-file=- --project aerial-vehicle-466722-p5
gcloud builds submit --config workers/sandbox-runner/cloudbuild.yaml --region us-central1 --project aerial-vehicle-466722-p5 .
gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
  --update-env-vars SANDBOX_RUNNER_URL=<runner service url>,SANDBOX_STORE=gcs
```

`SANDBOX_RUNNER_TOKEN` must also be set on `three-ws-api` (same secret). The
`three-ws-sandbox` runtime service account needs `roles/storage.objectViewer` on
the workspace bucket, and the API's service account needs `roles/run.invoker`
on the runner.

The same image is the docker backend's program image
(`docker build -t three-ws-sandbox -f workers/sandbox-runner/Dockerfile .`).

## E2B

`scripts/build-e2b-sandbox-template.mjs` turns this Dockerfile into the E2B
templates `three-ws-sandbox-s`, `-m` and `-l`. It drops `CMD`, `ENTRYPOINT` and
`EXPOSE`, because a microVM runs one command and no server, and gives each
size the CPU and memory of `JOB_SIZES`. The API then works one execution like
this:

1. Create the sandbox. Egress is denied except to the bridge host.
2. Write the workspace under `/tmp/three-ws-input` and the job to
   `/tmp/three-ws-job.json`.
3. Run `exec-cli.mjs` as root and read its NDJSON events: `started`,
   `stdout`, `stderr`, then `done` or `error`.
4. Read `/tmp/three-ws-result.json` and kill the sandbox.

`exec-cli.mjs` deletes the job file, which holds the bridge token, and the
inputs before the program starts. The program then runs under `exec-core.js`
exactly as it does on Cloud Run.

```
E2B_API_KEY=... npm run sandbox:e2b:template            # build s, m, l and smoke-test each
E2B_API_KEY=... npm run sandbox:e2b:template -- --smoke  # smoke-test only
```

Rebuild the templates after any change to this image or the files it copies.
Tests: `npx vitest run tests/sandbox-e2b.test.js` drives the real
`exec-cli.mjs` through the backend with only the VM faked. Grant and ops:
[docs/ops/e2b-credits.md](../../docs/ops/e2b-credits.md).

// three.ws sandbox runner: runs one untrusted program per request.
//
// The API (api/_lib/sandbox/backends.js, backend `cloudrun`) POSTs a job here:
//
//   { job, workspace: { files: [{ path, data_base64 }] } | { gcs: { bucket, prefix } },
//     limits, bridge: { url, token } }
//
// and reads back newline-delimited JSON events: `started`, `stdout` and
// `stderr` while the program runs, then one `result` (or `error`). The runner
// is deliberately thin. Isolation, limits, process supervision and the
// changed-file diff are exec-core.js, the same module the API's local and
// docker backends use, so a program behaves identically on every backend.
//
// The execution itself (and its trust model) is execute.mjs, which the E2B
// backend also runs inside a microVM through exec-cli.mjs.
//
// Cloud Run runs this with concurrency 1, and the runner refuses a second
// request while one is active, so two customers never share an instance.

import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';

import { detectIsolation } from '../../api/_lib/sandbox/exec-core.js';
import { execute } from './execute.mjs';

const JOBS_DIR = process.env.SANDBOX_JOBS_DIR || '/tmp/sandbox-jobs';
const MAX_BODY_BYTES = 40 * 1024 * 1024;

const TOKEN = process.env.SANDBOX_RUNNER_TOKEN || '';
if (!TOKEN) {
	console.error('SANDBOX_RUNNER_TOKEN is not set; refusing to start without a shared secret');
	process.exit(1);
}

const isolation = detectIsolation();
if (!isolation.mode) {
	console.error(`no usable isolation on this host, the runner will refuse every job: ${JSON.stringify(isolation.tried)}`);
}

let busy = false;

// ── helpers ──────────────────────────────────────────────────────────────────

function tokenOk(header) {
	const got = Buffer.from(String(header || ''));
	const want = Buffer.from(TOKEN);
	return got.length === want.length && timingSafeEqual(got, want);
}

async function readBody(req) {
	const chunks = [];
	let size = 0;
	for await (const c of req) {
		size += c.length;
		if (size > MAX_BODY_BYTES) throw Object.assign(new Error('request body too large'), { status: 413, code: 'too_large' });
		chunks.push(c);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8'));
	} catch {
		throw Object.assign(new Error('request body is not JSON'), { status: 400, code: 'bad_request' });
	}
}

// ── http ─────────────────────────────────────────────────────────────────────

function sendJson(res, status, body) {
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
	res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url, 'http://runner');
	if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/')) {
		return sendJson(res, isolation.mode ? 200 : 503, { ok: Boolean(isolation.mode), isolation: isolation.mode, busy, tried: isolation.tried });
	}
	if (req.method !== 'POST' || url.pathname !== '/exec') return sendJson(res, 404, { error: 'not_found' });
	if (!tokenOk(req.headers['x-sandbox-token'])) return sendJson(res, 401, { error: 'unauthorized' });
	if (!isolation.mode) return sendJson(res, 503, { error: 'no_isolation', message: 'this runner cannot isolate a program and refuses to run one' });
	if (busy) return sendJson(res, 429, { error: 'busy' });
	busy = true;

	const ac = new AbortController();
	let finished = false;
	res.on('close', () => {
		if (!finished) ac.abort(new Error('the API closed the connection'));
	});
	try {
		const body = await readBody(req);
		// The stream starts with the first event, so a bad request still gets a real status code.
		const emit = (ev) => {
			if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
			res.write(`${JSON.stringify(ev)}\n`);
		};
		await execute(body, emit, ac.signal, { isolationMode: isolation.mode, jobsDir: JOBS_DIR });
	} catch (err) {
		const ev = { type: 'error', status: err.status || 500, code: err.code || 'runner_error', message: String(err.message || err).slice(0, 500) };
		if (res.headersSent) res.write(`${JSON.stringify(ev)}\n`);
		else {
			finished = true;
			busy = false;
			return sendJson(res, ev.status, ev);
		}
	} finally {
		finished = true;
		busy = false;
		if (!res.writableEnded) res.end();
	}
});

server.requestTimeout = 0;
server.listen(Number(process.env.PORT) || 8080, () => console.log(`sandbox-runner listening, isolation=${isolation.mode}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));

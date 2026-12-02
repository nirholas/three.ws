// three.ws three-live worker: compiles, renders, simulates and exports scene
// scripts with Google's three-live-cli (Apache-2.0, github.com/google/three-live).
//
//   GET  /health                 { ok, isolation, cli, tools, busy, maxConcurrent }
//   POST /build      { code }    diagnostics + quad contact sheet + hero frame + GLB + USDZ + link
//   POST /tool       { name, arguments }   any three_live_* MCP tool except the gym
//   POST /gym/reset  { code, watch?, includeFrame?, view?, width?, height? }
//   POST /gym/step   { session, actions?, ticks?, watch?, includeFrame?, ... }
//
// Every POST needs `Authorization: Bearer $THREE_LIVE_WORKER_TOKEN`. The API
// (api/_lib/scene-forge/worker.js) is the only caller. Scripts are untrusted:
// see cli.js for the isolation layers.

import { timingSafeEqual } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import http from 'node:http';

import { detectIsolation } from '../../api/_lib/sandbox/exec-core.js';
import { createRunner, TOOL_NAMES, WorkerInputError } from './cli.js';

const PORT = Number(process.env.PORT || 8080);
const TOKEN = process.env.THREE_LIVE_WORKER_TOKEN || '';
const BIN = process.env.THREE_LIVE_CLI_BIN || '/usr/local/bin/three-live-cli';
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT || 3));
const MAX_QUEUE = Math.max(0, Number(process.env.MAX_QUEUE || 6));
const MAX_BODY_BYTES = 24 * 1024 * 1024;

if (!TOKEN) {
	console.error('THREE_LIVE_WORKER_TOKEN is not set; refusing to start without a shared secret');
	process.exit(1);
}

const probe = spawnSync(BIN, ['--help'], { encoding: 'utf8', timeout: 10_000 });
if (probe.status !== 0) {
	console.error(`three-live-cli at ${BIN} does not run: ${probe.stderr || probe.error?.message}`);
	process.exit(1);
}

const isolation = detectIsolation();
if (!isolation.mode) console.error(`no usable isolation on this host; every job will be refused: ${JSON.stringify(isolation.tried)}`);

const runner = createRunner({
	bin: BIN,
	isolation: isolation.mode,
	playBase: process.env.SCENE_FORGE_PLAY_BASE || 'https://three.ws/scene-forge/play',
	ai: {
		endpoint: process.env.THREE_LIVE_AI_ENDPOINT || '',
		model: process.env.THREE_LIVE_AI_MODEL || '',
		imageEndpoint: process.env.THREE_LIVE_AI_IMAGE_ENDPOINT || '',
		imageModel: process.env.THREE_LIVE_AI_IMAGE_MODEL || '',
		key: process.env.THREE_LIVE_AI_KEY || '',
	},
	wallSeconds: Number(process.env.JOB_TIMEOUT_S || 90),
	aiWallSeconds: Number(process.env.AI_JOB_TIMEOUT_S || 280),
});

let active = 0;
const queue = [];

function acquire() {
	if (active < MAX_CONCURRENT) {
		active++;
		return Promise.resolve();
	}
	if (queue.length >= MAX_QUEUE) return null;
	return new Promise((resolve) => queue.push(resolve));
}

function release() {
	const next = queue.shift();
	if (next) next();
	else active--;
}

function tokenOk(header) {
	const m = /^Bearer\s+(.+)$/i.exec(String(header || ''));
	if (!m) return false;
	const got = Buffer.from(m[1].trim());
	const want = Buffer.from(TOKEN);
	return got.length === want.length && timingSafeEqual(got, want);
}

async function readJson(req) {
	const chunks = [];
	let size = 0;
	for await (const c of req) {
		size += c.length;
		if (size > MAX_BODY_BYTES) throw new WorkerInputError('request body is larger than 24 MB', 413);
		chunks.push(c);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
	} catch {
		throw new WorkerInputError('body must be JSON');
	}
}

function send(res, status, body) {
	const data = JSON.stringify(body);
	res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), 'cache-control': 'no-store' });
	res.end(data);
}

const ROUTES = {
	'/build': (body) => runner.build(body),
	'/tool': (body) => runner.tool(String(body.name || ''), body.arguments || {}),
	'/gym/reset': (body) => runner.gymReset(body),
	'/gym/step': (body) => runner.gymStep(body),
};

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url, 'http://worker');
	if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
		return send(res, 200, { ok: Boolean(isolation.mode), isolation: isolation.mode, cli: '1.5.1', tools: TOOL_NAMES, busy: active, queued: queue.length, maxConcurrent: MAX_CONCURRENT });
	}
	const route = ROUTES[url.pathname];
	if (!route) return send(res, 404, { error: 'not_found' });
	if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
	if (!tokenOk(req.headers.authorization)) return send(res, 401, { error: 'unauthorized' });
	let body;
	try {
		body = await readJson(req);
	} catch (e) {
		return send(res, e.status || 400, { error: e.message });
	}
	const slot = acquire();
	if (!slot) return send(res, 503, { error: 'busy', message: 'every build slot on this instance is taken; retry shortly' });
	await slot;
	try {
		send(res, 200, await route(body));
	} catch (e) {
		if (e instanceof WorkerInputError) send(res, e.status, { error: e.message });
		else {
			console.error(url.pathname, e);
			send(res, 500, { error: 'worker_error', message: String(e.message || e).slice(0, 500) });
		}
	} finally {
		release();
	}
});

server.requestTimeout = 300_000;
server.listen(PORT, () => console.log(`three-live worker on :${PORT} (isolation=${isolation.mode ?? 'none'}, cli=${BIN})`));

// The two self-hosted TRELLIS NIM demo endpoints (/api/forge-nim behind the
// /forge-nim page, and the older /api/nim-forge) make two promises this suite
// holds them to:
//
//   1. Isolation. They are demos of one NIM contract and share nothing with the
//      production Forge pipeline: nothing they import, directly or through any
//      chain of imports, writes a Forge job record or touches lane state
//      (routing, cooldowns, failover, health). A demo request can never move a
//      production lane or show up as a production job.
//   2. Secrets stay on the server. The NIM's address and its bearer live in
//      NIM_TRELLIS_URL / NIM_TRELLIS_KEY on the deployment. No response body, no
//      error message and no status answer may carry either one, whatever the
//      NIM or the network does.
//
// Only the network boundary is stubbed (global fetch, the account gate and the
// limiter); the handlers run for real.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { Readable } from 'node:stream';

const ROOT = resolve(import.meta.dirname, '../..');
const ENTRIES = ['api/forge-nim.js', 'api/nim-forge.js'];

// ── 1. Isolation ────────────────────────────────────────────────────────────

// Every relative module an entry pulls in, through static imports, re-exports
// and dynamic import('...') with a literal specifier.
function importClosure(entries) {
	const seen = new Set();
	const spec = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;
	const visit = (file) => {
		if (seen.has(file)) return;
		seen.add(file);
		const src = readFileSync(file, 'utf8');
		for (const m of src.matchAll(spec)) {
			const s = m[1] || m[2] || m[3];
			if (!s.startsWith('.')) continue;
			let target = resolve(dirname(file), s);
			if (!existsSync(target) && existsSync(`${target}.js`)) target = `${target}.js`;
			if (existsSync(target)) visit(target);
		}
	};
	for (const e of entries) visit(resolve(ROOT, e));
	return [...seen].map((f) => relative(ROOT, f));
}

// The production Forge pipeline: job records, lane routing, lane health and
// cooldowns, failover, finalize, and the GPU workers behind it.
const PRODUCTION_PIPELINE = [
	/^api\/forge\.js$/,
	/^api\/gpt-forge\.js$/,
	/^api\/forge\//,
	/^api\/_lib\/forge-/,
	/^api\/_lib\/nim-lanes\.js$/,
	/^api\/_lib\/nim-release-/,
	/^api\/_mcp3d\//,
	/^api\/cron\//,
	/^workers\//,
	/^src\/forge/,
];
// Modules that carry the forge- prefix but hold no job record and no lane state.
// forge-territory.js is the engine licence gate: an HMAC territory relay over
// the visitor's country (node:crypto and client-geo.js only). creator-account.js
// forwards that relay on every self-call, so the demos reach it; its own imports
// are still walked, so a pipeline module behind it would still fail this suite.
const PIPELINE_EXEMPT = new Set(['api/_lib/forge-territory.js']);

// SQL that writes any forge_* table (forge_creations is the job record).
const FORGE_TABLE_WRITE = /\b(?:insert\s+into|update|delete\s+from)\s+forge_\w+/i;
// Env that steers production lanes. A demo reading it would couple to them.
const LANE_ENV = /\b(?:MODEL_TRELLIS_URL|FORGE_SELFHOST_PRIMARY|SELFHOST_TRELLIS_QUALITY|FORGE_[A-Z_]*LANE[A-Z_]*)\b/;

describe('NIM demo endpoints are isolated from the production Forge pipeline', () => {
	const closure = importClosure(ENTRIES);

	it('walks a real import graph (sanity: both entries and their shared helpers are in it)', () => {
		expect(closure).toEqual(expect.arrayContaining(['api/forge-nim.js', 'api/nim-forge.js', 'api/_lib/http.js']));
	});

	it('imports no module of the production pipeline, directly or transitively', () => {
		const hits = closure.filter((f) => !PIPELINE_EXEMPT.has(f) && PRODUCTION_PIPELINE.some((re) => re.test(f)));
		expect(hits).toEqual([]);
	});

	it('imports no module that writes a forge_* table (the production job records)', () => {
		const writers = closure.filter((f) => FORGE_TABLE_WRITE.test(readFileSync(resolve(ROOT, f), 'utf8')));
		expect(writers).toEqual([]);
	});

	it('the endpoints read no env var that steers a production lane', () => {
		for (const e of ENTRIES) {
			const code = readFileSync(resolve(ROOT, e), 'utf8')
				.split('\n')
				.filter((l) => !/^\s*\/\//.test(l))
				.join('\n');
			expect(code, e).not.toMatch(new RegExp(`process\\.env\\.${LANE_ENV.source}|env\\.${LANE_ENV.source}`));
		}
	});
});

// ── 2. Secrets stay on the server ───────────────────────────────────────────

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { forgeNim: async () => ({ success: true }) },
	clientIp: () => '127.0.0.1',
}));

const NIM_HOST = 'trellis-nim-7f3a.internal-gpu.example';
const NIM_URL = `https://${NIM_HOST}:8443/`;
const NIM_KEY = 'nvapi-SECRET-bearer-9d2c41';
const SECRETS = [NIM_HOST, NIM_KEY, 'trellis-nim-7f3a', '9d2c41'];

const ORIGINAL_FETCH = globalThis.fetch;
const savedEnv = {};
const ENV_KEYS = ['NIM_TRELLIS_URL', 'NIM_TRELLIS_KEY', 'NVIDIA_API_KEY'];

function setNimEnv() {
	process.env.NIM_TRELLIS_URL = NIM_URL;
	process.env.NIM_TRELLIS_KEY = NIM_KEY;
	delete process.env.NVIDIA_API_KEY;
}

let forgeNim;
let nimForge;
beforeAll(async () => {
	for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
	// api/nim-forge.js reads its env once at load, so it is set before import.
	setNimEnv();
	forgeNim = (await import('../../api/forge-nim.js')).default;
	nimForge = (await import('../../api/nim-forge.js')).default;
});
beforeEach(setNimEnv);
afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	for (const k of ENV_KEYS) {
		if (savedEnv[k] === undefined) delete process.env[k];
		else process.env[k] = savedEnv[k];
	}
});

function makeReq({ method = 'POST', url, body = null }) {
	const raw = body == null ? '' : JSON.stringify(body);
	const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { host: 'x', 'content-type': 'application/json' };
	return stream;
}
function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(body) { this._body = body; this.writableEnded = true; },
	};
}
async function call(handler, opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, raw: String(res._body ?? ''), headers: res._h };
}

function glb(payload = 32) {
	const h = Buffer.alloc(12);
	h.writeUInt32LE(0x46546c67, 0);
	h.writeUInt32LE(2, 4);
	h.writeUInt32LE(12 + payload, 8);
	return Buffer.concat([h, Buffer.alloc(payload)]);
}
const jsonRes = (obj, status = 200) =>
	new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/AP+AAAAAElFTkSuQmCC';

// Everything the NIM or the network can do to a request, each written to drag
// the address or the bearer into whatever the handler might echo back.
const UPSTREAM = {
	success: () => async () => jsonRes({ artifacts: [{ base64: glb().toString('base64') }] }),
	'connection refused (address in the message)': () => async () => {
		throw new TypeError(`fetch failed: connect ECONNREFUSED ${NIM_URL}v1/infer`, {
			cause: Object.assign(new Error(`connect ECONNREFUSED ${NIM_HOST}:8443`), { code: 'ECONNREFUSED' }),
		});
	},
	'DNS failure (host in the message)': () => async () => {
		throw new TypeError(`getaddrinfo ENOTFOUND ${NIM_HOST}`);
	},
	'timeout': () => async () => {
		throw Object.assign(new Error(`The operation to ${NIM_URL} was aborted due to timeout`), { name: 'TimeoutError' });
	},
	'500 whose body echoes the request': () => async () =>
		new Response(`upstream ${NIM_URL}v1/infer failed; Authorization: Bearer ${NIM_KEY}`, { status: 500 }),
	'422 JSON detail naming the host': () => async () => jsonRes({ detail: `bad image for ${NIM_HOST}` }, 422),
	'401 auth refusal echoing the bearer': () => async () => jsonRes({ message: `invalid token ${NIM_KEY}` }, 401),
	'503 busy naming the host': () => async () =>
		new Response(`no free GPU on ${NIM_HOST}`, { status: 503, headers: { 'retry-after': '30' } }),
	'200 with no artifact, keys echo the host': () => async () => jsonRes({ [NIM_HOST]: 'x' }),
	'200 HTML error page': () => async () =>
		new Response(`<html>${NIM_URL} ${NIM_KEY}</html>`, { status: 200, headers: { 'content-type': 'text/html' } }),
};

function expectNoSecret(r, label) {
	const everything = r.raw + JSON.stringify(r.headers);
	for (const s of SECRETS) expect(everything, `${label} leaked ${s}`).not.toContain(s);
}

describe('no NIM demo response reveals the NIM address or its bearer', () => {
	for (const [label, make] of Object.entries(UPSTREAM)) {
		it(`/api/forge-nim POST: ${label}`, async () => {
			globalThis.fetch = vi.fn(make());
			const r = await call(forgeNim, { url: '/api/forge-nim', body: { mode: 'image', image: PNG } });
			expectNoSecret(r, label);
		});
		it(`/api/nim-forge POST: ${label}`, async () => {
			globalThis.fetch = vi.fn(make());
			const r = await call(nimForge, { url: '/api/nim-forge', body: { image: PNG } });
			expectNoSecret(r, label);
		});
	}

	const READY = {
		ready: async () => new Response('', { status: 200 }),
		'not ready': async () => new Response(`warming ${NIM_HOST}`, { status: 503 }),
		unreachable: async () => {
			throw new TypeError(`connect ECONNREFUSED ${NIM_URL}`);
		},
	};
	for (const [label, impl] of Object.entries(READY)) {
		it(`/api/forge-nim health: ${label}`, async () => {
			globalThis.fetch = vi.fn(impl);
			const r = await call(forgeNim, { method: 'GET', url: '/api/forge-nim?action=health' });
			expect(r.status).toBe(200);
			expectNoSecret(r, label);
		});
		it(`/api/nim-forge status: ${label}`, async () => {
			globalThis.fetch = vi.fn(impl);
			const r = await call(nimForge, { method: 'GET', url: '/api/nim-forge' });
			expect(r.status).toBe(200);
			expectNoSecret(r, label);
		});
	}

	it('the bearer is still sent to the configured NIM (the redaction is on the way out only)', async () => {
		const seen = [];
		globalThis.fetch = vi.fn(async (_url, init) => {
			seen.push(init?.headers?.authorization);
			return jsonRes({ artifacts: [{ base64: glb().toString('base64') }] });
		});
		await call(forgeNim, { url: '/api/forge-nim', body: { mode: 'image', image: PNG } });
		await call(nimForge, { url: '/api/nim-forge', body: { image: PNG } });
		expect(seen).toEqual([`Bearer ${NIM_KEY}`, `Bearer ${NIM_KEY}`]);
	});
});

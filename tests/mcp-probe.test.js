// The synthetic MCP connector probe (api/_lib/mcp-probe.js) against the real
// handlers, served over a real node:http server in this process
// (tests/_helpers/mcp-loopback.js): /api/mcp-grok, /api/mcp-studio, /api/mcp-studio/teams,
// /mcp/3d and /api/mcp, plus the protected-resource metadata route (api/wk.js) the OAuth
// challenge points at. The probe speaks Streamable HTTP over the loopback
// socket exactly as it does against production. The only substitution is the
// database: api/_lib/db.js runs on PGlite with the production schema, so the
// handlers' analytics writes never reach Neon.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { startMcpLoopback } from './_helpers/mcp-loopback.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

let loopback;
let origin;
let probe;
const API_KEY = 'sk_test_mcpprobe0000000000000000000000000000';

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	// /api/mcp admits no anonymous notification, so that case runs as a real
	// account holding a real API key, authenticated by api/_lib/auth.js.
	const { sha256 } = await import('../api/_lib/crypto.js');
	const [{ id: userId }] = await holder.db.sql`insert into users (email) values ('probe@mcp-probe.test') returning id`;
	await holder.db.sql`insert into api_keys (user_id, name, prefix, token_hash, scope) values (${userId}, 'probe', ${API_KEY.slice(0, 12)}, ${await sha256(API_KEY)}, 'avatars:read')`;

	loopback = await startMcpLoopback();
	origin = loopback.origin;
	probe = await import('../api/_lib/mcp-probe.js');
}, 300_000);

afterAll(async () => {
	await loopback?.close();
});

const manifest = JSON.parse(readFileSync(new URL('../public/.well-known/mcp.json', import.meta.url), 'utf8'));

describe('grokFacingTargets', () => {
	it('derives the Grok-facing servers from the manifest, sign-in URL included', () => {
		const targets = probe.grokFacingTargets(manifest);
		const paths = targets.map((t) => t.path).sort();
		expect(paths).toEqual(['/api/mcp-grok', '/api/mcp-studio', '/api/mcp-studio/teams', '/mcp/3d']);
		for (const t of targets) expect(t.signIn).toBe(`https://three.ws${t.path}${t.path === '/mcp/3d' ? '' : '?auth=oauth'}`);
	});

	it('leaves out servers a keyless connector cannot open', () => {
		const paths = probe.grokFacingTargets(manifest).map((t) => t.path);
		for (const p of ['/api/mcp', '/api/mcp-agent', '/api/mcp-bazaar', '/api/ibm-mcp']) expect(paths).not.toContain(p);
	});

	it('moves every URL onto another origin', () => {
		const targets = probe.grokFacingTargets(manifest, { base: 'http://localhost:3280' });
		for (const t of targets) {
			expect(t.server).toBe(`http://localhost:3280${t.path}`);
			expect(t.signIn).toBe(`http://localhost:3280${t.path}${t.path === '/mcp/3d' ? '' : '?auth=oauth'}`);
		}
	});

	it('follows a server added to the manifest in the same shape', () => {
		const next = { ...manifest, servers: [...manifest.servers, { name: 'New', endpoint: 'https://three.ws/api/mcp-new', signIn: 'https://three.ws/api/mcp-new?auth=oauth' }] };
		expect(probe.grokFacingTargets(next).map((t) => t.path)).toContain('/api/mcp-new');
	});
});

describe('chooseProbeCall', () => {
	it('prefers the per-server read, then the first safe read listed', () => {
		const tools = [{ name: 'forge_free' }, { name: 'search_catalog' }, { name: 'search_docs' }];
		expect(probe.chooseProbeCall('/api/mcp-grok', tools).name).toBe('search_docs');
		expect(probe.chooseProbeCall('/api/mcp-studio', tools).name).toBe('search_catalog');
		expect(probe.chooseProbeCall('/api/other', [{ name: 'getting_started' }]).name).toBe('getting_started');
	});

	it('calls a read on the account-only teams server and expects its sign-in answer', () => {
		const call = probe.chooseProbeCall('/api/mcp-studio/teams', [{ name: 'create_model' }, { name: 'list_my_models' }]);
		expect(call.name).toBe('list_my_models');
		expect(call.expect).toBe('sign_in');
	});

	it('never picks a tool that writes or generates', () => {
		expect(probe.chooseProbeCall('/api/mcp-grok', [{ name: 'forge_free' }, { name: 'rig_mesh' }])).toBeNull();
	});
});

describe('probeServer against the real handlers', () => {
	const target = (path) => ({ server: `${origin}${path}`, path, signIn: `${origin}${path}?auth=oauth` });

	for (const [path, tool] of [
		['/api/mcp-grok', 'search_docs'],
		['/api/mcp-studio', 'search_catalog'],
		['/api/mcp-studio/teams', 'list_my_models'],
	]) {
		it(`${path}: every connector step passes with timings and no conformance warning`, async () => {
			const r = await probe.probeServer(target(path), { stepTimeoutMs: 60_000 });
			expect(r.error).toBeNull();
			expect(r.ok).toBe(true);
			expect(r.failedStep).toBeNull();
			expect(Object.keys(r.latencyMs)).toEqual(probe.STEPS);
			for (const ms of Object.values(r.latencyMs)) expect(Number.isInteger(ms) && ms >= 0).toBe(true);
			expect(r.detail.protocolVersion).toBe('2025-06-18');
			expect(r.detail.sessionIssued).toBe(true);
			expect(r.detail.toolCount).toBeGreaterThan(0);
			expect(r.detail.tool).toBe(tool);
			expect(r.detail.warnings).toEqual([]);
			expect(probe.handshakeMs(r.latencyMs)).toBe(r.latencyMs.initialize + r.latencyMs['notifications/initialized'] + r.latencyMs['tools/list']);
		}, 120_000);
	}

	it('/mcp/3d: the 401 sign-in challenge is the healthy answer to a client with no account', async () => {
		const [suite] = probe.grokFacingTargets(manifest, { base: origin }).filter((t) => t.path === '/mcp/3d');
		const r = await probe.probeServer(suite, { stepTimeoutMs: 60_000 });
		expect(r.error).toBeNull();
		expect(r.ok).toBe(true);
		expect(Object.keys(r.latencyMs)).toEqual(['oauth_challenge', 'oauth_metadata']);
		expect(probe.handshakeMs(r.latencyMs)).toBeNull();
	}, 60_000);

	it('a sign-in-only server that is down, or that answers without a token, is a failure', async () => {
		const only = (path) => ({ server: `${origin}${path}`, path, signIn: `${origin}${path}` });
		expect(await probe.probeServer(only('/api/nowhere'), { stepTimeoutMs: 60_000 })).toMatchObject({ ok: false, failedStep: 'oauth_challenge' });
		const open = await probe.probeServer(only('/api/mcp-grok'), { stepTimeoutMs: 60_000 });
		expect(open).toMatchObject({ ok: false, failedStep: 'oauth_challenge' });
		expect(open.error).toContain('expected 401');
	}, 60_000);

	it('names initialize when the URL is not an MCP server', async () => {
		const r = await probe.probeServer({ server: `${origin}/api/nowhere`, signIn: null });
		expect(r.ok).toBe(false);
		expect(r.failedStep).toBe('initialize');
		expect(r.error).toMatch(/HTTP 404/);
		expect(Object.keys(r.latencyMs)).toEqual(['initialize']);
	});

	it('names oauth_challenge when the sign-in URL does not challenge', async () => {
		const r = await probe.probeServer({ server: `${origin}/api/mcp-grok`, path: '/api/mcp-grok', signIn: `${origin}/api/mcp-grok` }, { stepTimeoutMs: 60_000 });
		expect(r.ok).toBe(false);
		expect(r.failedStep).toBe('oauth_challenge');
		expect(r.error).toMatch(/answered HTTP 200, expected 401/);
	}, 120_000);

	// Every tool on the teams server needs an account, so a keyless connector's
	// tools/call must come back as the sign-in answer for this server. Any other
	// answer (a result, or a sign-in pointing somewhere else) fails the step.
	it('names tools/call when the teams server answers a keyless call with anything but its sign-in', async () => {
		const rewrite = (edit) => async (url, init) => {
			const res = await fetch(url, init);
			if (JSON.parse(init?.body || '{}').method !== 'tools/call') return res;
			const msg = probe.parseRpcBody(await res.text(), res.headers.get('content-type'));
			edit(msg.result);
			return new Response(JSON.stringify(msg), { status: 200, headers: { 'content-type': 'application/json' } });
		};
		const teams = target('/api/mcp-studio/teams');
		const answered = await probe.probeServer(teams, {
			stepTimeoutMs: 60_000,
			fetchImpl: rewrite((result) => {
				result.isError = false;
				result.structuredContent = { models: [] };
			}),
		});
		expect(answered.ok).toBe(false);
		expect(answered.failedStep).toBe('tools/call');
		expect(answered.error).toMatch(/list_my_models answered without the sign-in result/);

		const elsewhere = await probe.probeServer(teams, {
			stepTimeoutMs: 60_000,
			fetchImpl: rewrite((result) => {
				result.structuredContent.sign_in_url = 'https://example.invalid/sign-in';
			}),
		});
		expect(elsewhere.ok).toBe(false);
		expect(elsewhere.failedStep).toBe('tools/call');
		expect(elsewhere.error).toMatch(/sign-in URL .* is not this server's/);
	}, 120_000);

	// xAI refuses every tool on a server when one tool's root schema is a union
	// (HTTP 400 invalid_client_tool_schema). Production served such a tool from
	// 2026-11-21 while this probe stayed green, so tools/list now fails on it.
	it('names tools/list when a tool schema has a root that xAI rejects', async () => {
		const withUnionTool = async (url, init) => {
			const res = await fetch(url, init);
			if (JSON.parse(init?.body || '{}').method !== 'tools/list') return res;
			const msg = probe.parseRpcBody(await res.text(), res.headers.get('content-type'));
			msg.result.tools.push({ name: 'union_root', inputSchema: { type: 'object', properties: { a: { type: 'string' } }, anyOf: [{ required: ['a'] }] } });
			return new Response(JSON.stringify(msg), { status: 200, headers: { 'content-type': 'application/json' } });
		};
		const r = await probe.probeServer({ server: `${origin}/api/mcp-grok`, path: '/api/mcp-grok', signIn: null }, { fetchImpl: withUnionTool, stepTimeoutMs: 60_000 });
		expect(r.ok).toBe(false);
		expect(r.failedStep).toBe('tools/list');
		expect(r.error).toMatch(/union_root/);
	}, 120_000);

	it('bounds a step that never answers', async () => {
		const r = await probe.probeServer({ server: `${origin}/api/hang`, signIn: null }, { stepTimeoutMs: 300 });
		expect(r.failedStep).toBe('initialize');
		expect(r.error).toBe('timed out after 300ms');
		expect(r.latencyMs.initialize).toBeGreaterThanOrEqual(250);
	});
});

// MCP 2025-06-18, Streamable HTTP: "If the input is a JSON-RPC response or
// notification: if the server accepts the input, the server MUST return HTTP
// status code 202 Accepted with no body." Production answered 200 with the body
// `null` until this was fixed.
describe('notifications get 202 with no body', () => {
	async function notify(path, headers = {}) {
		const res = await fetch(`${origin}${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
			body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
		});
		return { status: res.status, body: await res.text() };
	}

	for (const path of ['/api/mcp-grok', '/api/mcp-studio']) {
		it(path, async () => {
			expect(await notify(path)).toEqual({ status: 202, body: '' });
		}, 60_000);
	}

	it('/api/mcp (signed in)', async () => {
		expect(await notify('/api/mcp', { authorization: `Bearer ${API_KEY}` })).toEqual({ status: 202, body: '' });
	}, 60_000);

	it('a batch of notifications only is one 202', async () => {
		const res = await fetch(`${origin}/api/mcp-grok`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify([{ jsonrpc: '2.0', method: 'notifications/initialized' }]),
		});
		expect(res.status).toBe(202);
		expect(await res.text()).toBe('');
	}, 60_000);

	it('a request still gets its 200 JSON-RPC result', async () => {
		const res = await fetch(`${origin}/api/mcp-grok`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }),
		});
		expect(res.status).toBe(200);
		expect((await res.json()).id).toBe(7);
	}, 60_000);
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Accounts old enough to count as established.
vi.mock('../api/_lib/db.js', async (original) => ({
	...(await original()),
	sql: async () => [{ created_at: '2025-01-01T00:00:00Z' }],
}));

import {
	createGuardedFetch,
	createLedger,
	hasPaidAddOn,
	identifyCaller,
	isSpendRefusal,
	networkOf,
	noteReplicateVersion,
	spendLimitedError,
	spendLimits,
	spendReport,
} from '../api/_lib/spend-guard.js';
import { runWithRequestContext } from '../api/_lib/request-context.js';
import { rpcCallerTag } from '../server/rpc-caller-tag.mjs';
import { TERRITORY_RELAY_HEADER, signTerritoryRelay } from '../api/_lib/forge-territory.js';

const TRELLIS = 'https://api.replicate.com/v1/models/firtoz/trellis/predictions';
const CHAT = 'https://openrouter.ai/api/v1/chat/completions';
const ENV = { REPLICATE_API_TOKEN: 'r8_ours', OPENROUTER_API_KEY: 'or_ours', OPENROUTER_FALLBACK_KEYS: 'or_second, or_third' };
const NOON = Date.UTC(2026, 11, 28, 12, 0, 0);

const user = (id) => ({ kind: 'user', id: `user:${id}` });
const guest = (id) => ({ kind: 'guest', id: `net:${id}` });

function setup({ env = {}, redis = () => null, respond } = {}) {
	const state = { at: NOON, caller: user('a') };
	const baseFetch = vi.fn(respond || (async () => new Response('{"id":"p1"}', { status: 201 })));
	const alert = vi.fn();
	const ledger = createLedger({ redis, now: () => state.at });
	const fetch = createGuardedFetch({
		baseFetch,
		ledger,
		identify: async () => state.caller,
		env: { ...ENV, ...env },
		now: () => state.at,
		alert,
	});
	let nth = 0;
	const model = (key = 'r8_ours', image = `${nth++}.png`) =>
		fetch(TRELLIS, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ input: { images: [image] } }) });
	const chat = (body, key = 'or_ours') =>
		fetch(CHAT, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
	const report = () => spendReport({ ledger, env: { ...ENV, ...env }, now: () => state.at });
	return { state, baseFetch, alert, fetch, model, chat, report };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

describe('Replicate budget', () => {
	it('stops one signed-in person at $0.40 a day without calling Replicate', async () => {
		const t = setup({ env: { SPEND_HOURLY_SHARE: '1' } });
		for (let i = 0; i < 10; i++) expect((await t.model()).status).toBe(201);
		const refused = await t.model();
		expect(refused.status).toBe(429);
		expect(isSpendRefusal(refused)).toBe(true);
		expect(refused.headers.get('x-spend-refused')).toBe('person');
		expect(t.baseFetch).toHaveBeenCalledTimes(10);
		t.state.caller = user('b');
		expect((await t.model()).status).toBe(201);
	});

	it('never words a refusal like an empty account, which would park the engine for everyone', async () => {
		const t = setup({ env: { SPEND_REPLICATE_DAILY_USD: '0' } });
		expect(await (await t.model()).text()).not.toMatch(/credit|billing|purchase|payment/i);
	});

	it('says which limit refused and when it really resets', async () => {
		const t = setup({ env: { SPEND_HOURLY_SHARE: '1' } });
		for (let i = 0; i < 10; i++) await t.model();
		const err = spendLimitedError(await t.model(), 'replicate', NOON);
		expect(err).toMatchObject({ code: 'spend_limited', bucket: 'person', provider: 'replicate', status: 429, retryAfter: 12 * 3600 });
		expect(err.resetAt).toBe('2026-12-29T00:00:00.000Z');
		expect(err.message).not.toMatch(/replicate|dollar|credit|billing|payment|spend|\$/i);
	});

	it('gives a signed-out visitor three models a day', async () => {
		const t = setup();
		t.state.caller = guest('1.2.3.4');
		for (let i = 0; i < 3; i++) expect((await t.model()).status).toBe(201);
		expect((await t.model()).status).toBe(429);
	});

	it('holds a crowd of signed-out visitors to their share, leaving the rest for people signed in', async () => {
		const t = setup({ env: { SPEND_HOURLY_SHARE: '1' } });
		let served = 0;
		for (let i = 0; i < 100; i++) {
			t.state.caller = guest(`10.0.0.${i}`);
			if ((await t.model()).ok) served++;
		}
		expect(served).toBe(20); // 40% of $2 at $0.04 each
		t.state.caller = user('real');
		expect((await t.model()).status).toBe(201);
	});

	it('caps the hour, then the day, however many accounts take part', async () => {
		const t = setup();
		let served = 0;
		const burst = async () => {
			for (let i = 0; i < 60; i++) {
				t.state.caller = user(`${t.state.at}-${i}`);
				if ((await t.model()).ok) served++;
			}
		};
		await burst();
		expect(served).toBe(17); // $0.68 an hour
		for (let h = 1; h < 12; h++) {
			t.state.at = NOON + h * 3_600_000;
			await burst();
		}
		expect(served).toBe(50); // $2 a day
		expect(t.baseFetch).toHaveBeenCalledTimes(50);
		t.state.at = NOON + 12 * 3_600_000;
		expect((await t.model()).status).toBe(201);
	});

	it('does not let simultaneous requests overrun the limit', async () => {
		const t = setup();
		const all = await Promise.all(Array.from({ length: 50 }, () => t.model()));
		expect(all.filter((r) => r.ok)).toHaveLength(10);
	});

	it('refuses our own background jobs by default', async () => {
		const t = setup();
		t.state.caller = { kind: 'background', id: '/api/cron/forge-seed-cron' };
		expect((await t.model()).headers.get('x-spend-refused')).toBe('background');
		expect(t.baseFetch).not.toHaveBeenCalled();
	});

	it("leaves a person's own key, status polls and the empty health probe alone", async () => {
		const t = setup({ env: { SPEND_REPLICATE_DAILY_USD: '0' } });
		expect((await t.model('r8_theirs')).status).toBe(201);
		await t.fetch('https://api.replicate.com/v1/predictions/p1', { headers: { authorization: 'Bearer r8_ours' } });
		await t.fetch(TRELLIS, { method: 'POST', headers: { authorization: 'Bearer r8_ours' }, body: '{"input":{}}' });
		expect(t.baseFetch).toHaveBeenCalledTimes(3);
	});

	it('hands the money back when Replicate rejects the job or cannot be reached, and keeps it on a timeout', async () => {
		let mode = 'reject';
		const t = setup({
			respond: async () => {
				if (mode === 'reject') return new Response('{}', { status: 422 });
				throw Object.assign(new Error(mode), { name: mode === 'timeout' ? 'TimeoutError' : 'TypeError' });
			},
		});
		await t.model();
		mode = 'offline';
		await t.model().catch(() => {});
		expect((await t.report()).providers.replicate.today.used_usd).toBe(0);
		mode = 'timeout';
		await t.model().catch(() => {});
		expect((await t.report()).providers.replicate.today.used_usd).toBe(0.04);
	});

	it('stops many accounts on one connection at $0.80 a day, and leaves other connections alone', async () => {
		const t = setup({ env: { SPEND_HOURLY_SHARE: '1' } });
		const on = (network, id) => ({ ...user(id), network });
		let served = 0;
		for (let i = 0; i < 60; i++) {
			t.state.caller = on('9.9.9.9', `farm-${i % 12}`);
			if ((await t.model()).ok) served++;
		}
		expect(served).toBe(20);
		expect((await t.model()).headers.get('x-spend-refused')).toBe('network');
		t.state.caller = on('8.8.8.8', 'real');
		expect((await t.model()).status).toBe(201);
	});

	it('pays for the same request three times an hour, then again the next hour', async () => {
		const t = setup();
		const same = () => t.model('r8_ours', 'same.png');
		for (let i = 0; i < 3; i++) expect((await same()).status).toBe(201);
		expect((await same()).headers.get('x-spend-refused')).toBe('same-request');
		expect((await t.model('r8_ours', 'other.png')).status).toBe(201);
		t.state.caller = user('b');
		expect((await same()).status).toBe(201);
		t.state.caller = user('a');
		t.state.at += 3_600_000;
		expect((await same()).status).toBe(201);
	});

	it('does not count a request Replicate turned down as a repeat', async () => {
		let ok = false;
		const t = setup({ respond: async () => new Response('{}', { status: ok ? 201 : 422 }) });
		for (let i = 0; i < 5; i++) expect((await t.model('r8_ours', 'x.png')).status).toBe(422);
		ok = true;
		expect((await t.model('r8_ours', 'x.png')).status).toBe(201);
	});

	it('prices a bare version hash by the model it came from', async () => {
		const t = setup();
		const send = (version) =>
			t.fetch('https://api.replicate.com/v1/predictions', {
				method: 'POST',
				headers: { authorization: 'Bearer r8_ours' },
				body: JSON.stringify({ version, input: { a: 1 } }),
			});
		noteReplicateVersion('abc123', 'firtoz/trellis');
		await send('abc123');
		expect((await t.report()).providers.replicate.today.used_usd).toBeCloseTo(0.04);
		await send('fff999');
		expect((await t.report()).providers.replicate.today.used_usd).toBeCloseTo(0.14);
	});

	it('alerts once at 80% and once when the day is used up', async () => {
		const t = setup({ env: { SPEND_HOURLY_SHARE: '1', SPEND_USER_DAILY_USD: '10' } });
		for (let i = 0; i < 55; i++) await t.model();
		await settle();
		expect(t.alert.mock.calls.map((c) => c[0])).toEqual([
			"replicate has used 80% of today's budget",
			'replicate daily budget is used up',
		]);
	});
});

describe('OpenRouter budget', () => {
	const PAID = { model: 'anthropic/claude-haiku-4.5', max_tokens: 1000, messages: [{ role: 'user', content: 'hi' }] };
	const replyWithCost = (cost) => async () =>
		new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { cost } }), { status: 200 });

	it('lets plain :free calls through uncounted, unchanged', async () => {
		const t = setup({ env: { SPEND_OPENROUTER_DAILY_USD: '0' } });
		const body = { model: 'nvidia/nemotron-3.5-lightning:free', messages: [], tools: [{ type: 'function', function: { name: 'f' } }] };
		expect((await t.chat(body)).ok).toBe(true);
		expect(JSON.parse(t.baseFetch.mock.calls[0][1].body)).toEqual(body);
	});

	it.each([
		['a hosted tool', { tools: [{ type: 'openrouter:web_search' }] }],
		['a plugin', { plugins: [{ id: 'web' }] }],
		['a paid fallback model', { models: ['openai/o3-pro'] }],
		['a file to parse', { messages: [{ role: 'user', content: [{ type: 'file', file: {} }] }] }],
	])('counts a :free model with %s as paid', async (_name, extra) => {
		const t = setup({ env: { SPEND_OPENROUTER_DAILY_USD: '0' } });
		expect(hasPaidAddOn(extra)).toBe(true);
		const res = await t.chat({ model: 'google/gemma:free', messages: [], ...extra });
		expect(res.status).toBe(503);
		expect(t.baseFetch).not.toHaveBeenCalled();
	});

	it('covers every fallback key, not only the first', async () => {
		const t = setup({ env: { SPEND_OPENROUTER_DAILY_USD: '0' } });
		for (const key of ['or_ours', 'or_second', 'or_third']) expect((await t.chat(PAID, key)).status).toBe(503);
		expect((await t.chat(PAID, 'or_their_own')).status).toBe(201);
	});

	it('replaces the worst case with what OpenRouter says it charged', async () => {
		const t = setup({ respond: replyWithCost(0.0007) });
		const res = await t.chat(PAID);
		expect((await res.json()).choices[0].message.content).toBe('ok');
		await settle();
		expect((await t.report()).providers.openrouter.today.used_usd).toBeCloseTo(0.0007, 6);
		expect(JSON.parse(t.baseFetch.mock.calls[0][1].body).usage).toEqual({ include: true });
	});

	it('reads the charge from a stream without changing it', async () => {
		const sse = 'data: {"choices":[{"delta":{"content":"hey"}}]}\n\ndata: {"usage":{"cost":0.002}}\n\ndata: [DONE]\n\n';
		const t = setup({ respond: async () => new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }) });
		expect(await (await t.chat({ ...PAID, stream: true })).text()).toBe(sse);
		await settle();
		expect((await t.report()).providers.openrouter.today.used_usd).toBeCloseTo(0.002, 6);
	});

	it('limits a repeated question even when each answer costs almost nothing', async () => {
		const t = setup({ respond: replyWithCost(0.00001) });
		for (let i = 0; i < 3; i++) {
			expect((await t.chat(PAID)).status).toBe(200);
			await settle();
		}
		expect((await t.chat(PAID)).headers.get('x-spend-refused')).toBe('same-request');
	});

	it('bounds a reply that named no length, and refuses one call that could cost too much', async () => {
		const t = setup({ respond: replyWithCost(0) });
		const { max_tokens: _drop, ...open } = PAID;
		await t.chat(open);
		expect(JSON.parse(t.baseFetch.mock.calls[0][1].body).max_tokens).toBe(8192);
		expect((await t.chat({ ...PAID, model: 'vendor/some-new-model', max_tokens: 100_000 })).status).toBe(503);
	});
});

describe('the ledger', () => {
	it('keeps counting in memory when Redis fails, starting from what it already saw', async () => {
		const store = new Map();
		let down = false;
		const client = {
			async eval(script, keys, args) {
				if (down) throw new Error('unreachable');
				const cost = Number(args[0]);
				if (!script.includes('tonumber(ARGV[1])')) return 0;
				const full = keys.findIndex((k, i) => (store.get(k) || 0) + cost > Number(args[i + 1])) + 1;
				if (!full) for (const k of keys) store.set(k, (store.get(k) || 0) + cost);
				return full;
			},
			async get(k) {
				if (down) throw new Error('unreachable');
				return store.get(k) ?? null;
			},
		};
		const t = setup({ redis: () => client });
		for (let i = 0; i < 6; i++) await t.model();
		down = true;
		let served = 0;
		for (let i = 0; i < 10; i++) if ((await t.model()).ok) served++;
		expect(served).toBe(4);
	});
});

describe('who is asking', () => {
	it('treats work outside a request, crons and the health check as our own', async () => {
		expect((await identifyCaller()).kind).toBe('background');
		for (const rpcCaller of ['/api/cron/forge-seed-cron', '/api/llm/health']) {
			const who = await runWithRequestContext({ req: { headers: {} }, rpcCaller }, () => identifyCaller());
			expect(who).toEqual({ kind: 'background', id: rpcCaller });
		}
	});

	it('counts a signed-out visitor by network', async () => {
		const req = { headers: { 'x-forwarded-for': '203.0.113.9' }, socket: {} };
		const who = await runWithRequestContext({ req, rpcCaller: '/api/forge' }, () => identifyCaller());
		expect(who).toEqual({ kind: 'guest', id: 'net:203.0.113.9', network: '203.0.113.9' });
	});

	describe('many people behind one address', () => {
		const ADDRESS = '203.0.113.50';
		const as = (id, { route = '/api/forge', headers = {}, platform = false } = {}) => {
			const req = { headers: { 'x-forwarded-for': ADDRESS, ...headers }, socket: {}, __twxCreator: { user: { id }, platform } };
			return runWithRequestContext({ req, rpcCaller: route }, () => identifyCaller());
		};
		beforeEach(() => vi.stubEnv('JWT_SECRET', 'a-test-secret-of-some-length'));
		afterEach(() => vi.unstubAllEnvs());

		it('gives two accounts coming through a self-call their own full share', async () => {
			// Country unknown on purpose: the relay is still ours.
			const headers = { [TERRITORY_RELAY_HEADER]: signTerritoryRelay(null) };
			const t = setup({ env: { SPEND_HOURLY_SHARE: '1', SPEND_NETWORK_DAILY_USD: '0.4' } });
			for (const id of ['a', 'b']) {
				t.state.caller = await as(id, { headers });
				expect(t.state.caller).toEqual({ kind: 'user', id: `user:${id}` });
				for (let i = 0; i < 10; i++) expect((await t.model()).status).toBe(201);
				expect((await t.model()).headers.get('x-spend-refused')).toBe('person');
			}
		});

		it.each(['/api/mcp', '/api/mcp/3d', '/api/mcp-grok', '/api/mcp-chatgpt', '/api/v1/agent-mcp', '/api/ibm-mcp'])(
			'does not count the address of an assistant on %s',
			async (route) => expect((await as('a', { route })).network).toBeUndefined(),
		);

		it('does not count the address of a trusted platform job', async () => {
			expect((await as('a', { platform: true })).network).toBeUndefined();
		});

		it('still counts a browser, and anyone who makes the relay header up', async () => {
			expect((await as('a')).network).toBe(ADDRESS);
			const expired = signTerritoryRelay('US', { now: Date.now() - 86_400_000 });
			const signed = signTerritoryRelay('US');
			for (const value of ['unsigned', 'v1.US.9999999999.nope', `${signed.slice(0, -2)}xx`, expired]) {
				expect((await as('a', { headers: { [TERRITORY_RELAY_HEADER]: value } })).network).toBe(ADDRESS);
			}
		});
	});

	describe('people using an assistant on /mcp/3d', () => {
		const ROUTE = rpcCallerTag('/srv/api', '/srv/api/mcp/3d.js', '/api/mcp/3d');
		const ORIGIN = 'https://three.ws';
		const SECRET = 'a-test-secret-of-some-length-32-chars';
		beforeEach(() => {
			vi.stubEnv('JWT_SECRET', SECRET);
			vi.stubEnv('APP_ORIGIN', ORIGIN);
			vi.stubEnv('CRON_SECRET', 'platform-secret');
		});
		afterEach(() => vi.unstubAllEnvs());
		const ask = (headers, route = ROUTE) => {
			const req = { headers: { 'x-forwarded-for': '203.0.113.50', ...headers }, socket: {} };
			return runWithRequestContext({ req, rpcCaller: route }, () => identifyCaller());
		};
		const token = async (id, resource) => {
			const { mintAccessToken } = await import('../api/_lib/auth.js');
			return mintAccessToken({ userId: id, scope: 'avatars:write', resource });
		};

		it('the route tag of /mcp/3d reads as an assistant route', async () => {
			expect(ROUTE).toBe('/api/mcp/3d');
			expect((await ask({ 'x-forge-seed': 'platform-secret', 'x-forge-on-behalf-user': 'a' })).network).toBeUndefined();
		});

		it('text_to_3d and image_to_3d, which pay inside the MCP request, are charged to the person', async () => {
			const resource = `${ORIGIN}/mcp/3d`;
			for (const id of ['grok-user-1', 'grok-user-2']) {
				const who = await ask({ authorization: `Bearer ${await token(id, resource)}` });
				expect(who).toEqual({ kind: 'user', id: `user:${id}` });
			}
		});

		it('a token for that server is not accepted anywhere else', async () => {
			const resource = `${ORIGIN}/mcp/3d`;
			expect((await ask({ authorization: `Bearer ${await token('x', resource)}` }, '/api/forge')).kind).toBe('guest');
		});

		it('forge_free reaches the generator as a self-call and is charged to the person too', async () => {
			const { creatorForgeAuth } = await import('../api/_mcp/creator-gate.js');
			const inner = creatorForgeAuth({ userId: 'grok-user-1' }, { url: '/api/mcp/3d', headers: {} });
			expect(inner['x-forge-on-behalf-user']).toBe('grok-user-1');
			expect(await ask(inner, '/api/gpt-forge')).toEqual({ kind: 'user', id: 'user:grok-user-1' });
		});
	});

	it('counts a whole IPv6 /64 as one visitor', () => {
		expect(networkOf('2001:db8:1:2:aaaa::1')).toBe(networkOf('2001:0db8:0001:0002:ffff:1:2:3'));
		expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(networkOf('::ffff:1.2.3.4')).toBe('1.2.3.4');
	});
});

describe('settings', () => {
	it('keeps the default for a malformed value and accepts zero', () => {
		expect(spendLimits('replicate', { SPEND_REPLICATE_DAILY_USD: 'lots' }).day).toBe(2_000_000);
		expect(spendLimits('replicate', { SPEND_REPLICATE_DAILY_USD: '-5' }).day).toBe(2_000_000);
		expect(spendLimits('openrouter', { SPEND_OPENROUTER_DAILY_USD: '0' }).day).toBe(0);
	});
});

describe('the server', () => {
	let original;
	beforeEach(() => {
		original = globalThis.fetch;
	});
	afterEach(() => {
		globalThis.fetch = original;
	});

	it('installs the guard before anything else and only once', async () => {
		const { readFileSync } = await import('node:fs');
		const firstImport = readFileSync('server/index.mjs', 'utf8').match(/^import .*$/m)[0];
		expect(firstImport).toContain('/api/_lib/spend-guard-install.js');
		const { installSpendGuard } = await import('../api/_lib/spend-guard.js');
		installSpendGuard();
		const once = globalThis.fetch;
		expect(once).not.toBe(original);
		installSpendGuard();
		expect(globalThis.fetch).toBe(once);
	});

	// Workers are their own processes with the same keys. The sniper once called
	// any OpenRouter model a strategy named, with no limit and nobody charged.
	it('is also the first import of every worker that can reach a paid provider', async () => {
		const { existsSync, readFileSync, readdirSync, statSync } = await import('node:fs');
		const { dirname, resolve } = await import('node:path');
		const reaches = (entry) => {
			const seen = new Set([entry]);
			for (const file of seen) {
				const text = readFileSync(file, 'utf8');
				if (/openrouter\.ai\/api|api\.replicate\.com/.test(text) && !file.endsWith('/spend-guard.js')) return true;
				for (const [, spec] of text.matchAll(/(?:from\s*|import\s*\(?\s*)['"](\.[^'"]+)['"]/g)) {
					const next = resolve(dirname(file), spec);
					if (existsSync(next) && statSync(next).isFile()) seen.add(next);
				}
			}
			return false;
		};
		// It talks to a model through Claude Code in a child process, on a key of its own.
		const OWN_KEY = new Set(['okx-chat-bot']);
		const guarded = [];
		for (const name of readdirSync('workers')) {
			const entry = ['index.js', 'src/index.js'].map((f) => resolve('workers', name, f)).find((f) => existsSync(f));
			if (!entry || OWN_KEY.has(name) || !reaches(entry)) continue;
			expect(readFileSync(entry, 'utf8').match(/^import .*$/m)[0], name).toContain('/api/_lib/spend-guard-install.js');
			guarded.push(name);
		}
		expect(guarded).toContain('agent-sniper');
	});
});

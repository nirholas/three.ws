// No coins, tokens, prices, trading or wallets on the Grok connector.
//
// The rule for xAI-facing material is no $THREE, coins, prices, trading or
// wallets. /api/mcp-grok used to end its anonymous instructions with a pitch
// for "Solana market intelligence" and listed market, trader, wallet-holdings
// and domain-price tools to a signed-in caller (removed 2026-12-20). This test
// drives the real handler, anonymous and signed in with every scope, and fails
// if any of it comes back in the instructions, the tool list, the prompts or a
// sign-in result. The other surfaces keep their tools.

import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

// A connector key as POST /api/keys {preset:"connector"} stores it.
const CONNECTOR_KEY = 'sk_live_fixture_grok_connector_0123456789abcdef';
const CONNECTOR_KEY_HASH = createHash('sha256').update(CONNECTOR_KEY).digest('hex');
const CONNECTOR_ROW = {
	id: '6f1d2c3b-0000-4000-8000-00000000c0de',
	user_id: '9a8b7c6d-0000-4000-8000-0000000000aa',
	scope: 'avatars:read avatars:write agents:read agents:write memory:read memory:write connector',
	expires_at: null,
	revoked_at: null,
};

const queries = [];
vi.mock('../api/_lib/db.js', () => {
	// Tagged-template queries, plus the plain sql(text, params) form the avatar
	// listing uses.
	const sql = (strings, ...values) => {
		if (!Array.isArray(strings)) {
			queries.push(String(strings));
			return Promise.resolve([]);
		}
		const text = strings.join('?');
		queries.push(text);
		if (/from api_keys where token_hash/.test(text)) return Promise.resolve(values.includes(CONNECTOR_KEY_HASH) ? [CONNECTOR_ROW] : []);
		return Promise.resolve([]);
	};
	return {
		sql,
		isDbUnavailableError: () => false,
		isDbCapacityError: () => false,
		isStoragePressured: () => false,
	};
});

vi.mock('../api/_lib/usage.js', () => ({
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));

vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const real = await importOriginal();
	const pass = async () => ({ success: true, limit: 1, remaining: 1, reset: Date.now() + 1000 });
	return {
		...real,
		limits: {
			...real.limits,
			studioIp: pass,
			studioGenBurst: pass,
			studioGenHourly: pass,
			studioGenPoolHourly: pass,
			studioGenerateGlobal: pass,
			mcpUser: pass,
			agentDelegate: pass,
		},
	};
});

const { default: grokHandler } = await import('../api/mcp-grok.js');
const { mintAccessToken } = await import('../api/_lib/auth.js');

const ORIGIN = 'https://three.ws';
const USER = '9a8b7c6d-0000-4000-8000-0000000000bb';
// Every scope an OAuth client can be granted, spend included: the surface must
// still refuse to list or run a value-moving tool.
const EVERY_SCOPE = 'avatars:read avatars:write avatars:delete agents:read agents:write memory:read memory:write wallet:read wallet:write services:write profile';
const CONNECTOR_SCOPE = 'avatars:read avatars:write agents:read agents:write memory:read memory:write';

function rpc(method, params = {}, id = 1) {
	return { jsonrpc: '2.0', id, method, params };
}

// A minimal node-style req/res pair for driving the real HTTP handler.
function httpPair(body, { headers = {}, url = '/api/mcp-grok' } = {}) {
	const payload = Buffer.from(JSON.stringify(body));
	const req = {
		method: 'POST',
		url,
		headers: {
			host: 'three.ws',
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'x-forwarded-for': '203.0.113.29',
			...headers,
		},
		socket: { remoteAddress: '203.0.113.29' },
		async *[Symbol.asyncIterator]() {
			yield payload;
		},
		on(event, cb) {
			if (event === 'data') cb(payload);
			if (event === 'end') cb();
			return this;
		},
	};
	const out = { headers: {}, body: '', status: 200 };
	const res = {
		statusCode: 200,
		headersSent: false,
		setHeader(k, v) {
			out.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return out.headers[k.toLowerCase()];
		},
		removeHeader(k) {
			delete out.headers[k.toLowerCase()];
		},
		end(chunk) {
			if (chunk) out.body += chunk;
			out.status = this.statusCode;
			this.headersSent = true;
		},
		write(chunk) {
			out.body += chunk;
		},
	};
	return { req, res, out };
}

async function post(handler, body, opts) {
	const { req, res, out } = httpPair(body, opts);
	await handler(req, res);
	return { status: out.status, headers: out.headers, json: out.body ? JSON.parse(out.body) : null };
}

const { GROK_ACCOUNT_TOOLS, grokResult } = await import('../api/_mcp-studio/account-tools.js');
const { TOOLS: CORE_TOOLS } = await import('../api/_mcp/catalog.js');

// Generic terms only: the test names no coin or venue itself.
const CRYPTO =
	/\$THREE\b|\b(solana|wallets?|coins?|memecoins?|crypto\w*|tokens? (?:due diligence|holders?|launch\w*|prices?|gated|gate)|on-?chain|blockchains?|trad(?:e|es|ing|er|ers)|leaderboard|prices?|pricing|market intelligence|x402|stablecoins?|airdrops?|erc-?\d+|launch(?:es|pad)?|bonding curve|graduations?)\b/i;

const bearer = (token) => ({ authorization: `Bearer ${token}` });

async function signedIn() {
	return bearer(await mintAccessToken({ userId: '9a8b7c6d-0000-4000-8000-0000000000bb', clientId: 'grok-bot-client', scope: EVERY_SCOPE, resource: 'https://three.ws/api/mcp-grok' }));
}

// Every string a model reads in a descriptor: name, title, description and
// each input field's description and enum values.
function textsOf(tool) {
	const out = [tool.name, tool.title || '', tool.description || ''];
	const walk = (schema) => {
		if (!schema || typeof schema !== 'object') return;
		if (typeof schema.description === 'string') out.push(schema.description);
		if (Array.isArray(schema.enum)) out.push(schema.enum.join(' '));
		for (const v of Object.values(schema.properties || {})) walk(v);
		if (schema.items) walk(schema.items);
	};
	walk(tool.inputSchema);
	return out;
}

function cryptoHits(label, texts) {
	return texts.flatMap((t) => {
		const m = String(t).match(CRYPTO);
		return m ? [`${label}: "${m[0]}" in ${String(t).slice(0, 120)}`] : [];
	});
}

describe('the Grok connector carries no crypto', () => {
	for (const who of ['anonymous', 'signed in']) {
		it(`initialize instructions, ${who}`, async () => {
			const headers = who === 'signed in' ? await signedIn() : {};
			const r = await post(grokHandler, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }), { headers });
			const text = r.json.result.instructions;
			expect(text.length).toBeGreaterThan(200);
			expect(cryptoHits('instructions', [text])).toEqual([]);
		});

		it(`tools/list, ${who}, with every tool group switched on`, async () => {
			const headers = { ...(who === 'signed in' ? await signedIn() : {}), 'x-three-tools': 'default,financial' };
			const r = await post(grokHandler, rpc('tools/list'), { headers });
			const tools = r.json.result.tools;
			expect(tools.length).toBeGreaterThan(10);
			expect(tools.flatMap((t) => cryptoHits(t.name, textsOf(t)))).toEqual([]);
		});

		it(`prompts, ${who}`, async () => {
			const headers = who === 'signed in' ? await signedIn() : {};
			const list = await post(grokHandler, rpc('prompts/list'), { headers });
			const prompts = list.json.result.prompts;
			const hits = prompts.flatMap((p) => cryptoHits(`prompt ${p.name}`, [p.title || '', p.description || '', ...(p.arguments || []).map((a) => a.description || '')]));
			for (const p of prompts) {
				const got = await post(grokHandler, rpc('prompts/get', { name: p.name, arguments: {} }), { headers });
				const body = (got.json.result?.messages || []).map((m) => m.content?.text || '').join('\n');
				hits.push(...cryptoHits(`prompt ${p.name} body`, [body]));
			}
			expect(hits).toEqual([]);
		});
	}

	it('the signed-in tool list is exactly the agent, memory, skill and avatar tools', () => {
		expect([...GROK_ACCOUNT_TOOLS].sort()).toEqual(
			[
				'list_my_agents',
				'attach_avatar_to_agent',
				'identity_check',
				'call_agent',
				'remember',
				'recall',
				'list_available_skills',
				'list_custom_skills',
				'get_custom_skill',
				'create_custom_skill',
				'update_custom_skill',
				'import_community_skill',
				'list_my_avatars',
				'get_avatar',
				'get_embed_code',
				'render_avatar_image',
			].sort(),
		);
	});

	it('an anonymous creation answers with a crypto-free sign-in result', async () => {
		const r = await post(grokHandler, rpc('tools/call', { name: 'forge_free', arguments: { prompt: 'a small desk dragon' } }));
		const result = r.json.result;
		expect(result.structuredContent.status).toBe('sign_in_required');
		expect(cryptoHits('sign-in result', [result.content[0].text])).toEqual([]);
	});

	it('takes the chain address out of an account tool result', () => {
		const agents = [{ id: 'a1', name: 'Nova', solana_address: 'THREEsynthetic1111111111111111111111111111', page_url: 'https://three.ws/agents/a1' }];
		const out = grokResult({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ count: 1, agents }) }], structuredContent: { count: 1, agents } } });
		expect(out.result.structuredContent.agents[0]).toEqual({ id: 'a1', name: 'Nova', page_url: 'https://three.ws/agents/a1' });
		expect(out.result.content[0].text).not.toContain('solana_address');
	});

	it('the other surfaces keep their tools: the core server still serves the market reads', () => {
		for (const name of ['token_due_diligence', 'trader_leaderboard', 'domain_pricing', 'create_agent', 'read_resource']) expect(Object.hasOwn(CORE_TOOLS, name), name).toBe(true);
	});
});

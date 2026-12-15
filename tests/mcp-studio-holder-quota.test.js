// Holding $THREE multiplies the free generation quota (api/_lib/three-tier.js). The
// website honored that; the MCP studio held every account to the same 30 an hour.

import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const API_KEY = 'sk_live_fixture_studio_holder_0123456789abcdef';
const USER = { id: '9a8b7c6d-0000-4000-8000-0000000000cc', username: 'holder', email: null, wallet_address: 'THREEsynthetic1111111111111111111111111111' };
const state = { usd: 0, reads: 0, hourly: [] };

vi.mock('../api/_lib/db.js', () => {
	const hash = createHash('sha256').update('sk_live_fixture_studio_holder_0123456789abcdef').digest('hex');
	const sql = (strings, ...values) => {
		if (!Array.isArray(strings)) return Promise.resolve([]);
		const text = strings.join('?');
		if (/from api_keys where token_hash/.test(text)) {
			return Promise.resolve(values.includes(hash) ? [{ id: 'k', user_id: USER.id, scope: 'avatars:read avatars:write', expires_at: null, revoked_at: null }] : []);
		}
		if (/from users/.test(text)) return Promise.resolve([USER]);
		return Promise.resolve([]);
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false, isStoragePressured: () => false };
});
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn(), logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }) }));
vi.mock('../api/_lib/balances.js', async (importOriginal) => ({
	...(await importOriginal()),
	getBalances: async () => {
		state.reads += 1;
		if (state.usd instanceof Error) throw state.usd;
		return { tokens: [{ mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump', amount: 1, price: state.usd, usd: state.usd }] };
	},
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
			studioGenPoolHourly: pass,
			studioGenerateGlobal: pass,
			mcpUser: pass,
			studioGenHourly: async (key, multiplier = 1) => {
				state.hourly.push([key, multiplier]);
				return { success: false, limit: 30 * multiplier, remaining: 0, reset: Date.now() + 60_000 };
			},
		},
	};
});

const { holderMultiplier, resetHolderMultipliers } = await import('../api/_mcp-studio/holder-quota.js');
const { default: handler } = await import('../api/mcp-studio.js');

async function generate() {
	const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'forge_free', arguments: { prompt: 'a fox' } } });
	const req = {
		method: 'POST',
		url: '/api/mcp-studio',
		headers: { host: 'three.ws', authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
		socket: {},
		on(ev, cb) { if (ev === 'data') cb(Buffer.from(body)); if (ev === 'end') cb(); return this; },
		async *[Symbol.asyncIterator]() { yield Buffer.from(body); },
	};
	const headers = {};
	let text = '';
	const res = {
		statusCode: 200,
		setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
		getHeader: (k) => headers[k.toLowerCase()],
		removeHeader: (k) => { delete headers[k.toLowerCase()]; },
		write: (c) => { text += c; return true; },
		end: (c) => { if (c) text += c; },
		on: () => res, once: () => res, off: () => res,
	};
	await handler(req, res);
	const line = text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data: '))?.slice(6);
	return JSON.parse(line);
}

beforeEach(() => {
	resetHolderMultipliers();
	Object.assign(state, { usd: 0, reads: 0, hourly: [] });
});

describe('holder quota on the MCP studio', () => {
	it.each([[0, 1], [25, 2], [100, 3], [500, 5], [2500, 10]])('a $THREE holding worth %i USD gives %ix', async (usd, times) => {
		state.usd = usd;
		expect(await holderMultiplier(USER.id)).toBe(times);
	});

	it('charges a Silver account against 90 an hour and says so when it is used up', async () => {
		state.usd = 100;
		const answer = await generate();
		expect(state.hourly).toEqual([[`acct:${USER.id}`, 3]]);
		expect(answer.error.message).toContain('90 generations per hour');
		expect(answer.error.data.max).toBe(90);
	});

	it('keeps 30 an hour for an account that holds none', async () => {
		const answer = await generate();
		expect(state.hourly).toEqual([[`acct:${USER.id}`, 1]]);
		expect(answer.error.data.max).toBe(30);
	});

	it('falls back to the base quota when the balance cannot be read', async () => {
		state.usd = new Error('rpc down');
		expect(await holderMultiplier(USER.id)).toBe(1);
	});

	it('reads the chain once for a run of generations', async () => {
		state.usd = 100;
		await holderMultiplier(USER.id);
		await holderMultiplier(USER.id);
		expect(state.reads).toBe(1);
	});
});

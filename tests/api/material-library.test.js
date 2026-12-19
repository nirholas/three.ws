// Scene Studio material library: api/material-library.js over
// api/_lib/material-graph-store.js. Owner-scoped, signed-out callers get 401,
// graphs are validated before they are stored, and a server whose migration
// has not run answers an honest 503 instead of a 500.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { presetGraph } from '../../src/scene-studio/tsl-presets.js';

let currentUser = null;
const queries = [];
let nextResult = [];
let nextError = null;

vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: async () => currentUser,
	getRequestUser: async () => currentUser,
}));
let readAllowed = true;
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		materialLibraryWrite: async () => ({ success: true, limit: 120, remaining: 119, reset: 0 }),
		materialLibraryRead: async () => ({ success: readAllowed, limit: 600, remaining: readAllowed ? 599 : 0, reset: Date.now() + 60_000 }),
	},
	clientIp: () => '127.0.0.1',
}));
vi.mock('../../api/_lib/db.js', () => ({
	sql: (strings, ...values) => {
		queries.push({ text: strings.join('?'), values });
		if (nextError) return Promise.reject(nextError);
		const r = typeof nextResult === 'function' ? nextResult(strings.join('?')) : nextResult;
		return Promise.resolve(r);
	},
	isDbUnavailableError: (e) => e?.code === 'ECONNREFUSED',
}));
vi.mock('../../api/_lib/sentry.js', () => ({ captureException: vi.fn() }));
vi.mock('../../api/_lib/alerts.js', () => ({ sendOpsAlert: vi.fn() }));

const { default: handler } = await import('../../api/material-library.js');
const store = await import('../../api/_lib/material-graph-store.js');

function makeRes() {
	return {
		statusCode: 0,
		body: null,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(b) { this.body = b ?? ''; },
		get headersSent() { return this.body !== null; },
		get writableEnded() { return this.body !== null; },
	};
}
const req = (method, { url = '/api/material-library', body } = {}) => ({
	method,
	url,
	headers: { host: 'three.ws', 'content-type': 'application/json' },
	socket: { remoteAddress: '127.0.0.1' },
	body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
});
const call = async (...a) => {
	const res = makeRes();
	await handler(req(...a), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

const ROW = { id: '6f0b2a3c-1d2e-4f50-8a9b-0c1d2e3f4a5b', name: 'Brushed', tags: ['metal'], thumbnail: null, node_count: 12, created_at: 't', updated_at: 't' };

beforeEach(() => {
	currentUser = null;
	queries.length = 0;
	nextResult = [];
	nextError = null;
	readAllowed = true;
});

describe('/api/material-library', () => {
	it('asks a signed-out caller to sign in, on every method', async () => {
		for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) {
			const r = await call(m, { body: m === 'POST' || m === 'PATCH' ? {} : undefined });
			expect(r.status, m).toBe(401);
			expect(r.body.message).toBe('Sign in to save materials to your library. A three.ws account is free.');
		}
		expect(queries).toHaveLength(0);
	});

	it('lists only the caller\'s materials and searches name or tag, without the graphs', async () => {
		currentUser = { id: 'u-1' };
		nextResult = [ROW];
		const r = await call('GET', { url: '/api/material-library?q=Metal' });
		expect(r.status).toBe(200);
		expect(r.body.materials[0]).toMatchObject({ name: 'Brushed' });
		expect(r.body.materials[0].graph).toBeUndefined();
		expect(queries[0].values).toEqual(['u-1', '%metal%', '%metal%', 100]);
		// Review finding 2026-12-19: the list carried every full graph (up to 2 MB each).
		expect(queries[0].text).not.toMatch(/\bgraph\b,/);
	});

	it('returns one material with its graph by id, only the caller\'s', async () => {
		currentUser = { id: 'u-1' };
		nextResult = [{ ...ROW, graph: presetGraph('brushed-metal') }];
		const r = await call('GET', { url: `/api/material-library?id=${ROW.id}` });
		expect(r.status).toBe(200);
		expect(r.body.material).toMatchObject({ id: ROW.id, graph: { version: 2 } });
		expect(queries[0].values).toEqual([ROW.id, 'u-1']);
		nextResult = [];
		expect((await call('GET', { url: `/api/material-library?id=${ROW.id}` })).status).toBe(404);
		expect((await call('GET', { url: '/api/material-library?id=nope' })).status).toBe(404);
	});

	it('rate limits reads', async () => {
		currentUser = { id: 'u-1' };
		readAllowed = false;
		const r = await call('GET');
		expect(r.status).toBe(429);
		expect(queries).toHaveLength(0);
	});

	it('refuses a save past the per-account storage budget, and a null body', async () => {
		currentUser = { id: 'u-1' };
		nextResult = (text) => (text.includes('count(*)') ? [{ count: 3, bytes: store.MAX_LIBRARY_BYTES }] : [ROW]);
		const r = await call('POST', { body: { name: 'x', graph: presetGraph('brushed-metal') } });
		expect(r.status).toBe(409);
		expect(r.body.error).toBe('library_full');
		expect((await call('POST', { body: null })).status).toBe(400);
		expect((await call('PATCH', { body: null })).status).toBe(400);
	});

	it('saves a valid graph with clean name and tags', async () => {
		currentUser = { id: 'u-1' };
		nextResult = (text) => (text.includes('count(*)') ? [{ count: 3, bytes: 1000 }] : [ROW]);
		const r = await call('POST', { body: { name: '  Brushed   steel ', tags: 'Metal, metal, Shiny!', graph: presetGraph('brushed-metal'), thumbnail: 'data:image/png;base64,iVBORw0KGgo=' } });
		expect(r.status).toBe(201);
		const insert = queries[1].values;
		expect(insert[0]).toBe('u-1');
		expect(insert[1]).toBe('Brushed steel');
		expect(insert[2]).toEqual(['metal', 'shiny']);
		expect(JSON.parse(insert[3]).version).toBe(2);
		expect(insert[5]).toBe(12);
	});

	it('refuses an invalid graph and a full library', async () => {
		currentUser = { id: 'u-1' };
		const bad = presetGraph('brushed-metal');
		bad.outputs.roughnessNode = 'dark';
		const r = await call('POST', { body: { name: 'x', graph: bad } });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('invalid_graph');
		nextResult = [{ count: store.MAX_MATERIALS_PER_USER, bytes: 0 }];
		const full = await call('POST', { body: { name: 'x', graph: presetGraph('brushed-metal') } });
		expect(full.status).toBe(409);
	});

	it('answers 503 when the migration has not run, never 500', async () => {
		currentUser = { id: 'u-1' };
		nextError = Object.assign(new Error('relation "material_graphs" does not exist'), { code: '42P01' });
		const r = await call('GET');
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('library_unavailable');
	});

	it('renames and deletes only by a well-formed id, 404 otherwise', async () => {
		currentUser = { id: 'u-1' };
		nextResult = [{ ...ROW, name: 'New' }];
		const ok = await call('PATCH', { body: { id: ROW.id, name: 'New' } });
		expect(ok.status).toBe(200);
		expect(ok.body.material.name).toBe('New');
		expect((await call('PATCH', { body: { id: 'nope', name: 'x' } })).status).toBe(404);
		nextResult = [];
		expect((await call('DELETE', { url: `/api/material-library?id=${ROW.id}` })).status).toBe(404);
	});
});

describe('store input cleaning', () => {
	it('rejects a thumbnail that is not a small image data URL', () => {
		expect(() => store.cleanThumbnail('https://example.test/x.png')).toThrow(/data URL/);
		expect(() => store.cleanThumbnail(`data:image/png;base64,${'A'.repeat(store.MAX_THUMBNAIL_CHARS)}`)).toThrow(/too large/);
		expect(store.cleanThumbnail('')).toBeNull();
	});

	it('caps tags at eight, lowercase and unique', () => {
		expect(store.cleanTags(Array.from({ length: 12 }, (_, i) => `T${i}`))).toHaveLength(8);
		expect(() => store.cleanName('   ')).toThrow(/name/);
	});
});

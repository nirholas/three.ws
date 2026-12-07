// Bug (forge-hardening 44, 2026-12-07): an owner deleting a model removed the
// row and every stored object, but Cloud CDN kept serving the mesh, thumbnails
// and model page from the edge. /cdn/ objects carry s-maxage=2592000, so a
// "deleted" model stayed downloadable at its old URL for up to 30 days. Only the
// operator takedown script invalidated the cache. An owner delete now asks the
// load balancer to drop every edge-cached path of the model, after the delete
// itself has succeeded, and never lets that step fail the delete.
//
// Tested at the network boundary: the real handler and the real invalidator
// run, the store reports what it deleted, and the Compute Engine API call is
// what the test reads.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const del = vi.fn();
const session = vi.fn();

vi.mock('../api/_lib/forge-store.js', () => ({
	forgeStoreEnabled: () => true,
	hashClient: (c) => (c ? `h:${c}` : 'anon'),
	ownerClientKey: (k) => (k && k !== 'anon' ? k : null),
	CREATION_VISIBILITIES: ['public', 'unlisted', 'private'],
	isCreationOwner: vi.fn(async () => false),
	deleteCreation: (args) => del(args),
	setCreationVisibility: vi.fn(),
	getPublicCreation: vi.fn(async () => null),
	listRelated: vi.fn(async () => []),
	recordCreationView: vi.fn(async () => {}),
}));
vi.mock('../api/_lib/creation-descriptions.js', () => ({ setOwnerTags: vi.fn() }));
vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: () => session() }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { mcp3dStatus: async () => ({ success: true }) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../api/_lib/gcp-auth.js', () => ({
	getRuntimeAccessToken: vi.fn(async () => 'runtime-token'),
	getGcpAccessToken: vi.fn(async () => 'sa-token'),
}));

const { default: handler } = await import('../api/forge-creation.js');
const { ownerDeleteCdnPaths } = await import('../api/_lib/cdn-invalidate.js');

const ID = '301676f1-cddf-49f5-ab6e-351203c47d44';
const KEYS = [
	`forge/acfd96ac8b58/${ID}.glb`,
	`forge/acfd96ac8b58/${ID}.web.glb`,
	`forge/acfd96ac8b58/${ID}.jpg`,
	`forge/thumbs/${ID}.webp`,
];

function call(methodName, { headers = {} } = {}) {
	return new Promise((resolve) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) { sent[k.toLowerCase()] = v; },
			getHeader(k) { return sent[k.toLowerCase()]; },
			removeHeader(k) { delete sent[k.toLowerCase()]; },
			writeHead(code, h) { this.statusCode = code; Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v)); return this; },
			write() { return true; },
			end(out) { this.headersSent = true; resolve({ status: this.statusCode, body: out ? JSON.parse(String(out)) : null }); },
		};
		handler(
			{
				method: methodName,
				url: `/api/forge-creation?id=${ID}`,
				headers: { host: 'three.ws', 'content-type': 'application/json', ...headers },
				socket: { remoteAddress: '127.0.0.1' },
			},
			res,
		);
	});
}

let fetchCalls;

function invalidations() {
	return fetchCalls
		.filter((c) => c.url.includes('/invalidateCache'))
		.map((c) => ({ url: c.url, path: JSON.parse(c.init.body).path, auth: c.init.headers.authorization }));
}

beforeEach(() => {
	del.mockReset();
	session.mockReset();
	session.mockResolvedValue({ id: 'user-1' });
	fetchCalls = [];
	vi.stubEnv('CDN_URL_MAP', 'three-ws-lb');
	vi.stubEnv('CDN_PROJECT', 'three-ws');
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		fetchCalls.push({ url: String(url), init });
		return new Response(JSON.stringify({ name: 'operation-1', status: 'DONE' }), { status: 200 });
	}));
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

function deletes(keys = KEYS) {
	del.mockImplementation(async ({ onDeleted }) => {
		onDeleted?.({ id: ID, keys, pending: [] });
		return 'deleted';
	});
}

describe('owner delete clears the CDN edge', () => {
	it('invalidates every stored object, its resized variants and the model pages', async () => {
		deletes();
		const got = await call('DELETE');
		expect(got.status).toBe(200);
		expect(got.body).toEqual({ deleted: true });

		const sent = invalidations();
		const paths = sent.map((s) => s.path);
		for (const key of KEYS) expect(paths).toContain(`/cdn/${key}`);
		expect(paths).toContain(`/cdn/_v/256/forge/thumbs/${ID}.webp`);
		expect(paths).toContain(`/cdn/_v/512/forge/acfd96ac8b58/${ID}.jpg`);
		expect(paths).toContain(`/m/${ID}`);
		expect(paths).toContain(`/forge/share/${ID}`);
		expect(sent[0].url).toBe(
			'https://compute.googleapis.com/compute/v1/projects/three-ws/global/urlMaps/three-ws-lb/invalidateCache',
		);
		expect(sent[0].auth).toBe('Bearer runtime-token');
	});

	it('sends nothing when the delete finds no model, so an id cannot be probed', async () => {
		del.mockResolvedValue('not_found');
		const got = await call('DELETE');
		expect(got.status).toBe(404);
		expect(invalidations()).toEqual([]);
	});

	it('still reports the delete when the cache cannot be cleared', async () => {
		deletes();
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"code":403}}', { status: 403 })));
		const got = await call('DELETE');
		expect(got.status).toBe(200);
		expect(got.body).toEqual({ deleted: true });
	});

	it('makes no call where no load balancer is configured', async () => {
		vi.stubEnv('CDN_URL_MAP', '');
		deletes();
		const got = await call('DELETE');
		expect(got.status).toBe(200);
		expect(invalidations()).toEqual([]);
	});
});

describe('ownerDeleteCdnPaths', () => {
	it('names only this model, never a whole shared feed', () => {
		const paths = ownerDeleteCdnPaths({ id: ID, keys: KEYS });
		for (const shared of ['/api/forge-gallery', '/api/creations', '/api/explore', '/api/forge-creation', '/api/render/glb']) {
			expect(paths).not.toContain(shared);
		}
		expect(paths.every((p) => p.includes(ID))).toBe(true);
	});
});

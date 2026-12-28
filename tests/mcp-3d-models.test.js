/**
 * The account's own models and the in-chat viewer on the 3D suite
 * (api/_mcpall/suite-models.js, served at /mcp/3d): list_my_models, get_model,
 * delete_model (off until enabled, preview + confirm) and view_model, whose
 * widget the view serves as its only resource.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.X402_PAY_TO_BASE ||= '0x0000000000000000000000000000000000000001';
process.env.X402_ASSET_ADDRESS_BASE ||= '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const ROW = {
	id: ID,
	prompt: 'a brass desk lamp',
	title: null,
	preview_image_url: 'https://three.ws/cdn/forge/lamp.png',
	visibility: 'private',
	created_at: new Date('2026-12-20T10:00:00Z'),
	glb_url: 'https://storage.example.com/forge/lamp.glb',
	web_glb_url: null,
	model_category: 'prop',
};

const store = vi.hoisted(() => ({
	listOwnCreations: vi.fn(),
	getOwnCreation: vi.fn(),
	getPublicCreation: vi.fn(),
	deleteCreation: vi.fn(),
}));
vi.mock('../api/_lib/forge-store.js', async (importOriginal) => ({
	...(await importOriginal()),
	...store,
}));
vi.mock('../api/_lib/cdn-invalidate.js', async (importOriginal) => ({
	...(await importOriginal()),
	invalidateCdnPaths: vi.fn(async () => ({ status: 'ok', failed: [] })),
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	extractBearer: () => null,
	authenticateBearer: vi.fn(async () => null),
	hasScope: () => true,
}));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => ({
	...(await importOriginal()),
	limits: {
		mcpIp: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		mcpUser: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
	},
	clientIp: vi.fn(() => '203.0.113.12'),
}));
vi.mock('../api/_lib/usage.js', async (importOriginal) => ({
	...(await importOriginal()),
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));

const { dispatch } = await import('../api/_mcpall/server.js');
const { THREE_D_VIEW: VIEW } = await import('../api/_mcpall/views.js');
const { MODEL_WIDGET } = await import('../api/_mcpall/suite-models.js');

const anon = { userId: null, rateKey: null, scope: '', source: 'free' };
const signedIn = {
	userId: 'u1',
	rateKey: null,
	scope: 'avatars:read avatars:write avatars:delete profile',
	source: 'oauth',
};
const req = (headers = {}) => ({ headers: { host: 'three.ws', ...headers }, url: '/mcp/3d' });
const call = (name, args = {}, auth = signedIn, headers = {}) =>
	dispatch(
		{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
		auth,
		req(headers),
		VIEW,
	);
const listed = async (auth = signedIn, headers = {}) =>
	(await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, auth, req(headers), VIEW))
		.result.tools;

beforeEach(() => {
	for (const fn of Object.values(store)) fn.mockReset();
});

describe('tools/list', () => {
	it('lists list_my_models, get_model and view_model by default, and holds both deletes back', async () => {
		const names = (await listed()).map((t) => t.name);
		for (const n of ['list_my_models', 'get_model', 'view_model']) expect(names).toContain(n);
		expect(names).not.toContain('delete_model');
		expect(names).not.toContain('delete_avatar');
	});

	it('lists delete_model and delete_avatar once the financial tier is on, with the confirm flag and preview id', async () => {
		const tools = await listed(signedIn, { 'x-three-tools': 'default,financial' });
		for (const n of ['delete_model', 'delete_avatar']) {
			const t = tools.find((x) => x.name === n);
			expect(t, n).toBeTruthy();
			expect(Object.keys(t.inputSchema.properties), n).toEqual(
				expect.arrayContaining(['confirm_delete', 'preview_id']),
			);
		}
	});

	it('shows an anonymous caller view_model but not the account tools', async () => {
		const names = (await listed(anon)).map((t) => t.name);
		expect(names).toContain('view_model');
		expect(names).not.toContain('list_my_models');
		expect(names).not.toContain('get_model');
	});

	it('points view_model at the widget the view serves', async () => {
		const t = (await listed()).find((x) => x.name === 'view_model');
		expect(t._meta.ui.resourceUri).toBe(MODEL_WIDGET.uri);
		expect(t._meta['openai/outputTemplate']).toBe(MODEL_WIDGET.uri);
	});
});

describe('resources on the 3D suite', () => {
	it('lists the model viewer widget and nothing else', async () => {
		const r = await dispatch(
			{ jsonrpc: '2.0', id: 1, method: 'resources/list' },
			signedIn,
			req(),
			VIEW,
		);
		expect(r.result.resources.map((x) => x.uri)).toEqual([MODEL_WIDGET.uri]);
		expect(r.result.resources[0].mimeType).toBe('text/html;profile=mcp-app');
	});

	it('reads the widget HTML, and refuses any other uri', async () => {
		const r = await dispatch(
			{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: MODEL_WIDGET.uri } },
			signedIn,
			req(),
			VIEW,
		);
		expect(r.result.contents[0].text).toContain('<model-viewer');
		const bad = await dispatch(
			{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'three://account' } },
			signedIn,
			req(),
			VIEW,
		);
		expect(bad.error.code).toBe(-32602);
	});

	it('serves the same widget on /mcp, where assets_view_model is listed too', async () => {
		const r = await dispatch(
			{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: MODEL_WIDGET.uri } },
			signedIn,
			{ headers: {}, url: '/mcp' },
		);
		expect(r.result.contents[0].uri).toBe(MODEL_WIDGET.uri);
	});
});

describe('list_my_models and get_model', () => {
	it('sends an anonymous caller to sign in', async () => {
		const r = await call('list_my_models', {}, anon);
		expect(r.result.isError).toBe(true);
		expect(r.result.structuredContent.reason).toBe('auth_required');
		expect(store.listOwnCreations).not.toHaveBeenCalled();
	});

	it("lists the account's models with links, for this account only", async () => {
		store.listOwnCreations.mockResolvedValue([ROW]);
		const r = await call('list_my_models', { limit: 5 });
		expect(store.listOwnCreations).toHaveBeenCalledWith({
			userId: 'u1',
			limit: 5,
			before: undefined,
		});
		const [m] = r.result.structuredContent.models;
		expect(m).toMatchObject({
			id: ID,
			title: 'a brass desk lamp',
			visibility: 'private',
			created_at: '2026-12-20T10:00:00.000Z',
		});
		expect(m.viewer_url).toMatch(/^https:\/\/three\.ws\//);
		expect(r.result.structuredContent.next_before).toBe(null);
	});

	it('says so when there is nothing yet', async () => {
		store.listOwnCreations.mockResolvedValue([]);
		const r = await call('list_my_models');
		expect(r.result.isError).toBeUndefined();
		expect(r.result.content[0].text).toContain('no finished models yet');
	});

	it('answers not_found for a model the account does not own', async () => {
		store.getOwnCreation.mockResolvedValue(null);
		const r = await call('get_model', { id: OTHER });
		expect(store.getOwnCreation).toHaveBeenCalledWith({ id: OTHER, userId: 'u1' });
		expect(r.result.structuredContent.reason).toBe('not_found');
	});
});

describe('delete_model', () => {
	const on = { 'x-three-tools': 'default,financial' };

	it('is off by default', async () => {
		const r = await call('delete_model', { id: ID, confirm_delete: true });
		expect(r.result.isError).toBe(true);
		expect(store.deleteCreation).not.toHaveBeenCalled();
	});

	it('needs confirm_delete and a get_model preview of the same id', async () => {
		const noConfirm = await call('delete_model', { id: ID }, signedIn, on);
		expect(noConfirm.result.structuredContent.reason).toBe('confirmation_required');
		const noPreview = await call(
			'delete_model',
			{ id: ID, confirm_delete: true },
			signedIn,
			on,
		);
		expect(noPreview.result.structuredContent.reason).toBe('preview_required');

		store.getOwnCreation.mockResolvedValue(ROW);
		const preview = await call('get_model', { id: ID }, signedIn, on);
		const previewId = preview.result._meta['three.ws/preview'].preview_id;
		expect(typeof previewId).toBe('string');

		const wrongId = await call(
			'delete_model',
			{ id: OTHER, preview_id: previewId, confirm_delete: true },
			signedIn,
			on,
		);
		expect(wrongId.result.structuredContent.reason).toBe('preview_mismatch');
		expect(store.deleteCreation).not.toHaveBeenCalled();

		store.deleteCreation.mockImplementation(async ({ onDeleted }) => {
			onDeleted({ id: ID, keys: ['forge/lamp.glb'] });
			return 'deleted';
		});
		const done = await call(
			'delete_model',
			{ id: ID, preview_id: previewId, confirm_delete: true },
			signedIn,
			on,
		);
		expect(done.result.structuredContent).toMatchObject({ ok: true, deleted: true, id: ID });
		expect(store.deleteCreation.mock.calls[0][0]).toMatchObject({ id: ID, userId: 'u1' });
		expect(store.deleteCreation.mock.calls[0][0].clientKey).toBeUndefined();
	});
});

describe('view_model', () => {
	it('shows a public GLB through the same-origin proxy', async () => {
		const r = await call(
			'view_model',
			{ glb_url: 'https://example.com/chair.glb', title: 'Chair' },
			anon,
		);
		expect(r.result.structuredContent.model_url).toBe(
			`https://three.ws/api/glb?src=${encodeURIComponent('https://example.com/chair.glb')}`,
		);
		expect(r.result.structuredContent.title).toBe('Chair');
	});

	it("opens one of the account's models by id, and a public one for anyone", async () => {
		store.getOwnCreation.mockResolvedValue(ROW);
		const own = await call('view_model', { id: ID });
		expect(own.result.structuredContent.title).toBe('a brass desk lamp');

		store.getPublicCreation.mockResolvedValue({ ...ROW, title: 'Shared lamp' });
		const pub = await call('view_model', { id: ID }, anon);
		expect(store.getOwnCreation).toHaveBeenCalledTimes(1);
		expect(pub.result.structuredContent.title).toBe('Shared lamp');
	});

	it('refuses a call with neither id nor glb_url', async () => {
		const r = await call('view_model', {}, anon);
		expect(r.result.structuredContent.reason).toBe('invalid_input');
	});
});

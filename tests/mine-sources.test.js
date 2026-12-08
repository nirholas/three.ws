// /mine ("My Creations") data sources: what a signed-in account sees.
//
// Bug (forge-hardening 44, 2026-12-07): a signed-in creator opening /mine on a
// device whose browser did not forge their models saw none of their recent
// work. The page read forged models from the public profile feed
// (/api/users/:username/creations), which lists public models only, and every
// model is born unlisted. The account's own feed, /api/forge/mine, lists every
// visibility for the signed-in owner and is what the page has to read.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const USER = { id: 'u-1', username: 'qa' };
const UNLISTED = {
	id: 'd1ecf868-868a-4acc-9b13-a9933511aaaa',
	title: 'A brass desk lamp',
	prompt: 'a brass desk lamp',
	previewImageUrl: 'https://three.ws/cdn/forge/acfd96ac8b58/d1ecf868-868a-4acc-9b13-a9933511aaaa.jpg',
	visibility: 'unlisted',
	exportable: true,
	modelUrl: 'https://three.ws/m/d1ecf868-868a-4acc-9b13-a9933511aaaa',
	createdAt: '2026-12-05T04:15:11.422Z',
};
const PRIVATE = { ...UNLISTED, id: '51e65fa9-a29f-438d-b6b0-3d96f021df55', visibility: 'private', exportable: false, createdAt: '2026-12-04T01:05:16.888Z' };

let routes;
let calls;

function respond(body, status = 200) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => {
	calls = [];
	routes = {
		'/api/agents': () => respond({ agents: [] }),
		'/api/avatars/mine': () => respond({ avatars: [] }),
		'/api/pano-capture': () => respond({ captures: [] }),
		// The public profile feed: no unlisted or private models, by design.
		'/api/users/qa/creations': () => respond({ items: [] }),
		'/api/forge/mine': () => respond({ models: [UNLISTED, PRIVATE], nextBefore: null }),
		'/api/forge-gallery': () => respond({ enabled: true, creations: [] }),
	};
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		calls.push({ url: String(url), init });
		const path = String(url).split('?')[0];
		const route = routes[path];
		if (!route) throw new Error(`unexpected fetch ${url}`);
		return route(url, init);
	}));
	vi.stubGlobal('localStorage', { getItem: () => null });
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

async function load(user = USER) {
	const { loadEverything } = await import('../src/mine-sources.js');
	return loadEverything(user);
}

describe('/mine sources for a signed-in account', () => {
	it('lists the account\'s unlisted and private models from another device', async () => {
		const { items, failures } = await load();
		expect(failures).toBe(0);
		const models = items.filter((i) => i.kind === 'model');
		expect(models.map((m) => m.id)).toEqual([UNLISTED.id, PRIVATE.id]);
		expect(models.map((m) => m.visibility)).toEqual(['unlisted', 'private']);
	});

	it('marks account models as manageable by the signed-in owner', async () => {
		const { items } = await load();
		const model = items.find((i) => i.id === UNLISTED.id);
		expect(model.manage).toBe(true);
		expect(model.poster).toBe(UNLISTED.previewImageUrl);
	});

	it('hands back the cursor for the next page of account models', async () => {
		routes['/api/forge/mine'] = () => respond({ models: [UNLISTED], nextBefore: UNLISTED.createdAt });
		const { modelsCursor } = await load();
		expect(modelsCursor).toBe(UNLISTED.createdAt);
	});

	it('asks for unfinished generations so failed and in-progress ones are shown', async () => {
		await load();
		const mineCall = calls.find((c) => c.url.startsWith('/api/forge/mine'));
		expect(mineCall.url).toContain('include=unfinished');
	});

	it('never reads the account feed for a signed-out visitor', async () => {
		await load(null);
		expect(calls.some((c) => c.url.startsWith('/api/forge/mine'))).toBe(false);
	});

	it('shows a failed generation with a retry of the same words and a running one without a link', async () => {
		routes['/api/forge/mine'] = () =>
			respond({
				models: [UNLISTED],
				nextBefore: null,
				unfinished: [
					{ id: 'f-1', title: 'A clay teapot', prompt: 'a clay teapot', status: 'failed', stalled: false, retryPrompt: 'a clay teapot', createdAt: '2026-12-06T00:00:00.000Z' },
					{ id: 'g-1', title: 'Rigged 3D character', prompt: 'auto-rig', status: 'generating', stalled: false, retryPrompt: null, createdAt: '2026-12-06T01:00:00.000Z' },
					{ id: 's-1', title: 'Rigged 3D character', prompt: 'auto-rig', status: 'failed', stalled: true, retryPrompt: null, createdAt: '2026-12-05T01:00:00.000Z' },
				],
			});
		const { items } = await load();
		const failed = items.find((i) => i.id === 'f-1');
		expect(failed).toMatchObject({ unfinished: 'failed', flag: 'failed', href: null, editLabel: 'Try again' });
		expect(failed.editHref).toBe('/forge?prompt=a%20clay%20teapot');
		const running = items.find((i) => i.id === 'g-1');
		expect(running).toMatchObject({ unfinished: 'generating', href: null, editHref: null, sub: 'Started', flag: 'generating' });
		const stalled = items.find((i) => i.id === 's-1');
		expect(stalled).toMatchObject({ unfinished: 'failed', editHref: '/forge', sub: 'Stopped before it finished' });
	});

	it('prefers the account copy of a model the browser feed also lists', async () => {
		vi.stubGlobal('localStorage', { getItem: () => 'cid-123' });
		routes['/api/forge-gallery'] = () =>
			respond({ enabled: true, creations: [{ id: UNLISTED.id, prompt: 'a brass desk lamp', glb_url: '/cdn/x.glb', created_at: UNLISTED.createdAt }] });
		const { items } = await load();
		const copies = items.filter((i) => i.id === UNLISTED.id);
		expect(copies).toHaveLength(1);
		expect(copies[0].visibility).toBe('unlisted');
	});

	it("carries the owner's name, the fallback name and the prompt a rename needs", async () => {
		routes['/api/forge/mine'] = () =>
			respond({ models: [{ ...UNLISTED, title: 'Study lamp', renamed: true }, { ...PRIVATE, renamed: false }], nextBefore: null });
		const { items } = await load();
		expect(items.find((i) => i.id === UNLISTED.id)).toMatchObject({ title: 'Study lamp', customTitle: 'Study lamp', defaultTitle: 'a brass desk lamp', prompt: 'a brass desk lamp' });
		expect(items.find((i) => i.id === PRIVATE.id)).toMatchObject({ title: 'A brass desk lamp', customTitle: '', defaultTitle: 'A brass desk lamp' });
	});

	it("names a browser-forged model by its owner's name too", async () => {
		vi.stubGlobal('localStorage', { getItem: () => 'cid-123' });
		routes['/api/forge/mine'] = () => respond({ models: [], nextBefore: null });
		routes['/api/forge-gallery'] = () =>
			respond({ enabled: true, creations: [{ id: 'b-1', prompt: 'a clay teapot', title: 'Teapot one', glb_url: '/cdn/t.glb', created_at: UNLISTED.createdAt }] });
		const { items } = await load();
		expect(items.find((i) => i.id === 'b-1')).toMatchObject({ title: 'Teapot one', customTitle: 'Teapot one', defaultTitle: 'a clay teapot', manage: true });
	});

	it('loads the next page of account models from the cursor', async () => {
		routes['/api/forge/mine'] = () => respond({ models: [PRIVATE], nextBefore: null });
		const { loadMoreModels } = await import('../src/mine-sources.js');
		const page = await loadMoreModels(UNLISTED.createdAt);
		expect(calls.at(-1).url).toContain(`before=${encodeURIComponent(UNLISTED.createdAt)}`);
		expect(calls.at(-1).url).not.toContain('include=unfinished');
		expect(page.items.map((i) => i.id)).toEqual([PRIVATE.id]);
		expect(page.modelsCursor).toBeNull();
	});
});

// A three.ws link shared on X should be playable inside the post: the avatar or
// agent waves and dances, a model turns. That takes three things, all pinned
// here:
//   1. every shareable page asks for a player card (one switch turns it on for
//      all of them, ?card=player turns it on for one link),
//   2. the page the card frames (/embed/card) loads in X's sandboxed frame,
//      carries no chat, and never shows a private body or one whose owner
//      turned embedding off,
//   3. the links Grok hands back unfurl as the model they point at.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeReq, makeRes } from './_helpers/monetization.js';
import { loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';

const sqlState = { rows: [], fail: false, text: '' };
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings) => {
		sqlState.text += strings.join('?');
		if (sqlState.fail) throw new Error('connection refused');
		return sqlState.rows;
	}),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../api/_lib/env.js', async (orig) => {
	const real = await orig();
	return { ...real, env: new Proxy(real.env, { get: (t, k) => (k === 'APP_ORIGIN' ? 'https://three.ws' : t[k]) }) };
});
const onchain = { agent: null };
vi.mock('../api/_lib/onchain.js', async (orig) => ({ ...(await orig()), resolveOnChainAgent: async () => onchain.agent }));

const avatarPage = (await import('../api/avatar-detail-og.js')).default;
const agentPage = (await import('../api/agent-detail-og.js')).default;
const agentShare = (await import('../api/agent-share.js')).default;
const onchainPage = (await import('../api/a-page.js')).default;
const viewerPage = (await import('../api/viewer-og.js')).default;
const card = (await import('../api/x-card.js')).default;
const { rewriteCreationHead } = await import('../server/creation-head.mjs');
const { xCardAllowed, defaultEmbedPolicy } = await import('../api/_lib/embed-policy.js');
const { assetLinks } = await import('../api/_mcp-studio/asset-links.js');

const ID = '00000000-0000-4000-8000-000000000042';
const GLB = 'https://three.ws/cdn/u/nova/body.glb';
const AVATAR = {
	id: ID, name: 'Nova', description: 'A chrome scout.', tags: [], visibility: 'public',
	storage_key: 'u/nova/body.glb', thumbnail_key: 'u/nova/body_thumb.jpg', size_bytes: 900000,
	created_at: new Date('2026-05-04T00:00:00Z'), updated_at: new Date('2026-06-01T00:00:00Z'),
	owner_username: 'nirholas',
};
const AGENT = { ...AVATAR, skills: [], embed_policy: null, is_public: true, body_storage_key: 'u/nova/body.glb', body_size_bytes: 900000 };

async function get(handler, url) {
	const res = makeRes();
	res.removeHeader = (k) => delete res.headers[k];
	await handler(makeReq({ url, headers: { 'user-agent': 'Twitterbot/1.0', host: 'three.ws' } }), res);
	return { status: res.statusCode, headers: res.headers, html: String(res.body) };
}
function meta(html, key) {
	const tag = new RegExp(`<meta\\b[^>]*(?:name|property)=["']${key}["'][^>]*>`, 'i').exec(html)?.[0];
	return tag ? /content=["']([^"']*)["']/i.exec(tag)?.[1].replace(/&amp;/g, '&') : undefined;
}

beforeEach(() => {
	sqlState.rows = [];
	sqlState.fail = false;
	sqlState.text = '';
	delete process.env.X_PLAYER_CARD_APPROVED;
});
afterEach(() => {
	delete process.env.X_PLAYER_CARD_APPROVED;
});

describe('pages people share ask X for a playable card', () => {
	const PAGES = [
		['avatar page', avatarPage, `/api/avatar-detail-og?id=${ID}`, AVATAR, `https://three.ws/embed/card?avatar=${ID}`],
		['agent page', agentPage, `/api/agent-detail-og?id=${ID}`, AGENT, `https://three.ws/embed/card?agent=${ID}`],
		['agent share link', agentShare, `/api/agent-share?id=${ID}`, AGENT, `https://three.ws/embed/card?agent=${ID}`],
	];
	for (const [label, handler, url, row, player] of PAGES) {
		it(`${label}: still picture while the switch is off`, async () => {
			sqlState.rows = [row];
			const { html } = await get(handler, url);
			expect(meta(html, 'twitter:card')).toBe('summary_large_image');
			expect(meta(html, 'twitter:player')).toBeUndefined();
		});
		it(`${label}: playable once X_PLAYER_CARD_APPROVED=1`, async () => {
			process.env.X_PLAYER_CARD_APPROVED = '1';
			sqlState.rows = [row];
			const { html } = await get(handler, url);
			expect(meta(html, 'twitter:card')).toBe('player');
			expect(meta(html, 'twitter:player')).toBe(player);
			expect(meta(html, 'twitter:player:width')).toBe('480');
			expect(meta(html, 'twitter:player:height')).toBe('480');
			expect(meta(html, 'twitter:image')).toMatch(/^https:\/\/three\.ws\//);
		});
		it(`${label}: ?card=player makes one link playable without the switch`, async () => {
			sqlState.rows = [row];
			const { html } = await get(handler, `${url}&card=player`);
			expect(meta(html, 'twitter:card')).toBe('player');
		});
	}

	it('keeps the still picture for an agent with no public body', async () => {
		process.env.X_PLAYER_CARD_APPROVED = '1';
		sqlState.rows = [{ ...AGENT, body_storage_key: null, storage_key: 'u/nova/secret.glb', visibility: 'private' }];
		for (const [handler, url] of [[agentPage, `/x?id=${ID}`], [agentShare, `/x?id=${ID}`]]) {
			const { html } = await get(handler, url);
			expect(meta(html, 'twitter:card')).toBe('summary_large_image');
			expect(html).not.toContain('secret.glb');
		}
	});

	it('keeps the still picture for a non-public agent opened by its share link', async () => {
		process.env.X_PLAYER_CARD_APPROVED = '1';
		sqlState.rows = [{ ...AGENT, is_public: false }];
		expect(meta((await get(agentShare, `/x?id=${ID}`)).html, 'twitter:card')).toBe('summary_large_image');
	});

	it('keeps the wallet and hire cards as pictures: their image is the point', async () => {
		process.env.X_PLAYER_CARD_APPROVED = '1';
		sqlState.rows = [AGENT];
		for (const q of ['wallet=1', 'hire=1']) {
			expect(meta((await get(agentShare, `/x?id=${ID}&${q}`)).html, 'twitter:card')).toBe('summary_large_image');
		}
	});

	it('keeps the still picture when the owner turned embedding off', async () => {
		process.env.X_PLAYER_CARD_APPROVED = '1';
		const p = defaultEmbedPolicy();
		sqlState.rows = [{ ...AGENT, embed_policy: { ...p, surfaces: { ...p.surfaces, iframe: false } } }];
		expect(meta((await get(agentPage, `/x?id=${ID}`)).html, 'twitter:card')).toBe('summary_large_image');
	});

	it('/m/:id gets the same player, pointed at its own model', () => {
		const shell = '<html><head><title>x</title></head><body></body></html>';
		const creation = { id: ID, prompt: 'a red robot', glb_url: GLB, size_bytes: 900000, status: 'done', visibility: 'public' };
		expect(meta(rewriteCreationHead(shell, creation), 'twitter:card')).toBe('summary_large_image');
		const html = rewriteCreationHead(shell, creation, 'https://three.ws', { player: true });
		expect(meta(html, 'twitter:card')).toBe('player');
		expect(new URL(meta(html, 'twitter:player')).searchParams.get('src')).toBe(GLB);
	});

	it('an on-chain agent plays its body when we host it, and never advertises a player it does not use', async () => {
		onchain.agent = { name: 'Chain Nova', chainName: 'Base', bodyURI: GLB };
		const off = (await get(onchainPage, '/x?chain=8453&id=7')).html;
		expect(meta(off, 'twitter:card')).toBe('summary_large_image');
		expect(meta(off, 'twitter:player')).toBeUndefined();
		process.env.X_PLAYER_CARD_APPROVED = '1';
		const on = (await get(onchainPage, '/x?chain=8453&id=7')).html;
		expect(meta(on, 'twitter:card')).toBe('player');
		onchain.agent = { name: 'Chain Nova', chainName: 'Base', bodyURI: 'https://evil.example/x.png' };
		expect(meta((await get(onchainPage, '/x?chain=8453&id=7')).html, 'twitter:card')).toBe('summary_large_image');
	});
});

describe('agent owners stay in control of the card', () => {
	const p = defaultEmbedPolicy();
	const withOrigins = (origins) => ({ ...p, origins });
	it('allows X for an agent whose owner never set a list', () => {
		expect(xCardAllowed(null)).toBe(true);
		expect(xCardAllowed(p)).toBe(true);
	});
	it('follows a list the owner did set', () => {
		expect(xCardAllowed(withOrigins({ mode: 'allowlist', hosts: ['example.com'] }))).toBe(false);
		expect(xCardAllowed(withOrigins({ mode: 'allowlist', hosts: ['x.com'] }))).toBe(true);
		expect(xCardAllowed(withOrigins({ mode: 'denylist', hosts: ['twitter.com'] }))).toBe(false);
		expect(xCardAllowed(withOrigins({ mode: 'denylist', hosts: ['example.com'] }))).toBe(true);
		expect(xCardAllowed({ mode: 'denylist', hosts: ['x.com'] })).toBe(false);
	});
	it('stays off when iframes are off', () => {
		expect(xCardAllowed({ ...p, surfaces: { ...p.surfaces, iframe: false } })).toBe(false);
	});
});

describe('/embed/card, the page inside the post', () => {
	it('serves an avatar with its CDN model, two moves and a way to make your own', async () => {
		sqlState.rows = [AVATAR];
		const { status, html } = await get(card, `/api/x-card?avatar=${ID}`);
		expect(status).toBe(200);
		expect(html).toContain('https://three.ws/cdn/u/nova/body.glb');
		expect(html).toMatch(/data-move="wave"/);
		expect(html).toMatch(/data-move="dance"/);
		expect(html).toMatch(/Make yours/);
		const buttons = html.match(/class="btn[^>]*>/g).filter((tag) => !tag.includes(' hidden'));
		expect(buttons).toHaveLength(3);
	});

	it('has no chat, form, microphone or camera anywhere', async () => {
		sqlState.rows = [AGENT];
		const { status, html } = await get(card, `/api/x-card?agent=${ID}`);
		expect(status).toBe(200);
		expect(html).toContain('data-move="wave"');
		expect(html).not.toMatch(/<form|<input|<textarea|getUserMedia|\/api\/chat|\/api\/agents\/talk/i);
		const src = readFileSync(new URL('../src/x-card.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/\/api\/chat|\/api\/llm|talk|getUserMedia|speech/i);
	});

	it('has no inline script or handler, which the page\'s own policy would block', async () => {
		sqlState.rows = [AVATAR];
		const { html } = await get(card, `/api/x-card?avatar=${ID}`);
		expect(html).not.toMatch(/\son[a-z]+=/i);
		expect(html).not.toMatch(/<script>|<script type="module">/);
	});

	it('lets only X frame an agent, and any site frame a public avatar', async () => {
		const framed = async (url) => {
			const res = makeRes();
			res.removeHeader = (k) => delete res.headers[k];
			res.setHeader('content-security-policy', "frame-ancestors *; base-uri 'self'");
			res.setHeader('x-frame-options', 'SAMEORIGIN');
			await card(makeReq({ url, headers: { host: 'three.ws' } }), res);
			return res;
		};
		sqlState.rows = [AGENT];
		const agent = await framed(`/api/x-card?agent=${ID}`);
		expect(agent.getHeader('content-security-policy')).toBe(
			"frame-ancestors https://x.com https://*.x.com https://twitter.com https://*.twitter.com; base-uri 'self'",
		);
		expect(agent.getHeader('x-frame-options')).toBeUndefined();
		sqlState.rows = [AVATAR];
		expect((await framed(`/api/x-card?avatar=${ID}`)).getHeader('content-security-policy')).toMatch(/^frame-ancestors \*;/);
	});

	it('escapes a hostile name in text and in the page data', async () => {
		sqlState.rows = [{ ...AVATAR, name: '</script><img src=x onerror=alert(1)>' }];
		const { html } = await get(card, `/api/x-card?avatar=${ID}`);
		expect(html).not.toContain('<img src=x');
		expect(html).not.toContain('</script><img');
	});

	it('only ever reads public rows', async () => {
		await get(card, `/api/x-card?avatar=${ID}`);
		expect(sqlState.text).toMatch(/visibility = 'public'/);
		sqlState.text = '';
		await get(card, `/api/x-card?agent=${ID}`);
		expect(sqlState.text).toMatch(/is_public = true/);
		expect(sqlState.text).toMatch(/visibility = 'public'/);
	});

	it('answers a missing one with a designed 404, a blocked one with 403, an outage with 503', async () => {
		expect((await get(card, `/api/x-card?avatar=${ID}`)).status).toBe(404);
		expect((await get(card, '/api/x-card')).status).toBe(404);
		sqlState.rows = [{ ...AGENT, embed_policy: { mode: 'denylist', hosts: ['x.com'] } }];
		const blocked = await get(card, `/api/x-card?agent=${ID}`);
		expect(blocked.status).toBe(403);
		expect(blocked.html).not.toContain('body.glb');
		sqlState.fail = true;
		expect((await get(card, `/api/x-card?avatar=${ID}`)).status).toBe(503);
	});

	it('plays a model by URL from hosts we trust and refuses every other', async () => {
		const ok = await get(card, `/api/x-card?src=${encodeURIComponent(GLB)}&title=Red%20robot`);
		expect(ok.status).toBe(200);
		expect(ok.html).toContain('Red robot');
		for (const bad of ['https://three.ws.evil.com/a.glb', 'http://three.ws/a.glb', 'javascript:alert(1)', '//evil.com/a.glb']) {
			expect((await get(card, `/api/x-card?src=${encodeURIComponent(bad)}`)).status, bad).toBe(404);
		}
	});
});

describe('headers X\'s sandboxed frame needs', () => {
	const { phase1Routes } = loadRouteTable(new URL('../vercel.json', import.meta.url).pathname);
	const route = (path, ua = 'Mozilla/5.0') =>
		resolvePhase1(phase1Routes, { headers: { 'user-agent': ua } }, new URL(path, 'https://three.ws'));

	it('/embed/card may be framed anywhere and reaches the card handler', () => {
		const r = route(`/embed/card?avatar=${ID}`);
		expect(r.path).toBe('/api/x-card');
		expect(r.headers['content-security-policy']).toMatch(/frame-ancestors \*/);
	});

	// A frame sandboxed without allow-same-origin sends `Origin: null`, so our own
	// scripts are cross-origin to it and need the header like anyone else's.
	for (const path of ['/assets/three-abc.js', '/x-card.js', '/hdri/studio.hdr', '/environments/gallery/env.hdr', '/three/draco/gltf/draco_decoder.wasm', '/animations/clips/wave.json']) {
		it(`${path} loads from an opaque origin`, () => {
			expect(route(path).headers['access-control-allow-origin']).toBe('*');
		});
	}
});

describe('links the Grok tools hand back unfurl as the model itself', () => {
	const { viewer_url } = assetLinks({ base: 'https://three.ws', glbUrl: GLB, title: 'Red robot' });
	const u = new URL(viewer_url);

	it('a crawler asking for the viewer link is sent to its own card, a person still gets the viewer', () => {
		const { phase1Routes } = loadRouteTable(new URL('../vercel.json', import.meta.url).pathname);
		const at = (url, ua) => resolvePhase1(phase1Routes, { headers: { 'user-agent': ua } }, new URL(url)).path;
		expect(at(viewer_url, 'Twitterbot/1.0')).toBe('/api/viewer-og');
		expect(at(viewer_url, 'Mozilla/5.0 Chrome/140')).toBe('/viewer.html');
		expect(at('https://three.ws/viewer', 'Twitterbot/1.0')).toBe('/viewer.html');
	});

	it('names the model, shows its own render, and plays it', async () => {
		const off = (await get(viewerPage, `/api/viewer-og${u.search}`)).html;
		expect(meta(off, 'og:title')).toMatch(/^Red robot/);
		expect(meta(off, 'og:image')).toContain(encodeURIComponent(GLB));
		expect(meta(off, 'robots')).toMatch(/noindex/);
		expect(off).toContain('location.replace("/viewer?src=');
		const on = (await get(viewerPage, `/api/viewer-og${u.search}&card=player`)).html;
		expect(meta(on, 'twitter:card')).toBe('player');
		expect(new URL(meta(on, 'twitter:player')).searchParams.get('src')).toBe(GLB);
	});

	it('will not put our name on a model from an unknown host', async () => {
		const { html } = await get(viewerPage, `/api/viewer-og?src=${encodeURIComponent('https://evil.example/a.glb')}&title=Claim%20now&card=player`);
		expect(html).not.toContain('Claim now');
		expect(meta(html, 'twitter:card')).toBe('summary_large_image');
	});
});

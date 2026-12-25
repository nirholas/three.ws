import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_GROUPS, NAV_LINKS } from '../public/nav-data.js';
import { DOMAINS, FALLBACK, buildCatalog, classify, extraPages, groupsFor, pathOnly, searchCatalog } from '../src/hub/domains.js';
import {
	LIVE_FRAMES,
	MAX_TABS,
	activateTab,
	bootState,
	closeTab,
	emptyState,
	hashPath,
	isFramablePath,
	liveTabIds,
	openTab,
	restore,
	serialize,
	tabKey,
	updateTab,
} from '../src/hub/tabs.js';
import { assistantApps } from '../src/hub/assist.js';
import { WALL_FETCH, WALL_SIZE, shorten, wallTiles } from '../src/hub/gallery.js';
import { parseActions, systemPrompt } from '../src/desktop/assistant/logic.js';

const catalog = buildCatalog(NAV_GROUPS);

describe('hub domains against the real menu', () => {
	it('places every menu destination in a real domain and group', () => {
		expect(catalog.length).toBeGreaterThan(100);
		for (const it of catalog) {
			const d = DOMAINS.find((x) => x.id === it.domain);
			expect(d, `${it.href} resolved to unknown domain ${it.domain}`).toBeTruthy();
			expect(d.groups.some((g) => g.label === it.group), `${it.href} resolved to unknown group ${it.group}`).toBe(true);
		}
	});

	it('leaves nothing on the fallback: a new menu section must be added to src/hub/domains.js', () => {
		expect(catalog.filter((it) => it.fallback).map((it) => `${it.sectionKey} ${it.href}`)).toEqual([]);
	});

	it('has no empty domain and no dead pin', () => {
		const paths = new Set(catalog.map((it) => pathOnly(it.href)));
		for (const d of DOMAINS) {
			expect(catalog.some((it) => it.domain === d.id), `${d.id} is empty`).toBe(true);
			expect(paths.has(d.start), `${d.id} starts at ${d.start}, which the menu does not list`).toBe(true);
			for (const g of d.groups) {
				for (const p of g.paths || []) expect(paths.has(p), `${d.id}/${g.label} pins ${p}, which the menu does not list`).toBe(true);
				if (g.label !== FALLBACK.group) {
					expect(catalog.some((it) => it.domain === d.id && it.group === g.label), `${d.id}/${g.label} is empty`).toBe(true);
				}
			}
		}
	});

	it('keeps the four pillars where a visitor expects them', () => {
		const at = (href) => catalog.find((it) => it.href === href)?.domain;
		expect(at('/forge')).toBe('create');
		expect(at('/image-to-3d')).toBe('create');
		expect(at('/chat')).toBe('agents');
		expect(at('/create-agent')).toBe('agents');
		expect(at('/trading')).toBe('trade');
		expect(at('/launch')).toBe('trade');
		expect(at('/coins')).toBe('markets');
		expect(at('/defi')).toBe('defi');
		expect(at('/yields')).toBe('defi');
		expect(at('/portfolio')).toBe('wallet');
		expect(at('/three-token')).toBe('wallet');
	});

	it('lets a pinned path beat its menu section, ignoring query and trailing slash', () => {
		expect(classify('/defi/', 'Launch/Intelligence')).toEqual({ domain: 'defi', group: 'Yields and protocols' });
		expect(classify('/coins?sort=volume', 'Launch/Intelligence')).toEqual({ domain: 'markets', group: 'Market data' });
		expect(classify('/brand-new', 'Shiny/New section')).toBe(FALLBACK);
	});

	it('groups a domain in its declared order and drops empty groups', () => {
		const groups = groupsFor(catalog, 'create');
		expect(groups.map((g) => g.label)).toEqual(['Start', 'Generate and edit', 'Capture', 'Libraries']);
		expect(groupsFor(catalog, 'explore').some((g) => g.label === FALLBACK.group)).toBe(false);
		expect(groupsFor(catalog, 'nope')).toEqual([]);
	});

	it('is linked from the site header, and lists only tools it can frame', () => {
		expect(NAV_LINKS.some((l) => l.href === '/hub'), 'the header must link to /hub').toBe(true);
		const listed = catalog.filter((it) => isFramablePath(it.href));
		expect(listed.some((it) => pathOnly(it.href) === '/hub' || pathOnly(it.href) === '/')).toBe(false);
		for (const d of DOMAINS) expect(listed.some((it) => pathOnly(it.href) === d.start), d.id).toBe(true);
	});

	it('drops external links, duplicates and untitled items', () => {
		const c = buildCatalog([
			{ label: 'Build', columns: [{ label: '3D & avatars', items: [{ title: 'A', href: '/a' }, { title: 'A again', href: '/a' }, { title: 'Out', href: 'https://example.com' }, { title: 'Proto', href: '//evil.example' }, { href: '/untitled' }] }] },
		]);
		expect(c.map((it) => it.href)).toEqual(['/a']);
		expect(c[0]).toMatchObject({ domain: 'create', group: 'Generate and edit', fallback: false });
	});
});

describe('hub search', () => {
	it('ranks a title prefix above a description hit', () => {
		const hits = searchCatalog('text', catalog);
		expect(hits[0].href).toBe('/forge');
	});
	it('needs every term to match', () => {
		expect(searchCatalog('wallet portfolio', catalog)[0].href).toBe('/portfolio');
		expect(searchCatalog('wallet zzzznope', catalog)).toEqual([]);
		expect(searchCatalog('   ', catalog)).toEqual([]);
	});
	it('respects the limit', () => {
		expect(searchCatalog('a', catalog, 5)).toHaveLength(5);
	});
	it('adds product pages the menu does not list, once each', () => {
		const features = {
			sections: [
				{ pages: [{ path: '/', title: 'Home', job: 'explore' }, { path: '/forge', title: 'Forge', job: 'make' }, { path: '/wardrobe', title: 'Wardrobe', description: 'Dress it', job: 'animate' }, { path: '/blog/post', title: 'Post', job: null }] },
				{ pages: [{ path: '/wardrobe/', title: 'Wardrobe again', job: 'animate' }, { path: 'https://x.example', title: 'Out', job: 'make' }] },
			],
		};
		expect(extraPages(features, catalog).map((p) => p.href)).toEqual(['/wardrobe']);
		expect(extraPages(null, catalog)).toEqual([]);
	});
});

describe('hub tabs', () => {
	const open = (s, path, title = path) => openTab(s, { path, title });

	it('only frames same-origin paths that are not shells', () => {
		expect(isFramablePath('/forge')).toBe(true);
		expect(isFramablePath('/coin-intel?tab=scout')).toBe(true);
		for (const bad of ['/', '/hub', '/hub/', '/hub?x=1', '//evil.example', 'https://evil.example', 'javascript:alert(1)', '/a\\b', '/a\nb', '', null]) {
			expect(isFramablePath(bad), String(bad)).toBe(false);
		}
	});

	it('focuses an existing tab instead of opening it twice', () => {
		let s = open(emptyState(), '/forge');
		s = open(s, '/markets');
		s = open(s, '/forge/#top');
		expect(s.tabs.map((t) => t.path)).toEqual(['/forge', '/markets']);
		expect(s.active).toBe(s.tabs[0].id);
		expect(tabKey('/coin-intel?tab=scout')).not.toBe(tabKey('/coin-intel'));
	});

	it('refuses an unframable path', () => {
		const s = open(emptyState(), '/forge');
		expect(open(s, 'https://evil.example')).toBe(s);
		expect(open(s, '/hub')).toBe(s);
	});

	it('evicts the stalest tab over the cap, never the new one', () => {
		let s = emptyState();
		for (let i = 0; i < MAX_TABS; i++) s = open(s, `/p${i}`);
		s = activateTab(s, s.tabs[0].id);
		s = open(s, '/extra');
		expect(s.tabs).toHaveLength(MAX_TABS);
		expect(s.tabs.some((t) => t.path === '/p1')).toBe(false);
		expect(s.tabs.some((t) => t.path === '/p0')).toBe(true);
		expect(s.tabs.at(-1).path).toBe('/extra');
		expect(s.active).toBe(s.tabs.at(-1).id);
	});

	it('moves to the right neighbour, then left, then Home when the active tab closes', () => {
		let s = open(open(open(emptyState(), '/a'), '/b'), '/c');
		const [a, b, c] = s.tabs.map((t) => t.id);
		s = activateTab(s, b);
		s = closeTab(s, b);
		expect(s.active).toBe(c);
		s = closeTab(s, c);
		expect(s.active).toBe(a);
		s = closeTab(s, a);
		expect(s.active).toBe(null);
		expect(s.tabs).toEqual([]);
	});

	it('keeps the active tab when another one closes', () => {
		let s = open(open(emptyState(), '/a'), '/b');
		const [a, b] = s.tabs.map((t) => t.id);
		s = closeTab(s, a);
		expect(s.active).toBe(b);
		expect(closeTab(s, 'missing')).toBe(s);
	});

	it('keeps the active frame and the most recent ones loaded', () => {
		let s = emptyState();
		for (const p of ['/a', '/b', '/c', '/d', '/e', '/f']) s = open(s, p);
		s = activateTab(s, s.tabs[0].id);
		const live = liveTabIds(s);
		expect(live).toHaveLength(LIVE_FRAMES);
		expect(live[0]).toBe(s.tabs[0].id);
		expect(live).toContain(s.tabs[5].id);
		expect(live).not.toContain(s.tabs[1].id);
		expect(liveTabIds(activateTab(s, null), 2)).toHaveLength(2);
	});

	it('follows a framed page as it navigates, but not out to a shell', () => {
		let s = open(emptyState(), '/forge', 'Forge');
		const id = s.tabs[0].id;
		s = updateTab(s, id, { path: '/forge?share=1', title: ' Shared model ' });
		expect(s.tabs[0]).toMatchObject({ path: '/forge?share=1', title: 'Shared model' });
		expect(updateTab(s, id, { path: '/hub', title: '' })).toBe(s);
	});

	it('round-trips through storage', () => {
		let s = open(open(open(emptyState(), '/a', 'A'), '/b', 'B'), '/c', 'C');
		s = activateTab(s, s.tabs[1].id);
		const back = restore(JSON.parse(JSON.stringify(serialize(s))));
		expect(back.tabs.map((t) => [t.path, t.title])).toEqual([['/a', 'A'], ['/b', 'B'], ['/c', 'C']]);
		expect(back.tabs.find((t) => t.id === back.active).path).toBe('/b');
		const home = restore(serialize(activateTab(s, null)));
		expect(home.active).toBe(null);
		expect(home.tabs).toHaveLength(3);
	});

	it('starts a plain /hub visit on Home with the saved tabs kept, and a deep link on its tab', () => {
		const saved = JSON.parse(JSON.stringify(serialize(open(open(emptyState(), '/forge', 'Forge'), '/sign-language', 'Sign Language'))));
		const paths = (s) => s.tabs.map((t) => t.path);
		const plain = bootState(saved, '');
		expect(plain.active).toBe(null);
		expect(paths(plain)).toEqual(['/forge', '/sign-language']);
		const reload = bootState(saved, '#/sign-language');
		expect(paths(reload)).toEqual(['/forge', '/sign-language']);
		expect(reload.tabs.find((t) => t.id === reload.active).title).toBe('Sign Language');
		const fresh = bootState(null, '#/markets');
		expect(fresh.tabs.find((t) => t.id === fresh.active).path).toBe('/markets');
		expect(bootState(saved, '#/hub').active).toBe(null);
	});

	it('drops a corrupt or hostile stored blob', () => {
		expect(restore(null)).toEqual(emptyState());
		expect(restore({ v: 99, tabs: [{ path: '/a' }] })).toEqual(emptyState());
		expect(restore({ v: 1, tabs: 'nope' })).toEqual(emptyState());
		const s = restore({ v: 1, tabs: [{ path: 'https://evil.example' }, null, { path: '/ok', title: 7 }, { path: '/hub' }], active: 0 });
		expect(s.tabs.map((t) => [t.path, t.title])).toEqual([['/ok', '/ok']]);
		expect(s.active).toBe(null);
	});

	it('reads a tab deep link from the hash only', () => {
		expect(hashPath('#/forge?prompt=a%20cat')).toBe('/forge?prompt=a cat');
		expect(hashPath('#/markets')).toBe('/markets');
		for (const bad of ['', '#', '#section', '#//evil.example', '#/hub', '#/']) expect(hashPath(bad), bad).toBe(null);
	});
});

describe('hub assistant bridge', () => {
	const apps = assistantApps(catalog);

	it('teaches the assistant every domain start first, each one framable', () => {
		expect(apps.slice(0, DOMAINS.length).map((a) => a.href)).toEqual(DOMAINS.map((d) => d.start));
		expect(new Set(apps.map((a) => a.id)).size).toBe(apps.length);
		for (const a of apps) {
			expect(a.id, a.href).toMatch(/^[\w/.-]+$/);
			expect(isFramablePath(a.href), a.href).toBe(true);
			expect(a.desc.length, a.id).toBeLessThanOrEqual(56);
		}
	});

	it('fits every domain start inside the prompt the chat API accepts', () => {
		const p = systemPrompt(apps, { place: 'the three.ws Hub' });
		expect(p.length).toBeLessThanOrEqual(2000);
		expect(p).toContain('built into the three.ws Hub');
		for (const d of DOMAINS) expect(p, d.id).toContain(`\n${d.start.slice(1)}: `);
	});

	it('only surfaces ids the reply parser will accept', () => {
		const known = apps.map((a) => a.id);
		const r = parseActions(`Start here. [[open:${known[0]}]] [[open:defi]] [[open:not-a-page]]`, known);
		expect(r.actions).toEqual([known[0], 'defi']);
	});
});

describe('hub page owns its own navigation', () => {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const read = (p) => readFileSync(resolve(root, p), 'utf8');

	it('is excluded from the site-wide click interceptor, which would replace the Hub with the tool', () => {
		// The view-transitions script takes every internal link click in the capture
		// phase and navigates the document. In the Hub a link opens a tab instead.
		const plugin = read('vite.config.js').split("name: 'view-transitions'")[1].split('if (EMBED_FILES.has(filename)) return [];')[0];
		expect(plugin).toContain("'hub.html'");
	});

	it('turns off the site-wide palette so Ctrl+K belongs to the Hub search', () => {
		expect(read('pages/hub.html')).toContain('<meta name="atlas" content="off" />');
	});
});

describe('hub wall of real creations', () => {
	const id = (n) => `089e45cd-e2fc-4d6a-91db-${String(n).padStart(12, '0')}`;
	const creation = (n, over = {}) => ({
		id: id(n),
		prompt: 'a locksmith in a utility vest with many small pockets over a plain shirt',
		preview_image_url: `https://three.ws/cdn/forge/b709e282b7d8/${id(n)}.jpg`,
		...over,
	});

	it('turns the gallery feed into tiles that open the model page in a Hub tab', () => {
		const tiles = wallTiles({ enabled: true, creations: [creation(1)] });
		expect(tiles).toEqual([
			{
				id: id(1),
				href: `/m/${id(1)}`,
				img: `https://three.ws/cdn/forge/b709e282b7d8/${id(1)}.jpg`,
				title: 'A locksmith in a utility vest with many small pockets over a plain shirt',
				tab: 'A locksmith in a utility...',
				prompt: 'a locksmith in a utility vest with many small pockets over a plain shirt',
			},
		]);
		expect(isFramablePath(tiles[0].href)).toBe(true);
	});

	it('fills the wall and no more, skipping repeats', () => {
		const creations = Array.from({ length: WALL_FETCH }, (_, i) => creation(i % 20));
		const tiles = wallTiles({ creations });
		expect(tiles).toHaveLength(WALL_SIZE);
		expect(new Set(tiles.map((t) => t.id)).size).toBe(WALL_SIZE);
	});

	it('drops a creation whose id, preview or prompt cannot be shown safely', () => {
		const bad = [
			creation(1, { id: '../../login' }),
			creation(2, { id: 'javascript:alert(1)' }),
			creation(3, { preview_image_url: 'javascript:alert(1)' }),
			creation(4, { preview_image_url: 'http://three.ws/a.jpg' }),
			creation(5, { preview_image_url: '//elsewhere.example/a.jpg' }),
			creation(6, { preview_image_url: 'https://three.ws/a.jpg" onerror="x' }),
			creation(7, { preview_image_url: null }),
			creation(8, { prompt: '   ' }),
			null,
			'nope',
		];
		expect(wallTiles({ creations: bad })).toEqual([]);
		expect(wallTiles({ creations: [creation(9, { preview_image_url: '/cdn/forge/a.jpg' })] })).toHaveLength(1);
	});

	it('survives a feed that is off, empty or not the shape it expects', () => {
		for (const payload of [null, undefined, {}, { enabled: false }, { creations: null }, { creations: 'x' }, []]) {
			expect(wallTiles(payload)).toEqual([]);
		}
	});

	it('shortens at a word boundary and leaves short text alone', () => {
		expect(shorten('a brass key', 30)).toBe('a brass key');
		expect(shorten('  a   brass\n key  ', 30)).toBe('a brass key');
		const cut = shorten('a persian archer in a layered patterned tunic with a soft cap', 30);
		expect(cut.length).toBeLessThanOrEqual(30);
		expect(cut).toBe('a persian archer in a...');
	});
});

/**
 * Community avatar search (api/_lib/public-avatar-search.js) through the real
 * SQL in searchPublicAvatars (api/_lib/avatars.js) on an in-process Postgres,
 * and through search_catalog (api/_mcp/tools/library.js), which now searches
 * the curated catalog and the public avatars together.
 *
 * The case that started it: a public avatar named "santa claus" (slug
 * "santa-claus") at three.ws/avatars/8e049253-... that search_catalog could
 * not find, because it only searched the curated CC0 catalog.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null, fail: false }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: (...args) => {
			if (holder.fail) throw new Error('database unreachable');
			return holder.db.sql(...args);
		},
	};
});

// The curated catalog is R2 manifests; a fixed stand-in keeps this test off
// the network. A character carries its own upstream `source`.
const catalogCalls = vi.hoisted(() => []);
vi.mock('../api/_lib/asset-catalog.js', async (importActual) => {
	const actual = await importActual();
	const chair = {
		id: 'object:wooden_chair',
		kind: 'object',
		name: 'wooden_chair',
		title: 'Wooden Chair',
		categories: ['furniture'],
		tags: ['chair', 'wood'],
		license: 'CC0',
		url: 'https://cdn.test/objects/wooden_chair.glb',
		thumb: null,
		bytes: 1000,
		format: 'glb',
	};
	const knight = {
		id: 'character:knight',
		kind: 'character',
		name: 'knight',
		title: 'Knight',
		categories: ['fantasy'],
		tags: ['knight', 'armor'],
		license: 'CC0',
		url: 'https://cdn.test/characters/knight.glb',
		thumb: null,
		bytes: 2000,
		format: 'glb',
		rigged: true,
		source: 'upstream-library',
	};
	return {
		...actual,
		searchCatalog: vi.fn(async (opts) => {
			catalogCalls.push(opts);
			const q = String(opts.q || '').toLowerCase();
			const items = [chair, knight].filter(
				(i) =>
					!q ||
					q
						.split(/\s+/)
						.every((w) => i.tags.includes(w) || i.title.toLowerCase().includes(w)),
			);
			return {
				items,
				matched: items.length,
				relaxed: false,
				total: 837,
				offset: opts.offset || 0,
				next_offset: null,
				facets: { kinds: {}, categories: [], tags: [] },
			};
		}),
	};
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
delete process.env.PUBLIC_BASE_URL;

const {
	searchTokens,
	normalizeSearchText,
	avatarMatchesQuery,
	avatarTextConditions,
	publicAvatarHit,
	publicAvatarRecord,
	avatarPageUrl,
} = await import('../api/_lib/public-avatar-search.js');
const { searchPublicAvatars } = await import('../api/_lib/avatars.js');
const { toolDefs: libraryDefs } = await import('../api/_mcp/tools/library.js');
const { toolDefs: avatarDefs } = await import('../api/_mcp/tools/avatars.js');

const searchCatalogTool = libraryDefs.find((d) => d.name === 'search_catalog');
const searchPublicAvatarsTool = avatarDefs.find((d) => d.name === 'search_public_avatars');

const SANTA_ID = '8e049253-19d4-4127-9122-26b77e4b51f0';
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

// [id, owner, name, slug, description, alt_text, tags, visibility, deleted, source_meta]
const ROWS = [
	[
		SANTA_ID,
		OWNER,
		'santa claus',
		'santa-claus',
		null,
		null,
		[],
		'public',
		false,
		{ is_rigged: true },
	],
	[
		'8e049253-0000-4000-8000-000000000002',
		OWNER,
		'Santa Claus (draft)',
		'santa-claus-draft',
		null,
		null,
		[],
		'private',
		false,
		{},
	],
	[
		'8e049253-0000-4000-8000-000000000003',
		OWNER,
		'santa_claus_unlisted',
		'santa-claus-unlisted',
		null,
		null,
		['santa'],
		'unlisted',
		false,
		{},
	],
	[
		'8e049253-0000-4000-8000-000000000004',
		OTHER,
		'Holiday Elf',
		'holiday-elf',
		'A small elf.',
		null,
		['christmas', 'santa_helper'],
		'public',
		false,
		{},
	],
	[
		'8e049253-0000-4000-8000-000000000005',
		OTHER,
		'Father Christmas',
		'father-christmas',
		null,
		'A jolly Santa Claus in a red suit',
		[],
		'public',
		false,
		{},
	],
	[
		'8e049253-0000-4000-8000-000000000006',
		OTHER,
		'santa claus old',
		'santa-claus-old',
		null,
		null,
		[],
		'public',
		true,
		{},
	],
	[
		'8e049253-0000-4000-8000-000000000007',
		OTHER,
		'Percent Bot',
		'percent-bot',
		'made of 100x cotton',
		null,
		[],
		'public',
		false,
		{},
	],
];
const PUBLIC_LIVE = ROWS.filter((r) => r[7] === 'public' && !r[8]).map((r) => r[0]);
const NOT_PUBLIC = ROWS.filter((r) => r[7] !== 'public' || r[8]).map((r) => r[0]);

beforeAll(async () => {
	holder.db = createPgliteSql({ pg: new PGlite() });
	await holder.db.sql(
		`create table avatars (
			id uuid primary key, owner_id uuid, slug text, name text, description text,
			storage_key text, thumbnail_key text, alt_text text, model_category text,
			appearance jsonb, appearance_hash text, baked_storage_key text, baked_at timestamptz,
			size_bytes bigint, content_type text, source text, source_meta jsonb, fork_count int,
			visibility text, tags text[], view_count int, version int,
			created_at timestamptz, updated_at timestamptz, deleted_at timestamptz
		)`,
		[],
	);
	await holder.db.sql(
		`create table agent_identities (
			id uuid, avatar_id uuid, owner_id uuid, user_id uuid, wallet_address text,
			meta jsonb, deleted_at timestamptz, created_at timestamptz
		)`,
		[],
	);
	let n = 0;
	for (const [id, owner, name, slug, description, alt, tags, visibility, deleted, meta] of ROWS) {
		n += 1;
		await holder.db.sql(
			`insert into avatars (id, owner_id, name, slug, description, alt_text, tags, visibility, deleted_at, source_meta,
			                      storage_key, thumbnail_key, size_bytes, content_type, model_category, created_at)
			 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1000, 'model/gltf-binary', 'avatar', $13)`,
			[
				id,
				owner,
				name,
				slug,
				description,
				alt,
				tags,
				visibility,
				deleted ? new Date().toISOString() : null,
				JSON.stringify(meta),
				`u/${owner}/${slug}/x.glb`,
				`u/${owner}/${slug}/thumb.webp`,
				new Date(Date.UTC(2026, 11, n)).toISOString(),
			],
		);
	}
});

beforeEach(() => {
	holder.fail = false;
	catalogCalls.length = 0;
});

const ids = (list) => list.map((a) => a.id).sort();

describe('query normalization', () => {
	it('folds case, spaces, hyphens and underscores into the same words', () => {
		expect(searchTokens('santa claus')).toEqual(['santa', 'claus']);
		expect(searchTokens('Santa-Claus')).toEqual(['santa', 'claus']);
		expect(searchTokens('  SANTA__claus -- ')).toEqual(['santa', 'claus']);
		expect(searchTokens('')).toEqual([]);
		expect(searchTokens(undefined)).toEqual([]);
		expect(normalizeSearchText('santa-claus_v2')).toBe('santa claus v2');
	});

	it('matches every word across name, slug, description, tags and alt text', () => {
		const santa = { name: 'santa claus', slug: 'santa-claus', tags: [] };
		for (const q of ['santa claus', 'santa-claus', 'Santa_Claus', 'santa', 'CLAUS'])
			expect(avatarMatchesQuery(santa, q)).toBe(true);
		expect(avatarMatchesQuery(santa, 'santa reindeer')).toBe(false);
		expect(avatarMatchesQuery({ name: 'x', slug: 'santa-claus' }, 'santa claus')).toBe(true);
		expect(avatarMatchesQuery({ name: 'x', tags: ['santa_claus'] }, 'santa claus')).toBe(true);
		expect(
			avatarMatchesQuery({ name: 'x', alt_text: 'Santa Claus waving' }, 'santa claus'),
		).toBe(true);
		expect(avatarMatchesQuery({ name: 'x', description: 'jolly santa' }, 'santa')).toBe(true);
	});

	it('escapes LIKE wildcards in the bound patterns', () => {
		const params = [];
		const conds = avatarTextConditions('100% a_b', params);
		expect(conds).toHaveLength(3);
		expect(params).toEqual(['%100\\%%', '%a%', '%b%']);
		expect(conds[0]).toContain('like $1');
	});
});

describe('public projection', () => {
	const row = {
		id: SANTA_ID,
		owner_id: OWNER,
		storage_key: 'u/owner/santa/x.glb',
		name: 'santa claus',
		slug: 'santa-claus',
		visibility: 'public',
		model_url: 'https://cdn.test/santa.glb',
		thumbnail_url: 'https://cdn.test/santa.webp',
		model_category: 'avatar',
		tags: ['christmas'],
		source_meta: { is_rigged: true, prompt: 'secret prompt' },
		agent_solana_address: 'So1anaAddr',
		agent_wallet_address: '0xabc',
	};

	it('search_catalog hits carry only allowlisted public fields', () => {
		const hit = publicAvatarHit(row);
		expect(hit).toEqual({
			source: 'public_avatar',
			id: SANTA_ID,
			name: 'santa claus',
			slug: 'santa-claus',
			description: null,
			page_url: `https://three.ws/avatars/${SANTA_ID}`,
			model_url: 'https://cdn.test/santa.glb',
			thumbnail_url: 'https://cdn.test/santa.webp',
			model_category: 'avatar',
			is_rigged: true,
			tags: ['christmas'],
		});
	});

	it('never projects a private or unlisted row, even if one reaches it', () => {
		expect(publicAvatarHit({ ...row, visibility: 'private' })).toBeNull();
		expect(publicAvatarHit({ ...row, visibility: 'unlisted' })).toBeNull();
		expect(publicAvatarHit({ ...row, visibility: undefined })).toBeNull();
		expect(publicAvatarRecord({ ...row, visibility: 'private' }, OWNER)).toBeNull();
		expect(publicAvatarRecord({ ...row, visibility: 'unlisted' }, null)).toBeNull();
	});

	it('search_public_avatars rows lose the owner id and storage key unless the caller owns them', () => {
		const stranger = publicAvatarRecord(row, OTHER);
		expect(stranger).not.toHaveProperty('owner_id');
		expect(stranger).not.toHaveProperty('storage_key');
		expect(stranger).toMatchObject({
			source: 'public_avatar',
			page_url: `https://three.ws/avatars/${SANTA_ID}`,
		});
		expect(publicAvatarRecord(row, null)).not.toHaveProperty('owner_id');
		expect(publicAvatarRecord(row, OWNER)).toHaveProperty('owner_id', OWNER);
	});

	it('builds the page url on three.ws', () => {
		expect(avatarPageUrl(SANTA_ID)).toBe(`https://three.ws/avatars/${SANTA_ID}`);
	});
});

describe('searchPublicAvatars on real SQL', () => {
	it('finds the public "santa claus" avatar by phrase, slug spelling, single word and alt text', async () => {
		const santaPlusAlt = [SANTA_ID, '8e049253-0000-4000-8000-000000000005'].sort();
		expect(ids((await searchPublicAvatars({ q: 'santa claus' })).avatars)).toEqual(
			santaPlusAlt,
		);
		expect(ids((await searchPublicAvatars({ q: 'santa-claus' })).avatars)).toEqual(
			santaPlusAlt,
		);
		expect(ids((await searchPublicAvatars({ q: 'Santa_Claus' })).avatars)).toEqual(
			santaPlusAlt,
		);
		// "santa" alone also reaches the elf through its "santa_helper" tag.
		expect(ids((await searchPublicAvatars({ q: 'santa' })).avatars)).toEqual(
			[...santaPlusAlt, '8e049253-0000-4000-8000-000000000004'].sort(),
		);
	});

	it('never returns private, unlisted or deleted avatars', async () => {
		for (const q of ['santa', 'santa claus', 'draft', 'unlisted', 'old', undefined]) {
			const found = ids((await searchPublicAvatars({ q, limit: 100 })).avatars);
			for (const hidden of NOT_PUBLIC) expect(found).not.toContain(hidden);
		}
		expect(ids((await searchPublicAvatars({ limit: 100 })).avatars)).toEqual(
			[...PUBLIC_LIVE].sort(),
		);
	});

	it('treats % in a query as a literal character', async () => {
		expect((await searchPublicAvatars({ q: '100%' })).avatars).toEqual([]);
		expect(ids((await searchPublicAvatars({ q: '100x' })).avatars)).toEqual([
			'8e049253-0000-4000-8000-000000000007',
		]);
	});
});

describe('search_catalog searches the catalog and public avatars', () => {
	const req = { headers: { host: 'three.ws' } };
	const anon = { userId: null };

	it('finds "santa claus" among public avatars by default, labeled and linked', async () => {
		const r = await searchCatalogTool.handler({ q: 'santa claus' }, anon, req);
		const sc = r.structuredContent;
		expect(sc.scope).toBe('all');
		expect(sc.items).toEqual([]);
		const santa = sc.public_avatars.find((a) => a.id === SANTA_ID);
		expect(santa).toEqual({
			source: 'public_avatar',
			id: SANTA_ID,
			name: 'santa claus',
			slug: 'santa-claus',
			description: null,
			page_url: `https://three.ws/avatars/${SANTA_ID}`,
			model_url: expect.any(String),
			thumbnail_url: expect.any(String),
			model_category: 'avatar',
			is_rigged: true,
			tags: [],
		});
		expect(r.content[0].text).toContain(`https://three.ws/avatars/${SANTA_ID}`);
		expect(r.content[0].text).toContain('No catalog items match "santa claus"');
	});

	it('finds it for "santa" and "santa-claus" too', async () => {
		for (const q of ['santa', 'santa-claus']) {
			const r = await searchCatalogTool.handler({ q }, anon, req);
			expect(r.structuredContent.public_avatars.map((a) => a.id)).toContain(SANTA_ID);
		}
	});

	it('never returns private or unlisted avatars, or owner data', async () => {
		const r = await searchCatalogTool.handler(
			{ q: 'santa', limit: 50 },
			{ userId: OWNER },
			req,
		);
		const found = r.structuredContent.public_avatars;
		for (const hidden of NOT_PUBLIC) expect(found.map((a) => a.id)).not.toContain(hidden);
		for (const hit of found) {
			expect(hit.source).toBe('public_avatar');
			for (const key of [
				'owner_id',
				'storage_key',
				'source_meta',
				'visibility',
				'agent_solana_address',
				'agent_wallet_address',
			]) {
				expect(hit).not.toHaveProperty(key);
			}
			expect(hit.model_url || '').not.toMatch(/X-Amz-Signature|presign/i);
		}
	});

	it("labels catalog items and keeps a character's own source under catalog_source", async () => {
		const r = await searchCatalogTool.handler({ q: 'knight' }, anon, req);
		const [knight] = r.structuredContent.items;
		expect(knight).toMatchObject({
			id: 'character:knight',
			source: 'catalog',
			catalog_source: 'upstream-library',
		});
		const chair = (await searchCatalogTool.handler({ q: 'chair' }, anon, req)).structuredContent
			.items[0];
		expect(chair.source).toBe('catalog');
		expect(chair).not.toHaveProperty('catalog_source');
	});

	it('scope "catalog" searches only the curated catalog', async () => {
		const r = await searchCatalogTool.handler(
			{ q: 'santa claus', scope: 'catalog' },
			anon,
			req,
		);
		expect(r.structuredContent.public_avatars).toEqual([]);
		expect(r.structuredContent.scope).toBe('catalog');
		expect(catalogCalls).toHaveLength(1);
		expect(r.content[0].text).not.toContain('public community avatar');
		// The pre-scope response shape is all still there.
		for (const key of [
			'ok',
			'items',
			'matched',
			'relaxed',
			'total',
			'offset',
			'next_offset',
			'facets',
		])
			expect(r.structuredContent).toHaveProperty(key);
	});

	it('scope "public_avatars" skips the catalog', async () => {
		const r = await searchCatalogTool.handler(
			{ q: 'santa', scope: 'public_avatars' },
			anon,
			req,
		);
		expect(catalogCalls).toHaveLength(0);
		expect(r.structuredContent.items).toEqual([]);
		expect(r.structuredContent.public_avatars.map((a) => a.id)).toContain(SANTA_ID);
	});

	it('keeps catalog-only filters and bare browsing on the catalog', async () => {
		for (const args of [
			{ q: 'santa', kind: 'animation' },
			{ q: 'santa', category: 'furniture' },
			{ q: 'santa', offset: 12 },
			{},
		]) {
			const r = await searchCatalogTool.handler(args, anon, req);
			expect(r.structuredContent.public_avatars).toEqual([]);
		}
	});

	it('still answers from the catalog when the avatar database is down', async () => {
		holder.fail = true;
		const r = await searchCatalogTool.handler({ q: 'chair' }, anon, req);
		expect(r.structuredContent.items.map((i) => i.id)).toEqual(['object:wooden_chair']);
		expect(r.structuredContent.public_avatars).toEqual([]);
		expect(r.structuredContent.public_avatars_unavailable).toBe(true);
		expect(r.isError).toBeUndefined();
	});

	it('caps a signed-out caller at 10 public avatars', async () => {
		const spy = vi.spyOn(holder.db, 'sql');
		await searchCatalogTool.handler({ q: 'santa', limit: 50 }, anon, req);
		const limits = spy.mock.calls
			.map((c) => c[1])
			.filter(Array.isArray)
			.map((p) => p[p.length - 1]);
		spy.mockRestore();
		// searchPublicAvatars asks for one row past the page to detect "more".
		expect(limits).toEqual([11]);
	});
});

describe('search_public_avatars applies the same match and projection', () => {
	it('finds santa by slug spelling and strips owner data for a stranger', async () => {
		const r = await searchPublicAvatarsTool.handler(
			{ q: 'santa-claus', limit: 50 },
			{ userId: OTHER },
		);
		const found = r.structuredContent.avatars;
		expect(found.map((a) => a.id)).toContain(SANTA_ID);
		for (const hidden of NOT_PUBLIC) expect(found.map((a) => a.id)).not.toContain(hidden);
		const santa = found.find((a) => a.id === SANTA_ID);
		expect(santa).toMatchObject({
			source: 'public_avatar',
			page_url: `https://three.ws/avatars/${SANTA_ID}`,
		});
		expect(santa).not.toHaveProperty('owner_id');
		expect(santa).not.toHaveProperty('storage_key');
		expect(r.content[0].text).toContain(`page https://three.ws/avatars/${SANTA_ID}`);
	});
});

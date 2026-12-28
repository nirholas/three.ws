// The model library end to end on a real Postgres (PGlite): who sees a listing,
// who gets the original file, and what a visitor is sent instead. Storage is an
// in-memory private bucket; the preview, the render and the mesh checks are real.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const h = vi.hoisted(() => ({ db: null }));
process.env.MODEL_SALES_ENABLED = 'true';
process.env.JWT_SECRET ||= 'test-jwt-secret-0123456789abcdef0123456789';

vi.mock('../api/_lib/db.js', async (original) => ({
	...(await original()),
	sql: Object.assign((...a) => h.db.sql(...a), { transaction: (q) => h.db.sql.transaction(q) }),
}));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));

h.db = createPgliteSql();
const { createModelListingsHandler } = await import('../api/model-listings.js');
const { plateUrl, previewUrl, previewTokenValid, priceAtomics, publishListing } = await import('../api/_lib/model-listings.js');
const { buildSlicerLink } = await import('../src/slicer-handoff.js');
const { makePreview, previewTarget } = await import('../api/_lib/model-preview.js');
const privateStore = await import('../api/_lib/private-store.js');

const migration = (name) => readFileSync(new URL(`../api/_lib/migrations/${name}.sql`, import.meta.url), 'utf8');

/** A closed, textured, named sphere, dense enough to be worth protecting. */
async function sphere(rings = 80, texturePx = 1024) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const positions = [];
	const uvs = [];
	const indices = [];
	const cols = rings * 2;
	for (let r = 0; r <= rings; r += 1) {
		for (let c = 0; c <= cols; c += 1) {
			const [a, b] = [(Math.PI * r) / rings, (2 * Math.PI * c) / cols];
			positions.push(0.05 * Math.sin(a) * Math.cos(b), 0.05 * Math.cos(a), 0.05 * Math.sin(a) * Math.sin(b));
			uvs.push(c / cols, r / rings);
		}
	}
	for (let r = 0; r < rings; r += 1) {
		for (let c = 0; c < cols; c += 1) {
			const i = r * (cols + 1) + c;
			if (r > 0) indices.push(i, i + 1, i + cols + 1);
			if (r < rings - 1) indices.push(i + 1, i + cols + 2, i + cols + 1);
		}
	}
	const png = await sharp({ create: { width: texturePx, height: texturePx, channels: 3, background: '#b5532d' } }).png().toBuffer();
	const material = doc.createMaterial('SecretMaterial').setBaseColorTexture(doc.createTexture('secret.png').setImage(new Uint8Array(png)).setMimeType('image/png'));
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
		.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(indices)).setBuffer(buffer))
		.setMaterial(material);
	doc.createScene().addChild(doc.createNode('SecretName').setMesh(doc.createMesh('SecretMesh').addPrimitive(prim)).setExtras({ author: 'secret' }));
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

function memoryStore() {
	const files = new Map();
	return {
		files,
		presignPrivateUpload: async (key) => `https://private.test/${key}`,
		presignPrivateDownload: async (key, { filename }) => `https://private.test/${key}?as=${filename}`,
		privateSize: async (key) => files.get(key)?.length ?? null,
		getPrivate: async (key) => files.get(key),
		putPrivate: async (key, body) => void files.set(key, Buffer.from(body)),
		deletePrivate: async (key) => void files.delete(key),
	};
}

const clear = async () => ({ verdict: 'clear', categories: [], csam: false, reasons: [] });
const SELLER = randomUUID();
const BUYER = randomUUID();
let model;
let store;
let as;
let screen;

async function call(method, path = '', body, headers = {}) {
	const m = /^\/([0-9a-f-]{36})(?:\/(\w+))?(\?.*)?$/.exec(path);
	const plate = /^\/plates\/([\w-]+)\/(.+)$/.exec(path);
	const query = plate ? `?op=plate&token=${plate[1]}&file=${plate[2]}` : m ? `?id=${m[1]}${m[2] ? `&op=${m[2]}` : ''}${m[3] ? `&${m[3].slice(1)}` : ''}` : path;
	const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
	Object.assign(req, { method, url: `/api/model-listings${query}`, headers: { 'content-type': 'application/json', ...headers }, socket: { remoteAddress: '203.0.113.9' } });
	const chunks = [];
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		removeHeader(k) { delete this.headers[k.toLowerCase()]; },
		end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); this.writableEnded = true; },
	};
	const handler = createModelListingsHandler({
		who: async () => ({ user: as ? { id: as } : null }),
		store,
		publish: (row, deps) => publishListing(row, { ...deps, screen, alert: async () => {} }),
	});
	await handler(req, res);
	const raw = Buffer.concat(chunks);
	const isJson = /json/.test(res.headers['content-type'] || '');
	return { status: res.statusCode, headers: res.headers, raw, body: isJson ? JSON.parse(raw) : null };
}

const DRAFT = { title: 'Dragon vase', description: 'A vase.', category: 'home', access: 'free', license: 'cc-by', owns_rights: true };

async function listed(fields = {}) {
	as = SELLER;
	const made = await call('POST', '', { ...DRAFT, ...fields });
	expect(made.status).toBe(201);
	store.files.set(made.body.upload_url.replace('https://private.test/', ''), model);
	const out = await call('POST', `/${made.body.id}/publish`);
	expect(out.body).toMatchObject({ status: 'live' });
	return made.body.id;
}

const buy = (id, status = 'confirmed') =>
	h.db.sql`
		insert into asset_purchases (buyer_user_id, item_type, item_id, seller_user_id, status, reference, amount, currency_mint, payout_address, expires_at)
		values (${BUYER}, 'model', ${id}, ${SELLER}, ${status}, ${randomUUID()}, 1, 'm', 'p', now() + interval '30 minutes')
	`;

beforeAll(async () => {
	await h.db.exec(`
		create table users (id uuid primary key, username text, display_name text, is_admin boolean not null default false, deleted_at timestamptz);
		create table agent_payout_wallets (user_id uuid, chain text, is_default boolean, approved_at timestamptz, effective_at timestamptz);
		create table platform_fee_events (source text not null check (source in ('pump_trade')));
	`);
	await h.db.exec(migration('20260523140000_create_asset_prices_and_purchases'));
	await h.db.exec(migration('20261227120000_model_listings'));
	await h.db.sql`insert into users (id, username, display_name) values (${SELLER}, 'maker', 'Maker'), (${BUYER}, 'buyer', 'Buyer')`;
	model = await sphere();
}, 60_000);

beforeEach(async () => {
	await h.db.exec('delete from model_listings; delete from asset_prices; delete from asset_purchases;');
	store = memoryStore();
	screen = clear;
	as = null;
});

describe('the preview a visitor is sent', () => {
	it('is a much rougher copy with small textures and no names', async () => {
		const out = await makePreview(model);
		expect(out.faces).toBeGreaterThan(20_000);
		expect(out.previewFaces).toBeLessThanOrEqual(previewTarget(out.faces) * 1.05);
		expect(out.close).toBe(false);
		expect(Buffer.from(out.glb).toString('latin1')).not.toMatch(/secret/i);
		const doc = await new NodeIO().registerExtensions((await import('@gltf-transform/extensions')).ALL_EXTENSIONS).readBinary(out.glb);
		expect(Math.max(...doc.getRoot().listTextures()[0].getSize())).toBeLessThanOrEqual(512);
	});

	it('says so when a model is too simple to hide', async () => {
		expect((await makePreview(await sphere(6, 64))).close).toBe(true);
	});

	it('refuses a file that is not a model', async () => {
		await expect(makePreview(Buffer.from('not a model at all'))).rejects.toMatchObject({ code: 'invalid_model' });
	});
});

describe('the private bucket', () => {
	it('never falls back to the public one', async () => {
		vi.stubEnv('S3_ENDPOINT', 'https://s3.test');
		vi.stubEnv('S3_ACCESS_KEY_ID', 'a');
		vi.stubEnv('S3_SECRET_ACCESS_KEY', 'b');
		vi.stubEnv('S3_BUCKET', 'public');
		for (const name of ['', '  ', 'public']) {
			vi.stubEnv('S3_PRIVATE_BUCKET', name);
			await expect(privateStore.putPrivate('k', Buffer.from('x'), 'text/plain')).rejects.toMatchObject({ code: 'storage_unavailable' });
			expect(() => privateStore.presignPrivateUpload('k', 'text/plain')).toThrow(/not set up/);
		}
		vi.stubEnv('S3_PRIVATE_BUCKET', 'secret');
		const link = new URL(await privateStore.presignPrivateDownload('a/b.glb', { filename: 'My "vase".glb' }));
		expect(link.href).toContain('secret');
		expect(link.searchParams.get('response-content-disposition')).toBe('attachment; filename="My-vase-.glb"');
		vi.unstubAllEnvs();
	});
});

describe('while selling is switched off', () => {
	it('takes free models, refuses a price, and offers nothing for sale', async () => {
		const sold = await listed({ access: 'paid', price_usd: 3 });
		const free = await listed();
		vi.stubEnv('MODEL_SALES_ENABLED', '');
		try {
			as = SELLER;
			expect((await call('POST', '', { ...DRAFT, access: 'paid', price_usd: 3 })).body.error).toBe('sales_closed');
			expect((await call('PATCH', `/${free}`, { access: 'paid', price_usd: 3 })).body.error).toBe('sales_closed');
			expect((await call('GET', '?mine=1')).body.sales_open).toBe(false);
			expect((await call('POST', '', DRAFT)).status).toBe(201);
			as = null;
			expect((await call('GET')).body.sales_open).toBe(false);
			expect((await call('GET', `/${sold}`)).body).toMatchObject({ for_sale: false, can_download: false });
			expect((await call('POST', `/${free}/download`)).status).toBe(200);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe('listing a model', () => {
	it('needs an account and a statement of rights', async () => {
		expect((await call('POST', '', DRAFT)).status).toBe(401);
		as = SELLER;
		expect((await call('POST', '', { ...DRAFT, owns_rights: undefined })).body.error).toBe('rights_required');
		expect((await call('POST', '', { ...DRAFT, title: ' ' })).status).toBe(400);
		expect((await call('POST', '', { ...DRAFT, access: 'paid' })).status).toBe(400);
		expect((await call('POST', '', { ...DRAFT, access: 'print_only' })).status).toBe(400);
	});

	it('is invisible until checked, then live, and never shows a storage key', async () => {
		as = SELLER;
		const { body } = await call('POST', '', DRAFT);
		as = null;
		expect((await call('GET', `/${body.id}`)).status).toBe(404);
		as = SELLER;
		expect((await call('POST', `/${body.id}/publish`)).body.error).toBe('file_missing');
		const uploadKey = body.upload_url.replace('https://private.test/', '');
		store.files.set(uploadKey, model);
		expect((await call('POST', `/${body.id}/publish`)).body.status).toBe('live');
		expect(store.files.has(uploadKey)).toBe(false);
		expect((await call('POST', `/${body.id}/publish`)).status).toBe(409);

		as = null;
		const seen = await call('GET', `/${body.id}`);
		expect(seen.body.listing).toMatchObject({ title: 'Dragon vase', access: 'free', license: 'cc-by', size_mm: [100, 100, 100], creator: { username: 'maker' } });
		expect(seen.raw.toString()).not.toMatch(/original\.glb|uploads\/|_key/);
		const thumb = await call('GET', `/${body.id}/thumb`);
		expect((await sharp(thumb.raw).metadata()).format).toBe('webp');
	}, 60_000);

	it('sends a bad file back to draft with the reason', async () => {
		as = SELLER;
		const { body } = await call('POST', '', DRAFT);
		store.files.set(body.upload_url.replace('https://private.test/', ''), Buffer.from('nope'));
		expect((await call('POST', `/${body.id}/publish`)).status).toBe(422);
		const [mine] = (await call('GET', '?mine=1')).body.listings;
		expect(mine).toMatchObject({ status: 'draft', status_note: expect.any(String) });
	});

	it('holds a model the safety check could not judge, and blocks a flagged one', async () => {
		for (const [verdict, status] of [['undecided', 'held'], ['blocked', 'blocked']]) {
			screen = async () => ({ verdict, categories: [], csam: false, reasons: [] });
			as = SELLER;
			const { body } = await call('POST', '', DRAFT);
			store.files.set(body.upload_url.replace('https://private.test/', ''), model);
			expect((await call('POST', `/${body.id}/publish`)).body.status).toBe(status);
			as = null;
			expect((await call('GET', `/${body.id}`)).status).toBe(404);
			expect((await call('POST', `/${body.id}/download`)).status).toBe(404);
			expect((await call('GET')).body.items).toHaveLength(0);
		}
	}, 60_000);

	it('refuses what we will not make', async () => {
		as = SELLER;
		const { body } = await call('POST', '', { ...DRAFT, title: 'AR-15 lower receiver' });
		store.files.set(body.upload_url.replace('https://private.test/', ''), model);
		expect((await call('POST', `/${body.id}/publish`)).status).toBe(451);
	}, 30_000);
});

describe('who gets the original', () => {
	it('anyone, when it is free', async () => {
		const id = await listed();
		as = null;
		const out = await call('POST', `/${id}/download`);
		expect(out.body.url).toMatch(/original\.glb\?as=Dragon vase\.glb/);
		expect((await call('GET', `/${id}`)).body.listing.downloads).toBe(1);
	}, 60_000);

	it('only the seller and paid buyers, when it is for sale', async () => {
		const id = await listed({ access: 'paid', price_usd: 4.99 });
		for (const user of [null, BUYER]) {
			as = user;
			const page = await call('GET', `/${id}`);
			expect(page.body).toMatchObject({ can_download: false, for_sale: false, listing: { price_usd: 4.99, license: 'personal' } });
			expect((await call('POST', `/${id}/download`)).status).toBe(402);
		}
		for (const unpaid of ['pending', 'expired', 'tipped', 'refunded']) {
			await buy(id, unpaid);
			expect((await call('POST', `/${id}/download`)).status).toBe(402);
		}
		await buy(id);
		expect((await call('POST', `/${id}/download`)).status).toBe(200);
		expect((await call('GET', '?mine=1')).body.purchases.map((p) => p.id)).toEqual([id]);
		as = SELLER;
		expect((await call('POST', `/${id}/download`)).status).toBe(200);
	}, 60_000);

	it('nobody but the owner, when it is to look at only', async () => {
		const id = await listed({ access: 'view_only' });
		as = BUYER;
		expect((await call('GET', `/${id}`)).body).toMatchObject({ can_download: false, preview_url: expect.any(String) });
		expect((await call('POST', `/${id}/download`)).status).toBe(403);
	}, 60_000);

	it('buyers keep it after the seller takes the listing down', async () => {
		const id = await listed({ access: 'paid', price_usd: 2 });
		await buy(id);
		as = SELLER;
		expect((await call('DELETE', `/${id}`)).status).toBe(200);
		as = null;
		expect((await call('GET', `/${id}`)).status).toBe(404);
		as = BUYER;
		expect((await call('POST', `/${id}/download`)).status).toBe(200);
	}, 60_000);

	it('an unsold listing is deleted with its files', async () => {
		const id = await listed();
		expect((await call('DELETE', `/${id}`)).status).toBe(200);
		expect(store.files.size).toBe(0);
	}, 60_000);
});

describe('preview links', () => {
	it('serve only the rough copy, only for a while, only to our own page', async () => {
		const id = await listed({ access: 'paid', price_usd: 3 });
		as = null;
		const path = (await call('GET', `/${id}`)).body.preview_url.replace('/api/model-listings', '');
		const got = await call('GET', path);
		expect(got.status).toBe(200);
		expect(got.headers['cache-control']).toContain('no-store');
		expect(got.raw.length).toBeLessThan(model.length / 4);
		expect((await call('GET', path, undefined, { 'sec-fetch-dest': 'document' })).status).toBe(403);
		expect((await call('GET', path, undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
		expect((await call('GET', `/${id}/preview`)).status).toBe(403);
	}, 60_000);

	it('are bound to one listing and one time', () => {
		const [a, b] = [randomUUID(), randomUUID()];
		const token = previewUrl(a).split('t=')[1];
		expect(previewTokenValid(a, token)).toBe(true);
		expect(previewTokenValid(b, token)).toBe(false);
		expect(previewTokenValid(a, token, Date.now() + 601_000)).toBe(false);
		expect(previewTokenValid(a, token.replace(/^\d+/, (n) => String(Number(n) + 500)))).toBe(false);
	});
});

describe('browsing and editing', () => {
	it('searches, counts categories and pages', async () => {
		await listed({ title: 'Oak bowl', category: 'home' });
		const paid = await listed({ title: 'Toy car', category: 'toys', access: 'paid', price_usd: 1 });
		as = null;
		const all = await call('GET', '?sort=new&limit=1');
		expect(all.body).toMatchObject({ next_offset: 1, categories: { home: 1, toys: 1, art: 0 } });
		expect((await call('GET', '?q=CAR')).body.items.map((i) => i.id)).toEqual([paid]);
		expect((await call('GET', '?q=%25')).body.items).toHaveLength(0);
		const free = (await call('GET', '?access=free&category=toys')).body;
		expect(free.items).toHaveLength(0);
		expect(free.categories).toMatchObject({ home: 1, toys: 0 });
	}, 60_000);

	it('lets only the owner change it, and turning it free drops the price', async () => {
		const id = await listed({ access: 'paid', price_usd: 5 });
		as = BUYER;
		expect((await call('PATCH', `/${id}`, { price_usd: 1 })).status).toBe(403);
		expect((await call('DELETE', `/${id}`)).status).toBe(403);
		expect((await call('POST', `/${id}/block`)).status).toBe(404);
		as = SELLER;
		expect((await call('PATCH', `/${id}`, { price_usd: 7.5 })).body.listing.price_usd).toBe(7.5);
		expect((await call('PATCH', `/${id}`, { access: 'free', license: 'cc0' })).body.listing).toMatchObject({ price_usd: null, license: 'cc0' });
		const [price] = await h.db.sql`select is_active from asset_prices where item_id = ${id}`;
		expect(price.is_active).toBe(false);
	}, 60_000);

	it('counts one like per person', async () => {
		const id = await listed();
		as = BUYER;
		await call('POST', `/${id}/like`, { liked: true });
		expect((await call('POST', `/${id}/like`, { liked: true })).body.likes).toBe(1);
		expect((await call('GET', `/${id}`)).body.liked).toBe(true);
		expect((await call('POST', `/${id}/like`, { liked: false })).body.likes).toBe(0);
	}, 60_000);

	it('turns dollars into exact USDC units', () => {
		expect(priceAtomics(4.99)).toBe('4990000');
		expect(priceAtomics(0.5)).toBe('500000');
		for (const bad of [0, 0.49, 10_001, NaN, '5', undefined]) expect(() => priceAtomics(bad)).toThrow(/Set a price/);
	});
});

describe('plates of a private model', () => {
	it('open through a link a slicer accepts, for that one file and for an hour', async () => {
		const key = `print/job/${'a'.repeat(32)}/plate-1.3mf`;
		await store.putPrivate(key, 'plate one');
		await store.putPrivate(key.replace('plate-1', 'plate-2'), 'plate two');
		const url = plateUrl(key);
		expect(buildSlicerLink('bambu', url)).toMatch(/plate-1\.3mf$/);
		const path = new URL(url).pathname.replace('/api/model-listings', '');
		const ok = await call('GET', path);
		expect([ok.status, ok.raw.toString(), ok.headers['content-type']]).toEqual([200, 'plate one', 'model/3mf']);
		expect(ok.headers['content-disposition']).toBe('attachment; filename="plate-1.3mf"');
		expect((await call('GET', path.replace('plate-1', 'plate-2'))).status).toBe(403);
		expect((await call('GET', path.replace('plate-1.3mf', '..%2Foriginal.glb'))).status).toBe(403);
		const old = new URL(plateUrl(key, Date.now() - 3_700_000)).pathname.replace('/api/model-listings', '');
		expect((await call('GET', old)).status).toBe(403);
	});
});

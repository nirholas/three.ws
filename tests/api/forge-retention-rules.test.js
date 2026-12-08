/**
 * Forge retention rules, against the production schema (work order 172, task 6
 * and task 2).
 *
 * Nothing deletes a Forge model by age. Bytes go in three ways only: a person
 * deletes the creation (deleteCreation), the quality stage retires the attempt
 * that lost its better-of comparison (retireAttempt), and the purge cron retries
 * objects a delete could not remove while storage was down (drainStoragePurges).
 * These tests prove the two automatic paths cannot remove a model that is kept,
 * paid for, public, viewed, or referenced by a remix, an avatar or an outside
 * listing; that no path removes an object another live creation still uses; that
 * a removal takes the record and its files together; and that a job is never
 * marked done while its result points at a provider's temporary link.
 *
 * The database is PGlite carrying schema.sql plus every migration, so every
 * query runs as it would on Neon. Object storage is an in-memory map behind the
 * same four calls forge-store makes; the provider is a stubbed fetch.
 */
import { beforeAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const h = vi.hoisted(() => ({ db: null, objects: new Map(), puts: [], failWhen: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: (strings, ...values) => {
			if (h.failWhen && Array.isArray(strings) && h.failWhen(strings.join(' '))) {
				return Promise.reject(Object.assign(new Error('connection terminated'), { code: 'ECONNRESET' }));
			}
			return h.db.sql(strings, ...values);
		},
	};
});
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		objectStorageConfigured: () => true,
		putObject: async ({ key, body, verify }) => {
			h.puts.push({ key, verify: verify === true });
			h.objects.set(key, Buffer.from(body));
		},
		deleteObject: async (key) => {
			h.objects.delete(key);
		},
		listObjectsPage: async ({ prefix }) => ({
			objects: [...h.objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
			nextToken: null,
		}),
	};
});
// The provider hosts below are fictional, so the per-hop DNS check would fail on
// them before the stubbed fetch is reached.
vi.mock('../../api/_lib/ssrf-guard.js', () => ({
	assertSafePublicUrl: async () => {},
	SsrfBlockedError: class SsrfBlockedError extends Error {},
}));
vi.mock('../../api/_lib/auto-provenance.js', () => ({ autoCredentialForBytes: async () => null }));

Object.assign(process.env, {
	DATABASE_URL: process.env.DATABASE_URL || 'postgres://pglite.test/db',
	S3_ENDPOINT: 'https://s3.example.com',
	S3_BUCKET: 'test-bucket',
	S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
	S3_ACCESS_KEY_ID: 'test-key',
	S3_SECRET_ACCESS_KEY: 'test-secret',
});

const FOX_GLB = readFileSync(resolve(process.cwd(), 'public/avatars/fox.glb'));
const ORIGIN = 'https://three.ws';
const CK = 'c0ffee0123456789abcdef';

let store;
let retention;
let purges;

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	h.db = createPgliteSql({ pg });
	store = await import('../../api/_lib/forge-store.js');
	retention = await import('../../api/_lib/forge-retention.js');
	purges = await import('../../api/_lib/forge-storage-purges.js');
}, 900_000);

beforeEach(() => {
	h.objects.clear();
	h.puts.length = 0;
	h.failWhen = null;
});
afterEach(() => {
	vi.unstubAllGlobals();
});

/** Ledger rows point at payments, users and agents this test does not need. */
async function withoutForeignKeys(fn) {
	await h.db.sql`set session_replication_role = replica`;
	try {
		return await fn();
	} finally {
		await h.db.sql`set session_replication_role = origin`;
	}
}

/** A finished creation with its mesh and preview in storage. */
async function creation(over = {}) {
	const id = over.id || randomUUID();
	const prefix = `forge/${CK.slice(0, 12)}/${id}`;
	const row = {
		visibility: 'unlisted',
		status: 'done',
		glb_key: `${prefix}.glb`,
		glb_url: `${ORIGIN}/cdn/${prefix}.glb`,
		preview_key: `${prefix}.webp`,
		preview_image_url: `${ORIGIN}/cdn/${prefix}.webp`,
		source_image_keys: null,
		view_count: 0,
		x402_tx_sig: null,
		parent_creation_id: null,
		created_at: new Date().toISOString(),
		replicate_job_id: null,
		...over,
	};
	await h.db.sql`
		insert into forge_creations (
			id, client_key, prompt, status, visibility, glb_key, glb_url, preview_key,
			preview_image_url, source_image_keys, view_count, x402_tx_sig,
			parent_creation_id, created_at, replicate_job_id
		) values (
			${id}, ${CK}, 'a brass teapot', ${row.status}, ${row.visibility}, ${row.glb_key}, ${row.glb_url},
			${row.preview_key}, ${row.preview_image_url},
			${row.source_image_keys ? JSON.stringify(row.source_image_keys) : null}::jsonb,
			${row.view_count}, ${row.x402_tx_sig}, ${row.parent_creation_id}::uuid, ${row.created_at}::timestamptz,
			${row.replicate_job_id}
		)
	`;
	for (const k of [row.glb_key, row.preview_key, ...(row.source_image_keys || [])]) {
		if (k) h.objects.set(k, Buffer.from(`bytes of ${k}`));
	}
	return { id, ...row };
}

async function rowExists(id) {
	const rows = await h.db.sql`select 1 from forge_creations where id = ${id}::uuid`;
	return rows.length === 1;
}

describe('retireAttempt removes a fresh, unclaimed attempt: record and files together', () => {
	it('deletes the row and every object it owns, leaving nothing orphaned', async () => {
		const c = await creation();
		h.objects.set(`forge/thumb/${c.id}.webp`, Buffer.from('thumb'));
		h.objects.set(`variants/512/${c.preview_key}.etag1.webp`, Buffer.from('variant'));
		expect(await retention.retentionHolds(c.id)).toEqual([]);
		await expect(store.retireAttempt({ id: c.id })).resolves.toBe(true);
		expect(await rowExists(c.id)).toBe(false);
		expect([...h.objects.keys()].filter((k) => k.includes(c.id))).toEqual([]);
	});
});

// One case per protected category: the hold is reported, the retire is refused,
// and both the record and its files are still there afterwards.
const PROTECTED = [
	['public', 'listed publicly', async () => creation({ visibility: 'public' })],
	['public', 'in the seeded catalogue (visibility unset)', async () => creation({ visibility: null })],
	['viewed', 'whose model page was opened', async () => creation({ view_count: 1 })],
	[
		'viewed',
		'with a comment on it',
		async () => {
			const c = await creation();
			await withoutForeignKeys(() => h.db.sql`insert into forge_comments (id, creation_id, user_id, body) values (${randomUUID()}::uuid, ${c.id}::uuid, ${randomUUID()}::uuid, 'love it')`);
			return c;
		},
	],
	[
		'kept',
		'kept with a pay-to-keep payment',
		async () => {
			const c = await creation();
			await withoutForeignKeys(
				() => h.db.sql`
					insert into forge_consumption_redemptions (payment_id, action, ref_id, job_id)
					values (${randomUUID()}::uuid, 'forge.keep.standard', 'nonce-keep', ${c.id})
				`,
			);
			return c;
		},
	],
	['paid', 'paid for over x402', async () => creation({ x402_tx_sig: '5vQxSyntheticSignature1111111111111111111111111111111111111111' })],
	[
		'paid',
		'charged to account credits',
		async () => {
			const c = await creation();
			await withoutForeignKeys(
				() => h.db.sql`
					insert into credit_ledger (user_id, kind, amount_usd, balance_after, action, idempotency_key, meta)
					values (${randomUUID()}::uuid, 'spend', -0.25, 4.75, 'forge.high', ${`spend-${c.id}`},
						${JSON.stringify({ creation_id: c.id })}::jsonb)
				`,
			);
			return c;
		},
	],
	[
		'paid',
		'bought as a paid High generation',
		async () => {
			const c = await creation();
			await withoutForeignKeys(
				() => h.db.sql`insert into forge_high_redemptions (payment_id, ref_id, job_id) values (${randomUUID()}::uuid, 'nonce-high', ${c.id})`,
			);
			return c;
		},
	],
	[
		'paid',
		'exported as a paid Game-Ready package',
		async () => {
			const c = await creation();
			await withoutForeignKeys(
				() => h.db.sql`
					insert into forge_consumption_redemptions (payment_id, action, ref_id, job_id)
					values (${randomUUID()}::uuid, 'forge.gameready', 'nonce-gr', ${c.id})
				`,
			);
			return c;
		},
	],
	[
		'remixed',
		'that a remix names as its parent',
		async () => {
			const c = await creation();
			await creation({ parent_creation_id: c.id });
			return c;
		},
	],
	[
		'avatar',
		'that a live avatar was saved from',
		async () => {
			const c = await creation();
			await withoutForeignKeys(
				() => h.db.sql`
					insert into avatars (owner_id, slug, name, storage_key, size_bytes, source_meta)
					values (${randomUUID()}::uuid, ${`teapot-${c.id.slice(0, 8)}`}, 'Teapot', ${`u/x/${c.id}.glb`}, 1024,
						${JSON.stringify({ source_glb_url: c.glb_url })}::jsonb)
				`,
			);
			return c;
		},
	],
	[
		'published',
		'listed on Sketchfab, where embeds of it live',
		async () => {
			const c = await creation();
			await h.db.sql`insert into sketchfab_uploads (creation_id, status, sketchfab_uid) values (${c.id}::uuid, 'live', 'sf-uid-1')`;
			return c;
		},
	],
	[
		'published',
		'crowned a Forge-Off board winner',
		async () => {
			const c = await creation();
			await h.db.sql`insert into forge_board_winners (week_start, creation_id, votes) values (${'2026-11-30'}::date, ${c.id}::uuid, 9)`;
			return c;
		},
	],
	['aged', 'older than the retire window', async () => creation({ created_at: new Date(Date.now() - 7 * 3600_000).toISOString() })],
];

describe('retireAttempt never removes a model someone has a claim on', () => {
	for (const [hold, label, make] of PROTECTED) {
		it(`keeps a model ${label} (${hold})`, async () => {
			const c = await make();
			expect(await retention.retentionHolds(c.id)).toContain(hold);
			await expect(store.retireAttempt({ id: c.id })).resolves.toBe(false);
			expect(await rowExists(c.id)).toBe(true);
			expect(h.objects.has(c.glb_key)).toBe(true);
			expect(h.objects.has(c.preview_key)).toBe(true);
		});
	}

	it('keeps the model when its holds cannot be read', async () => {
		const c = await creation();
		h.failWhen = (text) => text.includes('hold_public');
		expect(await retention.retentionHolds(c.id)).toEqual(['unverified']);
		await expect(store.retireAttempt({ id: c.id })).resolves.toBe(false);
		h.failWhen = null;
		expect(await rowExists(c.id)).toBe(true);
		expect(h.objects.has(c.glb_key)).toBe(true);
	});
});

describe('no deletion removes an object another live creation still uses', () => {
	it('a retired quality-stage loser takes its own mesh but not the photo the winner was made from', async () => {
		const upload = `forge/uploads/${CK.slice(0, 12)}/photo-${randomUUID()}.jpg`;
		const loser = await creation({ source_image_keys: [upload] });
		const winner = await creation({ source_image_keys: [upload], preview_key: null, preview_image_url: `${ORIGIN}/cdn/${upload}` });
		h.objects.set(`variants/512/${upload}.etag2.webp`, Buffer.from('variant of the photo'));
		await expect(store.retireAttempt({ id: loser.id })).resolves.toBe(true);
		expect(await rowExists(loser.id)).toBe(false);
		expect(h.objects.has(loser.glb_key)).toBe(false);
		expect(h.objects.has(upload)).toBe(true);
		expect(h.objects.has(`variants/512/${upload}.etag2.webp`)).toBe(true);
		expect(await rowExists(winner.id)).toBe(true);
		expect(h.objects.has(winner.glb_key)).toBe(true);
	});

	it('an owner delete keeps a shared upload until the last creation using it is deleted', async () => {
		const upload = `forge/uploads/${CK.slice(0, 12)}/photo-${randomUUID()}.png`;
		const first = await creation({ source_image_keys: [upload] });
		const second = await creation({ source_image_keys: [upload] });
		await expect(store.deleteCreation({ id: first.id, clientKey: CK })).resolves.toBe('deleted');
		expect(h.objects.has(first.glb_key)).toBe(false);
		expect(h.objects.has(upload)).toBe(true);
		await expect(store.deleteCreation({ id: second.id, clientKey: CK })).resolves.toBe('deleted');
		expect(h.objects.has(upload)).toBe(false);
	});

	it('a remix that starts from its parent preview keeps that preview when the parent is deleted', async () => {
		const parent = await creation();
		const remix = await creation({ parent_creation_id: parent.id, source_image_keys: [parent.preview_key] });
		await expect(store.deleteCreation({ id: parent.id, clientKey: CK })).resolves.toBe('deleted');
		expect(h.objects.has(parent.glb_key)).toBe(false);
		expect(h.objects.has(parent.preview_key)).toBe(true);
		expect(await rowExists(remix.id)).toBe(true);
	});

	it('the purge cron skips a queued object a live creation references, and stops blocking it on /cdn/', async () => {
		const live = await creation();
		const orphan = `forge/${CK.slice(0, 12)}/${randomUUID()}.glb`;
		h.objects.set(orphan, Buffer.from('orphan'));
		h.objects.set(`variants/512/${live.preview_key}.etag3.webp`, Buffer.from('variant'));
		await purges.queueStoragePurges({
			entries: [
				{ target: live.glb_key, kind: 'object' },
				{ target: `variants/512/${live.preview_key}.`, kind: 'prefix' },
				{ target: orphan, kind: 'object' },
			],
		});
		const out = await purges.drainStoragePurges({ limit: 50 });
		expect(out.storageDown).toBe(false);
		expect(h.objects.has(orphan)).toBe(false);
		expect(h.objects.has(live.glb_key)).toBe(true);
		expect(h.objects.has(`variants/512/${live.preview_key}.etag3.webp`)).toBe(true);
		expect(await purges.isPurgePending(live.glb_key)).toBe(false);
		const [entry] = await h.db.sql`select purged_at, last_error from forge_storage_purges where target = ${live.glb_key}`;
		expect(entry.purged_at).not.toBeNull();
		expect(entry.last_error).toMatch(/live creation/);
	});
});

describe('a job is marked done only once its files are verifiably in our storage', () => {
	const PROVIDER_GLB = 'https://replicate.delivery/xezq/out-0.glb';
	const PROVIDER_PREVIEW = 'https://replicate.delivery/xezq/ref-0.webp';

	function stubProvider({ glb = 200, preview = 200 } = {}) {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url) => {
				const u = String(url);
				const status = u.endsWith('.glb') ? glb : preview;
				if (status !== 200) return new Response('expired', { status });
				const body = u.endsWith('.glb') ? FOX_GLB : Buffer.from('RIFF\0\0\0\0WEBPVP8 ');
				return new Response(body, { status: 200, headers: { 'content-type': u.endsWith('.glb') ? 'model/gltf-binary' : 'image/webp' } });
			}),
		);
	}

	async function pending(previewUrl) {
		const job = `job-${randomUUID()}`;
		const c = await creation({ status: 'generating', glb_key: null, glb_url: null, preview_key: null, preview_image_url: previewUrl, replicate_job_id: job });
		return { ...c, job };
	}

	async function readRow(id) {
		const [r] = await h.db.sql`select status, glb_url, preview_image_url, preview_key from forge_creations where id = ${id}::uuid`;
		return r;
	}

	it('stores both files with a storage-verified checksum before writing done', async () => {
		stubProvider();
		const c = await pending(PROVIDER_PREVIEW);
		const out = await store.materializeCreation({ replicateJobId: c.job, clientKey: CK, glbUrl: PROVIDER_GLB, cleanup: false, derivePbr: false });
		expect(out.glbUrl.startsWith(`${ORIGIN}/cdn/forge/`)).toBe(true);
		const row = await readRow(c.id);
		expect(row.status).toBe('done');
		expect(row.preview_image_url.startsWith(`${ORIGIN}/cdn/forge/`)).toBe(true);
		expect(h.puts.length).toBe(2);
		expect(h.puts.every((p) => p.verify)).toBe(true);
	});

	it('never leaves an expiring provider preview link on a done row', async () => {
		stubProvider({ preview: 404 });
		const c = await pending(PROVIDER_PREVIEW);
		const out = await store.materializeCreation({ replicateJobId: c.job, clientKey: CK, glbUrl: PROVIDER_GLB, cleanup: false, derivePbr: false });
		expect(out.previewImageUrl ?? null).toBeNull();
		const row = await readRow(c.id);
		expect(row.status).toBe('done');
		expect(row.glb_url.startsWith(`${ORIGIN}/cdn/forge/`)).toBe(true);
		// Null lets the poster step and the thumbnail backfill give it a real image.
		expect(row.preview_image_url).toBeNull();
	});

	it('keeps a reference image that already lives in our own storage when the copy fails', async () => {
		stubProvider({ preview: 404 });
		const own = `${ORIGIN}/cdn/forge/refs/${randomUUID()}.webp`;
		const c = await pending(own);
		await store.materializeCreation({ replicateJobId: c.job, clientKey: CK, glbUrl: PROVIDER_GLB, cleanup: false, derivePbr: false });
		const row = await readRow(c.id);
		expect(row.status).toBe('done');
		expect(row.preview_image_url).toBe(own);
	});

	it('does not mark the job done when the mesh cannot be copied from the provider', async () => {
		stubProvider({ glb: 410 });
		const c = await pending(null);
		const out = await store.materializeCreation({ replicateJobId: c.job, clientKey: CK, glbUrl: PROVIDER_GLB, cleanup: false, derivePbr: false });
		expect(out).toBeNull();
		const row = await readRow(c.id);
		expect(row.status).not.toBe('done');
		expect(row.glb_url).toBeNull();
	});
});

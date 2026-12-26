// The owner's library reads (listOwnCreations, listOwnUnfinished, ownGenerationActivity) on the real
// production schema (PGlite with every migration), so the SQL itself is proven:
// another account's rows never appear, every visibility of the owner's own does,
// failed and running attempts are reported truthfully, a stalled job reads as
// failed, and an attempt another lane already re-ran stays out.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args), databaseConfigured: () => true };
});
vi.mock('../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, objectStorageConfigured: () => true };
});
process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let store;
let owner;
let other;

async function user(email) {
	const [u] = await holder.db.sql`insert into users (email, display_name) values (${email}, ${email.split('@')[0]}) returning id`;
	return u.id;
}

async function creation({ userId, prompt, status = 'done', visibility = 'unlisted', minutesAgo = 1, supersededBy = null }) {
	const id = randomUUID();
	const glb = status === 'done' ? `https://three.ws/cdn/forge/abc/${id}.glb` : null;
	await holder.db.sql`
		insert into forge_creations (id, client_key, user_id, prompt, glb_url, status, visibility, superseded_by, created_at)
		values (${id}, ${'ck-' + userId}, ${userId}, ${prompt}, ${glb}, ${status}, ${visibility}, ${supersededBy},
			now() - (${minutesAgo} * interval '1 minute'))
	`;
	return id;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	store = await import('../api/_lib/forge-store.js');
	owner = await user('owner-lib@example.test');
	other = await user('other-lib@example.test');
}, 120_000);

describe('listOwnCreations on the production schema', () => {
	it('lists every visibility of the owner\'s finished models and nothing of anyone else\'s', async () => {
		const pub = await creation({ userId: owner, prompt: 'a public lamp', visibility: 'public', minutesAgo: 3 });
		const unl = await creation({ userId: owner, prompt: 'an unlisted lamp', visibility: 'unlisted', minutesAgo: 2 });
		const prv = await creation({ userId: owner, prompt: 'a private lamp', visibility: 'private', minutesAgo: 1 });
		await creation({ userId: other, prompt: 'someone else', visibility: 'public', minutesAgo: 1 });
		await creation({ userId: owner, prompt: 'still cooking', status: 'generating', minutesAgo: 1 });

		const rows = await store.listOwnCreations({ userId: owner, limit: 48 });
		expect(rows.map((r) => r.id)).toEqual([prv, unl, pub]);
		expect(rows.map((r) => r.visibility)).toEqual(['private', 'unlisted', 'public']);
		expect(rows[0].glb_url).toMatch(/\.glb$/);
	});
});

describe('listOwnUnfinished on the production schema', () => {
	it('reports running, failed and stalled attempts, and leaves out re-run and old ones', async () => {
		const u = await user('unfinished@example.test');
		const running = await creation({ userId: u, prompt: 'a clay teapot', status: 'generating', minutesAgo: 2 });
		const stalled = await creation({ userId: u, prompt: 'auto-rig', status: 'generating', minutesAgo: 45 });
		const failed = await creation({ userId: u, prompt: 'a broken vase', status: 'failed', minutesAgo: 60 });
		const rerunWith = await creation({ userId: u, prompt: 'a rerun vase', minutesAgo: 70 });
		await creation({ userId: u, prompt: 'a rerun vase', status: 'failed', minutesAgo: 71, supersededBy: rerunWith });
		await creation({ userId: u, prompt: 'last month', status: 'failed', minutesAgo: 60 * 24 * 10 });
		await creation({ userId: other, prompt: 'not yours', status: 'failed', minutesAgo: 1 });

		const rows = await store.listOwnUnfinished({ userId: u });
		expect(rows.map((r) => r.id)).toEqual([running, stalled, failed]);
		expect(rows.map((r) => [r.status, r.stalled])).toEqual([
			['generating', false],
			['failed', true],
			['failed', false],
		]);
	});

	it('returns nothing for a caller with no account', async () => {
		expect(await store.listOwnUnfinished({ userId: null })).toEqual([]);
	});
});

describe('ownGenerationActivity on the production schema', () => {
	it('counts the week by how each request ended, once per request, for this account only', async () => {
		const u = await user('activity@example.test');
		const made = await creation({ userId: u, prompt: 'a vase', visibility: 'private', minutesAgo: 70 });
		await creation({ userId: u, prompt: 'a vase', status: 'failed', minutesAgo: 71, supersededBy: made });
		await creation({ userId: u, prompt: 'a teapot', status: 'generating', minutesAgo: 2 });
		await creation({ userId: u, prompt: 'a stalled lamp', status: 'generating', minutesAgo: 45 });
		await creation({ userId: u, prompt: 'a broken cup', status: 'failed', minutesAgo: 60 });
		await creation({ userId: u, prompt: 'last month', minutesAgo: 60 * 24 * 10 });

		const seen = await store.ownGenerationActivity({ userId: u });
		expect(seen).toMatchObject({ window_days: 7, finished: 1, running: 1, failed: 2 });
		expect(Date.now() - new Date(seen.last_at).getTime()).toBeLessThan(10 * 60_000);
	});

	it('answers zeroes for an account that never generated', async () => {
		const u = await user('fresh@example.test');
		expect(await store.ownGenerationActivity({ userId: u })).toEqual({ window_days: 7, finished: 0, running: 0, failed: 0, last_at: null });
	});
});

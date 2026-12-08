// The daily smoke run's models are tagged source = 'smoke' and kept out of
// everything that describes real use: the public galleries (showcase, archive,
// recent feed) and the lane success stats (/api/nvidia/stats, which decides
// which Forge lanes are protected). Platform background rows (showcase seeds,
// internal) stay in the galleries but are counted apart from people's jobs. Runs on the real schema (schema.sql plus
// every migration on PGlite), written through the forge's own writers.

import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

// The store only writes rows when object storage is configured too; nothing
// here touches the bucket.
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, objectStorageConfigured: () => true, cdnUrl: (key) => `https://three.ws/cdn/${key}` };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
// A configured self-hosted lane whose job rows the stats count.
process.env.GCP_TRIPOSG_URL = 'https://model-triposg-def456uvw-uc.a.run.app';

const { createCreation, runWithCreationContext, findByJob, listShowcase, listArchive, listRecentCreations, SMOKE_SOURCE } = await import(
	'../../api/_lib/forge-store.js'
);
const { buildNvidiaStats } = await import('../../api/_lib/nvidia-lanes.js');

const PROMPT = 'a small wooden toy boat with a striped sail';
const CLIENT = 'client-key-forge-smoke-tagging-01';

let sql;

// Write a row the way /api/forge does (inside the request's creation context),
// then finish it the way the completion writers leave a done row.
async function made(jobId, context, { status = 'done', backend = 'triposg' } = {}) {
	await runWithCreationContext(context, () =>
		createCreation({ clientKey: CLIENT, prompt: PROMPT, replicateJobId: jobId, backend, tier: 'draft', path: 'image' }),
	);
	if (status === 'done') {
		await sql`
			update forge_creations
			set status = 'done', completed_at = now(),
				glb_url = ${`https://three.ws/cdn/forge/test/${jobId}.glb`},
				preview_image_url = ${`https://three.ws/cdn/forge/test/${jobId}.png`}
			where replicate_job_id = ${jobId}
		`;
	} else if (status === 'failed') {
		await sql`update forge_creations set status = 'failed', completed_at = now() where replicate_job_id = ${jobId}`;
	}
	const [row] = await sql`select id, source, internal, visibility from forge_creations where replicate_job_id = ${jobId}`;
	return row;
}

describe('smoke rows are tagged and kept out of public listings and lane stats', () => {
	let seed;
	let smoke;
	let smokeFailed;

	beforeAll(async () => {
		const { pg } = await createFullSchemaDb();
		holder.db = createPgliteSql({ pg });
		sql = holder.db.sql;

		// A platform showcase seed: public by default, so it is the control row
		// every listing must show.
		seed = await made('seed-job-1', { internal: true });
		// A seed the lane failed: background work, so it counts apart from people.
		await made('seed-job-2', { internal: true }, { status: 'failed' });
		// The smoke run's model, and a failed smoke run on the same lane.
		smoke = await made('smoke-job-1', { smoke: true });
		smokeFailed = await made('smoke-job-2', { smoke: true }, { status: 'failed' });
		// A real user's two jobs on the lane: one done, one failed.
		await made('user-job-1', {});
		await made('user-job-2', {}, { status: 'failed' });
	}, 180_000);

	it('tags the smoke run internal and unlisted', () => {
		expect(smoke).toMatchObject({ source: SMOKE_SOURCE, internal: true, visibility: 'unlisted' });
		expect(smokeFailed.source).toBe('smoke');
		expect(seed).toMatchObject({ source: null, internal: true, visibility: null });
	});

	it('never lets a request body claim the smoke tag', async () => {
		const row = await made('body-claims-smoke', { source: 'smoke', visibility: 'public' });
		expect(row.source).toBeNull();
		expect(row.internal).toBe(false);
	});

	it('keeps smoke rows unlisted even when asked to be public', async () => {
		const row = await made('smoke-asks-public', { smoke: true, visibility: 'public' });
		expect(row).toMatchObject({ source: 'smoke', visibility: 'unlisted', internal: true });
		await sql`delete from forge_creations where id = ${row.id}`;
	});

	it('leaves smoke rows out of the showcase, the archive and the recent feed', async () => {
		const showcase = (await listShowcase({ limit: 24 })).map((c) => c.id);
		const archive = (await listArchive({ limit: 24 })).items.map((c) => c.id);
		const recent = (await listRecentCreations({ limit: 60 })).map((c) => c.id);
		for (const ids of [showcase, archive, recent]) {
			expect(ids).toContain(seed.id);
			expect(ids).not.toContain(smoke.id);
		}
	});

	it('leaves smoke and background rows out of the lane success stats and counts background apart', async () => {
		const stats = await buildNvidiaStats({ sql });
		const lane = stats.lanes.find((l) => l.id === 'triposg');
		// Only people's rows count toward success (the user's two jobs and the row
		// whose body claimed the tag). The smoke rows count nowhere; the two
		// showcase seeds (internal: platform background work) are shown on their
		// own so the lane's rate is what people got.
		const [all] = await sql`
			select count(*) filter (where status = 'done')::int as done,
				count(*) filter (where status = 'failed')::int as failed,
				count(*) filter (where source = 'smoke')::int as smoke
			from forge_creations where backend = 'triposg'
		`;
		expect(all).toEqual({ done: 4, failed: 3, smoke: 2 });
		expect(lane.jobs['7d']).toMatchObject({ done: 2, failed: 1, success_pct: 66.7, background: { done: 1, failed: 1 } });
		expect(stats.methodology.job_counting.background).toMatch(/internal/);
	});

	it('hands the tag to a failover successor through the stored row', async () => {
		const original = await findByJob({ replicateJobId: 'smoke-job-2', clientKey: CLIENT });
		expect(original.source).toBe('smoke');
		// The successor is written outside any request context, from the row,
		// exactly as the poll path and forge-finalize do.
		await createCreation({
			clientKey: CLIENT,
			prompt: PROMPT,
			replicateJobId: 'smoke-job-2-successor',
			backend: 'triposg',
			tier: 'draft',
			path: 'image',
			internal: original.internal === true,
			visibility: original.visibility ?? null,
			source: original.source ?? null,
		});
		const [successor] = await sql`select source, internal, visibility from forge_creations where replicate_job_id = 'smoke-job-2-successor'`;
		expect(successor).toEqual({ source: 'smoke', internal: true, visibility: 'unlisted' });
	});
});

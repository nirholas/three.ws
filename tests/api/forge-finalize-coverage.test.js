/**
 * The background finalizer (api/cron/forge-finalize.js) against real SQL.
 *
 * A Forge job nobody is watching (the tab was closed, the phone locked) is
 * finished by this cron or by nobody. These tests run the cron's real code and
 * the real forge store (createCreation, materializeCreation, markFailed,
 * reapExpiredRows) on an in-process Postgres carrying the production schema.
 * Only the boundaries are stubbed: the lane status calls, the HTTP fetch of the
 * finished GLB (it serves the shipped fox.glb), object storage, and the
 * notification and side-effect fan-out, which are spies so each test can count
 * exactly how many times a completion was announced and recorded.
 *
 * What they hold in place:
 *   - every lane that can leave a job in progress is completed unattended, each
 *     through its own way of asking for status;
 *   - lanes nothing server-side can ask are reported as such and reaped;
 *   - a job past its lane's measured maximum is failed with a reason;
 *   - the cron and the creator's own poll finishing the same job at the same
 *     moment produce one result, one stored file and at most one notification;
 *   - the tick is bounded: one at a time, a bad row does not block the rest;
 *   - a lane that says done but serves something that is not a model is not
 *     delivered as a finished model.
 */
import { beforeAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const FOX_GLB = readFileSync(resolve(process.cwd(), 'public/avatars/fox.glb'));
const HTML_PAGE = Buffer.from('<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>');

const holder = vi.hoisted(() => ({ db: null }));
const spies = vi.hoisted(() => ({
	putObject: vi.fn(async ({ key }) => ({ key })),
	recordGenerationEvent: vi.fn(async () => {}),
	notifyForgeComplete: vi.fn(),
	notifyForgeFailed: vi.fn(),
	dispatchWebhooks: vi.fn(async () => {}),
	recordDailyActivity: vi.fn(async () => {}),
	maybeAwardFirstCreation: vi.fn(async () => {}),
	enqueueCreationDescription: vi.fn(async () => {}),
	autoCredentialForBytes: vi.fn(async () => {}),
	announceIndexNow: vi.fn(),
	markLaneUnhealthy: vi.fn(async () => {}),
	markProviderCooldown: vi.fn(async () => {}),
	sendOpsAlert: vi.fn(async () => {}),
	pickRedispatchLane: vi.fn(async () => null),
	acquireLock: null,
	sessionUser: null,
}));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: Object.assign((...args) => holder.db.sql(...args), {
			transaction: (...args) => holder.db.sql.transaction(...args),
		}),
	};
});
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		putObject: (...args) => spies.putObject(...args),
		objectStorageConfigured: () => true,
		cdnUrl: (key) => `https://app.example.com/cdn/${key}`,
		publicUrl: (key) => `https://cdn.example.com/${key}`,
	};
});
vi.mock('../../api/_lib/forge-events.js', async (importActual) => ({
	...(await importActual()),
	recordGenerationEvent: (...args) => spies.recordGenerationEvent(...args),
}));
vi.mock('../../api/_lib/forge-notify.js', async (importActual) => ({
	...(await importActual()),
	notifyForgeComplete: (...args) => spies.notifyForgeComplete(...args),
	notifyForgeFailed: (...args) => spies.notifyForgeFailed(...args),
}));
vi.mock('../../api/_lib/webhook-dispatch.js', async (importActual) => ({
	...(await importActual()),
	dispatchWebhooks: (...args) => spies.dispatchWebhooks(...args),
}));
vi.mock('../../api/_lib/streaks.js', async (importActual) => ({
	...(await importActual()),
	recordDailyActivity: (...args) => spies.recordDailyActivity(...args),
	maybeAwardFirstCreation: (...args) => spies.maybeAwardFirstCreation(...args),
}));
vi.mock('../../api/_lib/creation-descriptions.js', async (importActual) => ({
	...(await importActual()),
	enqueueCreationDescription: (...args) => spies.enqueueCreationDescription(...args),
}));
vi.mock('../../api/_lib/auto-provenance.js', async (importActual) => ({
	...(await importActual()),
	autoCredentialForBytes: (...args) => spies.autoCredentialForBytes(...args),
}));
vi.mock('../../api/_lib/indexnow-queue.js', async (importActual) => ({
	...(await importActual()),
	announceIndexNow: (...args) => spies.announceIndexNow(...args),
}));
vi.mock('../../api/_lib/forge-lane-health.js', async (importActual) => ({
	...(await importActual()),
	markLaneUnhealthy: (...args) => spies.markLaneUnhealthy(...args),
}));
vi.mock('../../api/_lib/provider-health.js', async (importActual) => ({
	...(await importActual()),
	markProviderCooldown: (...args) => spies.markProviderCooldown(...args),
}));
vi.mock('../../api/_lib/alerts.js', async (importActual) => ({
	...(await importActual()),
	sendOpsAlert: (...args) => spies.sendOpsAlert(...args),
}));
vi.mock('../../api/_lib/forge-failover.js', async (importActual) => ({
	...(await importActual()),
	pickRedispatchLane: (...args) => spies.pickRedispatchLane(...args),
}));
vi.mock('../../api/_lib/cache.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		acquireLock: (...args) => (spies.acquireLock ? spies.acquireLock(...args) : actual.acquireLock(...args)),
	};
});
vi.mock('../../api/_lib/ssrf-guard.js', async (importActual) => ({
	...(await importActual()),
	assertSafePublicUrl: async () => {},
}));
// The signed-in account a gallery request carries (the session cookie).
vi.mock('../../api/_lib/auth.js', async (importActual) => ({
	...(await importActual()),
	getSessionUser: async () => spies.sessionUser,
}));

Object.assign(process.env, {
	DATABASE_URL: process.env.DATABASE_URL || 'postgres://pglite.test/db',
	S3_ENDPOINT: 'https://s3.example.com',
	S3_BUCKET: 'test-bucket',
	S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
	S3_ACCESS_KEY_ID: 'test-key',
	S3_SECRET_ACCESS_KEY: 'test-secret',
	JWT_SECRET: process.env.JWT_SECRET || 'finalize-coverage-test-secret-0123456789abcdef',
});

let finalize;
let store;
let tiers;
let jobToken;
let userId;
let seq = 0;

const CLIENT = 'client-finalize-coverage-0001';
const GLB_URL = 'https://worker.example/tasks/result.glb';

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	[{ id: userId }] = await holder.db.sql`insert into users (email) values ('finalize-coverage@qa.three.ws') returning id`;
	finalize = await import('../../api/cron/forge-finalize.js');
	store = await import('../../api/_lib/forge-store.js');
	tiers = await import('../../api/_lib/forge-tiers.js');
	jobToken = await import('../../api/_lib/forge-job-token.js');
}, 180_000);

// The finished GLB the lane hands back. `race` (see raceOrder) holds both
// writers' downloads until each has read the row as generating, then lets
// them land in a chosen order.
let served = FOX_GLB;
let race = null;
beforeEach(() => {
	served = FOX_GLB;
	race = null;
	global.fetch = vi.fn(async (url) => {
		if (race) await race.arrive(String(url));
		const buf = served;
		return {
			ok: true,
			status: 200,
			headers: { get: () => 'model/gltf-binary' },
			arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
		};
	});
});

afterEach(() => {
	for (const spy of Object.values(spies)) if (spy && typeof spy.mockClear === 'function') spy.mockClear();
	spies.acquireLock = null;
	spies.sessionUser = null;
	spies.pickRedispatchLane.mockImplementation(async () => null);
	delete global.fetch;
});

function envelope(mode = 'image_to_3d') {
	seq += 1;
	return Buffer.from(
		JSON.stringify({ mode, taskId: `task-${seq}`, baseUrl: 'https://worker.example', resultKey: `r/${seq}.glb` }),
		'utf8',
	).toString('base64url');
}

function uuid() {
	seq += 1;
	return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
}

/** Insert a generating row through the real createCreation, then age it. */
async function seed({ backend = null, replicateJobId, ageMinutes = 5, preview = null, path = 'image', tier = 'standard', prompt = 'a red fox' }) {
	const id = await store.createCreation({
		clientKey: CLIENT,
		userId,
		ipHash: null,
		prompt,
		aspect: null,
		previewImageUrl: preview,
		replicateJobId,
		textToImageModel: null,
		viewsRequested: preview ? 1 : 0,
		viewsUsed: preview ? 1 : null,
		multiview: false,
		backend,
		tier,
		path,
		recordStart: false,
	});
	await holder.db.sql`update forge_creations set created_at = now() - (${ageMinutes} * interval '1 minute') where id = ${id}`;
	const [row] = await holder.db.sql`
		select id, replicate_job_id, client_key, user_id, prompt, preview_image_url,
			backend, tier, path, created_at, destination, internal, visibility, source
		from forge_creations where id = ${id}`;
	return row;
}

async function readRow(id) {
	const [row] = await holder.db.sql`select status, glb_url, error from forge_creations where id = ${id}`;
	return row;
}

const doneEvents = () => spies.recordGenerationEvent.mock.calls.filter(([e]) => e.phase === 'done');
const storedGlbKeys = () => spies.putObject.mock.calls.map(([a]) => a.key).filter((k) => /\/[^/]+\.glb$/.test(k) && !k.includes('.web.'));

function done(url = GLB_URL) {
	return { status: 'done', resultGlbUrl: url };
}

/** Assert one unattended completion: stored, recorded, announced once. */
async function expectCompletedOnce(row, out) {
	expect(out.done).toBe(1);
	const after = await readRow(row.id);
	expect(after.status).toBe('done');
	expect(after.glb_url).toBe(`https://app.example.com/cdn/forge/${CLIENT.slice(0, 12)}/${row.id}.glb`);
	expect(doneEvents()).toHaveLength(1);
	expect(doneEvents()[0][0].backend).toBe(row.backend ?? null);
	expect(spies.notifyForgeComplete).toHaveBeenCalledTimes(1);
	expect(spies.notifyForgeComplete.mock.calls[0][0]).toMatchObject({ userId, creationId: row.id });
}

describe('every lane that can leave a job in progress is completed unattended', () => {
	const gcpLanes = () => Object.entries(tiers.BACKENDS).filter(([, b]) => b.provider === 'gcp').map(([id]) => id);

	it('covers every GCP worker lane in BACKENDS by polling its worker envelope', async () => {
		expect(gcpLanes().length).toBeGreaterThanOrEqual(9);
		for (const backend of gcpLanes()) {
			const row = await seed({ backend, replicateJobId: envelope() });
			const status = vi.fn(async () => done());
			const out = await finalize.sweepRow(row, { gcp: { status }, nvidia: null });
			expect(status, backend).toHaveBeenCalledWith(row.replicate_job_id);
			await expectCompletedOnce(row, out);
			for (const spy of Object.values(spies)) if (spy && typeof spy.mockClear === 'function') spy.mockClear();
		}
	}, 120_000);

	it('completes a GCP auto-rig row, which carries a worker envelope and no backend', async () => {
		const row = await seed({ backend: null, replicateJobId: envelope('rerig'), prompt: 'auto-rig' });
		const out = await finalize.sweepRow(row, { gcp: { status: async () => done() }, nvidia: null });
		await expectCompletedOnce(row, out);
	});

	it('completes an NVIDIA NIM row stored as a bare NVCF request id (protected lane trellis_nvcf, read side only)', async () => {
		const row = await seed({ backend: 'nvidia', replicateJobId: uuid(), path: 'text' });
		const status = vi.fn(async () => done());
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: { status, textTo3d: vi.fn() } });
		expect(status).toHaveBeenCalledWith({ taskId: row.replicate_job_id });
		await expectCompletedOnce(row, out);
	});

	it('completes an NVIDIA row an agent bought over x402, stored as the signed forge token', async () => {
		const taskId = uuid();
		const token = jobToken.encodeJobToken({ provider: 'nvidia', kind: 'text-to-3d', taskId });
		const row = await seed({ backend: 'nvidia', replicateJobId: token, path: 'text' });
		const status = vi.fn(async () => done());
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: { status, textTo3d: vi.fn() } });
		expect(status).toHaveBeenCalledWith({ kind: 'text-to-3d', taskId });
		await expectCompletedOnce(row, out);
	});

	it('completes a Replicate-hosted TRELLIS row on the platform token', async () => {
		const row = await seed({ backend: 'trellis', replicateJobId: `pred${++seq}abc` });
		const replicate = { status: vi.fn(async () => done()) };
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: null, thirdParty: { replicate } });
		expect(replicate.status).toHaveBeenCalledWith(row.replicate_job_id);
		await expectCompletedOnce(row, out);
	});

	it('completes a Replicate auto-rig row (no backend, bare prediction id) on the platform token', async () => {
		const row = await seed({ backend: null, replicateJobId: `rigpred${++seq}xyz`, prompt: 'auto-rig' });
		const replicate = { status: vi.fn(async () => done()) };
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: null, thirdParty: { replicate } });
		expect(replicate.status).toHaveBeenCalledWith(row.replicate_job_id);
		await expectCompletedOnce(row, out);
	});

	it('completes a bring-your-own-key Replicate row on the creator\'s saved key', async () => {
		const row = await seed({ backend: 'replicate_byok', replicateJobId: `byok${++seq}` });
		const rep = { status: vi.fn(async () => done()) };
		const makeReplicate = vi.fn(() => rep);
		const keyFor = vi.fn(async () => 'r8_saved_key');
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: null, thirdParty: { makeReplicate, keyFor, byokFactories: {} } });
		expect(keyFor).toHaveBeenCalledWith({ userId, provider: 'replicate' });
		expect(makeReplicate).toHaveBeenCalledWith('r8_saved_key');
		await expectCompletedOnce(row, out);
	});

	it('completes a Meshy photo job on the saved key, trying the image endpoint first', async () => {
		const row = await seed({ backend: 'meshy', replicateJobId: `meshy${++seq}`, preview: 'https://cdn.example.com/ref.png' });
		const adapterStatus = vi.fn(async ({ kind }) => (kind === 'image-to-3d' ? done() : { status: 'failed', error: 'unknown task' }));
		const out = await finalize.sweepRow(row, {
			gcp: null,
			nvidia: null,
			thirdParty: { keyFor: async () => 'msy_key', byokFactories: { meshy: () => ({ status: adapterStatus }) } },
		});
		expect(adapterStatus.mock.calls[0][0]).toMatchObject({ kind: 'image-to-3d', taskId: row.replicate_job_id });
		await expectCompletedOnce(row, out);
	});

	it('completes a Meshy text job whose task only the text endpoint knows', async () => {
		const row = await seed({ backend: 'meshy', replicateJobId: `meshy${++seq}`, path: 'text' });
		const adapterStatus = vi.fn(async ({ kind }) => (kind === 'text-to-3d' ? done() : null));
		const out = await finalize.sweepRow(row, {
			gcp: null,
			nvidia: null,
			thirdParty: { keyFor: async () => 'msy_key', byokFactories: { meshy: () => ({ status: adapterStatus }) } },
		});
		expect(adapterStatus.mock.calls[0][0].kind).toBe('text-to-3d');
		await expectCompletedOnce(row, out);
	});

	it('completes a Tripo job on the saved key', async () => {
		const row = await seed({ backend: 'tripo', replicateJobId: `tripo${++seq}` });
		const adapterStatus = vi.fn(async () => done());
		const out = await finalize.sweepRow(row, {
			gcp: null,
			nvidia: null,
			thirdParty: { keyFor: async () => 'tsk_key', byokFactories: { tripo: () => ({ status: adapterStatus }) } },
		});
		expect(adapterStatus).toHaveBeenCalledWith({ kind: 'task', taskId: row.replicate_job_id });
		await expectCompletedOnce(row, out);
	});

	it.each([
		['rodin', 'its status key lives only in the page that submitted it'],
		['huggingface', 'the lane answers inside the request that started it'],
		['stability', 'the lane answers inside the request that started it'],
	])('reports a %s row as unpollable (%s) and leaves it to the reap', async (backend) => {
		const row = await seed({ backend, replicateJobId: `${backend}${++seq}` });
		const out = await finalize.sweepRow(row, {
			gcp: { status: vi.fn() },
			nvidia: { status: vi.fn(), textTo3d: vi.fn() },
			thirdParty: { replicate: { status: vi.fn() }, keyFor: async () => 'k', byokFactories: {}, makeReplicate: vi.fn() },
		});
		expect(out.unpollable).toBe(1);
		expect((await readRow(row.id)).status).toBe('generating');
		expect(spies.notifyForgeComplete).not.toHaveBeenCalled();
	});

	it('a page-typed BYOK key that was never saved leaves the row unpollable instead of guessing', async () => {
		const row = await seed({ backend: 'tripo', replicateJobId: `tripo${++seq}` });
		const out = await finalize.sweepRow(row, {
			gcp: null,
			nvidia: null,
			thirdParty: { keyFor: async () => null, byokFactories: { tripo: () => ({ status: vi.fn() }) } },
		});
		expect(out.unpollable).toBe(1);
	});
});

describe('a job past its lane\'s maximum is failed with a reason', () => {
	async function reapCase(backend, ageMinutes, replicateJobId) {
		const row = await seed({ backend, replicateJobId: replicateJobId ?? `${backend || 'none'}-${++seq}`, ageMinutes });
		return row;
	}

	it('holds each lane to its own measured limit and says why in the error', async () => {
		const pixalOld = await reapCase('pixal3d', 36, envelope());
		const pixalYoung = await reapCase('pixal3d', 30, envelope());
		const hfOld = await reapCase('huggingface', 21);
		const hfYoung = await reapCase('huggingface', 18);
		const nimOld = await reapCase('nvidia', 36, uuid());
		const rigOld = await reapCase(null, 36, envelope('rerig'));
		const rodinOld = await reapCase('rodin', 46);
		const selfhostYoung = await reapCase('trellis_selfhost', 44, envelope());
		const selfhostOld = await reapCase('trellis_selfhost', 46, envelope());

		await finalize.reapExpiredRows();

		expect(await readRow(pixalOld.id)).toMatchObject({
			status: 'failed',
			error: 'generation timed out after 36 minutes: the GPU worker sent no result inside the 35-minute limit',
		});
		expect((await readRow(pixalYoung.id)).status).toBe('generating');
		expect(await readRow(hfOld.id)).toMatchObject({
			status: 'failed',
			error: 'generation timed out after 21 minutes: the request generating it ended before the model was saved',
		});
		expect((await readRow(hfYoung.id)).status).toBe('generating');
		expect((await readRow(nimOld.id)).error).toMatch(/^generation timed out after 36 minutes: NVIDIA NIM sent no model/);
		expect((await readRow(rigOld.id)).error).toMatch(/^generation timed out after 36 minutes: the GPU worker sent no result/);
		expect((await readRow(rodinOld.id)).error).toMatch(/Rodin jobs can only finish while \/forge stays open$/);
		// Protected lane: its 45-minute ceiling and its bare message are unchanged.
		expect((await readRow(selfhostYoung.id)).status).toBe('generating');
		expect(await readRow(selfhostOld.id)).toMatchObject({ status: 'failed', error: 'generation timed out after 46 minutes' });

		// Every reaped row is announced as failed to its creator, once.
		const announced = spies.notifyForgeFailed.mock.calls.map(([a]) => a.creationId);
		for (const row of [pixalOld, hfOld, nimOld, rigOld, rodinOld, selfhostOld]) {
			expect(announced.filter((id) => id === row.id)).toHaveLength(1);
		}
		expect(announced).not.toContain(pixalYoung.id);
		expect(announced).not.toContain(selfhostYoung.id);
		// Reaping a NIM row cools the NIM submit breaker.
		expect(spies.markProviderCooldown).toHaveBeenCalled();
	});

	it('every lane limit leaves room past the slowest real finish and a cold start', () => {
		const L = finalize.LANE_TIME_LIMITS;
		// Slowest finished jobs measured 2026-11-27 (docs/forge-background-generation.md).
		expect(L.pixal3d.minutes).toBeGreaterThan(16.4 + 5);
		expect(L.triposg.minutes).toBeGreaterThan(10.3 + 5);
		expect(L.rig.minutes).toBeGreaterThan(17.0 + 5);
		expect(L.nvidia.minutes).toBeGreaterThan(13 + 14.7);
		// The worker lanes must outlive the worker's own 30-minute orphan verdict,
		// or the cron would reap a job it could still redispatch.
		for (const [lane, limit] of Object.entries(L)) {
			if (tiers.BACKENDS[lane]?.provider === 'gcp') expect(limit.minutes, lane).toBeGreaterThan(30);
		}
		expect(finalize.laneTimeLimit({ backend: null, replicate_job_id: envelope('rerig') })).toBe(L.rig);
		expect(finalize.laneTimeLimit({ backend: 'no-such-lane' })).toBe(finalize.DEFAULT_TIME_LIMIT);
	});
});

describe('the cron and the creator\'s own poll finishing the same job at once', () => {
	// The attended poll (api/forge.js pollJob) completes a job with exactly this
	// call. Both writers read the row as 'generating', both download the model,
	// and whoever writes second must not repeat the completion.
	function attendedPoll(row, url) {
		return store.materializeCreation({
			replicateJobId: row.replicate_job_id,
			clientKey: CLIENT,
			glbUrl: url,
			quality: true,
			rejectInvalidModel: true,
		});
	}

	// Both downloads start only once both writers have passed every read of the
	// row (they are mid-copy, the row still generating); then `second` waits
	// until `first` has finished writing. The worst case, made deterministic.
	function raceOrder(first, second) {
		let arrived = 0;
		let bothArrived;
		let firstLanded;
		const both = new Promise((r) => (bothArrived = r));
		const landed = new Promise((r) => (firstLanded = r));
		return {
			async arrive(url) {
				if (++arrived === 2) bothArrived();
				await both;
				if (url === second) await landed;
			},
			firstLanded: () => firstLanded(),
			get arrived() { return arrived; },
		};
	}

	it('the poll lands first: one result, one stored file, no unattended notification', async () => {
		const row = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 3 });
		const pollUrl = 'https://worker.example/poll.glb';
		const cronUrl = 'https://worker.example/cron.glb';
		race = raceOrder(pollUrl, cronUrl);
		const [attended, cron] = await Promise.all([
			attendedPoll(row, pollUrl).finally(() => race.firstLanded()),
			finalize.sweepRow(row, { gcp: { status: async () => done(cronUrl) }, nvidia: null }),
		]);
		expect(race.arrived).toBe(2);
		const after = await readRow(row.id);
		expect(after.status).toBe('done');
		expect(attended.glbUrl).toBe(after.glb_url);
		expect(cron.done).toBe(0);
		expect(cron.already_final).toBe(1);
		expect(new Set(storedGlbKeys())).toEqual(new Set([`forge/${CLIENT.slice(0, 12)}/${row.id}.glb`]));
		expect(doneEvents()).toHaveLength(1);
		expect(spies.dispatchWebhooks).toHaveBeenCalledTimes(1);
		expect(spies.enqueueCreationDescription).toHaveBeenCalledTimes(1);
		expect(spies.recordDailyActivity).toHaveBeenCalledTimes(1);
		// The creator was watching: attended completions never notify.
		expect(spies.notifyForgeComplete).not.toHaveBeenCalled();
	});

	it('the cron lands first: one result, one stored file, one notification, and the poll still gets the model', async () => {
		const row = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 3 });
		const pollUrl = 'https://worker.example/poll.glb';
		const cronUrl = 'https://worker.example/cron.glb';
		race = raceOrder(cronUrl, pollUrl);
		const [attended, cron] = await Promise.all([
			attendedPoll(row, pollUrl),
			finalize.sweepRow(row, { gcp: { status: async () => done(cronUrl) }, nvidia: null }).finally(() => race.firstLanded()),
		]);
		expect(race.arrived).toBe(2);
		const after = await readRow(row.id);
		expect(after.status).toBe('done');
		expect(cron.done).toBe(1);
		expect(attended.glbUrl).toBe(after.glb_url);
		expect(attended.id).toBe(row.id);
		expect(new Set(storedGlbKeys())).toEqual(new Set([`forge/${CLIENT.slice(0, 12)}/${row.id}.glb`]));
		expect(doneEvents()).toHaveLength(1);
		expect(spies.dispatchWebhooks).toHaveBeenCalledTimes(1);
		expect(spies.enqueueCreationDescription).toHaveBeenCalledTimes(1);
		expect(spies.notifyForgeComplete).toHaveBeenCalledTimes(1);
	});

	it('a second finalizer pass over an already finished row does nothing at all', async () => {
		const row = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 3 });
		const gcp = { status: async () => done() };
		await finalize.sweepRow(row, { gcp, nvidia: null });
		spies.putObject.mockClear();
		const again = await finalize.sweepRow(row, { gcp, nvidia: null });
		expect(again.already_final).toBe(1);
		expect(spies.putObject).not.toHaveBeenCalled();
		expect(doneEvents()).toHaveLength(1);
		expect(spies.notifyForgeComplete).toHaveBeenCalledTimes(1);
	});
});

describe('a lane that says done but serves something that is not a model', () => {
	it('is not delivered as a finished model on an open lane: nothing stored, the row waits for the failure path', async () => {
		served = HTML_PAGE;
		const row = await seed({ backend: 'pixal3d', replicateJobId: envelope(), ageMinutes: 5 });
		const out = await finalize.sweepRow(row, { gcp: { status: async () => done() }, nvidia: null });
		expect(out.done).toBe(0);
		expect((await readRow(row.id)).status).toBe('generating');
		expect(storedGlbKeys()).toHaveLength(0);
		expect(spies.notifyForgeComplete).not.toHaveBeenCalled();
	});

	it('past the attended window it is failed (or failed over) like any lane failure, and the creator is told', async () => {
		served = HTML_PAGE;
		const row = await seed({ backend: 'pixal3d', replicateJobId: envelope(), ageMinutes: 20, preview: null });
		const out = await finalize.sweepRow(row, { gcp: { status: async () => done() }, nvidia: null });
		expect(out.failed).toBe(1);
		const after = await readRow(row.id);
		expect(after.status).toBe('failed');
		expect(after.error).toMatch(/not a glb/i);
		expect(spies.markLaneUnhealthy).toHaveBeenCalledWith('pixal3d');
		expect(spies.notifyForgeFailed).toHaveBeenCalledTimes(1);
		expect(spies.notifyForgeComplete).not.toHaveBeenCalled();
	});

	it('a third-party lane serving a broken file past the attended window is failed with the reason', async () => {
		served = HTML_PAGE;
		const row = await seed({ backend: 'trellis', replicateJobId: `pred${++seq}bad`, ageMinutes: 20 });
		const out = await finalize.sweepRow(row, { gcp: null, nvidia: null, thirdParty: { replicate: { status: async () => done() } } });
		expect(out.failed).toBe(1);
		expect((await readRow(row.id)).error).toMatch(/not a glb/i);
		expect(spies.notifyForgeFailed).toHaveBeenCalledTimes(1);
	});
});

describe('a job the cron finished is there when the creator comes back', () => {
	// What the /forge "Your creations" strip asks for (src/forge.js loadGallery).
	async function gallery({ client, session = null }) {
		spies.sessionUser = session;
		const handler = (await import('../../api/forge-gallery.js')).default;
		const res = {
			statusCode: 200,
			headers: {},
			body: '',
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			end(chunk) { if (chunk !== undefined) this.body += String(chunk); this.writableEnded = true; },
		};
		const headers = { 'x-forge-client': client, ...(session ? { cookie: '__Host-sid=session' } : {}) };
		await handler({ method: 'GET', url: '/api/forge-gallery?limit=24', headers, on() {}, destroy() {} }, res);
		return { res, ids: (JSON.parse(res.body).creations || []).map((c) => c.id) };
	}

	async function finishedInBackground() {
		const row = await seed({ backend: 'pixal3d', replicateJobId: envelope(), ageMinutes: 6 });
		const out = await finalize.sweepRow(row, { gcp: { status: async () => done() }, nvidia: null });
		expect(out.done).toBe(1);
		return row;
	}

	it('the same browser reopening /forge gets the finished model from its poll and its gallery', async () => {
		const row = await finishedInBackground();
		// The resumed page polls the same job (resumeInflight): the writer hands
		// back the durable copy without copying or announcing it again.
		spies.putObject.mockClear();
		const resumed = await store.materializeCreation({
			replicateJobId: row.replicate_job_id,
			clientKey: CLIENT,
			glbUrl: GLB_URL,
			quality: true,
			rejectInvalidModel: true,
		});
		expect(resumed.id).toBe(row.id);
		expect(resumed.glbUrl).toBe((await readRow(row.id)).glb_url);
		expect(spies.putObject).not.toHaveBeenCalled();
		expect(spies.notifyForgeComplete).toHaveBeenCalledTimes(1);
		const ids = (await store.listCreations({ clientKey: CLIENT })).map((c) => c.id);
		expect(ids).toContain(row.id);
	});

	it('another device signed in to the same account sees it in "Your creations"', async () => {
		const row = await finishedInBackground();
		const otherDevice = await gallery({ client: 'phone-browser-never-used-forge-01', session: { id: userId } });
		expect(otherDevice.res.statusCode).toBe(200);
		expect(otherDevice.ids).toContain(row.id);
		// Personal: never cached at the edge.
		expect(otherDevice.res.headers['cache-control']).toBe('no-store');
	});

	it('nobody else sees it: not a signed-out browser, not another account', async () => {
		const row = await finishedInBackground();
		const [{ id: strangerId }] = await holder.db.sql`insert into users (email) values (${`stranger-${++seq}@qa.three.ws`}) returning id`;
		const signedOut = await gallery({ client: 'phone-browser-never-used-forge-02' });
		const stranger = await gallery({ client: 'phone-browser-never-used-forge-03', session: { id: strangerId } });
		expect(signedOut.ids).not.toContain(row.id);
		expect(stranger.ids).not.toContain(row.id);
	});
});

describe('the tick is bounded', () => {
	it('a tick that finds another tick running does nothing', async () => {
		spies.acquireLock = vi.fn(async () => false);
		const out = await finalize.runFinalizeTick({});
		expect(out).toMatchObject({ enabled: true, skipped: 'overlap' });
		expect(spies.putObject).not.toHaveBeenCalled();
	});

	it('one row that throws does not stop the rest of the batch from completing', async () => {
		await holder.db.sql`update forge_creations set status = 'failed' where status = 'generating'`;
		const bad = await seed({ backend: 'pixal3d', replicateJobId: envelope(), ageMinutes: 4 });
		const good = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 4 });
		const gcp = {
			status: vi.fn(async (id) => {
				if (id === bad.replicate_job_id) throw new Error('worker exploded');
				return done();
			}),
		};
		const out = await finalize.runFinalizeTick({ gcp });
		expect(out.swept).toBe(2);
		expect(out.done).toBe(1);
		expect((await readRow(good.id)).status).toBe('done');
		expect((await readRow(bad.id)).status).toBe('generating');
	});

	it('shares the batch across lanes, so a deep backlog on one lane cannot hold every slot', async () => {
		await holder.db.sql`update forge_creations set status = 'failed' where status = 'generating'`;
		const limit = Number(process.env.FORGE_FINALIZE_BATCH) || 25;
		for (let i = 0; i < limit + 3; i++) await seed({ backend: 'trellis_selfhost', replicateJobId: envelope(), ageMinutes: 30 - i * 0.1 });
		const other = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 3 });
		const polled = [];
		const gcp = {
			status: vi.fn(async (id) => {
				polled.push(id);
				return id === other.replicate_job_id ? done() : { status: 'running' };
			}),
		};
		const out = await finalize.runFinalizeTick({ gcp });
		expect(out.swept).toBe(limit);
		expect(polled).toContain(other.replicate_job_id);
		expect((await readRow(other.id)).status).toBe('done');
		await holder.db.sql`update forge_creations set status = 'failed' where status = 'generating'`;
	});

	it('starts no new row past the soft deadline and leaves those rows for the next tick', async () => {
		await holder.db.sql`update forge_creations set status = 'failed' where status = 'generating'`;
		const row = await seed({ backend: 'triposg', replicateJobId: envelope('sketch'), path: 'sketch', ageMinutes: 3 });
		let t = 0;
		const now = () => (t += 45_000);
		const gcp = { status: vi.fn(async () => done()) };
		const out = await finalize.runFinalizeTick({ gcp, now });
		expect(out.deferred).toBe(1);
		expect(gcp.status).not.toHaveBeenCalled();
		expect((await readRow(row.id)).status).toBe('generating');
		await holder.db.sql`update forge_creations set status = 'failed' where status = 'generating'`;
	});
});

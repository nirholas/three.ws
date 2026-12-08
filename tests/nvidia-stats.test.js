// /api/nvidia/stats on the real schema (api/_lib/schema.sql plus every
// migration on PGlite). Probe rows are written by recordProbe, the function the
// /api/cron/nvidia-lane-probes cron uses, and job rows by createCreation,
// materializeCreation and markFailed, the forge's own completion writers. The
// aggregation, the handler's headers and a scan of every byte it serves are
// then checked against those rows.

import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { invoke, makeReq, makeRes } from './_helpers/monetization.js';

const holder = vi.hoisted(() => ({ db: null, stored: [] }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

// Object storage is the one external system materializeCreation touches; the
// bucket write is captured instead of sent.
vi.mock('../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		objectStorageConfigured: () => true,
		putObject: async ({ key }) => {
			holder.stored.push(key);
			return { key };
		},
		cdnUrl: (key) => `https://three.ws/cdn/${key}`,
	};
});

// The worker's output URL is fetched once to copy the GLB into the bucket.
vi.mock('../api/_lib/upstream-fetch.js', async (importActual) => {
	const actual = await importActual();
	const glb = () => new Response(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]), { headers: { 'content-type': 'model/gltf-binary' } });
	return { ...actual, fetchUpstream: async () => glb(), fetchUpstreamPublic: async () => glb() };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
// The self-hosted TRELLIS worker as production configures it: a legacy
// regional Cloud Run host. It must be recorded on the row and never served.
const WORKER_URL = 'https://model-trellis-abc123xyz-uc.a.run.app';
process.env.MODEL_TRELLIS_URL = WORKER_URL;
process.env.GCP_RECONSTRUCTION_KEY = 'recon-secret-for-tests';
// Two more configured self-host lanes: TripoSG carries fixed job rows below,
// Pixal3D is configured and serves nothing (the idle case).
process.env.GCP_TRIPOSG_URL = 'https://model-triposg-def456uvw-uc.a.run.app';
process.env.MODEL_PIXAL3D_URL = 'https://model-pixal3d-ghi789rst-ez.a.run.app';
// The Hugging Face lane has jobs below but no token here: not configured.
delete process.env.HF_TOKEN;
delete process.env.MODEL_TRELLIS2_URL;

const { regionFromHost, backendWorkerHost, hostOf } = await import('../api/_lib/gpu-worker-host.js');
const { recordProbe, buildNvidiaStats, statsToCsv, sanitizeDetail, gpuFamily, dueLanes, NVIDIA_LANES, laneById: laneByIdFor, shadowWindow } = await import('../api/_lib/nvidia-lanes.js');
const { createCreation, materializeCreation, markFailed } = await import('../api/_lib/forge-store.js');
const { default: statsHandler, STATS_CACHE } = await import('../api/nvidia/stats.js');
const { successPct, ABANDONED_AFTER_MINUTES, JOB_COUNTING } = await import('../api/_lib/forge-job-rates.js');
const { LANE_ID_FOR_BACKEND } = await import('../api/_lib/forge-lane-ids.js');
const { LANE_TIME_LIMITS, DEFAULT_TIME_LIMIT } = await import('../api/cron/forge-finalize.js');

const WORKER_HOST = hostOf(WORKER_URL);
const PROMPT = 'a ceramic owl lamp with brass feet';
const CLIENT = 'client-key-nvidia-stats-0001';
// The counting-rule rows below use their own client so the worker-host test
// above still reads only the self-hosted TRELLIS jobs.
const CLIENT_RULES = 'client-key-nvidia-stats-0002';

describe('Cloud Run worker host and region', () => {
	it('reads the region from both Cloud Run hostname forms', () => {
		expect(regionFromHost('model-hunyuan3d-21-rtx-93741856042.us-central1.run.app')).toBe('us-central1');
		expect(regionFromHost('model-pixal3d-abc-ez.a.run.app')).toBe('europe-west4');
		expect(regionFromHost('model-x-abc-uk.a.run.app')).toBe('us-east4');
		expect(regionFromHost('model-x-abc-zz.a.run.app')).toBeNull();
		expect(regionFromHost('example.com')).toBeNull();
		expect(regionFromHost(null)).toBeNull();
	});

	it('resolves a self-hosted backend to its worker host, and hosted backends to none', () => {
		expect(backendWorkerHost('trellis_selfhost')).toBe(WORKER_HOST);
		expect(backendWorkerHost('nvidia')).toBeNull();
		expect(backendWorkerHost('trellis_selfhost', {})).toBeNull();
		expect(backendWorkerHost('no-such-backend')).toBeNull();
	});

	it('names GPU families from the device string the worker reports', () => {
		expect(gpuFamily('NVIDIA L4')).toBe('L4');
		expect(gpuFamily('NVIDIA RTX PRO 6000 Blackwell Server Edition')).toBe('RTX PRO 6000');
	});
});

describe('probe detail sanitizing', () => {
	it('masks keys, bearer tokens, URLs and internal hosts', () => {
		const raw = 'failed nvapi-AbCdEf0123456789xyz with Bearer abc.def.ghi at https://model-trellis-abc-uc.a.run.app/health via svc.internal';
		const out = sanitizeDetail(raw);
		expect(out).not.toMatch(/nvapi-|abc\.def\.ghi|run\.app|https?:|\.internal/);
		expect(sanitizeDetail('x'.repeat(500)).length).toBeLessThanOrEqual(200);
		expect(sanitizeDetail(null)).toBeNull();
	});
});

describe('aggregation on the real schema', () => {
	let sql;
	let stats;

	beforeAll(async () => {
		const { pg } = await createFullSchemaDb();
		holder.db = createPgliteSql({ pg });
		sql = holder.db.sql;

		// Ten chat probes in the last week: 100..1000 ms, one of them down.
		for (let i = 1; i <= 10; i++) {
			await recordProbe('nim_chat', i === 10
				? { status: 'down', http_status: 503, latency_ms: 40, model: 'nvidia/nemotron-3-ultra-550b-a55b', detail: 'HTTP 503 from https://integrate.api.nvidia.com/v1 nvapi-leakedkey000000' }
				: { status: 'ok', http_status: 200, latency_ms: i * 100, model: 'nvidia/nemotron-3-ultra-550b-a55b' }, { sql });
		}
		// Two older embeddings probes: inside 30 days, outside 7.
		for (const ms of [300, 500]) {
			await recordProbe('nim_embeddings', { status: 'ok', http_status: 200, latency_ms: ms, model: 'nvidia/nemotron-3-embed-1b' }, { sql });
		}
		await sql`update nvidia_lane_probes set probed_at = now() - interval '12 days' where lane = 'nim_embeddings'`;
		// An unconfigured lane never counts toward availability.
		await recordProbe('trellis2', { status: 'unconfigured', detail: 'The TRELLIS.2 (self-host) worker is not configured on this deployment.' }, { sql });
		// The self-hosted TRELLIS worker reports its GPU through the health probe.
		await recordProbe('trellis_selfhost', {
			status: 'ok', http_status: 200, latency_ms: 280, model: 'trellis-image-large',
			gpu_name: 'NVIDIA L4', worker_host: WORKER_HOST, region: regionFromHost(WORKER_HOST),
		}, { sql });

		// Shadow runs of the self-hosted image engine (api/_lib/image-engine.js
		// records them through recordProbe): four images, one blank frame, one
		// failure. They are measurements of the engine, never served to anyone.
		for (const ms of [1800, 2000, 2200, 2600]) {
			await recordProbe('image_selfhost_shadow', { status: 'ok', http_status: 200, latency_ms: ms, model: 'sana-sprint-1.6b', detail: 'warm; caller served by nim/flux.2-klein-4b' }, { sql });
		}
		await recordProbe('image_selfhost_shadow', { status: 'degraded', http_status: 200, latency_ms: 1900, model: 'sana-sprint-1.6b', detail: 'blank frame; warm' }, { sql });
		await recordProbe('image_selfhost_shadow', { status: 'down', http_status: 500, detail: 'image engine returned 500' }, { sql });

		// Real forge jobs on that lane: three completed, one failed.
		const [user] = await sql`insert into users (email, display_name) values ('nvidia.stats@contoso.example', 'Stats Tester') returning id`;
		for (let i = 0; i < 4; i++) {
			const jobId = `trellis-job-${i}`;
			await createCreation({ clientKey: CLIENT, prompt: PROMPT, replicateJobId: jobId, backend: 'trellis_selfhost', tier: 'standard', path: 'image', userId: user.id });
			if (i === 3) {
				await markFailed({ replicateJobId: jobId, clientKey: CLIENT, error: 'worker returned 500' });
				continue;
			}
			// Backdate the start so each job has a known wall-clock duration.
			await sql`update forge_creations set created_at = now() - make_interval(secs => ${(i + 1) * 20}) where replicate_job_id = ${jobId}`;
			await materializeCreation({ replicateJobId: jobId, clientKey: CLIENT, glbUrl: `${WORKER_URL}/out/${jobId}.glb`, cleanup: false, derivePbr: false, workerStats: { queue_ms: 900, gpu_ms: 15_000 + i * 1000 } });
		}

		// Fixed TripoSG rows for the counting rules: three done (one of them three
		// days old, so outside 24h), one failed, one still generating ten minutes
		// in (in progress), one still generating two hours in (abandoned: past
		// every lane's reap limit, so it can no longer finish).
		const tripo = async (n, status, ageMinutes) => {
			const jobId = `triposg-job-${n}`;
			await createCreation({ clientKey: CLIENT_RULES, prompt: PROMPT, replicateJobId: jobId, backend: 'triposg', tier: 'standard', path: 'sketch', userId: user.id });
			if (status === 'failed') await markFailed({ replicateJobId: jobId, clientKey: CLIENT_RULES, error: 'worker returned 500' });
			if (status === 'done') {
				await sql`update forge_creations set status = 'done', completed_at = now() where replicate_job_id = ${jobId}`;
			}
			await sql`update forge_creations set created_at = now() - make_interval(mins => ${ageMinutes}) where replicate_job_id = ${jobId}`;
		};
		await tripo(1, 'done', 30);
		await tripo(2, 'done', 90);
		await tripo(3, 'done', 3 * 24 * 60);
		await tripo(4, 'failed', 20);
		await tripo(5, 'generating', 10);
		await tripo(6, 'generating', 120);
		// A Forge lane outside the NVIDIA set: the Hugging Face Spaces lane.
		await createCreation({ clientKey: CLIENT_RULES, prompt: PROMPT, replicateJobId: 'hf-job-1', backend: 'huggingface', tier: 'free', path: 'image', userId: user.id });
		await markFailed({ replicateJobId: 'hf-job-1', clientKey: CLIENT_RULES, error: 'space errored' });

		stats = await buildNvidiaStats({ sql });
	}, 180_000);

	it('records the serving worker host on every completed self-hosted job', async () => {
		const rows = await sql`select status, worker_host from forge_creations where client_key = ${CLIENT} order by replicate_job_id`;
		expect(rows.filter((r) => r.status === 'done').every((r) => r.worker_host === WORKER_HOST)).toBe(true);
		expect(rows.find((r) => r.status === 'failed').worker_host).toBeNull();
		expect(holder.stored.length).toBeGreaterThanOrEqual(3);
	});

	it('serves every lane in the registry, in order', () => {
		expect(stats.lanes.map((l) => l.id)).toEqual(NVIDIA_LANES.map((l) => l.id));
		expect(stats.windows).toEqual(['24h', '7d', '30d']);
		expect(typeof stats.methodology.probes).toBe('string');
	});

	it('computes availability and nearest-rank percentiles over successful probes', () => {
		const chat = stats.lanes.find((l) => l.id === 'nim_chat');
		expect(chat.last_probe.status).toBe('down');
		expect(chat.probes['7d']).toEqual({ count: 10, ok: 9, availability_pct: 90, p50_ms: 500, p95_ms: 900 });
		expect(chat.probes['30d'].count).toBe(10);
		expect(chat.jobs).toBeNull();
	});

	it('separates the 7 day and 30 day windows', () => {
		const embed = stats.lanes.find((l) => l.id === 'nim_embeddings');
		expect(embed.probes['7d']).toEqual({ count: 0, note: 'no probes in the last 7 days' });
		expect(embed.probes['30d']).toEqual({ count: 2, ok: 2, availability_pct: 100, p50_ms: 300, p95_ms: 500 });
	});

	it('marks lanes with no data explicitly instead of estimating', () => {
		const vision = stats.lanes.find((l) => l.id === 'nim_vision');
		expect(vision.last_probe).toEqual({ status: 'none', note: 'not probed yet' });
		expect(vision.probes['30d']).toEqual({ count: 0, note: 'no probes in the last 30 days' });
		const t2 = stats.lanes.find((l) => l.id === 'trellis2');
		expect(t2.last_probe.status).toBe('unconfigured');
		expect(t2.probes['30d'].count).toBe(0);
		expect(t2.jobs['30d']).toEqual({ done: 0, failed: 0, note: 'no jobs in the last 30 days' });
	});

	it('aggregates real job wall-clock and worker GPU time per lane', () => {
		const lane = stats.lanes.find((l) => l.id === 'trellis_selfhost');
		const w = lane.jobs['30d'];
		expect(w.done).toBe(3);
		expect(w.failed).toBe(1);
		expect(w.success_pct).toBe(75);
		expect(w.p50_ms).toBeGreaterThanOrEqual(40_000);
		expect(w.p50_ms).toBeLessThan(45_000);
		expect(w.p95_ms).toBeGreaterThanOrEqual(60_000);
		expect(w.gpu_p50_ms).toBe(16_000);
		expect(w.gpu_p95_ms).toBe(17_000);
		expect(w.gpu_measured).toBe(3);
		expect(lane.model).toBe('trellis-image-large');
		expect(lane.gpu).toEqual({ name: 'NVIDIA L4', family: 'L4', region: 'us-central1' });
	});

	it('splits completed jobs by the GPU that served them', () => {
		expect(Array.isArray(stats.fleet)).toBe(true);
		const row = stats.fleet.find((r) => r.lane === 'trellis_selfhost');
		expect(row).toMatchObject({ gpu: 'NVIDIA L4', gpu_family: 'L4', region: 'us-central1', window: '30d', done: 3 });
		expect(row.p50_ms).toBeGreaterThanOrEqual(40_000);
	});

	it('folds the image engine\'s shadow runs into its lane: success, blank frames, failures and generation time', () => {
		const lane = stats.lanes.find((l) => l.id === 'image_selfhost');
		expect(lane.shadow['7d']).toEqual({ runs: 6, ok: 4, blank: 1, failed: 1, success_pct: 66.7, p50_ms: 2000, p95_ms: 2600 });
		expect(lane.shadow['24h'].runs).toBe(6);
		// Shadow rows are not health probes: the lane's own probe windows stay empty.
		expect(lane.probes['7d'].count).toBe(0);
		expect(typeof stats.methodology.shadow).toBe('string');
		// Only lanes that run a shadow carry the block.
		expect(stats.lanes.find((l) => l.id === 'nim_chat').shadow).toBeUndefined();
		expect(stats.lanes.map((l) => l.id)).not.toContain('image_selfhost_shadow');
	});

	it('says plainly when the engine ran no shadow in a window', () => {
		expect(shadowWindow(undefined, '30d')).toEqual({ runs: 0, note: 'no shadow runs in the last 30 days' });
	});

	it('probes a lane only once its cadence has elapsed', async () => {
		const due = (await dueLanes({ sql })).map((l) => l.id);
		expect(due).not.toContain('nim_chat');
		expect(due).toContain('nim_embeddings');
		expect(due).toContain('nim_vision');
		const hourLater = (await dueLanes({ sql, now: Date.now() + 56 * 60_000 })).map((l) => l.id);
		expect(hourLater).toContain('nim_chat');
		expect(hourLater).not.toContain('trellis_selfhost');
	});

	it('serves JSON with a five minute CDN cache', async () => {
		const { status, res, body } = await invoke(statsHandler, { url: '/api/nvidia/stats' });
		expect(status).toBe(200);
		expect(res.headers['cache-control']).toBe(STATS_CACHE);
		expect(STATS_CACHE).toMatch(/s-maxage=300/);
		expect(res.headers['access-control-allow-origin']).toBe('*');
		expect(body.lanes.length).toBe(NVIDIA_LANES.length);
	});

	it('serves the same numbers as a CSV download', async () => {
		const res = makeRes();
		await statsHandler(makeReq({ url: '/api/nvidia/stats?format=csv' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toMatch(/^text\/csv/);
		expect(res.headers['content-disposition']).toMatch(/^attachment; filename="three-ws-nvidia-lanes-\d{4}-\d{2}-\d{2}\.csv"$/);
		expect(res.headers['cache-control']).toBe(STATS_CACHE);
		const lines = res.body.trim().split('\n');
		expect(lines[0]).toMatch(/^lane,/);
		expect(res.body).toContain('nim_chat');
		expect(res.body).toContain('trellis_selfhost');
		const header = lines[0].split(',');
		// The label is quoted (it holds a comma); the shadow columns are the
		// numeric tail of the row, so they are read from the end.
		const engine7d = lines.find((l) => l.startsWith('image_selfhost,') && l.includes(',7d,')).split(',');
		const col = (name) => engine7d[engine7d.length - (header.length - header.indexOf(name))];
		expect(col('shadow_runs')).toBe('6');
		expect(col('shadow_success_pct')).toBe('66.7');
		expect(col('shadow_p50_ms')).toBe('2000');
	});

	it('rejects writes', async () => {
		const { status } = await invoke(statsHandler, { method: 'POST', url: '/api/nvidia/stats', body: {} });
		expect(status).toBe(405);
	});

	it('never serves a key, internal host, user id, client key or prompt', async () => {
		const jsonRes = await invoke(statsHandler, { url: '/api/nvidia/stats' });
		const csvRes = makeRes();
		await statsHandler(makeReq({ url: '/api/nvidia/stats?format=csv' }), csvRes);
		const [user] = await sql`select id from users where email = 'nvidia.stats@contoso.example'`;
		for (const served of [JSON.stringify(jsonRes.body), csvRes.body, statsToCsv(stats)]) {
			expect(served).not.toMatch(/nvapi-/i);
			expect(served).not.toMatch(/bearer /i);
			expect(served).not.toMatch(/run\.app|\.internal\b|googleapis\.com|integrate\.api\.nvidia\.com/);
			expect(served).not.toMatch(/worker_host|user_id|client_key|replicate_job_id/);
			expect(served).not.toContain(WORKER_HOST);
			expect(served).not.toContain(String(user.id));
			expect(served).not.toContain(CLIENT);
			expect(served).not.toContain(PROMPT);
			expect(served).not.toContain('recon-secret-for-tests');
			expect(served).not.toContain('contoso.example');
		}
	});
	// ── The contract docs/ops/forge-protected-lanes.md reads ────────────────
	it('pins lanes[].id and jobs["7d"].done / failed / success_pct, the fields the protected-lane rule reads', () => {
		const ids = stats.lanes.map((l) => l.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of ['trellis_selfhost', 'trellis_nvcf', 'triposg', 'pixal3d', 'trellis2', 'hunyuan3d']) expect(ids).toContain(id);
		for (const lane of stats.lanes.filter((l) => l.jobs)) {
			expect(typeof lane.id).toBe('string');
			const week = lane.jobs['7d'];
			expect(Number.isInteger(week.done)).toBe(true);
			expect(Number.isInteger(week.failed)).toBe(true);
			if (week.done + week.failed > 0) expect(typeof week.success_pct).toBe('number');
			else expect(week.success_pct ?? null).toBeNull();
		}
	});

	// ── One definition of success, proven on fixed rows ─────────────────────
	it('defines success_pct once: done / (done + failed), one decimal, null with nothing finished', () => {
		expect(successPct(3, 1)).toBe(75);
		expect(successPct(2, 1)).toBe(66.7);
		expect(successPct(0, 4)).toBe(0);
		expect(successPct(0, 0)).toBeNull();
		expect(typeof JOB_COUNTING.success_pct).toBe('string');
		expect(stats.methodology.job_counting).toEqual(JOB_COUNTING);
	});

	it('counts fixed rows by the rule: in progress excluded, abandoned counted as failed, windows by created_at', () => {
		const lane = stats.lanes.find((l) => l.id === 'triposg');
		// 7d: done 3, failed 1 + abandoned 1, in progress 1.
		expect(lane.jobs['7d']).toMatchObject({ done: 3, failed: 2, abandoned: 1, in_progress: 1, success_pct: 60 });
		// 24h: the three-day-old done job falls out.
		expect(lane.jobs['24h']).toMatchObject({ done: 2, failed: 2, abandoned: 1, in_progress: 1, success_pct: 50 });
		expect(lane.jobs['30d']).toMatchObject({ done: 3, failed: 2, success_pct: 60 });
	});

	it('declares a job abandoned only after every lane\'s reap limit has passed', () => {
		const longest = Math.max(DEFAULT_TIME_LIMIT.minutes, ...Object.values(LANE_TIME_LIMITS).map((l) => l.minutes));
		expect(ABANDONED_AFTER_MINUTES).toBeGreaterThan(longest);
	});

	// ── Every lane under its own id ─────────────────────────────────────────
	it('maps the generic provider labels to the lane ids the stats use, without renaming any backend id', () => {
		expect(LANE_ID_FOR_BACKEND.nvidia).toBe('trellis_nvcf');
		expect(laneByIdFor('trellis_nvcf').jobBackend).toBe('nvidia');
		expect(LANE_ID_FOR_BACKEND.gcp).toBe('avatar_reconstruction');
	});

	it('lists every other platform Forge lane under its own id, outside the NVIDIA lanes', () => {
		const others = stats.other_lanes;
		expect(Array.isArray(others)).toBe(true);
		const ids = others.map((l) => l.id);
		for (const id of ['huggingface', 'trellis', 'modly', 'modly_hunyuan', 'anigen', 'partcrafter']) expect(ids).toContain(id);
		// No NVIDIA lane twice, no bring-your-own-key lane at all.
		for (const id of ids) expect(stats.lanes.map((l) => l.jobBackend || l.id)).not.toContain(id);
		for (const id of ['meshy', 'tripo', 'rodin', 'stability', 'replicate_byok', 'nvidia']) expect(ids).not.toContain(id);
		const hf = others.find((l) => l.id === 'huggingface');
		expect(hf.jobs['7d']).toMatchObject({ done: 0, failed: 1, success_pct: 0 });
	});

	// ── Configured is not the same as serving ───────────────────────────────
	it('shows a configured lane that served nothing as idle, never as serving', () => {
		const by = (id) => stats.lanes.find((l) => l.id === id);
		expect(by('trellis_selfhost').serving).toMatchObject({ window: '7d', state: 'serving' });
		expect(by('triposg').serving.state).toBe('serving');
		expect(by('pixal3d').serving.state).toBe('idle');
		expect(by('pixal3d').serving.note).toMatch(/no finished job/i);
		expect(by('trellis2').serving.state).toBe('not_configured');
		expect(by('nim_chat').serving).toBeNull();
		expect(stats.other_lanes.find((l) => l.id === 'huggingface').serving.state).toBe('not_configured');
	});

	// ── Freshness ───────────────────────────────────────────────────────────
	it('flags a last probe older than three cadences as stale, with its age', () => {
		const embed = stats.lanes.find((l) => l.id === 'nim_embeddings');
		expect(embed.last_probe.stale).toBe(true);
		expect(embed.last_probe.age_minutes).toBeGreaterThanOrEqual(12 * 24 * 60 - 1);
		const chat = stats.lanes.find((l) => l.id === 'nim_chat');
		expect(chat.last_probe.stale).toBe(false);
	});

	it('says when it was computed and how long a CDN copy may be served', async () => {
		const { body } = await invoke(statsHandler, { url: '/api/nvidia/stats' });
		expect(Date.parse(body.generated_at)).toBeGreaterThan(Date.now() - 60_000);
		expect(body.cache).toEqual({ cdn_max_age_s: 300, browser_max_age_s: 60, stale_while_revalidate_s: 600, note: expect.any(String) });
	});

	it('answers an explicit 503 when the database read fails, never zeros', async () => {
		const real = holder.db;
		holder.db = { sql: async () => { throw new Error('connection terminated unexpectedly'); } };
		try {
			const { status, body } = await invoke(statsHandler, { url: '/api/nvidia/stats' });
			expect(status).toBe(503);
			expect(JSON.stringify(body)).toMatch(/stats_unavailable/);
			expect(body.lanes).toBeUndefined();
		} finally {
			holder.db = real;
		}
	});
});

/**
 * auto_rig_model on /mcp/3d, from the call to the finished model
 * (api/_mcp3d/tools/studio.js, api/_lib/rig-provider.js).
 *
 * On 2026-12-28 production had no rig worker and no Replicate rigger, so the
 * tool answered "not configured" while the site's own rig button worked on the
 * free Space. These tests pin the rigger order, that a Space job is polled and
 * stored, what the caller hears when the free quota is spent, the single retry
 * on a paid rigger, and that the site's rig limits apply to the account.
 *
 * The Space lane, the charge ledger and the poller are the real ones. Only the
 * network, storage and database edges are stood in.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';
process.env.APP_ORIGIN ||= 'https://three.ws';

const h = vi.hoisted(() => ({ gcp: null, replicate: null, space: null, stored: new Map(), rows: new Map(), calls: [], deny: {}, daily: null, unreachable: false }));

vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, {
		get: (_t, name) => async (key) => {
			h.calls.push([name, key]);
			return h.deny[name] ? { success: false, reset: Date.now() + h.deny[name] * 1000 } : { success: true, reset: Date.now() + 1000 };
		},
	}),
}));
vi.mock('../api/_lib/forge-scale.js', async (orig) => ({
	...(await orig()),
	dailyPaidAllowed: async (key) => {
		h.calls.push(['dailyPaid', key]);
		return h.daily || { ok: true };
	},
	dailyPaidRefund: async (key) => h.calls.push(['dailyPaidRefund', key]),
}));
vi.mock('../api/_providers/gcp.js', async (orig) => ({
	...(await orig()),
	createRegenProvider: () => {
		if (!h.gcp) throw new Error('GCP_RECONSTRUCTION_KEY env var is required for the gcp provider');
		return h.gcp;
	},
}));
vi.mock('../api/_providers/replicate.js', async (orig) => ({
	...(await orig()),
	createRegenProvider: () => {
		if (!h.replicate) throw new Error('REPLICATE_API_TOKEN env var is required for the replicate provider');
		return h.replicate;
	},
}));
vi.mock('../api/_lib/gradio-space.js', async (orig) => ({
	...(await orig()),
	uploadToSpace: async () => ({ path: '/tmp/model.glb' }),
	callSpace: (...a) => h.space(...a),
	downloadFirst: async () => Buffer.from('rigged glb bytes'),
}));
vi.mock('../api/_lib/fetch-model.js', async (orig) => ({ ...(await orig()), fetchModel: async () => ({ bytes: new Uint8Array([1, 2, 3]) }) }));
vi.mock('../api/_lib/r2.js', async (orig) => ({
	...(await orig()),
	putObject: async ({ key, body }) => void h.stored.set(key, Buffer.from(body)),
	getObjectBuffer: async (key) => {
		if (!h.stored.has(key)) throw new Error('NoSuchKey');
		return h.stored.get(key);
	},
	publicUrl: (key) => `https://three.ws/cdn/${key}`,
	cdnUrl: (key) => `https://three.ws/cdn/${key}`,
	keyFromPublicUrl: (url) => (String(url).startsWith('https://three.ws/cdn/') ? String(url).slice(21) : null),
}));
vi.mock('../api/_lib/provider-result-url.js', async (orig) => ({ ...(await orig()), fetchProviderGlbBuffer: async () => Buffer.from('paid glb') }));
vi.mock('../api/_lib/forge-store.js', async (orig) => ({
	...(await orig()),
	createCreation: async (row) => {
		if (h.noDatabase) return null;
		h.rows.set(row.replicateJobId, { id: `creation-${h.rows.size + 1}`, client_key: row.clientKey, status: 'generating', ...row });
		return h.rows.get(row.replicateJobId).id;
	},
	findByJobAnyClient: async ({ replicateJobId }) => h.rows.get(replicateJobId) || null,
	materializeCreation: async ({ replicateJobId, glbUrl }) => {
		const row = h.rows.get(replicateJobId);
		if (h.notAModel) return { invalidModel: true, error: 'not a GLB' };
		Object.assign(row, { status: 'done', from: glbUrl });
		return { id: row.id, glbUrl: `https://three.ws/cdn/forge/${row.id}.glb` };
	},
	markFailed: async ({ replicateJobId, error }) => void Object.assign(h.rows.get(replicateJobId), { status: 'failed', error }),
}));
vi.mock('../api/_lib/forge-lane-health.js', async (orig) => ({
	...(await orig()),
	laneUnreachable: async () => h.unreachable,
	markLaneUnhealthy: async () => void (h.unreachable = true),
}));
vi.mock('../api/_lib/rig-preflight.js', async (orig) => ({ ...(await orig()), preflightRig: (...a) => h.preflight(...a) }));
vi.mock('../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	assertSafePublicUrl: async (u) => {
		if (!String(u).startsWith('https://')) throw new Error('blocked');
	},
	fetchSafePublicUrlPinned: async () => ({ ok: true, headers: new Headers({ 'content-length': '2690000' }) }),
}));

const { toolDefs } = await import('../api/_mcp3d/tools/studio.js');
const { TOOLS } = await import('../api/_mcp3d/catalog.js');
const { SpaceError } = await import('../api/_lib/gradio-space.js');
const { resetHfToolsForTests, setLaneCooldownForTests } = await import('../api/_providers/hf-tools.js');

const tool = (name) => toolDefs.find((d) => d.name === name);
const AUTH = { userId: 'user-1' };
const REQ = { headers: {} };
const SOURCE = 'https://three.ws/avatars/mannequin.glb';
const rig = (auth = AUTH, req = REQ) => tool('auto_rig_model').handler({ glb_url: SOURCE }, auth, req);
const poll = (jobId) => tool('generation_status').handler({ job_id: jobId }, AUTH, REQ);
const envelope = Buffer.from(JSON.stringify({ mode: 'rerig', taskId: 't-1', baseUrl: 'https://rig.example', resultKey: 'rigged_gcs_url' })).toString('base64url');
const VENDORS = /hugging|zerogpu|gradio|replicate|\bspace\b/i;

const rigged = () => ({ output: [null, null, null, null, null, null, null, [{ path: '/tmp/out/model.glb' }]], base: 'https://s', prefix: '' });
const quotaSpent = (seconds = 1200) => new SpaceError('You have exceeded your ZeroGPU quota', { quota: true, resetSeconds: seconds });
const worker = (over = {}) => ({
	supportsMode: (m) => m === 'rerig',
	hasAnyMode: () => true,
	submit: vi.fn(async () => ({ extJobId: envelope, eta: 60 })),
	status: vi.fn(async () => ({ status: 'done', resultGlbUrl: 'https://storage.googleapis.com/rigs/a.glb' })),
	...over,
});
const paid = (over = {}) => ({
	supportsMode: (m) => m === 'rerig',
	submit: vi.fn(async () => ({ extJobId: 'pred123', eta: 30 })),
	status: vi.fn(async () => ({ status: 'done', resultGlbUrl: 'https://replicate.delivery/x/rigged.glb' })),
	...over,
});
async function pollUntilSettled(jobId) {
	for (let i = 0; i < 100; i += 1) {
		const out = await poll(jobId);
		if (['done', 'failed'].includes(out.structuredContent.status)) return out;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error('the job never settled');
}
const count = (name) => h.calls.filter(([n]) => n === name).length;
const text = (out) => out.content[0].text + JSON.stringify(out.structuredContent || {});

beforeEach(() => {
	vi.restoreAllMocks();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	Object.assign(h, { gcp: null, replicate: null, space: vi.fn(async () => rigged()), calls: [], deny: {}, daily: null, unreachable: false, noDatabase: false, notAModel: false });
	h.preflight = vi.fn(async ({ glbUrl }) => ({ ok: true, sourceUrl: glbUrl, subject: 'humanoid' }));
	h.stored.clear();
	h.rows.clear();
	process.env.HF_TOKEN = 'hf_test';
	delete process.env.FORGE_SERVICE_ACCOUNT_IDS;
	resetHfToolsForTests();
});

describe('which rigger takes the job', () => {
	it('the rig worker first, with the subject hint', async () => {
		h.gcp = worker();
		h.replicate = paid();
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ job_id: envelope, status: 'queued', eta_seconds: 60, creation_id: 'creation-1' });
		expect(h.gcp.submit).toHaveBeenCalledWith({ mode: 'rerig', sourceUrl: SOURCE, params: { subject: 'humanoid' } });
		expect(h.space).not.toHaveBeenCalled();
		expect(h.replicate.submit).not.toHaveBeenCalled();
	});

	it('the free Space when there is no worker, even with a paid rigger configured', async () => {
		h.replicate = paid();
		const out = await rig();
		expect(out.isError).toBeUndefined();
		expect(out.structuredContent.job_id).toMatch(/^hft_[a-f0-9]{32}$/);
		expect(h.replicate.submit).not.toHaveBeenCalled();
	});

	it('the paid rigger while the Space is cooling down, with nothing its schema lacks', async () => {
		h.replicate = paid();
		setLaneCooldownForTests('rerig', 900);
		const out = await rig();
		expect(h.space).not.toHaveBeenCalled();
		expect(h.replicate.submit).toHaveBeenCalledWith({ mode: 'rerig', sourceUrl: SOURCE, params: {} });
		const done = await poll(out.structuredContent.job_id);
		expect(done.structuredContent).toMatchObject({ status: 'done', glb_url: 'https://three.ws/cdn/forge/creation-1.glb', rigged: true });
		expect(h.replicate.status).toHaveBeenCalledWith('pred123');
	});

	it('moves on to the Space when the worker turns out to be unreachable', async () => {
		h.gcp = worker({ submit: vi.fn(async () => { throw Object.assign(new Error('404'), { frontEndRefusal: true }); }) });
		const out = await rig();
		expect(out.structuredContent.job_id).toMatch(/^hft_/);
		expect(h.unreachable).toBe(true);
	});

	it('says "not configured" only when there is no rigger at all, and charges nothing', async () => {
		delete process.env.HF_TOKEN;
		const out = await rig();
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ code: 'engine_unavailable', retryable: false });
		expect(out.content[0].text).toContain('Auto-rigging is not configured on this deployment.');
		expect(h.calls).toEqual([]);
	});

	it('hands out job ids generation_status accepts', async () => {
		const ids = [];
		ids.push((await rig()).structuredContent.job_id);
		h.gcp = worker();
		ids.push((await rig()).structuredContent.job_id);
		h.gcp = null;
		h.replicate = paid();
		setLaneCooldownForTests('rerig', 900);
		ids.push((await rig()).structuredContent.job_id);
		for (const job_id of ids) expect(TOOLS.generation_status.validate({ job_id })).toBe(true);
	});
});

describe('polling a Space job through generation_status', () => {
	it('goes from running to done with a stored model the account keeps', async () => {
		let finish;
		h.space = vi.fn(() => new Promise((r) => (finish = () => r(rigged()))));
		const id = (await rig()).structuredContent.job_id;
		expect(['queued', 'running']).toContain((await poll(id)).structuredContent.status);
		await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
		finish();
		const out = await pollUntilSettled(id);
		expect(out.structuredContent).toMatchObject({
			status: 'done',
			rigged: true,
			operation: 'rerig',
			engine: null,
			glb_url: 'https://three.ws/cdn/forge/creation-1.glb',
			creation_id: 'creation-1',
		});
		expect(h.rows.get(id)).toMatchObject({ userId: 'user-1', prompt: 'auto-rig', from: `https://three.ws/cdn/forge/hf-tools/${id}/glb.glb` });
		expect(text(out)).not.toMatch(VENDORS);
	});

	it('is filed under the rig lane, which the finalizer cron does not look up on Replicate', async () => {
		const id = (await rig()).structuredContent.job_id;
		expect(h.rows.get(id).backend).toBe('rig');
	});

	it('still answers from storage after a restart', async () => {
		const id = (await rig()).structuredContent.job_id;
		await vi.waitFor(() => expect(h.stored.has(`forge/hf-tools/${id}.json`)).toBe(true));
		resetHfToolsForTests();
		expect((await poll(id)).structuredContent.status).toBe('done');
	});

	it('hands out our own copy when there is no database', async () => {
		h.noDatabase = true;
		const id = (await rig()).structuredContent.job_id;
		expect((await pollUntilSettled(id)).structuredContent.glb_url).toBe(`https://three.ws/cdn/forge/hf-tools/${id}/glb.glb`);

		h.replicate = paid();
		setLaneCooldownForTests('rerig', 900);
		const second = await poll((await rig()).structuredContent.job_id);
		expect(second.structuredContent.glb_url).toMatch(/^https:\/\/three\.ws\/cdn\/forge\/rigs\/[a-f0-9]{40}\.glb$/);
	});

	it('a failed job names no vendor and gives the allowance back once', async () => {
		h.space = vi.fn(async () => { throw new SpaceError('the Space jasongzy/Make-It-Animatable on Hugging Face crashed'); });
		const id = (await rig()).structuredContent.job_id;
		const out = await pollUntilSettled(id);
		expect(out.structuredContent).toMatchObject({ code: 'generation_failed', status: 'failed' });
		expect(text(out)).not.toMatch(VENDORS);
		await poll(id);
		expect(h.calls.filter(([n]) => /Refund$/.test(n))).toEqual([['mcp3dGenerateRefund', 'user:user-1'], ['dailyPaidRefund', 'user:user-1']]);
		expect(h.rows.get(id).status).toBe('failed');
	});

	it('a result that is not a model is a failure', async () => {
		h.notAModel = true;
		const out = await pollUntilSettled((await rig()).structuredContent.job_id);
		expect(out.structuredContent.status).toBe('failed');
	});

	it('an id nobody issued is unknown, not a failed rig', async () => {
		expect((await poll('hft_nope')).structuredContent.code).toBe('unknown_job');
	});
});

describe('when the free quota is spent', () => {
	it('with no other rigger, says rigging is busy and when it frees up', async () => {
		setLaneCooldownForTests('rerig', 1200);
		const out = await rig();
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', reason: 'rig_busy', retryable: true, retry_after: 1200 });
		expect(out.content[0].text).toMatch(/Rigging is busy.*about 20 minutes.*UTC/);
		expect(text(out)).not.toMatch(VENDORS);
		expect(text(out)).not.toMatch(/not configured/);
		expect(h.calls).toEqual([]);
	});

	it('spent while the model was being checked: busy, and everything is handed back', async () => {
		h.preflight = vi.fn(async ({ glbUrl }) => {
			setLaneCooldownForTests('rerig', 600);
			return { ok: true, sourceUrl: glbUrl, subject: null };
		});
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ reason: 'rig_busy', retry_after: 600 });
		for (const refund of ['mcp3dGenerateRefund', 'mcp3dGenerateGlobalRefund', 'dailyPaidRefund']) expect(count(refund)).toBe(1);
	});

	it('spent after the job started, no paid rigger: the poll reports it with retry_after', async () => {
		h.space = vi.fn(async () => { throw quotaSpent(1200); });
		const out = await pollUntilSettled((await rig()).structuredContent.job_id);
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', reason: 'rig_busy', status: 'failed', retryable: true });
		expect(out.structuredContent.retry_after).toBeGreaterThan(1190);
		expect(out.structuredContent.retry_after).toBeLessThanOrEqual(1200);
		expect(text(out)).not.toMatch(VENDORS);
		expect(count('mcp3dGenerateRefund')).toBe(1);
	});

	it('spent after the job started, paid rigger configured: retried there once under the same id', async () => {
		h.space = vi.fn(async () => { throw quotaSpent(); });
		h.replicate = paid({ status: vi.fn().mockResolvedValueOnce({ status: 'running' }).mockResolvedValue({ status: 'done', resultGlbUrl: 'https://replicate.delivery/x/r.glb' }) });
		const id = (await rig()).structuredContent.job_id;
		await vi.waitFor(() => expect(h.stored.has(`forge/hf-tools/${id}.json`)).toBe(true));
		const [a, b] = await Promise.all([poll(id), poll(id)]);
		expect([a, b].every((o) => !o.isError)).toBe(true);
		const out = await pollUntilSettled(id);
		expect(out.structuredContent).toMatchObject({ job_id: id, status: 'done', glb_url: 'https://three.ws/cdn/forge/creation-1.glb' });
		expect(h.replicate.submit).toHaveBeenCalledTimes(1);
		expect(h.replicate.submit).toHaveBeenCalledWith({ mode: 'rerig', sourceUrl: SOURCE, params: {} });
		expect(count('mcp3dGenerateRefund')).toBe(0);

		resetHfToolsForTests();
		expect((await poll(id)).structuredContent.status).toBe('done');
		expect(h.replicate.submit).toHaveBeenCalledTimes(1);
	});

	it('a paid rigger that refuses the retry is not asked again', async () => {
		h.space = vi.fn(async () => { throw quotaSpent(); });
		h.replicate = paid({ submit: vi.fn(async () => { throw new Error('replicate said no'); }) });
		const id = (await rig()).structuredContent.job_id;
		expect((await pollUntilSettled(id)).structuredContent.reason).toBe('rig_busy');
		await poll(id);
		expect(h.replicate.submit).toHaveBeenCalledTimes(1);
	});
});

describe('rig limits, on the buckets POST /api/forge?action=rig charges', () => {
	it('charges the signed-in account and the platform breaker once', async () => {
		await rig();
		expect(h.calls).toEqual([['mcp3dGenerate', 'user:user-1'], ['mcp3dGenerateGlobal', undefined], ['dailyPaid', 'user:user-1']]);
	});

	it.each([
		['mcp3dGenerate', 'rig_limit_account', []],
		['mcp3dGenerateGlobal', 'rig_limit_capacity', ['mcp3dGenerateRefund']],
	])('a full %s bucket refuses with retry_after and starts nothing', async (bucket, reason, refunds) => {
		h.deny[bucket] = 300;
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', reason, retryable: true, retry_after: 300 });
		expect(h.calls.map(([n]) => n).filter((n) => /Refund$/.test(n))).toEqual(refunds);
		expect(h.preflight).not.toHaveBeenCalled();
		expect(h.space).not.toHaveBeenCalled();
	});

	it('a spent daily allowance refuses and hands the hourly and platform hits back', async () => {
		h.daily = { ok: false, resetAt: Date.now() + 7_200_000 };
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ reason: 'rig_limit_daily', retry_after: 7200 });
		expect(count('mcp3dGenerateRefund')).toBe(1);
		expect(count('mcp3dGenerateGlobalRefund')).toBe(1);
		expect(h.space).not.toHaveBeenCalled();
	});

	it('a model the preflight refuses costs nothing and says why', async () => {
		h.preflight = vi.fn(async () => ({ ok: false, status: 422, body: { error: 'rig_not_riggable', title: 'x', message: 'It was made as a katana, which has no limbs to move.' } }));
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ code: 'invalid_input', reason: 'rig_not_riggable', retryable: false });
		expect(out.content[0].text).toContain('katana');
		for (const refund of ['mcp3dGenerateRefund', 'mcp3dGenerateGlobalRefund', 'dailyPaidRefund']) expect(count(refund)).toBe(1);
		expect(h.space).not.toHaveBeenCalled();
	});

	it('a rigger that errors is a retryable tool error, and the platform breaker keeps its hit', async () => {
		h.gcp = worker({ submit: vi.fn(async () => { throw new Error('ECONNRESET at 10.0.0.4'); }) });
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ code: 'upstream_error', retryable: true, retry_after: 30 });
		expect(text(out)).not.toContain('10.0.0.4');
		expect(count('mcp3dGenerateRefund')).toBe(1);
		expect(count('mcp3dGenerateGlobalRefund')).toBe(0);
	});

	it('a paid rigger at its spending limit costs the caller nothing', async () => {
		delete process.env.HF_TOKEN;
		h.replicate = paid({ submit: vi.fn(async () => { throw Object.assign(new Error('Generation is at capacity for now.'), { code: 'spend_limited', retryAfter: 1800 }); }) });
		const out = await rig();
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', reason: 'spend_limited', retry_after: 1800 });
		expect(count('mcp3dGenerateRefund')).toBe(1);
		expect(count('mcp3dGenerateGlobalRefund')).toBe(1);
		expect(text(out)).not.toMatch(VENDORS);
	});

	it('a buyer with no account is counted by its own key', async () => {
		await rig({ rateKey: 'x402:0xabc', source: 'x402' });
		expect(h.calls[0]).toEqual(['mcp3dGenerate', 'x402:0xabc']);
	});

	it('a service account acting for an X user is held to that user’s day too', async () => {
		const id = '11111111-2222-3333-4444-555555555555';
		process.env.FORGE_SERVICE_ACCOUNT_IDS = id;
		h.deny.forgeSubjectDaily = 60;
		const refused = await rig({ userId: id }, { headers: { 'x-three-acting-for': 'x:42' } });
		expect(refused.structuredContent).toMatchObject({ code: 'rate_limited', reason: 'rig_limit_subject' });
		expect(count('mcp3dGenerateRefund')).toBe(1);
		const stranger = await rig(AUTH, { headers: { 'x-three-acting-for': 'x:42' } });
		expect(stranger.structuredContent.code).toBe('invalid_input');
	});
});

describe('automatic rigging of a finished reconstruction', () => {
	const finalize = async ({ provider, params }) => {
		vi.resetModules();
		const submit = vi.fn(async () => ({ extJobId: 'rig-1', eta: 30 }));
		const createAvatar = vi.fn(async () => ({ id: 'avatar-1' }));
		vi.doMock('../api/_lib/db.js', async (orig) => ({ ...(await orig()), sql: async () => [] }));
		vi.doMock('../api/_lib/glb-inspect.js', async (orig) => ({ ...(await orig()), isValidGlbHeader: () => true, inspectGlb: () => ({ isRigged: false, skeletonJointCount: 0 }) }));
		vi.doMock('../api/_lib/avatars.js', async (orig) => ({ ...(await orig()), createAvatar }));
		vi.doMock('../api/_lib/draft-mint.js', () => ({ mintDraftAgentIdentity: async () => ({ status: 'ok' }) }));
		vi.doMock('../api/_lib/webhook-dispatch.js', () => ({ dispatchWebhooks: async () => {} }));
		vi.doMock('../api/_lib/regen-provider.js', async (orig) => ({
			...(await orig()),
			getRegenProviderForMode: async () => ({ name: provider, instance: { supportsMode: () => true, submit } }),
		}));
		const { finalizeReconstructStage } = await import('../api/_lib/reconstruct-finalize.js');
		const out = await finalizeReconstructStage({ userId: 'u1', jobId: 'j1', job: { provider, params: { name: 'Me', ...params } }, glbUrl: 'https://x/m.glb' });
		return { rigs: submit.mock.calls.length, status: out.status, meta: createAvatar.mock.calls[0]?.[0].input.source_meta };
	};
	const prompt = (words) => ({ source: 'prompt', prompt: words });

	it.each(['replicate', 'gcp'])('never rigs an object, and delivers it anyway (%s)', async (provider) => {
		const out = await finalize({ provider, params: prompt('a red wooden chair') });
		expect(out).toMatchObject({ rigs: 0, status: 'done', meta: { auto_rig_skipped: 'not_humanoid' } });
	});

	it('rigs a named humanoid on either rigger', async () => {
		expect(await finalize({ provider: 'replicate', params: prompt('a medieval knight in full armor') })).toMatchObject({ rigs: 1 });
		expect(await finalize({ provider: 'gcp', params: prompt('a medieval knight in full armor') })).toMatchObject({ rigs: 1 });
	});

	it('pays for a rig only when the prompt names a humanoid', async () => {
		expect(await finalize({ provider: 'replicate', params: prompt('glowing zorblax') })).toMatchObject({ rigs: 0, status: 'done' });
		expect(await finalize({ provider: 'gcp', params: prompt('glowing zorblax') })).toMatchObject({ rigs: 1 });
	});

	it('still rigs a selfie, whose subject is a person', async () => {
		expect(await finalize({ provider: 'replicate', params: {} })).toMatchObject({ rigs: 1 });
	});
});

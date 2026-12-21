// The Pollinations lane: their documented job API (submit with respond-async,
// poll /v1/jobs/{id}, download /result), and its place as the very last resort.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const putObject = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../api/_lib/r2.js', () => ({ putObject, cdnUrl: (key) => `https://cdn.example/${key}` }));

const { createRegenProvider } = await import('../../api/_providers/pollinations.js');
const { BACKENDS, freeLaneCandidates } = await import('../../api/_lib/forge-tiers.js');
const { normalizeForgeOptions } = await import('../../api/_lib/forge-options.js');
const { submitLastResortLane } = await import('../../api/_lib/forge-failover.js');
const { decodeJobToken } = await import('../../api/_lib/forge-job-token.js');
const { thirdPartyPoller } = await import('../../api/cron/forge-finalize.js');

const API = 'https://gen.pollinations.ai';
const JOB = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const PHOTO = 'https://three.ws/photo.png';
const realFetch = globalThis.fetch;
const savedKey = process.env.POLLINATIONS_API_KEY;

function glb() {
	const json = Buffer.from('{"asset":{"version":"2.0"}} ');
	const out = Buffer.alloc(20 + json.length);
	out.writeUInt32LE(0x46546c67, 0);
	out.writeUInt32LE(2, 4);
	out.writeUInt32LE(out.length, 8);
	out.writeUInt32LE(json.length, 12);
	out.writeUInt32LE(0x4e4f534a, 16);
	json.copy(out, 20);
	return out;
}
const reply = (body, status = 200) => new Response(Buffer.isBuffer(body) ? body : JSON.stringify(body), { status });

let calls;
function serve(routes) {
	calls = [];
	globalThis.fetch = vi.fn(async (url, init = {}) => {
		calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
		const hit = Object.entries(routes).find(([k]) => String(url).startsWith(API + k));
		if (!hit) throw new Error(`unexpected ${url}`);
		return typeof hit[1] === 'function' ? hit[1](calls.at(-1)) : hit[1];
	});
}

beforeEach(() => {
	process.env.POLLINATIONS_API_KEY = 'sk_test';
	process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret';
	putObject.mockClear();
});
afterEach(() => {
	globalThis.fetch = realFetch;
	if (savedKey === undefined) delete process.env.POLLINATIONS_API_KEY;
	else process.env.POLLINATIONS_API_KEY = savedKey;
});

describe('pollinations provider', () => {
	it('needs a key', () => {
		delete process.env.POLLINATIONS_API_KEY;
		expect(() => createRegenProvider()).toThrow(/POLLINATIONS_API_KEY/);
	});

	it('submits the photo as a background job on a free model', async () => {
		serve({ '/3d/': reply({ id: JOB, status: 'pending' }, 202) });
		const job = await createRegenProvider({ settleMs: 0 }).submit({ sourceUrl: PHOTO, params: { prompt: 'a red/blue mug' } });
		expect(job.extJobId).toBe(JOB);
		expect(calls[0].url).toBe(`${API}/3d/a%20red%2Fblue%20mug`);
		expect(calls[0].init.headers).toMatchObject({ prefer: 'respond-async', authorization: 'Bearer sk_test' });
		expect(calls[0].body).toEqual({ model: 'sandflow/dust-v1-9b', image: PHOTO });
	});

	it('asks the second free model when the first is at its limit, and reports a full lane', async () => {
		serve({ '/3d/': (c) => (c.body.model === 'sandflow/dust-v1-9b' ? reply({ error: 'busy' }, 429) : reply({ id: JOB }, 202)) });
		expect((await createRegenProvider({ settleMs: 0 }).submit({ sourceUrl: PHOTO })).extJobId).toBe(JOB);

		serve({ '/3d/': () => reply({ error: 'busy' }, 429) });
		await expect(createRegenProvider({ settleMs: 0 }).submit({ sourceUrl: PHOTO })).rejects.toMatchObject({ code: 'rate_limited' });
		expect(calls).toHaveLength(2);
	});

	// Seen live 2026-12-21: a job was accepted with 202, then failed a second later
	// with "Per-user limit of 1 RPM exceeded", so the submit alone looks fine.
	it('moves to the second model when the limit only shows after the job was accepted', async () => {
		const SECOND = JOB.replace(/^9/, 'a');
		serve({
			'/3d/': (c) => reply({ id: c.body.model === 'sandflow/dust-v1-9b' ? JOB : SECOND }, 202),
			[`/v1/jobs/${JOB}`]: () => reply({ status: 'failed', error: { httpStatus: 429, message: 'Per-user limit of 1 RPM exceeded' } }),
			[`/v1/jobs/${SECOND}`]: () => reply({ status: 'pending' }),
		});
		expect((await createRegenProvider({ settleMs: 0 }).submit({ sourceUrl: PHOTO })).extJobId).toBe(SECOND);
	});

	it('does not ask again after a refusal that a second model cannot fix', async () => {
		serve({ '/3d/': () => reply({ error: 'no balance' }, 402) });
		await expect(createRegenProvider({ settleMs: 0 }).submit({ sourceUrl: PHOTO })).rejects.toThrow(/402/);
		expect(calls).toHaveLength(1);
	});

	it('keeps a finished model that came back at once', async () => {
		serve({ '/3d/': reply(glb()) });
		const provider = createRegenProvider({ settleMs: 0 });
		const { extJobId } = await provider.submit({ sourceUrl: PHOTO });
		const key = putObject.mock.calls[0][0].key;
		expect(await provider.status(extJobId)).toEqual({ status: 'done', resultGlbUrl: `https://cdn.example/${key}` });
	});

	it('polls, then stores the finished model under the job id', async () => {
		let state = 'pending';
		serve({ [`/v1/jobs/${JOB}/result`]: () => reply(glb()), [`/v1/jobs/${JOB}`]: () => reply({ id: JOB, status: state }) });
		const provider = createRegenProvider({ settleMs: 0 });
		expect(await provider.status(JOB)).toEqual({ status: 'running' });
		state = 'succeeded';
		expect(await provider.status(JOB)).toEqual({ status: 'done', resultGlbUrl: `https://cdn.example/forge/pollinations/${JOB}.glb` });
	});

	it('fails a job that failed, vanished, or finished as something that is not a model', async () => {
		serve({ [`/v1/jobs/${JOB}`]: reply({ status: 'failed' }) });
		expect((await createRegenProvider({ settleMs: 0 }).status(JOB)).status).toBe('failed');
		serve({ [`/v1/jobs/${JOB}`]: reply({}, 404) });
		expect((await createRegenProvider({ settleMs: 0 }).status(JOB)).status).toBe('failed');
		serve({ [`/v1/jobs/${JOB}/result`]: reply({ html: 'nope' }), [`/v1/jobs/${JOB}`]: reply({ status: 'succeeded' }) });
		expect(await createRegenProvider({ settleMs: 0 }).status(JOB)).toMatchObject({ status: 'failed', error: expect.stringMatching(/not a 3D model/) });
		expect(putObject).not.toHaveBeenCalled();
	});

	it('never sends an unexpected id to their API', async () => {
		serve({});
		expect((await createRegenProvider({ settleMs: 0 }).status('../account')).status).toBe('failed');
		expect(calls).toHaveLength(0);
	});
});

describe('place in the Forge', () => {
	it('cannot be picked and never leads', () => {
		const { errors } = normalizeForgeOptions({ backend: 'pollinations', path: 'image' });
		expect(errors[0].field).toBe('backend');
		expect(errors[0].message).not.toContain('pollinations');
		expect(BACKENDS.pollinations.paths).toEqual([]);
		for (const tier of ['draft', 'standard', 'high']) expect(freeLaneCandidates('image', tier, true, null, 'US')).not.toContain('pollinations');
	});

	it('takes the job when no other lane is there, with a handle the poll can route', async () => {
		serve({ '/3d/': reply({ id: JOB }, 202) });
		const attempted = Object.keys(BACKENDS).filter((id) => id !== 'pollinations');
		const out = await submitLastResortLane({ attempted, country: 'DE', imageUrl: PHOTO, prompt: 'a mug', tierId: 'standard' });
		expect(out).toMatchObject({ backend: 'pollinations', extJobId: JOB });
		expect(decodeJobToken(out.handle)).toMatchObject({ provider: 'pollinations', taskId: JOB });
	});

	it('is finished by the background sweep when the visitor has left', async () => {
		const status = vi.fn(async () => ({ status: 'running' }));
		const poller = await thirdPartyPoller({ backend: 'pollinations', replicate_job_id: JOB }, { pollinations: { status } });
		await poller.poll();
		expect(status).toHaveBeenCalledWith(JOB);
		expect(decodeJobToken(poller.handle)).toMatchObject({ provider: 'pollinations', taskId: JOB });
	});
});

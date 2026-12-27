/**
 * Forge editing tools on free Hugging Face ZeroGPU Spaces (api/_providers/hf-tools.js,
 * api/_lib/gradio-space.js, api/_lib/edit-provider.js).
 *
 * 2026-12-27: the GPU editing workers are gone with the Google Cloud account.
 * TripoSplat, LATO.2 and Make-It-Animatable run on public ZeroGPU Spaces, so the
 * splat, artist-retopology and auto-rig tools come back on the free daily quota.
 * These tests pin the lane contract with the network mocked: the Gradio call
 * protocol, re-hosting the Space's temporary files, the result fields each
 * handler reads, the anonymous retry when the account's quota is spent, and the
 * cooldown that turns the tool off in the catalog until the quota comes back.
 *
 * LIVE_HF=1 additionally runs one real TripoSplat job (about 25 s, spends quota).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const stored = new Map();
vi.mock('../../api/_lib/r2.js', () => ({
	putObject: vi.fn(async ({ key, body }) => {
		stored.set(key, Buffer.from(body));
	}),
	publicUrl: (key) => `https://cdn.example/${key}`,
	getObjectBuffer: vi.fn(async (key) => {
		if (!stored.has(key)) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
		return stored.get(key);
	}),
}));
vi.mock('../../api/_lib/fetch-model.js', () => ({
	fetchModel: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3, 4]), contentType: 'image/png' })),
}));

const ENV = ['HF_TOKEN', 'HF_TOOL_LANES', 'HF_SPACE_TRIPOSPLAT', 'GCP_RECONSTRUCTION_KEY', 'MODEL_TRIPOSPLAT_URL', 'MODEL_TRIPOSPLAT_KEY'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;

// Queue messages for one event, as Gradio's /queue/data stream sends them.
function sse(messages) {
	const text = messages.map((m) => `data: ${JSON.stringify({ event_id: 'evt1', ...m })}\n\n`).join('');
	return new Response(new Blob([text]).stream(), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const completed = (data) => ({ msg: 'process_completed', success: true, output: { data } });
const QUOTA_MESSAGE = 'You have exceeded your ZeroGPU quota (60s requested vs. 0s left). Try again in 0:20:00.';

// A fake Space: config, upload, queue join, the queue stream, and its /file= route.
// A caller in `quotaFor` gets ZeroGPU's refusal the way it really arrives: a
// failed process_completed carrying the message.
function fakeSpace({ outputs, messages, quotaFor = new Set(), seen = [] }) {
	let lastAuth = null;
	return vi.fn(async (url, init = {}) => {
		const u = String(url);
		const auth = init.headers?.authorization || null;
		seen.push({ url: u, auth });
		if (u.endsWith('/config')) {
			return Response.json({ api_prefix: '/gradio_api', protocol: 'sse_v3', dependencies: [{ id: 0, api_name: 'generate' }, { id: 3, api_name: 'pipeline' }] });
		}
		if (u.endsWith('/gradio_api/upload')) return Response.json(['/tmp/gradio/abc/input.png']);
		if (u.endsWith('/gradio_api/queue/join')) {
			lastAuth = auth;
			return Response.json({ event_id: 'evt1' });
		}
		if (u.includes('/gradio_api/queue/data?session_hash=')) {
			if (quotaFor.has(lastAuth)) return sse([{ msg: 'process_completed', success: false, output: { error: QUOTA_MESSAGE } }]);
			return sse(messages || [{ msg: 'process_starts' }, completed(outputs)]);
		}
		if (u.includes('/file=')) return new Response(Buffer.from(`bytes of ${u.split('/').pop()}`), { status: 200 });
		return new Response('not found', { status: 404 });
	});
}

async function waitDone(provider, id) {
	for (let i = 0; i < 100; i++) {
		const st = await provider.status(id);
		if (st.status === 'done' || st.status === 'failed') return st;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error('job never finished');
}

beforeEach(async () => {
	stored.clear();
	for (const k of ENV) delete process.env[k];
	const { resetHfToolsForTests } = await import('../../api/_providers/hf-tools.js');
	resetHfToolsForTests();
	(await import('../../api/_lib/gradio-space.js')).resetSpaceConfigCache();
});

afterEach(() => {
	globalThis.fetch = realFetch;
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

const SPLAT_OUTPUTS = [
	{ path: '/tmp/gradio/1/preprocessed.png', meta: { _type: 'gradio.FileData' } },
	{ path: '/tmp/gradio/2/splat.ply', meta: { _type: 'gradio.FileData' } },
	{ path: '/tmp/gradio/2/splat.splat', meta: { _type: 'gradio.FileData' } },
	'65,536 gaussians  ·  generation: 11.2s',
	11.2,
];

describe('the Space lanes', () => {
	it('are off without HF_TOKEN, so nothing changes on a deployment that never set it', async () => {
		const { createHfToolProvider } = await import('../../api/_providers/hf-tools.js');
		expect(createHfToolProvider().supportsMode('triposplat')).toBe(false);
		process.env.HF_TOKEN = 'hf_test';
		expect(createHfToolProvider().supportsMode('triposplat')).toBe(true);
		expect(createHfToolProvider().supportsMode('holopart')).toBe(false);
		process.env.HF_TOOL_LANES = 'off';
		expect(createHfToolProvider().supportsMode('triposplat')).toBe(false);
	});

	it('runs a splat on the Space, re-hosts both files, and reports what the splat endpoint reads', async () => {
		process.env.HF_TOKEN = 'hf_test';
		const seen = [];
		globalThis.fetch = fakeSpace({ outputs: SPLAT_OUTPUTS, seen });
		const { createHfToolProvider } = await import('../../api/_providers/hf-tools.js');
		const p = createHfToolProvider();
		const job = await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/photo.png', params: { num_gaussians: 65536 } });
		expect(job.extJobId).toMatch(/^hft_[a-f0-9]{32}$/);
		const st = await waitDone(p, job.extJobId);
		expect(st).toMatchObject({ status: 'done', numGaussians: 65536 });
		expect(st.resultSplatUrl).toMatch(/^https:\/\/cdn\.example\/forge\/hf-tools\/hft_[a-f0-9]+\/splat\.splat$/);
		expect(st.plyUrl).toMatch(/\/ply\.ply$/);
		// The bytes were copied to our storage, not left on the Space.
		expect([...stored.keys()].some((k) => k.endsWith('/splat.splat'))).toBe(true);
		// The input was uploaded (newer Gradio will not fetch a URL), then the call carried its path.
		const enqueue = seen.find((s) => s.url.endsWith('/queue/join'));
		expect(enqueue.auth).toBe('Bearer hf_test');
	});

	it('keeps a generator step's file when later steps send only "no change" updates and diffs', async () => {
		process.env.HF_TOKEN = 'hf_test';
		const rigged = { path: '/tmp/gradio/9/model_rigged.glb', meta: { _type: 'gradio.FileData' } };
		const update = { __type__: 'update' };
		// Step 1 sends full outputs, later steps diffs against them (sse_v3), and
		// the generator closes with bare updates for every slot: what
		// Make-It-Animatable's /pipeline does.
		const first = Array(9).fill(update);
		const diffs = Array(9).fill([]);
		diffs[7] = [['replace', [], rigged]];
		globalThis.fetch = fakeSpace({
			messages: [
				{ msg: 'process_generating', output: { data: first } },
				{ msg: 'process_generating', output: { data: diffs } },
				{ msg: 'process_generating', output: { data: Array(9).fill([['replace', [], update]]) } },
				completed(Array(9).fill(update)),
			],
		});
		const { createHfToolProvider } = await import('../../api/_providers/hf-tools.js');
		const p = createHfToolProvider();
		const job = await p.submit({ mode: 'rerig', sourceUrl: 'https://cdn.example/man.glb', params: {} });
		const st = await waitDone(p, job.extJobId);
		expect(st.status).toBe('done');
		expect(st.resultGlbUrl).toMatch(/\/glb\.glb$/);
		expect(st.rigged).toBe(true);
	});

	it('retries anonymously when the account quota is spent, then cools the lane down when both are', async () => {
		process.env.HF_TOKEN = 'hf_test';
		const seen = [];
		globalThis.fetch = fakeSpace({ outputs: SPLAT_OUTPUTS, quotaFor: new Set(['Bearer hf_test']), seen });
		const hf = await import('../../api/_providers/hf-tools.js');
		const p = hf.createHfToolProvider();
		const ok = await waitDone(p, (await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/a.png' })).extJobId);
		expect(ok.status).toBe('done');
		expect(seen.filter((s) => s.url.endsWith('/queue/join')).map((s) => s.auth)).toEqual(['Bearer hf_test', null]);

		globalThis.fetch = fakeSpace({ outputs: SPLAT_OUTPUTS, quotaFor: new Set(['Bearer hf_test', null]) });
		const spent = await waitDone(p, (await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/b.png' })).extJobId);
		expect(spent).toMatchObject({ status: 'failed', errorKind: 'quota' });
		expect(spent.error).toMatch(/free GPU time .* about 20 minutes/);
		expect(hf.laneCooldownSeconds('triposplat')).toBeGreaterThan(1100);
		expect(p.supportsMode('triposplat')).toBe(false);
	});

	it('answers a finished job from storage after a restart, and an unfinished one as interrupted', async () => {
		process.env.HF_TOKEN = 'hf_test';
		globalThis.fetch = fakeSpace({ outputs: SPLAT_OUTPUTS });
		const hf = await import('../../api/_providers/hf-tools.js');
		const p = hf.createHfToolProvider();
		const { extJobId } = await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/a.png' });
		await waitDone(p, extJobId);
		hf.resetHfToolsForTests(); // the process restarted: memory is gone, storage is not
		expect((await p.status(extJobId)).status).toBe('done');
		const st = await p.status('hft_' + '0'.repeat(32));
		expect(st).toMatchObject({ status: 'failed', code: 'hf_job_missing' });
	});

	it('fails a job whose Space returned no splat instead of reporting a broken result', async () => {
		process.env.HF_TOKEN = 'hf_test';
		globalThis.fetch = fakeSpace({ outputs: ['no files here'] });
		const { createHfToolProvider } = await import('../../api/_providers/hf-tools.js');
		const p = createHfToolProvider();
		const st = await waitDone(p, (await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/a.png' })).extJobId);
		expect(st.status).toBe('failed');
		expect(st.error).toMatch(/without a splat file/);
	});
});

describe('createEditProvider', () => {
	it('prefers a connected worker, and falls back to the Space lane without one', async () => {
		process.env.HF_TOKEN = 'hf_test';
		const { createEditProvider } = await import('../../api/_lib/edit-provider.js');
		expect(createEditProvider().laneFor('triposplat')).toBe('space');
		process.env.MODEL_TRIPOSPLAT_URL = 'https://triposplat.example';
		process.env.MODEL_TRIPOSPLAT_KEY = 'k';
		expect(createEditProvider().laneFor('triposplat')).toBe('worker');
	});

	it('still says "not configured" when there is neither a worker nor a token', async () => {
		const { createEditProvider } = await import('../../api/_lib/edit-provider.js');
		expect(() => createEditProvider()).toThrow(/GCP_RECONSTRUCTION_KEY/);
	});

	it('routes a Space job id back to the Space lane', async () => {
		process.env.HF_TOKEN = 'hf_test';
		globalThis.fetch = fakeSpace({ outputs: SPLAT_OUTPUTS });
		const { createEditProvider } = await import('../../api/_lib/edit-provider.js');
		const p = createEditProvider();
		const job = await p.submit({ mode: 'triposplat', sourceUrl: 'https://cdn.example/a.png' });
		expect((await waitDone(p, job.extJobId)).status).toBe('done');
	});
});

describe('catalog and operator guidance', () => {
	it('offers the splat, artist-mesh and rig tools on the free lane, and turns one off while its quota is spent', async () => {
		process.env.HF_TOKEN = 'hf_test';
		const hf = await import('../../api/_providers/hf-tools.js');
		const { forgeToolAvailability, toolFix } = await import('../../api/_lib/forge-tool-availability.js');
		const tools = forgeToolAvailability();
		for (const id of ['triposplat', 'lato2', 'rig']) expect(tools[id].available, id).toBe(true);
		expect(tools.holopart.available).toBe(false);
		hf.setLaneCooldownForTests('triposplat', 1800);
		expect(forgeToolAvailability().triposplat.available).toBe(false);
		expect(toolFix('triposplat')).toMatch(/used today's GPU quota and is back in about 30 minutes/);
	});

	it('names the free lane in the fix line when it is not turned on', async () => {
		const { toolFix } = await import('../../api/_lib/forge-tool-availability.js');
		expect(toolFix('lato2')).toMatch(/set HF_TOKEN .* 0x4c48\/lato2-mesh-generation Space/);
	});
});

describe.runIf(process.env.LIVE_HF === '1')('live: TripoSplat on ZeroGPU', () => {
	it('makes a real splat', async () => {
		const { callSpace, uploadToSpace, fileCandidates, downloadFirst } = await import('../../api/_lib/gradio-space.js');
		const png = Buffer.from(await (await realFetch('https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Duck/screenshot/screenshot.png')).arrayBuffer());
		globalThis.fetch = realFetch;
		const file = await uploadToSpace({ space: 'VAST-AI/TripoSplat', buffer: png, name: 'duck.png' });
		const { output, base, prefix } = await callSpace({ space: 'VAST-AI/TripoSplat', api: 'generate', data: [file, 0, 20, 3.0, 65536, 'splat'] });
		const splat = output.find((o) => o?.path?.endsWith('.splat'));
		const bytes = await downloadFirst(fileCandidates(splat, base, prefix));
		expect(bytes.length).toBeGreaterThan(1_000_000);
	}, 300_000);
});

// The queue route wants every handler input, State included, and returns every
// output; the API documents fewer. Shapes copied from the live configs on
// 2026-12-27 (Make-It-Animatable /pipeline and LATO.2 /generate).
describe('queue input and output mapping', () => {
	const comp = (id, type, value = null) => ({ id, type, props: { value } });

	it('puts a null at a State input and drops State from the outputs (Make-It-Animatable)', async () => {
		const { queueInputs, apiOutputs } = await import('../../api/_lib/gradio-space.js');
		const config = { components: [comp(1, 'state'), comp(2, 'model3d'), comp(3, 'checkbox'), comp(9, 'model3d'), comp(10, 'file')] };
		const dep = { inputs: [1, 2, 3], outputs: [1, 9, 10] };
		expect(queueInputs(dep, config, ['file', true])).toEqual([null, 'file', true]);
		expect(apiOutputs(dep, config, [{ db: 1 }, { path: 'a.glb' }, { path: 'a.fbx' }])).toEqual([{ path: 'a.glb' }, { path: 'a.fbx' }]);
	});

	it('fills inputs the API leaves undocumented with the config defaults (LATO.2)', async () => {
		const { queueInputs } = await import('../../api/_lib/gradio-space.js');
		const config = {
			components: [comp(1, 'radio', 'image'), comp(2, 'image'), comp(3, 'model3d'), comp(4, 'slider', 2000), comp(5, 'slider', 3.0), comp(6, 'slider', 24), comp(7, 'slider', 50), comp(8, 'number', 42), comp(9, 'checkbox', true), comp(10, 'state')],
		};
		const dep = { inputs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
		expect(queueInputs(dep, config, ['mesh', null, 'f', 1500, 3.0, 25])).toEqual(['mesh', null, 'f', 1500, 3.0, 25, 50, 42, true, null]);
	});

	it('leaves a handler whose inputs the API documents in full untouched (SDXL inpainting)', async () => {
		const { queueInputs } = await import('../../api/_lib/gradio-space.js');
		const config = { components: [comp(1, 'imageeditor'), comp(2, 'textbox')] };
		expect(queueInputs({ inputs: [1, 2] }, config, ['e', 'p'])).toEqual(['e', 'p']);
	});
});

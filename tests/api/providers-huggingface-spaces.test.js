// Space call shapes measured live on 2026-12-21:
//   TripoSR's /generate expects the output of its own /preprocess (background
//   removed, object centred on grey). Handed a raw photo it returned a mangled mesh.
//   Gradio 5+ Spaces (microsoft/TRELLIS.2) answer 404 on /call and serve the same
//   API under /gradio_api/call.
//   TRELLIS.2's /generate_glb runs with its own preparation off, so the photo has
//   to go through its /preprocess_image first.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const KEYS = ['HF_TOKEN', 'HF_RECONSTRUCT_SPACES', 'HF_RECONSTRUCT_SPACE', 'S3_ENDPOINT'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const PHOTO = 'https://three.ws/photo.png';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const sse = (output) => new Response(`event: complete\ndata: ${JSON.stringify(output)}\n\n`, { status: 200 });
const dataOf = (call) => JSON.parse(call[1].body).data;

beforeEach(() => {
	for (const k of KEYS) delete process.env[k];
	process.env.HF_TOKEN = 'hf_test_token';
	vi.resetModules();
});
afterEach(() => {
	globalThis.fetch = realFetch;
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

async function submit(params = {}) {
	const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
	const provider = createRegenProvider();
	const job = await provider.submit({ mode: 'reconstruct', params: { images: [PHOTO], ...params } });
	return (await provider.status(job.extJobId)).resultGlbUrl;
}

describe('TripoSR Space', () => {
	it('builds from the prepared cutout, not the raw photo', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'stabilityai/TripoSR:generate';
		const base = 'https://stabilityai-triposr.hf.space';
		const prepared = { path: '/tmp/gradio/abc/image.png', url: `${base}/call/file=/tmp/gradio/abc/image.png` };
		const fetchMock = vi.fn(async (url) => {
			if (url === `${base}/call/preprocess`) return json({ event_id: 'p1' });
			if (url === `${base}/call/preprocess/p1`) return sse([prepared]);
			if (url === `${base}/call/generate`) return json({ event_id: 'g1' });
			if (url === `${base}/call/generate/g1`) return sse([{ path: '/tmp/m.obj' }, { path: '/tmp/m.glb' }]);
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		expect(await submit()).toBe(`${base}/file=/tmp/m.glb`);
		const calls = Object.fromEntries(fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST').map((c) => [c[0].split('/').pop(), dataOf(c)]));
		expect(calls.preprocess).toEqual([expect.objectContaining({ path: PHOTO }), true, 0.85]);
		expect(calls.generate[0]).toMatchObject({ path: prepared.path, meta: { _type: 'gradio.FileData' } });
		expect(calls.generate[1]).toBe(256);
	});

	it('sends the prepared cutout on the queue route too, when the build is refused without a reason', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'stabilityai/TripoSR:generate';
		const base = 'https://stabilityai-triposr.hf.space';
		const prepared = { path: '/tmp/gradio/abc/image.png' };
		const fetchMock = vi.fn(async (url) => {
			if (url === `${base}/call/preprocess`) return json({ event_id: 'p1' });
			if (url === `${base}/call/preprocess/p1`) return sse([prepared]);
			if (url === `${base}/call/generate`) return json({ event_id: 'g1' });
			if (url === `${base}/call/generate/g1`) return new Response('event: error\ndata: null\n\n', { status: 200 });
			if (url === `${base}/config`) return json({ api_prefix: '', dependencies: [{ api_name: 'generate' }] });
			if (url === `${base}/queue/join`) return json({ event_id: 'q1' });
			if (url.startsWith(`${base}/queue/data`)) return new Response(`data: ${JSON.stringify({ msg: 'process_completed', success: true, output: { data: [{ path: '/tmp/m.glb' }] } })}\n\n`, { status: 200 });
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		expect(await submit()).toBe(`${base}/file=/tmp/m.glb`);
		const join = fetchMock.mock.calls.find((c) => c[0] === `${base}/queue/join`);
		expect(dataOf(join)[0]).toMatchObject({ path: prepared.path });
	});

	it('asks about the preparation step when that is what was refused, then builds', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'stabilityai/TripoSR:generate';
		const base = 'https://stabilityai-triposr.hf.space';
		let prepares = 0;
		const fetchMock = vi.fn(async (url) => {
			if (url === `${base}/call/preprocess`) return json({ event_id: `p${++prepares}` });
			if (url === `${base}/call/preprocess/p1`) return new Response('event: error\ndata: null\n\n', { status: 200 });
			if (url === `${base}/call/preprocess/p2`) return sse([{ path: '/tmp/cut.png' }]);
			if (url === `${base}/call/generate`) return json({ event_id: 'g1' });
			if (url === `${base}/call/generate/g1`) return sse([{ path: '/tmp/m.glb' }]);
			if (url === `${base}/config`) return json({ dependencies: [{ api_name: 'preprocess' }, { api_name: 'generate' }] });
			if (url === `${base}/queue/join`) return json({ event_id: 'q1' });
			if (url.startsWith(`${base}/queue/data`)) return new Response(`data: ${JSON.stringify({ msg: 'process_completed', success: true, output: { data: [{ path: '/tmp/cut.png' }] } })}\n\n`, { status: 200 });
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		expect(await submit()).toBe(`${base}/file=/tmp/m.glb`);
		const join = JSON.parse(fetchMock.mock.calls.find((c) => c[0] === `${base}/queue/join`)[1].body);
		expect(join.fn_index).toBe(0);
		expect(join.data[0]).toMatchObject({ path: PHOTO });
	});
});

describe('Gradio 5 Spaces', () => {
	it('prepares the photo, then builds with the TRELLIS.2 arguments, under the /gradio_api prefix', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'microsoft/TRELLIS.2:generate_glb';
		const base = 'https://microsoft-trellis-2.hf.space';
		const cutout = '/tmp/gradio/ac99/image.png';
		const fetchMock = vi.fn(async (url) => {
			if (url === `${base}/call/preprocess_image`) return json({ detail: 'Not Found' }, 404);
			if (url === `${base}/gradio_api/call/preprocess_image`) return json({ event_id: 'p1' });
			if (url === `${base}/gradio_api/call/preprocess_image/p1`) return sse([{ path: cutout }]);
			if (url === `${base}/call/generate_glb`) return json({ detail: 'Not Found' }, 404);
			if (url === `${base}/gradio_api/call/generate_glb`) return json({ event_id: 't1' });
			if (url === `${base}/gradio_api/call/generate_glb/t1`) return sse([{ path: '/tmp/t.glb' }]);
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		expect(await submit({ seed: 7 })).toBe(`${base}/gradio_api/file=/tmp/t.glb`);
		const prep = dataOf(fetchMock.mock.calls.find((c) => c[0].endsWith('/gradio_api/call/preprocess_image')));
		expect(prep).toEqual([expect.objectContaining({ path: PHOTO })]);
		const data = dataOf(fetchMock.mock.calls.find((c) => c[0].endsWith('/gradio_api/call/generate_glb')));
		expect(data).toEqual([expect.objectContaining({ path: cutout }), 7, '1024', 7.5, 0.7, 12, 5, 7.5, 0.5, 12, 3, 1, 0, 12, 3, 300000, 2048]);
	});
});

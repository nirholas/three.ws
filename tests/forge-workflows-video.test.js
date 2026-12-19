// @vitest-environment jsdom
//
// The Video node in Forge Workflows (src/forge-workflows/video.js, the `video`
// executor in executors.js). By default it renders on the person's device with
// Forge Reel; with Engine set to Grok cinematic it asks the hero-clip endpoint
// for a Grok Imagine Video clip, and when Grok cannot make it here (no key on
// the deployment, a signed-out visitor) it renders the same move on the device
// and says so on the card. The browser renderer is replaced at the module
// boundary: WebGL and WebCodecs are proven in the browser run, not in jsdom.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HERO_CLIP_DURATIONS, publicPresets } from '../api/_lib/hero-clip.js';
import {
	VIDEO_MOVES,
	OWN_SECONDS,
	GROK_SECONDS,
	GROK_FALLBACK_NOTE,
	GROK_SIGNED_OUT_NOTE,
	videoPlan,
	heroClipRequest,
	grokUnavailable,
	videoFilename,
} from '../src/forge-workflows/video.js';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({})),
	getTierPass: vi.fn(async () => null),
	attachTierPass: vi.fn((h = {}) => h),
}));

const renders = [];
vi.mock('../src/forge-reel.js', () => ({
	renderReelVideo: vi.fn(async (opts) => {
		renders.push(opts);
		const frames = opts.seconds * 30;
		for (const f of [1, frames / 2, frames]) opts.onProgress?.({ phase: 'frames', frame: f, frames });
		return {
			blob: new Blob([new Uint8Array(2_400_000)], { type: 'video/mp4' }),
			mime: 'video/mp4',
			ext: 'mp4',
			label: 'MP4 (H.264)',
			path: 'webcodecs',
			fellBack: false,
			frames,
			seconds: opts.seconds,
			width: 1280,
			height: 720,
		};
	}),
}));

const MESH = 'https://three.ws/cdn/forge/lantern.glb';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// The documented no-key answer (api/v1/models/hero-clip.js create(), FAILURES.not_configured).
const NO_KEY = {
	error: 'clips_unavailable',
	error_description: 'Hero clips are not available yet. The turntable below is built from real renders of your model.',
	message: 'Hero clips are not available yet. The turntable below is built from real renders of your model.',
	retry: false,
	available: false,
	source: { kind: 'url', id: null, title: 'lantern', page: null },
	fallback: { turntable_url: '/api/render/animate?src=x', refs: [] },
};

let calls;
let heroClip;
beforeEach(() => {
	renders.length = 0;
	calls = [];
	heroClip = { post: () => reply(503, NO_KEY), polls: [] };
	URL.createObjectURL = vi.fn(() => 'blob:http://localhost/clip');
	URL.revokeObjectURL = vi.fn();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			const u = String(url);
			calls.push({ url: u, method: init.method || 'GET', body: init.body, credentials: init.credentials });
			if (u === '/api/v1/models/hero-clip' && init.method === 'POST') return heroClip.post();
			if (u.startsWith('/api/v1/models/hero-clip?job=')) return heroClip.polls.shift() || reply(200, { data: { status: 'generating', elapsed_s: 9 } });
			if (u === '/api/scene-upload') {
				return reply(200, { upload_url: 'https://r2.example/put', public_url: 'https://three.ws/cdn/capture/uploads/a/clip.mp4', method: 'PUT', headers: { 'content-type': 'video/mp4' } });
			}
			if (u === 'https://r2.example/put') return new Response(null, { status: 200 });
			return reply(404, {});
		}),
	);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function runVideo(params, { mesh = { url: MESH, filename: 'lantern.glb', prompt: 'a brass lantern' }, iter = null } = {}) {
	const { EXECUTORS } = await import('../src/forge-workflows/executors.js');
	const progress = [];
	const out = await EXECUTORS.video({
		params: { engine: 'own', move: 'turntable', seconds: 4, grokSeconds: 6, aspect: 'wide', filename: 'lantern-reel', ...params },
		inputs: { mesh },
		iter,
		signal: new AbortController().signal,
		progress: (p) => progress.push(p),
	});
	return { out, progress };
}

describe('the Video node in the registry', () => {
	it('takes a model, gives nothing downstream, and sits with the outputs', async () => {
		const { NODE_TYPES, PALETTE } = await import('../src/forge-workflows/node-types.js');
		const def = NODE_TYPES.video;
		expect(def.inputs).toEqual([{ id: 'mesh', type: 'mesh', label: 'Model' }]);
		expect(def.outputs).toEqual([]);
		expect(PALETTE.find((g) => g.id === 'output').types).toContain('video');
	});

	it('shows the device lengths and aspect for the own engine, the Grok lengths for Grok', async () => {
		const { NODE_TYPES, visibleParams, paramOptions } = await import('../src/forge-workflows/node-types.js');
		const def = NODE_TYPES.video;
		const own = visibleParams(def, { engine: 'own' }).map((p) => p.id);
		const grok = visibleParams(def, { engine: 'grok' }).map((p) => p.id);
		expect(own).toEqual(expect.arrayContaining(['engine', 'move', 'seconds', 'aspect']));
		expect(own).not.toContain('grokSeconds');
		expect(grok).toEqual(expect.arrayContaining(['engine', 'move', 'grokSeconds']));
		expect(grok).not.toContain('seconds');
		expect(grok).not.toContain('aspect');
		const values = (id) => paramOptions(def.params.find((p) => p.id === id)).map((o) => o.value);
		expect(values('seconds')).toEqual([...OWN_SECONDS]);
		expect(values('grokSeconds')).toEqual([...GROK_SECONDS]);
		expect(values('move')).toEqual(VIDEO_MOVES.map((m) => m.value));
		expect(def.params.find((p) => p.id === 'engine').default).toBe('own');
	});

	it('warns before a run that a signed-out Grok run renders on the device, and that orbit and rise becomes a turntable', async () => {
		const { NODE_TYPES } = await import('../src/forge-workflows/node-types.js');
		const msgs = NODE_TYPES.video
			.validate({ params: { engine: 'grok', move: 'orbit_rise', filename: 'x' } }, { signedIn: false })
			.map((m) => (typeof m === 'string' ? m : m.message));
		expect(msgs.some((m) => /sign/i.test(m) && /device/i.test(m))).toBe(true);
		expect(msgs.some((m) => /turntable/i.test(m))).toBe(true);
	});

	it('refuses a file name a filesystem would reject', async () => {
		const { NODE_TYPES } = await import('../src/forge-workflows/node-types.js');
		expect(NODE_TYPES.video.validate({ params: { engine: 'own', filename: 'a/b' } }, {})).toHaveLength(1);
	});
});

describe('Grok preset mapping and the hero-clip request', () => {
	const heroPresets = publicPresets().map((p) => p.id);

	it('maps every move onto a preset the hero-clip endpoint accepts', () => {
		expect(videoPlan({ engine: 'grok', move: 'turntable' }).grokPreset).toBe('turntable');
		expect(videoPlan({ engine: 'grok', move: 'push_in' }).grokPreset).toBe('hero_push_in');
		expect(videoPlan({ engine: 'grok', move: 'reveal' }).grokPreset).toBe('product_reveal');
		const orbit = videoPlan({ engine: 'grok', move: 'orbit_rise' });
		expect(orbit.grokPreset).toBe('turntable');
		expect(orbit.grokNote).toMatch(/turntable/);
		for (const m of VIDEO_MOVES) expect(heroPresets).toContain(m.grok);
	});

	it('offers exactly the durations the endpoint takes', () => {
		expect([...GROK_SECONDS]).toEqual([...HERO_CLIP_DURATIONS]);
		expect(videoPlan({ engine: 'grok', grokSeconds: 12 }).seconds).toBe(4);
		expect(videoPlan({ engine: 'own', seconds: 8 }).seconds).toBe(8);
	});

	it('builds the lite single-frame request from the public mesh URL', () => {
		const plan = videoPlan({ engine: 'grok', move: 'push_in', grokSeconds: 8 });
		expect(heroClipRequest({ glbUrl: MESH, plan, title: '  a brass lantern ' })).toEqual({
			glb_url: MESH,
			preset: 'hero_push_in',
			duration: 8,
			tier: 'lite',
			title: 'a brass lantern',
		});
	});

	it('tells "Grok cannot make this here" apart from a failed clip', () => {
		expect(grokUnavailable({ status: 503 }, NO_KEY)).toBe('unavailable');
		expect(grokUnavailable({ status: 503 }, { error: 'video_unavailable' })).toBe('unavailable');
		expect(grokUnavailable({ status: 401 }, { error: 'sign_in_required' })).toBe('signed_out');
		expect(grokUnavailable({ status: 422 }, { error: 'clip_refused' })).toBe(null);
		expect(grokUnavailable({ status: 429 }, { error: 'video_busy' })).toBe(null);
	});

	it('names files after the model, the move and the loop item', () => {
		expect(videoFilename('lantern reel', 'push_in', 'mp4')).toBe('lantern-reel-push-in.mp4');
		expect(videoFilename('lantern', 'turntable', 'webm', 2)).toBe('lantern-turntable-3.webm');
	});
});

describe('the own engine', () => {
	it('renders the chosen move, length and aspect on the device with real frame progress', async () => {
		const { out, progress } = await runVideo({ move: 'push_in', seconds: 8, aspect: 'tall' });
		expect(renders).toHaveLength(1);
		expect(renders[0]).toMatchObject({ modelUrl: MESH, presetId: 'push_in', seconds: 8, aspectId: 'tall' });
		const labels = progress.map((p) => p.label);
		expect(labels).toContain('Rendering frame 1 of 240');
		expect(labels).toContain('Rendering frame 240 of 240');
		expect(progress.find((p) => p.label === 'Rendering frame 120 of 240').pct).toBe(50);
		expect(out.result.video).toMatchObject({ url: 'blob:http://localhost/clip', engine: 'own' });
		expect(out.result.download.filename).toBe('lantern-reel-push-in.mp4');
		expect(out.result.stats).toBe('8 s · 240 frames · 1280x720 MP4 (H.264) · 2.3 MB');
		expect(out.outputs).toBeUndefined();
	});

	it('uploads nothing until the person presses Save, then stores the clip and links it', async () => {
		const { out } = await runVideo({});
		expect(calls).toEqual([]);
		const save = out.result.actions.find((a) => a.id === 'save-video');
		const saved = await save.run({ signal: new AbortController().signal });
		expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /api/scene-upload', 'PUT https://r2.example/put']);
		expect(JSON.parse(calls[0].body)).toEqual({ content_type: 'video/mp4', size_bytes: 2_400_000, filename: 'lantern-reel-turntable.mp4' });
		expect(calls[0].credentials).toBe('include');
		expect(saved.links[0]).toEqual({ label: 'Open saved video', href: 'https://three.ws/cdn/capture/uploads/a/clip.mp4' });
	});
});

describe('the Grok engine', () => {
	it('falls back to the device on the no-key 503 and says so on the card', async () => {
		const { out } = await runVideo({ engine: 'grok', move: 'reveal', grokSeconds: 10 });
		const post = calls.find((c) => c.method === 'POST');
		expect(post.url).toBe('/api/v1/models/hero-clip');
		expect(JSON.parse(post.body)).toEqual({ glb_url: MESH, preset: 'product_reveal', duration: 10, tier: 'lite', title: 'a brass lantern' });
		expect(renders).toHaveLength(1);
		expect(renders[0]).toMatchObject({ presetId: 'reveal', seconds: 10, aspectId: 'wide' });
		expect(out.result.note).toBe(GROK_FALLBACK_NOTE);
		expect(out.result.video.engine).toBe('own');
	});

	it('falls back for a signed-out visitor and offers the sign-in', async () => {
		heroClip.post = () => reply(401, { error: 'sign_in_required', message: 'Sign in to make a hero clip.' });
		const { out } = await runVideo({ engine: 'grok' });
		expect(renders).toHaveLength(1);
		expect(out.result.note).toBe(GROK_SIGNED_OUT_NOTE);
		expect(out.result.links.some((l) => l.label === 'Sign in' && l.href.startsWith('/login?next='))).toBe(true);
	});

	it('polls the job and shows the stored clip when Grok makes it', async () => {
		vi.useFakeTimers();
		heroClip.post = () => reply(202, { data: { status: 'generating', job: 'hc1.abc', poll_url: '/api/v1/models/hero-clip?job=hc1.abc', seconds: 6, poster: 'https://three.ws/api/render/glb?x=1' } });
		heroClip.polls = [
			reply(200, { data: { status: 'generating', elapsed_s: 12 } }),
			reply(200, { data: { status: 'done', clip_url: 'https://three.ws/cdn/hero-clips/req_1.mp4', page_url: '/hero-clip/req_1', duration: 6, poster: 'https://three.ws/api/render/glb?x=1' } }),
		];
		const pending = runVideo({ engine: 'grok', move: 'orbit_rise', grokSeconds: 6 });
		await vi.advanceTimersByTimeAsync(10_000);
		const { out, progress } = await pending;
		expect(renders).toHaveLength(0);
		expect(progress.some((p) => p.label === 'Grok is making the clip')).toBe(true);
		expect(out.result.video).toEqual({ url: 'https://three.ws/cdn/hero-clips/req_1.mp4', poster: 'https://three.ws/api/render/glb?x=1', engine: 'grok' });
		expect(out.result.links).toEqual([
			{ label: 'Download MP4', href: 'https://three.ws/cdn/hero-clips/req_1.mp4', download: 'lantern-reel-orbit-rise.mp4' },
			{ label: 'Open clip page', href: '/hero-clip/req_1' },
		]);
		expect(out.result.note).toMatch(/turntable/);
		expect(out.result.stats).toBe('Grok Imagine Video · 6 s');
	});

	it('fails with the reason when Grok refuses the clip itself', async () => {
		heroClip.post = () => reply(422, { error: 'clip_refused', message: 'The video model declined this clip under its content policy. Try a different preset, or a different model.', retry: false });
		const err = await runVideo({ engine: 'grok' }).catch((e) => e);
		expect(err.name).toBe('StepError');
		expect(err.message).toMatch(/declined this clip/);
		expect(renders).toHaveLength(0);
	});

	it('uploads a model that only exists in this browser before asking Grok', async () => {
		const glb = new Blob([new TextEncoder().encode('glTF'), new Uint8Array(60)], { type: 'model/gltf-binary' });
		const realFetch = globalThis.fetch;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, init = {}) => {
				if (String(url) === '/api/scene-glb-upload') {
					calls.push({ url: String(url), method: init.method });
					return reply(200, { upload_url: 'https://r2.example/glb', public_url: 'https://three.ws/cdn/scene/a/model.glb', method: 'PUT' });
				}
				if (String(url) === 'https://r2.example/glb') return new Response(null, { status: 200 });
				return realFetch(url, init);
			}),
		);
		await runVideo({ engine: 'grok' }, { mesh: { url: null, blob: glb, filename: 'local.glb' } });
		const post = calls.find((c) => c.url === '/api/v1/models/hero-clip');
		expect(JSON.parse(post.body).glb_url).toBe('https://three.ws/cdn/scene/a/model.glb');
	});
});

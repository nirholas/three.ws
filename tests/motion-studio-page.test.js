// @vitest-environment jsdom
// Motion Studio (/motion): the page is wired into the build, the dev server and
// the production route table, the module the page loads exists, and a failure
// from /api/motion reaches the visitor in the API's own words.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MotionError, beatIndexAt, failureTitle, mountMotionStudio, requestMotion } from '../src/motion-studio.js';

const ROOT = join(import.meta.dirname, '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const page = read('pages/motion.html');

describe('wiring', () => {
	it('loads a module that exists', () => {
		const src = page.match(/<script type="module" src="(\/src\/[^"]+)"/)?.[1];
		expect(src).toBe('/src/motion-studio.js');
		expect(existsSync(join(ROOT, src))).toBe(true);
		expect(existsSync(join(ROOT, 'src/motion-stage.js'))).toBe(true);
	});

	it('is a Vite build input', () => {
		expect(read('vite.config.js')).toMatch(/\bmotion:\s*resolve\(__dirname, 'pages\/motion\.html'\)/);
	});

	it('is served by the dev server with and without a trailing slash', () => {
		const cfg = read('vite.config.js');
		expect(cfg).toMatch(/'\/motion':\s*resolve\(root, 'pages\/motion\.html'\)/);
		expect(cfg).toMatch(/'\/motion\/':\s*resolve\(root, 'pages\/motion\.html'\)/);
	});

	it('is routed in production with and without a trailing slash', () => {
		const routes = JSON.parse(read('vercel.json')).routes;
		for (const src of ['/motion', '/motion/']) {
			expect(routes.find((r) => r.src === src)?.dest).toBe('/motion.html');
		}
	});

	it('has a docs article for the "Score reference" link', () => {
		expect(page).toContain('href="/docs/motion"');
		expect(existsSync(join(ROOT, 'docs/motion.md'))).toBe(true);
	});
});

describe('beatIndexAt', () => {
	const beats = [{ at: 0.2 }, { at: 0.5 }, { at: 0.9 }];
	it('is -1 before the first beat lands, then follows the clock', () => {
		expect(beatIndexAt(beats, 0)).toBe(-1);
		expect(beatIndexAt(beats, 0.2)).toBe(0);
		expect(beatIndexAt(beats, 0.6)).toBe(1);
		expect(beatIndexAt(beats, 5)).toBe(2);
	});
});

const reply = (status, body, headers = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const options = { loop: false, idle: true, rootMotion: true, fingers: true };

describe('requestMotion', () => {
	it('asks GET /api/motion for a prompt, with the export options', async () => {
		const fetchImpl = vi.fn(async () => reply(200, { clip: { tracks: [] }, score: { beats: [] } }));
		await requestMotion(fetchImpl, { prompt: 'wave hello', options }, new AbortController().signal);
		const url = new URL(fetchImpl.mock.calls[0][0], 'http://x');
		expect(url.pathname).toBe('/api/motion');
		expect(url.searchParams.get('prompt')).toBe('wave hello');
		expect(url.searchParams.get('rootmotion')).toBe('1');
	});

	it('posts a score to recompile it', async () => {
		const fetchImpl = vi.fn(async () => reply(200, { clip: { tracks: [] }, score: { beats: [] } }));
		await requestMotion(fetchImpl, { score: { beats: [{}] }, options }, new AbortController().signal);
		expect(fetchImpl.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(fetchImpl.mock.calls[0][1].body).score).toEqual({ beats: [{}] });
	});

	it('carries the API error_description and offers a retry only when it can help', async () => {
		const run = (status, body) =>
			requestMotion(async () => reply(status, body), { prompt: 'x y', options }, new AbortController().signal).catch((e) => e);
		const refused = await run(422, { error: 'unrecognized_motion', error_description: 'no known action in "x y"', actions: ['bow'] });
		expect(refused).toBeInstanceOf(MotionError);
		expect(refused.message).toBe('no known action in "x y"');
		expect(refused.actions).toEqual(['bow']);
		expect(refused.retryable).toBe(false);
		const limited = await run(429, { error: 'rate_limited', error_description: 'Too many requests.', retry_after: 12 });
		expect(limited.retryable).toBe(true);
		expect(limited.message).toContain('Try again in 12 seconds');
		expect((await run(503, { error: 'model_unavailable', error_description: 'down' })).retryable).toBe(true);
		expect((await run(400, { error: 'invalid_score', error_description: 'bad' })).retryable).toBe(false);
	});

	it('treats a network failure as retryable and a malformed success as an error', async () => {
		const down = await requestMotion(async () => { throw new TypeError('fetch failed'); }, { prompt: 'a b', options }, new AbortController().signal).catch((e) => e);
		expect(down.code).toBe('network');
		expect(down.retryable).toBe(true);
		expect(failureTitle(down)).toMatch(/reach/);
		const odd = await requestMotion(async () => reply(200, { hello: 1 }), { prompt: 'a b', options }, new AbortController().signal).catch((e) => e);
		expect(odd.code).toBe('bad_response');
	});
});

function mount(fetchImpl, search = '') {
	document.body.innerHTML = page.slice(page.indexOf('<main'), page.indexOf('</main>') + 7);
	window.history.replaceState(null, '', `/motion${search}`);
	const stage = {
		setLoop: vi.fn(),
		setSpeed: vi.fn(),
		setRig: vi.fn(async () => {}),
		setClip: vi.fn(() => ({ duration: 1, coverage: 1 })),
		play: vi.fn(() => true),
		pause: vi.fn(),
		seek: vi.fn(),
		state: () => ({ time: 0, duration: 1, playing: true }),
	};
	const studio = mountMotionStudio({ document, window, fetch: fetchImpl, loadStage: async () => async () => stage });
	return { studio, stage };
}

const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('the page', () => {
	it('shows the API reason, the actions it can do, and no retry for an unrecognized motion', async () => {
		const fetchImpl = vi.fn(async () =>
			reply(422, { error: 'unrecognized_motion', error_description: 'no known action in "xyzzy plugh"; this lane covers bow, wave', actions: ['bow', 'wave'] }),
		);
		mount(fetchImpl);
		document.getElementById('mo-prompt').value = 'xyzzy plugh';
		document.getElementById('mo-form').dispatchEvent(new Event('submit', { cancelable: true }));
		await settle();
		const box = document.getElementById('mo-error');
		expect(box.hidden).toBe(false);
		expect(box.getAttribute('role')).toBe('alert');
		expect(box.textContent).toContain('no known action in "xyzzy plugh"');
		expect([...box.querySelectorAll('.mo-pill')].map((b) => b.textContent)).toEqual(['bow', 'wave']);
		expect(box.querySelector('.mo-btn-primary')).toBeNull();
		expect(document.getElementById('mo-go').disabled).toBe(false);
		expect(document.getElementById('mo-empty').hidden).toBe(false);
	});

	it('offers Try again after a 503, and the retry asks the API again', async () => {
		let calls = 0;
		const fetchImpl = vi.fn(async () => {
			calls++;
			return calls === 1
				? reply(503, { error: 'model_unavailable', error_description: 'The language model lane is not reachable.' })
				: reply(200, { clip: { tracks: [] }, score: { beats: [{ at: 0.2, in: 0.2, hold: 0, label: 'ready' }], loop: false }, summary: 'ok', duration: 1, tracks: 0, warnings: [], source: { lane: 'composer' } });
		});
		const { stage } = mount(fetchImpl);
		document.getElementById('mo-prompt').value = 'bow deeply';
		document.getElementById('mo-form').dispatchEvent(new Event('submit', { cancelable: true }));
		await settle();
		const again = document.querySelector('#mo-error .mo-btn-primary');
		expect(again.textContent).toBe('Try again');
		expect(document.getElementById('mo-error').textContent).toContain('The language model lane is not reachable.');
		again.click();
		await settle();
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(document.getElementById('mo-error').hidden).toBe(true);
		expect(document.querySelectorAll('#mo-beats .mo-beat')).toHaveLength(1);
		expect(stage.setClip).toHaveBeenCalledOnce();
		expect(document.getElementById('mo-play').disabled).toBe(false);
	});

	it('refuses an empty prompt without calling the API', async () => {
		const fetchImpl = vi.fn();
		mount(fetchImpl);
		document.getElementById('mo-form').dispatchEvent(new Event('submit', { cancelable: true }));
		await settle();
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(document.getElementById('mo-error').textContent).toContain('Describe the motion');
	});

	it('reports a score the server rejected, in the edit panel, without losing the motion on stage', async () => {
		const ok = { clip: { tracks: [] }, score: { beats: [{ at: 0.2, in: 0.2, hold: 0, label: 'ready' }], loop: false }, summary: 'ok', duration: 1, tracks: 0, warnings: [], source: { lane: 'composer' } };
		const fetchImpl = vi.fn(async (_url, init) =>
			init?.method === 'POST' ? reply(400, { error: 'invalid_score', error_description: 'score.beats: must be a non-empty array', path: 'score.beats' }) : reply(200, ok),
		);
		mount(fetchImpl, '?prompt=bow%20deeply');
		await settle();
		const editor = document.getElementById('mo-score-json');
		editor.value = '{"beats":"x"}';
		editor.dispatchEvent(new Event('input'));
		document.getElementById('mo-recompile').click();
		await settle();
		expect(document.getElementById('mo-edit-error').textContent).toContain('score.beats: must be a non-empty array');
		expect(document.querySelectorAll('#mo-beats .mo-beat')).toHaveLength(1);
	});

	it('says why when the 3D preview cannot start, and keeps the score', async () => {
		const ok = { clip: { tracks: [] }, score: { beats: [{ at: 0.2, in: 0.2, hold: 0, label: 'ready' }], loop: false }, summary: 'ok', duration: 1, tracks: 0, warnings: [], source: { lane: 'composer' } };
		document.body.innerHTML = page.slice(page.indexOf('<main'), page.indexOf('</main>') + 7);
		window.history.replaceState(null, '', '/motion?prompt=bow%20deeply');
		mountMotionStudio({ document, window, fetch: async () => reply(200, ok), loadStage: async () => { throw new Error('WebGL is not available.'); } });
		await settle();
		const note = document.getElementById('mo-note');
		expect(note.hidden).toBe(false);
		expect(note.textContent).toContain('WebGL is not available.');
		expect(document.querySelectorAll('#mo-beats .mo-beat')).toHaveLength(1);
		expect(document.getElementById('mo-dl-clip').disabled).toBe(false);
	});
});

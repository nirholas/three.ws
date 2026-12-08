// @vitest-environment jsdom
//
// The /pose "describe a motion" box and its guards (src/animation-library.js):
// a description that can never be a motion is refused before any request, a
// failed job offers Try again with the same words, a travelling motion plays in
// place, and a model with no skeleton gets "Rig it first" plus a button that
// runs the real rig job contract and loads the result.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { AnimationLibrary, motionWaitText } from '../src/animation-library.js';
import { parseClipJSON } from '../src/animation-retarget.js';
import { rootTravel } from '../src/generated-motion.js';
import { Bone, Group } from 'three';

const HERE = dirname(fileURLToPath(import.meta.url));
const WALK = JSON.parse(readFileSync(join(HERE, 'fixtures/text2motion-walk-clip.json'), 'utf8'));

const json = (status, body, headers = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function makeLibrary({ rig = { kind: 'gltf', getBones: () => new Array(20) }, loadRigged } = {}) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const statuses = [];
	const lib = new AnimationLibrary({
		host,
		getRig: () => rig,
		setStatus: (msg, kind) => statuses.push({ msg, kind }),
		loadRigged,
	});
	lib._renderShell();
	return { lib, host, statuses, last: () => statuses.at(-1) };
}

let fetchMock;
beforeEach(() => {
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('describe-a-motion prompt guard', () => {
	it.each([[''], ['   '], ['!!!'], ['aaaaaaa'], ['12345']])('refuses %j before any request', async (prompt) => {
		const { lib, last } = makeLibrary();
		await lib.generateFromText(prompt);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(last().kind).toBe('error');
		expect(last().msg).toMatch(/waving hello/);
	});

	it('refuses with no rig loaded, before any request', async () => {
		const { lib, last } = makeLibrary({ rig: { kind: 'mannequin' } });
		await lib.generateFromText('a person waves hello');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(last().msg).toMatch(/rigged avatar/i);
	});
});

describe('a failed generation', () => {
	it('says nothing was used and offers Try again with the same words', async () => {
		const { lib, host, last } = makeLibrary();
		fetchMock.mockResolvedValueOnce(json(502, { error: 'motion_failed', message: 'upstream exploded at 0x1f' }));
		await lib.generateFromText('  a person   waves hello ');
		expect(last().kind).toBe('error');
		expect(last().msg).toMatch(/Nothing was used from your allowance/);
		expect(last().msg).not.toMatch(/0x1f/);
		const retry = host.querySelector('.al-gen-retry');
		expect(retry.hidden).toBe(false);

		fetchMock.mockResolvedValueOnce(json(429, { error: 'rate_limited' }, { 'retry-after': '600' }));
		retry.click();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ prompt: 'a person waves hello' });
		await vi.waitFor(() => expect(last().msg).toMatch(/Try again in 10 min/));
	});

	it('says the generator is offline and does not offer a Try again that cannot work', async () => {
		const { lib, host, last } = makeLibrary();
		const message = 'The motion generator is offline right now, so nothing was sent. Nothing was used from your allowance. Check back later.';
		fetchMock.mockResolvedValueOnce(
			json(503, { error: 'motion_offline', message, retry_after_seconds: 1800 }, { 'retry-after': '1800' }),
		);
		await lib.generateFromText('a person waves hello');
		expect(last().kind).toBe('error');
		expect(last().msg).toBe(message);
		expect(last().msg).not.toMatch(/not enabled on this deployment/);
		expect(host.querySelector('.al-gen-retry').hidden).toBe(true);
	});

	it('says the GPU is waking and keeps Try again when the wait is short', async () => {
		const { lib, host, last } = makeLibrary();
		const message = 'The motion GPU is not taking jobs right now. Nothing was used from your allowance. Try again in a minute.';
		fetchMock.mockResolvedValueOnce(
			json(503, { error: 'motion_worker_unavailable', message, retry_after_seconds: 60 }, { 'retry-after': '60' }),
		);
		await lib.generateFromText('a person waves hello');
		expect(last().msg).toBe(message);
		expect(host.querySelector('.al-gen-retry').hidden).toBe(false);
	});

	it('shows the server refusal for a bad description and does not offer a retry of it', async () => {
		const { lib, host, last } = makeLibrary();
		fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_prompt', message: 'That does not read as a movement yet.' }));
		await lib.generateFromText('qwerty asdf');
		expect(last().msg).toBe('That does not read as a movement yet.');
		expect(host.querySelector('.al-gen-retry').hidden).toBe(true);
	});

	it('never plays the raw worker clip when the server could not convert it', async () => {
		vi.useFakeTimers();
		const { lib, last } = makeLibrary();
		fetchMock.mockResolvedValueOnce(json(202, { job_id: 'abc123', status: 'queued', eta_seconds: 20 }));
		fetchMock.mockImplementation(async () => json(200, { status: 'done', clip: null, clip_url: 'https://example.test/raw.json' }));
		const run = lib.generateFromText('a person waves hello');
		await vi.advanceTimersByTimeAsync(2500 * 5);
		await run;
		expect(last().msg).toMatch(/could not be prepared for playback/);
		expect(fetchMock.mock.calls.some(([url]) => String(url).includes('raw.json'))).toBe(false);
	});
});

describe('wait text', () => {
	it('is honest about a cold GPU once the estimate has passed', () => {
		expect(motionWaitText('a person waves', 12, 25)).toBe('Generating “a person waves”: 12s.');
		expect(motionWaitText('a person waves', 40, 25)).toMatch(/asleep and is starting up/);
		expect(motionWaitText('a person waves', 31, null)).toMatch(/asleep/);
	});

	it('says when the backup engine has taken over, and why it may take longer', () => {
		expect(motionWaitText('a person waves', 12, 120, 'kimodo')).toBe(
			'The first motion engine failed, so the backup engine is generating “a person waves”: 12s.',
		);
		expect(motionWaitText('a person waves', 130, 120, 'kimodo')).toMatch(/backup motion GPU was asleep/);
	});
});

describe('the backup motion engine', () => {
	it('follows the job the server hands over and plays its clip', async () => {
		vi.useFakeTimers();
		const { lib } = makeLibrary();
		const etas = [];
		fetchMock.mockResolvedValueOnce(json(202, { job_id: 'primary-job-0001', status: 'queued', eta_seconds: 30 }));
		fetchMock.mockResolvedValueOnce(
			json(200, { job_id: 'kimodo-job-00001', status: 'queued', engine: 'kimodo', eta_seconds: 120, clip: null }),
		);
		fetchMock.mockResolvedValueOnce(json(200, { job_id: 'kimodo-job-00001', status: 'running', engine: 'kimodo' }));
		fetchMock.mockResolvedValueOnce(
			json(200, { job_id: 'kimodo-job-00001', status: 'done', engine: 'kimodo', clip: WALK, fps: 15, frames: 59 }),
		);
		const run = lib._runMotionJob('a person walks forward', lib._genToken, (seconds, engine) => etas.push([seconds, engine]));
		await vi.advanceTimersByTimeAsync(2500 * 4);
		const job = await run;
		expect(job.clip).toEqual(WALK);
		const polled = fetchMock.mock.calls.slice(1).map(([url]) => String(url));
		expect(polled[0]).toContain('job=primary-job-0001');
		expect(polled[1]).toContain('job=kimodo-job-00001');
		expect(polled[2]).toContain('job=kimodo-job-00001');
		expect(etas).toEqual([[30, null], [120, 'kimodo']]);
	});

	it('names the backup engine from the start when it took the submit', async () => {
		vi.useFakeTimers();
		const { lib } = makeLibrary();
		const etas = [];
		fetchMock.mockResolvedValueOnce(
			json(202, { job_id: 'kimodo-job-00002', status: 'queued', eta_seconds: 120, engine: 'kimodo' }),
		);
		fetchMock.mockResolvedValueOnce(json(200, { job_id: 'kimodo-job-00002', status: 'done', engine: 'kimodo', clip: WALK }));
		const run = lib._runMotionJob('a person walks forward', lib._genToken, (seconds, engine) => etas.push([seconds, engine]));
		await vi.advanceTimersByTimeAsync(2500);
		expect((await run).clip).toEqual(WALK);
		expect(etas).toEqual([[120, 'kimodo']]);
	});
});

describe('In place', () => {
	it('opens a travelling motion pinned in place and lets the person release it', () => {
		const { lib, host } = makeLibrary();
		const clip = parseClipJSON(WALK, 'walk');
		lib._baseClip = clip;
		lib._resetEdits(clip.duration, true);
		const btn = host.querySelector('.al-inplace');
		expect(btn.hidden).toBe(false);
		expect(btn.getAttribute('aria-pressed')).toBe('true');
		expect(rootTravel(lib._computeEditedClip(clip))).toBeLessThan(1e-6);

		btn.click();
		expect(btn.getAttribute('aria-pressed')).toBe('false');
		expect(rootTravel(lib._computeEditedClip(clip))).toBeGreaterThan(5);
		// The source clip is never modified by either setting.
		expect(rootTravel(clip)).toBeGreaterThan(5);
	});

	it('hides the toggle for a motion that stays put', () => {
		const { lib, host } = makeLibrary();
		const still = {
			name: 'still',
			duration: 1,
			tracks: [
				{ name: 'Hips.position', type: 'vector', times: [0, 1], values: [0, 1, 0, 0.01, 1, 0] },
				{ name: 'Spine.quaternion', type: 'quaternion', times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] },
			],
		};
		const clip = parseClipJSON(still, 'still');
		lib._baseClip = clip;
		lib._resetEdits(clip.duration, true);
		expect(host.querySelector('.al-inplace').hidden).toBe(true);
		expect(lib._computeEditedClip(clip)).toBe(clip);
	});
});

describe('Rig it first', () => {
	const MESH = 'https://storage.googleapis.com/three-ws-test/mesh.glb';
	const RIGGED = 'https://storage.googleapis.com/three-ws-test/rigged.glb';

	function offered(opts = {}) {
		const ctx = makeLibrary({ rig: { kind: 'mannequin' }, ...opts });
		ctx.lib._defs = [{ name: 'idle' }];
		ctx.lib.offerRig({ url: MESH, name: 'Crate knight' });
		return ctx;
	}

	it('offers to rig an unrigged model instead of only asking for another avatar', () => {
		const { host } = offered();
		expect(host.querySelector('.al-empty-title').textContent).toBe('Rig it first');
		expect(host.querySelector('.al-empty-body').textContent).toMatch(/Crate knight/);
		expect(host.querySelector('.al-rig-btn')).not.toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rigs it through the Forge rig job and loads the rigged GLB', async () => {
		vi.useFakeTimers();
		const loadRigged = vi.fn().mockResolvedValue(undefined);
		const { lib, host, last } = offered({ loadRigged });
		fetchMock
			.mockResolvedValueOnce(json(200, { job_id: 'rig1', status: 'queued', eta_seconds: 60 }))
			.mockResolvedValueOnce(json(200, { status: 'running' }))
			.mockResolvedValueOnce(json(200, { status: 'done', glb_url: RIGGED }));
		host.querySelector('.al-rig-btn').click();
		expect(host.querySelector('.al-empty-title').textContent).toBe('Rigging “Crate knight”');
		await vi.advanceTimersByTimeAsync(2500 * 3);
		expect(fetchMock.mock.calls[0][0]).toBe('/api/forge?action=rig');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ glb_url: MESH });
		expect(fetchMock.mock.calls[1][0]).toBe('/api/forge?job=rig1');
		await vi.waitFor(() => expect(loadRigged).toHaveBeenCalledWith(RIGGED, 'Crate knight'));
		await vi.waitFor(() => expect(last().msg).toMatch(/Rigged “Crate knight”/));
		expect(lib._rigOffer).toBeNull();
	});

	it('explains a failed rig and offers to try again', async () => {
		vi.useFakeTimers();
		const { host } = offered({ loadRigged: vi.fn() });
		fetchMock
			.mockResolvedValueOnce(json(200, { job_id: 'rig2', status: 'queued' }))
			.mockResolvedValueOnce(json(200, { status: 'failed', error: 'CUDA OOM at layer 7' }));
		host.querySelector('.al-rig-btn').click();
		await vi.advanceTimersByTimeAsync(2500 * 2);
		await vi.waitFor(() => expect(host.textContent).toMatch(/Try rigging again/));
		expect(host.textContent).not.toMatch(/CUDA/);
	});

	it('says plainly when rigging is not set up, with no retry that cannot work', async () => {
		const { host } = offered({ loadRigged: vi.fn() });
		fetchMock.mockResolvedValueOnce(json(501, { error: 'rig_unconfigured', message: 'Auto-rigging is not configured.' }));
		host.querySelector('.al-rig-btn').click();
		await vi.waitFor(() => expect(host.querySelector('.al-empty-icon').textContent).toBe('⚠️'));
		expect(host.textContent).not.toMatch(/Try rigging again/);
		expect(host.textContent).toMatch(/Load a rigged avatar/);
	});

	it('drops the offer once a rigged avatar is loaded another way', () => {
		const rig = { kind: 'mannequin', getBones: () => new Array(20) };
		const { lib } = offered({ rig });
		rig.kind = 'gltf';
		lib._defs = [];
		lib.onRigChanged();
		expect(lib._rigOffer).toBeNull();
	});
});

describe('a clip that stops instead of looping', () => {
	// A real three.js skeleton, named the way the canonical clip names it, so the
	// clip goes through the same retarget and mixer path a generated motion takes.
	function boneRig() {
		const root = new Group();
		const hips = new Bone();
		hips.name = 'Hips';
		hips.position.set(0, 1, 0);
		const spine = new Bone();
		spine.name = 'Spine';
		spine.position.set(0, 0.2, 0);
		hips.add(spine);
		root.add(hips);
		root.updateMatrixWorld(true);
		const bones = [hips, spine];
		return {
			kind: 'gltf',
			root,
			getBones: () => bones.map((node) => ({ key: node.name, node })),
			getNode: (key) => bones.find((b) => b.name === key) || null,
		};
	}
	const SWAY = {
		name: 'sway',
		duration: 1,
		tracks: [
			{ name: 'Hips.position', type: 'vector', times: [0, 1], values: [0, 1, 0, 0, 1, 0] },
			{ name: 'Spine.quaternion', type: 'quaternion', times: [0, 0.5, 1], values: [0, 0, 0, 1, 0, 0, 0.38, 0.92, 0, 0, 0, 1] },
		],
	};

	it('shows Play once it has stopped, and Play runs it again from the start', () => {
		const { lib, host } = makeLibrary({ rig: boneRig() });
		const clip = parseClipJSON(SWAY, 'sway');
		lib._baseClip = clip;
		lib._resetEdits(clip.duration, false);
		expect(lib._playClip(lib._computeEditedClip(clip), { name: 'sway', label: 'sway', loop: false })).toBe(true);
		const play = host.querySelector('.al-play');

		for (let i = 0; i < 15; i++) lib.update(0.1);
		// It stopped on its last frame, so the button offers Play, not Pause.
		expect(lib._action.time).toBeCloseTo(1, 5);
		expect(play.getAttribute('aria-label')).toBe('Play');

		play.click();
		lib.update(0.25);
		expect(play.getAttribute('aria-label')).toBe('Pause');
		expect(lib._action.time).toBeGreaterThan(0.2);
		expect(lib._action.time).toBeLessThan(0.3);
	});
});

// The editing catalog (GET /api/forge?health=1, `editing.text2motion`) already
// knows when the motion generator cannot run. The box reads it as the panel
// opens, so a person is told before they type and wait, not after a submit.
describe('motion generator availability, before anyone types', () => {
	const catalog = (status, message = `text2motion is ${status}`) =>
		json(200, { editing: { text2motion: { id: 'text2motion', status, message } } });

	it('turns the box off with a plain note when the generator is not set up, and sends nothing', async () => {
		const { lib, host, last } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog('unconfigured', 'The Text to motion worker is not configured on this deployment.'));
		await lib.checkMotionService();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][0]).toBe('/api/forge?health=1');
		const input = host.querySelector('.al-gen-input');
		const btn = host.querySelector('.al-gen-btn');
		const note = host.querySelector('.al-gen-note');
		expect(input.disabled).toBe(true);
		expect(btn.disabled).toBe(true);
		expect(note.hidden).toBe(false);
		expect(note.textContent).toMatch(/not switched on/i);
		expect(note.textContent).toMatch(/preset|fingerspell/i);
		expect(note.textContent).not.toMatch(/GCP_|worker/);
		expect(input.getAttribute('aria-describedby')).toBe(note.id);

		await lib.generateFromText('a person waves hello');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(last().kind).toBe('error');
		expect(last().msg).toMatch(/not switched on/i);
		expect(host.querySelector('.al-gen-retry').hidden).toBe(true);
	});

	it('stays off after a rig change or a finished job, while the generator is not set up', async () => {
		const { lib, host } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog('unconfigured'));
		await lib.checkMotionService();
		lib.onRigChanged();
		lib._setGenBusy(false);
		expect(host.querySelector('.al-gen-input').disabled).toBe(true);
		expect(host.querySelector('.al-gen-btn').disabled).toBe(true);
	});

	it('warns when the generator is down but still lets a person try', async () => {
		const { lib, host } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog('down'));
		await lib.checkMotionService();
		const note = host.querySelector('.al-gen-note');
		expect(host.querySelector('.al-gen-input').disabled).toBe(false);
		expect(note.hidden).toBe(false);
		expect(note.textContent).toMatch(/offline right now/i);
		expect(note.textContent).toMatch(/nothing is used from your allowance/i);
	});

	it.each([['ok'], ['degraded']])('leaves the box as it is when the generator reads %s', async (status) => {
		const { lib, host } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog(status));
		await lib.checkMotionService();
		expect(host.querySelector('.al-gen-input').disabled).toBe(false);
		expect(host.querySelector('.al-gen-note').hidden).toBe(true);
	});

	it('leaves the box usable when the catalog cannot be read, so the server stays the judge', async () => {
		const { lib, host } = makeLibrary();
		fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await lib.checkMotionService();
		expect(host.querySelector('.al-gen-input').disabled).toBe(false);
		expect(host.querySelector('.al-gen-note').hidden).toBe(true);
		fetchMock.mockResolvedValueOnce(json(500, { error: 'boom' }));
		await lib.checkMotionService();
		expect(host.querySelector('.al-gen-input').disabled).toBe(false);
	});

	it('hides the note with the box while no rigged avatar is loaded, and shows it again with the box', async () => {
		const { lib, host } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog('unconfigured'));
		await lib.checkMotionService();
		lib._setState('no-rig');
		expect(host.querySelector('.al-gen').style.display).toBe('none');
		expect(host.querySelector('.al-gen-note').style.display).toBe('none');
		lib._setState('ready');
		expect(host.querySelector('.al-gen-note').style.display).toBe('');
		expect(host.querySelector('.al-gen-note').hidden).toBe(false);
	});

	it('turns the box back on when a later check finds the generator set up', async () => {
		const { lib, host } = makeLibrary();
		fetchMock.mockResolvedValueOnce(catalog('unconfigured'));
		await lib.checkMotionService();
		fetchMock.mockResolvedValueOnce(catalog('ok'));
		await lib.checkMotionService();
		expect(host.querySelector('.al-gen-input').disabled).toBe(false);
		expect(host.querySelector('.al-gen-btn').disabled).toBe(false);
		expect(host.querySelector('.al-gen-note').hidden).toBe(true);
	});
});

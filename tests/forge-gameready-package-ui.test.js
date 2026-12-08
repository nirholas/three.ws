// @vitest-environment jsdom
//
// The Game-Ready panel (src/forge-gameready.js, loaded by /forge and
// /forge-studio) must ask for what the export endpoint builds and show what it
// returns: the engine preset, the real-world height and the asset name go into
// the request; the zip package is the download; the facts the server measured
// (size, levels of detail, collision, the FBX check, warnings) are shown; and
// keeping a rig turns off the retopology settings that no longer apply. What
// the panel promises for each engine is read from the same preset module the
// packager builds from (api/_lib/gameready-presets.js).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { presetSummary } from '../api/_lib/gameready-presets.js';

vi.mock('../src/forge-pay.js', () => ({ payForConsumption: vi.fn(), forgetPaidProof: vi.fn() }));
vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ access: { feature: 'forge.gameready', eligible: true } })),
	getTierPass: vi.fn(async () => 'pass'),
	attachTierPass: vi.fn((h = {}) => h),
}));

const GLB_URL = 'https://three.ws/cdn/forge/kart.glb';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

const DONE = {
	job_id: 'job_1',
	status: 'done',
	engine: 'unity',
	topology: 'quad',
	poly_budget: 15000,
	preserve_rig: false,
	outputs: {
		glb: { url: 'https://three.ws/cdn/forge/gameready/a/b/GoKart_display.glb', format: 'glb' },
		fbx: { url: 'https://three.ws/cdn/forge/gameready/a/b/GoKart.fbx', format: 'fbx' },
		zip: { url: 'https://three.ws/cdn/forge/gameready/a/b/GoKart_gameready_unity.zip', format: 'zip', name: 'GoKart_gameready_unity.zip', bytes: 4396195 },
	},
	package: {
		engine: 'unity',
		name: 'GoKart',
		folder: 'GoKart_gameready_unity',
		main_file: 'GoKart.fbx',
		files: [{ path: 'GoKart_gameready_unity/GoKart.fbx', bytes: 3000000 }],
		facts: {
			size: [2.539, 1.2, 2.602],
			heightRequested: 1.2,
			pivotAtBottomCentre: true,
			lodTriangles: [25710, 12855, 6427],
			hullTriangles: 158,
			materials: [{ name: 'GoKart_Mat' }],
			textures: [{ name: 'GoKart_BaseColor', width: 1024, height: 1024, mimeType: 'image/png' }],
			jointCount: 0,
			animations: [],
		},
		warnings: ['The source texture was WebP; it was re-encoded to PNG.'],
		fbx_check: { ok: true, up_axis: '+Y', front_axis: '+Z', size_m: [2.539, 1.2, 2.602], problems: [] },
	},
	face_count: 15000,
	quad_ratio: 0.97,
	textured: true,
};

let polls;
function posts() {
	return global.fetch.mock.calls
		.filter(([url, init]) => String(url) === '/api/forge-gameready' && init?.method === 'POST')
		.map(([, init]) => JSON.parse(init.body));
}

async function mount() {
	global.fetch = vi.fn(async (url, init) => {
		const u = String(url);
		if (u === GLB_URL) return reply(404, {});
		if (u === '/api/forge-gameready' && init?.method === 'POST') return reply(202, { job_id: 'job_1', status: 'running', engine: 'unity' });
		if (u.startsWith('/api/forge-gameready?job=')) return polls.shift() || reply(200, DONE);
		return reply(200, {});
	});
	document.body.innerHTML = `
		<section id="state-result">
			<div id="viewer-shell"><model-viewer id="viewer"></model-viewer></div>
			<button id="forge-gameready-btn" aria-expanded="false"></button>
		</section>`;
	await import('../src/forge-gameready.js');
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB_URL, label: 'Go kart' } }));
	await vi.advanceTimersByTimeAsync(1);
}

const $ = (sel) => document.querySelector(sel);
// The value shown beside one label of the facts list.
const fact = (label) => [...document.querySelectorAll('.gr-facts dt')].find((dt) => dt.textContent === label)?.nextElementSibling?.textContent;

beforeEach(() => {
	vi.useFakeTimers();
	vi.resetModules();
	polls = [];
	Element.prototype.scrollIntoView = vi.fn();
	try {
		localStorage.clear();
	} catch {
		// jsdom always has storage; nothing to clear otherwise
	}
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('Game-Ready panel: engine package request', () => {
	it('offers the four engine presets, Unity first and pressed', async () => {
		await mount();
		const buttons = [...document.querySelectorAll('.gr-engine button[data-engine]')];
		expect(buttons.map((b) => b.dataset.engine)).toEqual(['unity', 'unreal', 'godot', 'gltf']);
		expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
	});

	it('lists what each engine gets from the preset module, not from page copy', async () => {
		await mount();
		const facts = () => [...document.querySelectorAll('.gr-engine-facts li')].map((li) => li.textContent);
		expect(facts()).toEqual(presetSummary('unity').lines);
		$('.gr-engine button[data-engine="godot"]').click();
		expect(facts()).toEqual(presetSummary('godot').lines);
		expect($('.gr-engine button[data-engine="godot"]').getAttribute('aria-pressed')).toBe('true');
	});

	it('sends the engine, the height in metres and the asset name, and no format list', async () => {
		await mount();
		$('.gr-engine button[data-engine="unreal"]').click();
		const height = $('.gr-height');
		height.value = '1.2';
		height.dispatchEvent(new Event('input'));
		expect($('.gr-name').value).toBe('Go kart');
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		const body = posts()[0];
		expect(body).toMatchObject({ mesh_url: GLB_URL, engine: 'unreal', height_m: 1.2, name: 'Go kart', preserve_rig: false });
		expect(body).not.toHaveProperty('formats');
	});

	it('leaves the height out when it is empty, and refuses one out of range without a request', async () => {
		await mount();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		expect(posts()[0]).not.toHaveProperty('height_m');
		await vi.advanceTimersByTimeAsync(3000);
		const height = $('.gr-height');
		height.value = '5000';
		height.dispatchEvent(new Event('input'));
		const before = posts().length;
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		expect(posts()).toHaveLength(before);
		expect($('.gr-status').dataset.kind).toBe('error');
		expect($('.gr-status').textContent).toMatch(/0\.01 and 1000/);
	});

	it('keeping the rig turns retopology off and says why', async () => {
		await mount();
		const rig = $('.gr-rig-check');
		rig.checked = true;
		rig.dispatchEvent(new Event('change'));
		expect($('.gr-budget').disabled).toBe(true);
		expect([...document.querySelectorAll('.gr-topo button')].every((b) => b.disabled)).toBe(true);
		expect($('.gr-rig').classList.contains('is-hidden')).toBe(false);
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		expect(posts()[0].preserve_rig).toBe(true);
	});
});

describe('Game-Ready panel: the finished package', () => {
	it('names each stage while the job runs', async () => {
		polls = [reply(200, { status: 'running', stage: 'retopology' }), reply(200, { status: 'running', stage: 'fbx' })];
		await mount();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(2600);
		expect($('.gr-status').textContent).toMatch(/Retopologizing/);
		await vi.advanceTimersByTimeAsync(2600);
		expect($('.gr-status').textContent).toMatch(/Writing the FBX in Unity axes/);
	});

	it('offers the zip first, then the FBX, and shows the measured facts and warnings', async () => {
		await mount();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(2600);
		const links = [...document.querySelectorAll('.gr-downloads a')];
		expect(links[0].getAttribute('href')).toBe(DONE.outputs.zip.url);
		expect(links[0].getAttribute('download')).toBe('GoKart_gameready_unity.zip');
		expect(links[0].textContent).toMatch(/Download package \(4\.2 MB\)/);
		expect(links[1].getAttribute('href')).toBe(DONE.outputs.fbx.url);
		expect(links[1].getAttribute('download')).toBe('GoKart.fbx');
		const facts = $('.gr-facts').textContent;
		expect(facts).toContain('2.54 x 1.20 x 2.60 m');
		expect(facts).toContain('bottom centre');
		expect(facts).toContain('LOD0 25,710');
		expect(facts).toContain('LOD2 6,427');
		expect(facts).toContain('158 triangles');
		expect(fact('FBX')).toBe('FBX check passed: up +Y, front +Z, 1.20 m tall');
		expect(fact('Main file')).toBe('GoKart.fbx');
		expect($('.gr-warnings').textContent).toContain('re-encoded to PNG');
		expect($('.gr-status').dataset.kind).toBe('done');
	});

	it('says plainly when the package holds a GLB because the FBX could not be made', async () => {
		const glbOnly = structuredClone(DONE);
		delete glbOnly.outputs.fbx;
		glbOnly.package.main_file = 'GoKart.glb';
		glbOnly.package.fbx_check = null;
		glbOnly.package.warnings = ['The FBX could not be made (timeout), so GoKart.glb is the model.'];
		polls = [reply(200, glbOnly)];
		await mount();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(2600);
		const links = [...document.querySelectorAll('.gr-downloads a')];
		expect(links.map((a) => a.getAttribute('download'))).toEqual(['GoKart_gameready_unity.zip', 'GoKart_display.glb']);
		expect(fact('Main file')).toBe('GoKart.glb');
		expect(fact('FBX')).toBeUndefined();
		expect($('.gr-warnings').textContent).toContain('FBX could not be made');
	});
});

describe('Game-Ready panel: the pay sheet', () => {
	it('describes the package of the engine picked, not an FBX every engine gets', async () => {
		const { payForConsumption } = await import('../src/forge-pay.js');
		await mount();
		payForConsumption.mockResolvedValue({ ok: false });
		global.fetch.mockImplementation(async (url, init) => {
			if (String(url) === '/api/forge-gameready' && init?.method === 'POST') {
				return reply(402, { error: 'three_hold_required', pay_per_use: { usd: 0.5 } });
			}
			return reply(200, {});
		});
		$('.gr-engine button[data-engine="godot"]').click();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		const godot = payForConsumption.mock.calls.at(-1)[0].confirm;
		expect(godot).toContain('Godot');
		expect(godot).toContain('GLB');
		expect(godot).not.toContain('FBX');
		await vi.advanceTimersByTimeAsync(3000);
		$('.gr-engine button[data-engine="gltf"]').click();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		const gltf = payForConsumption.mock.calls.at(-1)[0].confirm;
		expect(gltf).not.toMatch(/collision|FBX/i);
		await vi.advanceTimersByTimeAsync(3000);
		$('.gr-engine button[data-engine="unity"]').click();
		$('.gr-run').click();
		await vi.advanceTimersByTimeAsync(1);
		expect(payForConsumption.mock.calls.at(-1)[0].confirm).toContain('FBX');
	});
});

describe('Game-Ready panel source', () => {
	it('writes no long dashes anywhere the user can read', () => {
		const src = readFileSync(join(process.cwd(), 'src/forge-gameready.js'), 'utf8');
		expect(src).not.toMatch(/[\u2013\u2014]/);
	});
});

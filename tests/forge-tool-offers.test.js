// @vitest-environment jsdom
//
// Forge pages offer only the tools the worker fleet can run (forge-hardening
// order 83, 2026-11-27). Production had no LATO.2, texture or HoloPart worker
// configured, yet:
//
//   - Game-Ready offered "Artist mesh", and the API quietly ran QuadriFlow instead.
//   - The editor's Magic Brush let a visitor paint a region and write a prompt,
//     then answered 501 "Set GCP_RECONSTRUCTION_KEY and GCP_TEXTURE_URL".
//   - Restyle Studio offered "Regenerate part", which answered 503 "Set
//     MODEL_HOLOPART_URL ...".
//
// The server now says which tools can run (GET /api/forge?catalog -> tools).
// These tests pin that each page reads it and stops offering what cannot run,
// and that an unreadable catalog leaves every tool offered (fail-open).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ signed_in: false, wallet_linked: false, access: null })),
	getTierPass: vi.fn(async () => null),
	attachTierPass: vi.fn((headers = {}) => headers),
}));
vi.mock('../src/forge-pay.js', () => ({
	payForConsumption: vi.fn(async () => ({ ok: false })),
}));

const GLB_URL = 'https://three.ws/cdn/models/knight.glb';

function catalogResponse(tools) {
	return { ok: true, status: 200, json: async () => ({ backends: [], tools }) };
}

function stubFetch(catalog) {
	global.fetch = vi.fn(async (url) => {
		const u = String(url);
		if (u.startsWith('/api/forge?catalog')) {
			if (catalog === 'error') throw new TypeError('Failed to fetch');
			return catalogResponse(catalog);
		}
		if (u === GLB_URL) return { ok: false, status: 404, json: async () => ({}) };
		return { ok: true, status: 200, json: async () => ({}) };
	});
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.resetModules();
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('loadForgeTools / toolUnavailable', () => {
	it('treats only an explicit available:false as unavailable', async () => {
		const { toolUnavailable } = await import('../src/forge-tool-availability.js');
		const tools = { lato2: { available: false }, remesh: { available: true } };
		expect(toolUnavailable(tools, 'lato2')).toBe(true);
		expect(toolUnavailable(tools, 'remesh')).toBe(false);
		expect(toolUnavailable(tools, 'unknown')).toBe(false);
		expect(toolUnavailable(null, 'lato2')).toBe(false);
	});

	it('does not cache a failed read, so the next caller retries', async () => {
		const { loadForgeTools } = await import('../src/forge-tool-availability.js');
		stubFetch('error');
		expect(await loadForgeTools()).toBeNull();
		stubFetch({ lato2: { available: false } });
		expect(await loadForgeTools()).toEqual({ lato2: { available: false } });
	});
});

describe('Game-Ready export: Artist mesh topology', () => {
	async function mountGameReady(catalog) {
		stubFetch(catalog);
		document.body.innerHTML = `
			<section id="state-result">
				<div id="viewer-shell"><model-viewer id="viewer"></model-viewer></div>
				<button id="forge-gameready-btn" aria-expanded="false"></button>
			</section>`;
		await import('../src/forge-gameready.js');
		document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB_URL, label: 'knight' } }));
		await vi.advanceTimersByTimeAsync(1);
		return document.querySelector('.gr-topo button[data-topo="artist"]');
	}

	it('is not offered when the server reports the artist-mesh worker unavailable', async () => {
		const artist = await mountGameReady({ lato2: { available: false }, remesh: { available: true } });
		expect(artist.hidden).toBe(true);
	});

	it('falls back to quad when Artist mesh was picked before the answer arrived', async () => {
		let release;
		const gate = new Promise((r) => (release = r));
		global.fetch = vi.fn(async (url) => {
			if (String(url).startsWith('/api/forge?catalog')) {
				await gate;
				return catalogResponse({ lato2: { available: false } });
			}
			return { ok: false, status: 404, json: async () => ({}) };
		});
		document.body.innerHTML = `
			<section id="state-result">
				<div id="viewer-shell"><model-viewer id="viewer"></model-viewer></div>
				<button id="forge-gameready-btn" aria-expanded="false"></button>
			</section>`;
		await import('../src/forge-gameready.js');
		const artist = document.querySelector('.gr-topo button[data-topo="artist"]');
		artist.click();
		expect(artist.getAttribute('aria-pressed')).toBe('true');
		release();
		await vi.advanceTimersByTimeAsync(1);
		expect(artist.hidden).toBe(true);
		expect(document.querySelector('.gr-topo button[data-topo="quad"]').getAttribute('aria-pressed')).toBe('true');
	});

	it('stays offered when the worker is available', async () => {
		const artist = await mountGameReady({ lato2: { available: true } });
		expect(artist.hidden).toBe(false);
	});

	it('stays offered when the catalog cannot be read', async () => {
		const artist = await mountGameReady('error');
		expect(artist.hidden).toBe(false);
	});
});

describe('Editor Magic Brush', () => {
	// Shaped like a dat.gui controller (the viewer's GUI, src/viewer.js): a
	// `__li` row element and no hide()/show(), which lil-gui has but dat.gui lacks.
	function fakeGui() {
		const li = document.createElement('li');
		document.body.appendChild(li);
		const ctrl = { __li: li, domElement: document.createElement('div'), name: vi.fn(() => ctrl) };
		return { ctrl, gui: { __folders: {}, add: vi.fn(() => ctrl) } };
	}

	async function attachBrush(catalog) {
		stubFetch(catalog);
		const { MagicBrush } = await import('../src/editor/magic-brush.js');
		const { ctrl, gui } = fakeGui();
		const brush = new MagicBrush({ gui, el: document.body }, {}, {});
		brush.attach();
		await vi.advanceTimersByTimeAsync(1);
		return { brush, ctrl };
	}

	it('hides its entry and never submits when the texture worker is unavailable', async () => {
		const { brush, ctrl } = await attachBrush({ texture: { available: false } });
		expect(ctrl.__li.style.display).toBe('none');

		// Even if reached (keyboard shortcut), Apply refuses with an honest note
		// instead of sending the visitor's work to an endpoint that cannot run it.
		brush.targetMesh = {};
		brush.painted = true;
		brush.prompt = 'make it gold';
		await brush._apply();
		const posts = global.fetch.mock.calls.filter(([u]) => String(u).startsWith('/api/studio/retexture-region'));
		expect(posts).toHaveLength(0);
		expect(brush.status?.kind).toBe('err');
		expect(brush.status?.text).toMatch(/not available/i);
		expect(brush.status?.text).not.toMatch(/GCP_|_URL/);
	});

	it('keeps its entry when the texture worker is available', async () => {
		const { brush, ctrl } = await attachBrush({ texture: { available: true } });
		expect(ctrl.__li.style.display).toBe('');
		expect(brush.unavailable).toBe(false);
	});
});

describe('Restyle Studio: Regenerate part', () => {
	function mountPartsCard() {
		document.body.innerHTML = `
			<button id="part-regenerate" disabled>Regenerate part</button>
			<div id="parts-note"></div>`;
	}

	it('is not offered, with an honest note, when the HoloPart worker is unavailable', async () => {
		mountPartsCard();
		stubFetch({ holopart: { available: false } });
		const { gatePartRegenerate } = await import('../src/restyle.js');
		await gatePartRegenerate();
		expect(document.getElementById('part-regenerate').hidden).toBe(true);
		const note = document.getElementById('parts-note').textContent;
		expect(note).toMatch(/not available/i);
		expect(note).not.toMatch(/MODEL_|_URL|_KEY/);
	});

	it('stays offered when the worker is available or the catalog cannot be read', async () => {
		for (const catalog of [{ holopart: { available: true } }, 'error']) {
			vi.resetModules();
			mountPartsCard();
			stubFetch(catalog);
			const { gatePartRegenerate } = await import('../src/restyle.js');
			await gatePartRegenerate();
			expect(document.getElementById('part-regenerate').hidden).toBe(false);
			expect(document.getElementById('parts-note').textContent).toBe('');
		}
	});
});

// Measured on 2026-12-08 (forge-hardening order 183): after the 2026-12-07 GCP
// project move, production's catalog reported every editing worker unavailable
// except the OpenUSD export, yet /forge still offered Rig, Stylize, Split into
// parts, the Quad and Low-poly optimizers and the FBX and 3MF downloads. Each
// one ran only to answer 501/503 after the click. These pin that each of them
// reads the catalog's tools map first, and that an unreadable catalog leaves
// them all offered (the endpoint's own answer is still the truth then).
describe('Forge result tools on /forge', () => {
	function mountResult() {
		document.body.innerHTML = `
			<section id="state-result">
				<div class="result-bar">
					<p id="result-label">Brass desk lamp</p>
					<div class="actions">
						<button id="forge-ar-btn" type="button">AR</button>
						<a class="btn btn--ghost" id="forge-segment-btn" title="Split this model into selectable parts">Split into parts</a>
						<a class="btn btn--ghost" id="download" href="${GLB_URL}" download="lamp.glb">Download GLB</a>
					</div>
				</div>
			</section>
			<model-viewer id="viewer"></model-viewer>
			<div class="stylize" id="stylize-panel" data-busy="false" hidden>
				<div id="stylize-gallery"></div>
				<div class="stylize-controls is-hidden" id="stylize-controls">
					<label id="stylize-res-label" for="stylize-res">Resolution</label>
					<input type="range" id="stylize-res" min="8" max="96" value="32" />
					<output id="stylize-res-val">32</output>
					<button type="button" id="stylize-apply">Re-apply</button>
					<a id="stylize-download" download hidden>Download</a>
					<button type="button" id="stylize-revert" hidden>Revert</button>
				</div>
				<p id="stylize-status" role="status"></p>
			</div>`;
	}

	async function load(modulePath, catalog) {
		stubFetch(catalog);
		mountResult();
		await import(modulePath);
		document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB_URL, label: 'Brass desk lamp' } }));
		await vi.advanceTimersByTimeAsync(1);
	}

	const OFFLINE = {
		rig: { available: false },
		stylize: { available: false },
		segment: { available: false },
		remesh: { available: false },
	};
	const ONLINE = {
		rig: { available: true },
		stylize: { available: true },
		segment: { available: true },
		remesh: { available: true },
	};

	describe('Rig for animation', () => {
		it('is not offered when the server reports auto-rig unavailable', async () => {
			await load('../src/forge-rig.js', OFFLINE);
			expect(document.getElementById('forge-rig-btn').hidden).toBe(true);
		});

		it('stays offered when rig is available or the catalog cannot be read', async () => {
			for (const catalog of [ONLINE, 'error']) {
				vi.resetModules();
				await load('../src/forge-rig.js', catalog);
				expect(document.getElementById('forge-rig-btn').hidden).toBe(false);
			}
		});
	});

	describe('Stylize', () => {
		it('keeps the panel hidden when the stylize worker is unavailable', async () => {
			await load('../src/forge-stylize.js', OFFLINE);
			expect(document.getElementById('stylize-panel').hidden).toBe(true);
			const posts = global.fetch.mock.calls.filter(([u]) => String(u).startsWith('/api/forge-stylize'));
			expect(posts).toHaveLength(0);
		});

		it('shows the panel when stylize is available or the catalog cannot be read', async () => {
			for (const catalog of [ONLINE, 'error']) {
				vi.resetModules();
				await load('../src/forge-stylize.js', catalog);
				expect(document.getElementById('stylize-panel').hidden).toBe(false);
			}
		});
	});

	describe('Split into parts', () => {
		it('offers neither the panel nor the /segment link when the segment worker is unavailable', async () => {
			await load('../src/forge-segment.js', OFFLINE);
			expect(document.querySelector('.segmentp').hidden).toBe(true);
			expect(document.getElementById('forge-segment-btn').hidden).toBe(true);
		});

		it('offers both when segment is available or the catalog cannot be read', async () => {
			for (const catalog of [ONLINE, 'error']) {
				vi.resetModules();
				await load('../src/forge-segment.js', catalog);
				expect(document.querySelector('.segmentp').hidden).toBe(false);
				expect(document.getElementById('forge-segment-btn').hidden).toBe(false);
			}
		});
	});

	describe('Optimize', () => {
		const modeBtn = (mode) => document.querySelector(`.optimize .opt-mode button[data-mode="${mode}"]`);
		const formats = () => [...document.querySelectorAll('.optimize .opt-format option')].filter((o) => !o.hidden && !o.disabled).map((o) => o.value);

		it('offers only the in-process triangle GLB optimize when the remesh worker is unavailable', async () => {
			await load('../src/forge-optimize.js', OFFLINE);
			expect(modeBtn('triangle').hidden).toBe(false);
			expect(modeBtn('quad').hidden).toBe(true);
			expect(modeBtn('lowpoly').hidden).toBe(true);
			expect(formats()).toEqual(['glb']);
			const note = document.querySelector('.optimize .opt-worker-note');
			expect(note.hidden).toBe(false);
			expect(note.textContent).toMatch(/not available/i);
			expect(note.textContent).not.toMatch(/GCP_|_URL|_KEY/);
			expect(document.querySelector('.optimize .optimize-toggle').textContent).not.toMatch(/quad|low-poly/i);
		});

		it('offers every mode and format when remesh is available or the catalog cannot be read', async () => {
			for (const catalog of [ONLINE, 'error']) {
				vi.resetModules();
				await load('../src/forge-optimize.js', catalog);
				for (const mode of ['triangle', 'quad', 'lowpoly']) expect(modeBtn(mode).hidden, mode).toBe(false);
				expect(formats()).toEqual(['glb', 'obj', 'fbx', 'stl', 'ply', 'usdz', '3mf']);
				expect(document.querySelector('.optimize .opt-worker-note').hidden).toBe(true);
				expect(document.querySelector('.optimize .optimize-toggle').textContent).toMatch(/quad remesh & low-poly/);
			}
		});
	});

	describe('Download format menu', () => {
		const row = (id) => document.querySelector(`.export-item[data-format="${id}"]`);

		it('does not offer the server-converted FBX and 3MF rows when the remesh worker is unavailable', async () => {
			await load('../src/forge-export.js', OFFLINE);
			expect(row('fbx').hidden).toBe(true);
			expect(row('3mf').hidden).toBe(true);
			expect(row('obj').hidden).toBe(false);
			expect(row('usdz').hidden).toBe(false);
		});

		it('offers them when remesh is available or the catalog cannot be read', async () => {
			for (const catalog of [ONLINE, 'error']) {
				vi.resetModules();
				await load('../src/forge-export.js', catalog);
				expect(row('fbx').hidden).toBe(false);
				expect(row('3mf').hidden).toBe(false);
			}
		});
	});
});

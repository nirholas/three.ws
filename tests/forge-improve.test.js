// @vitest-environment jsdom
//
// "Improve this model" (src/forge-improve.js): the section under a finished
// Forge model that opens the existing editing tools.
//
// The tools are the real modules, not stand-ins. A card is only useful while
// the button and panel it points at exist, so renaming either one has to fail
// here rather than leave a dead card on the page.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createCopyGate, NEEDS_PUBLIC_COPY } from '../src/forge-copy-gate.js';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ signed_in: false, wallet_linked: false, access: null })),
	getTierPass: vi.fn(async () => null),
	attachTierPass: vi.fn((headers = {}) => headers),
}));
vi.mock('../src/forge-pay.js', () => ({ payForConsumption: vi.fn(async () => ({ ok: false })), forgetPaidProof: vi.fn() }));

const SAVED = 'https://three.ws/cdn/models/knight.glb';
const ALL = ['materials', 'mesh', 'stylize', 'region', 'rig', 'gameready'];

const $ = (sel) => document.querySelector(sel);
const section = () => $('#forge-improve');
const offered = () => [...document.querySelectorAll('.improve-card')].map((c) => c.dataset.tool);
const press = (tool) => $(`.improve-card[data-tool="${tool}"]`).click();

function stubFetch(tools) {
	global.fetch = vi.fn(async (url) => {
		if (String(url).startsWith('/api/forge?catalog')) {
			if (tools === 'unreadable') throw new TypeError('Failed to fetch');
			return new Response(JSON.stringify({ backends: [], tools }), { status: 200 });
		}
		if (String(url).includes('health=1')) return new Response(JSON.stringify({ available: true, drawer: 'text-to-image' }));
		return new Response('{}', { status: 404 });
	});
}

async function mount({ tools = {} } = {}) {
	stubFetch(tools);
	document.body.innerHTML = `
		<div id="state-result">
			<div id="viewer-shell"><model-viewer id="viewer"></model-viewer></div>
			<div class="result-bar">
				<span id="result-label"></span>
				<div class="actions">
					<button id="forge-gameready-btn" aria-expanded="false"></button>
					<a id="download" href="${SAVED}" download="knight.glb">Download GLB</a>
				</div>
			</div>
			<div id="modly-save" hidden></div>
			<div id="stylize-panel" hidden>
				<div id="stylize-gallery"></div>
				<div id="stylize-controls" class="is-hidden">
					<label id="stylize-res-label"></label>
					<input type="range" id="stylize-res" min="8" max="96" value="32" />
					<output id="stylize-res-val"></output>
					<button id="stylize-apply"></button>
					<a id="stylize-download" hidden></a>
					<button id="stylize-revert" hidden></button>
				</div>
				<p id="stylize-status"></p>
			</div>
		</div>`;
	await import('../src/forge-rig.js');
	await import('../src/forge-materials.js');
	await import('../src/forge-region-edit.js');
	await import('../src/forge-stylize.js');
	await import('../src/forge-optimize.js');
	await import('../src/forge-gameready.js');
	await import('../src/forge-improve.js');
}

async function modelReady(detail = {}) {
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: SAVED, label: 'knight', ...detail } }));
	await vi.waitFor(() => expect(section().hidden).toBe(false));
}

beforeEach(() => {
	vi.resetModules();
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	document.body.innerHTML = '';
	document.head.innerHTML = '';
	delete globalThis.threewsI18n;
});

describe('Improve this model: what is offered', () => {
	it('stays hidden until there is a model, then lists the tools, lowest effort first', async () => {
		await mount();
		expect(section().hidden).toBe(true);
		await modelReady();
		expect(offered()).toEqual(ALL);
		expect(section().querySelector('h3').textContent).toBe('Improve this model');
	});

	it('is the same for a model made from a photo, which has no prompt', async () => {
		await mount();
		await modelReady({ label: '', source: { url: 'https://three.ws/cdn/photo.png', kind: 'photo' } });
		expect(offered()).toEqual(ALL);
	});

	it('leaves out a tool whose worker the server reports missing', async () => {
		await mount({ tools: { stylize: { available: false }, remesh: { available: false }, rig: { available: false } } });
		await modelReady();
		expect(offered()).toEqual(['materials', 'mesh', 'region']);
	});

	it('offers every tool when the catalog cannot be read, as the tools themselves do', async () => {
		await mount({ tools: 'unreadable' });
		await modelReady();
		expect(offered()).toEqual(ALL);
	});

	it('does not repeat its cards for the next model', async () => {
		await mount();
		await modelReady();
		await modelReady({ glbUrl: 'https://three.ws/cdn/models/dragon.glb' });
		expect(offered()).toEqual(ALL);
	});

	it('sits under the save row, above the deeper panels', async () => {
		await mount();
		expect($('#modly-save').nextElementSibling).toBe(section());
	});
});

describe('Improve this model: opening a tool', () => {
	it.each([
		['materials', '#materials-panel', '#forge-materials-btn'],
		['mesh', '.optimize', '.optimize-toggle'],
		['region', '#region-panel', '#forge-region-btn'],
		['gameready', '.gameready', '#forge-gameready-btn'],
	])('%s opens its own panel, and a second press leaves it open', async (tool, panel, button) => {
		await mount();
		await modelReady();
		expect($(button).getAttribute('aria-expanded')).toBe('false');
		press(tool);
		expect($(button).getAttribute('aria-expanded')).toBe('true');
		expect($(panel).scrollIntoView).toHaveBeenCalled();
		expect($(panel).contains(document.activeElement)).toBe(true);
		press(tool);
		expect($(button).getAttribute('aria-expanded')).toBe('true');
	});

	it('stylize, which has no button, moves to its filters', async () => {
		await mount();
		await modelReady();
		press('stylize');
		expect($('#stylize-panel').scrollIntoView).toHaveBeenCalled();
		expect(document.activeElement.classList.contains('stylize-card')).toBe(true);
	});

	it('rig, whose button starts the job, shows its progress and is not sent twice', async () => {
		await mount();
		await modelReady();
		global.fetch.mockImplementation(() => new Promise(() => {}));
		press('rig');
		expect($('#forge-rig-btn').dataset.state).toBe('working');
		expect($('#rig-panel').classList.contains('is-hidden')).toBe(false);
		expect($('#rig-panel').scrollIntoView).toHaveBeenCalled();
		press('rig');
		const sent = global.fetch.mock.calls.filter(([url]) => String(url).includes('action=rig'));
		expect(sent).toHaveLength(1);
		expect(JSON.parse(sent[0][1].body).glb_url).toBe(SAVED);
	});

	it('rig asks about a model that is only in this tab, even with the last rig still on show', async () => {
		await mount();
		const ask = vi.fn();
		let localOnly = false;
		createCopyGate({ root: $('#state-result'), selector: NEEDS_PUBLIC_COPY, isLocalOnly: () => localOnly, ask });
		await modelReady();
		global.fetch.mockImplementation(() => new Promise(() => {}));
		press('rig');
		localOnly = true;
		await modelReady({ glbUrl: 'blob:https://three.ws/knight' });
		Element.prototype.scrollIntoView.mockClear();
		press('rig');
		expect(ask).toHaveBeenCalledWith($('#forge-rig-btn'));
		expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
	});

	it('leaves the copy question to answer first for a model that is only in this tab', async () => {
		await mount();
		const ask = vi.fn();
		let localOnly = true;
		const gate = createCopyGate({ root: $('#state-result'), selector: NEEDS_PUBLIC_COPY, isLocalOnly: () => localOnly, ask });
		await modelReady({ glbUrl: 'blob:https://three.ws/knight' });
		Element.prototype.scrollIntoView.mockClear();

		press('region');
		expect(ask).toHaveBeenCalledWith($('#forge-region-btn'));
		expect($('#region-panel').classList.contains('is-hidden')).toBe(true);
		expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

		localOnly = false;
		gate.resume();
		expect($('#region-panel').classList.contains('is-hidden')).toBe(false);
	});

	it('opens the on-device tools for that model without asking', async () => {
		await mount();
		const ask = vi.fn();
		createCopyGate({ root: $('#state-result'), selector: NEEDS_PUBLIC_COPY, isLocalOnly: () => true, ask });
		await modelReady({ glbUrl: 'blob:https://three.ws/knight' });
		press('materials');
		press('mesh');
		expect(ask).not.toHaveBeenCalled();
		expect($('#materials-panel').classList.contains('is-hidden')).toBe(false);
		expect($('.optimize').dataset.open).toBe('true');
	});
});

describe('Improve this model: copy', () => {
	it('every string matches the English catalog', () => {
		const en = JSON.parse(readFileSync('public/locales/en.json', 'utf8'));
		const calls = [...readFileSync('src/forge-improve.js', 'utf8').matchAll(/ft\(\s*'([^']+)',\s*'([^']+)'/g)];
		expect(calls.length).toBeGreaterThan(14);
		for (const [, key, english] of calls) {
			expect([key, key.split('.').reduce((o, k) => o?.[k], en)]).toEqual([key, english]);
		}
	});

	it('follows a language catalog that loads after the section was built', async () => {
		await mount();
		globalThis.threewsI18n = { t: (key) => (key === 'forge.improve.title' ? 'Dieses Modell verbessern' : key) };
		await modelReady();
		expect(section().querySelector('h3').textContent).toBe('Dieses Modell verbessern');
	});
});

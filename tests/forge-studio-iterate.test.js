// @vitest-environment jsdom
//
// The /forge-studio Iterate panel (src/forge-studio/forge-iterate.js) is the
// Studio copy of the /forge one, and it was left behind when /forge was fixed on
// 2026-11-27. Reproduced 2026-12-07 on the Studio panel: it told the user that
// "make it metallic" regenerates a new version when the server only restyles the
// surface, gave no hint before sending, had no retry after a failed step, no
// record of what made a version, no Try again, no compare, no More like this,
// lost the history on reload, and answered every guard ("that is a different
// object", "that is the same change") with a dead-end line of text. Pinned here
// against the real module in jsdom, with fetch answering as /api/forge-iterate.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const ORIGIN = 'https://three.ws/cdn/forge/nvidia/origin.glb';
const OTHER = 'https://three.ws/cdn/forge/nvidia/upload.glb';
const V1 = 'https://three.ws/cdn/forge/iterate/v1.glb';
const V2 = 'https://three.ws/cdn/forge/iterate/v2.glb';

const L0 = { index: 0, glbUrl: ORIGIN, prompt: 'a small robot', instruction: null, parentIndex: null, refKind: 'origin' };
const L1 = {
	index: 1,
	glbUrl: V1,
	prompt: 'a small robot, make it metallic',
	instruction: 'make it metallic',
	parentIndex: 0,
	refKind: 'restyle',
	inputs: { mode: 'look', instruction: 'make it metallic', parentPrompt: 'a small robot', seed: null, backend: 'material-restyle' },
};
const L2 = {
	index: 2,
	glbUrl: V2,
	prompt: 'a small robot, add wings',
	instruction: 'add wings',
	parentIndex: 0,
	refKind: 'text',
	inputs: { mode: 'shape', instruction: 'add wings', parentPrompt: 'a small robot', seed: 4242, backend: 'trellis_selfhost' },
};

function mount() {
	document.head.innerHTML = '';
	document.body.innerHTML = `
		<form id="composer"><textarea id="prompt"></textarea></form>
		<div id="state-result">
			<div id="viewer-shell"><model-viewer id="viewer"></model-viewer></div>
			<span id="result-label"></span>
			<div id="stylize-panel"></div>
		</div>`;
}

const ok = (body) => new Response(JSON.stringify({ ok: true, ...body }), { status: 200 });
const fail = (status, body) => new Response(JSON.stringify(body), { status });
const $ = (id) => document.getElementById(id);
const sentBodies = () => globalThis.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
const recoverButton = (re) => [...$('iterate-recover').querySelectorAll('button')].find((b) => re.test(b.textContent));

// What src/forge-studio/forge.js broadcasts when a generation lands.
function modelReady(glbUrl = ORIGIN, prompt = 'a small robot') {
	$('viewer').setAttribute('src', glbUrl);
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl, label: prompt, prompt, creationId: 7 } }));
}

async function load({ glbUrl, prompt } = {}) {
	vi.resetModules();
	await import('../src/forge-studio/forge-iterate.js');
	modelReady(glbUrl, prompt);
}

function type(text) {
	$('iterate-input').value = text;
	$('iterate-input').dispatchEvent(new Event('input'));
}

async function apply(text) {
	type(text);
	$('iterate-apply').click();
	await vi.waitFor(() => expect($('iterate-panel').dataset.busy).toBe('false'));
}

describe('Studio Iterate panel', () => {
	beforeEach(() => {
		localStorage.clear();
		mount();
	});
	afterEach(() => {
		delete globalThis.fetch;
	});

	it('says before sending that a surface change keeps the shape, never that it regenerates, and lets the user override', async () => {
		globalThis.fetch = vi.fn().mockResolvedValue(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, L2], activeIndex: 1 }));
		await load();
		expect($('iterate-panel').textContent).not.toMatch(/regenerates a new version/i);
		type('make it metallic');
		expect($('iterate-hint').textContent).toMatch(/keeps this exact shape/i);

		$('iterate-mode-toggle').click();
		expect($('iterate-hint').textContent).toMatch(/rebuilds/i);
		$('iterate-apply').click();
		await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
		expect(sentBodies()[0].mode).toBe('shape');
	});

	it('a surface result says the shape was kept and is handed to the other tools without resetting the history', async () => {
		globalThis.fetch = vi.fn().mockResolvedValueOnce(ok({ kind: 'look', glbUrl: V1, lineage: [L0, L1], activeIndex: 1 }));
		await load();
		const ready = vi.fn();
		document.addEventListener('forge:model-ready', (e) => ready(e.detail.glbUrl));
		await apply('make it metallic');

		expect($('viewer').getAttribute('src')).toBe(V1);
		expect($('iterate-status').textContent).toMatch(/shape kept/i);
		expect(ready).toHaveBeenCalledWith(V1);
		expect($('iterate-strip').querySelectorAll('.iterate-chip')).toHaveLength(2);
		expect(sentBodies()[0]).toMatchObject({ glb_url: ORIGIN, parent_prompt: 'a small robot', mode: 'auto' });
	});

	it('a failed step keeps the last good version on screen and retries that same step', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(ok({ kind: 'look', glbUrl: V1, lineage: [L0, L1], activeIndex: 1 }))
			.mockResolvedValueOnce(fail(504, { error: 'timeout', message: 'Iteration is taking longer than expected.' }))
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, L1, { ...L2, parentIndex: 1 }], activeIndex: 2 }));
		await load();
		await apply('make it metallic');
		await apply('add wings');

		expect($('viewer').getAttribute('src')).toBe(V1);
		expect($('iterate-status').textContent).toMatch(/unchanged/i);
		const retry = recoverButton(/retry/i);
		expect(retry).toBeTruthy();

		retry.click();
		await vi.waitFor(() => expect($('viewer').getAttribute('src')).toBe(V2));
		const [, failed, retried] = sentBodies();
		expect(retried).toEqual(failed);
		expect(retried.parent_index).toBe(1);
	});

	it('sends one Idempotency-Key per change: Retry reuses it, a new press and Iterate anyway get new ones', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(fail(504, { error: 'timeout', message: 'Iteration is taking longer than expected.' }))
			.mockResolvedValueOnce(
				fail(422, { error: 'different_object', message: 'That describes a different object.', suggested_prompt: 'a castle' }),
			)
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, L2], activeIndex: 1 }))
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V1, lineage: [L0, L2, { ...L2, index: 2, glbUrl: V1 }], activeIndex: 2 }));
		await load();
		await apply('add wings');
		recoverButton(/retry/i).click();
		await vi.waitFor(() => expect(recoverButton(/iterate anyway/i)).toBeTruthy());
		recoverButton(/iterate anyway/i).click();
		await vi.waitFor(() => expect($('viewer').getAttribute('src')).toBe(V2));
		await apply('make it taller');

		const keys = globalThis.fetch.mock.calls.map(([, init]) => init.headers['idempotency-key']);
		expect(keys).toHaveLength(4);
		expect(keys.every((k) => typeof k === 'string' && k.length >= 16)).toBe(true);
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).not.toBe(keys[1]);
		expect(keys[3]).not.toBe(keys[2]);
	});

	it('branches from an earlier version, keeps later ones, and shows the chain and what made it', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(ok({ kind: 'look', glbUrl: V1, lineage: [L0, L1], activeIndex: 1 }))
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, L1, L2], activeIndex: 2 }));
		await load();
		await apply('make it metallic');

		$('iterate-strip').querySelector('[data-index="0"]').click();
		expect($('viewer').getAttribute('src')).toBe(ORIGIN);
		await apply('add wings');

		const second = sentBodies()[1];
		expect(second.parent_index).toBe(0);
		expect(second.glb_url).toBe(ORIGIN);
		expect(second.parent_lineage.map((v) => v.glbUrl)).toEqual([ORIGIN, V1]);
		expect($('iterate-strip').querySelectorAll('.iterate-chip')).toHaveLength(3);
		expect($('iterate-chain').textContent).toContain('add wings');
		expect($('iterate-chain').textContent).not.toContain('make it metallic');
		expect($('iterate-inputs').textContent).toContain('seed 4242');
	});

	it('Try again re-runs the selected version from its own parent as a sibling, with a new seed', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, { ...L2, index: 1 }], activeIndex: 1 }))
			.mockResolvedValueOnce(
				ok({ kind: 'shape', glbUrl: V1, lineage: [L0, { ...L2, index: 1 }, { ...L2, index: 2, glbUrl: V1 }], activeIndex: 2 }),
			);
		await load();
		await apply('add wings');
		$('iterate-again').click();
		await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
		const again = sentBodies()[1];
		expect(again).toMatchObject({ instruction: 'add wings', mode: 'shape', parent_index: 0 });
		expect(again.seed).toBeUndefined();
	});

	it('More like this asks for a variation of the model on screen and lands in the same history', async () => {
		globalThis.fetch = vi.fn().mockResolvedValueOnce(
			ok({
				kind: 'variation',
				glbUrl: V2,
				lineage: [L0, { ...L2, index: 1, refKind: 'variation', instruction: null, inputs: { mode: 'variation', seed: 99 } }],
				activeIndex: 1,
			}),
		);
		await load();
		$('iterate-more').click();
		await vi.waitFor(() => expect($('viewer').getAttribute('src')).toBe(V2));
		expect(sentBodies()[0]).toMatchObject({ mode: 'variation', glb_url: ORIGIN, parent_prompt: 'a small robot' });
		expect(sentBodies()[0].instruction).toBeUndefined();
		expect($('iterate-strip').textContent).toMatch(/take/i);
	});

	it('More like this is unavailable, with the reason, for a model that has no prompt', async () => {
		globalThis.fetch = vi.fn();
		await load({ glbUrl: OTHER, prompt: '' });
		expect($('iterate-more').disabled).toBe(true);
		expect($('iterate-more').title).toMatch(/prompt/i);
	});

	it('a different object offers a fresh generation of it instead of overwriting this model', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(
				fail(422, { error: 'different_object', message: 'That describes a different object.', suggested_prompt: 'a castle' }),
			);
		await load();
		const run = vi.fn();
		document.addEventListener('forge:run-prompt', (e) => run(e.detail.prompt));
		await apply('turn it into a castle');
		recoverButton(/a castle/).click();
		expect(run).toHaveBeenCalledWith('a castle');
		expect($('viewer').getAttribute('src')).toBe(ORIGIN);
		expect(recoverButton(/iterate anyway/i)).toBeTruthy();
	});

	it('the same change twice points at Try again instead of a dead end', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, { ...L2, index: 1 }], activeIndex: 1 }))
			.mockResolvedValueOnce(fail(409, { error: 'same_instruction', message: 'That is the change that made this version.' }));
		await load();
		await apply('add wings');
		await apply('add wings');
		expect(recoverButton(/try v1 again/i)).toBeTruthy();
	});

	it('a surface change with no language model offers to rebuild the shape instead', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(fail(503, { error: 'look_unavailable', kind: 'look', message: 'Surface changes need a language model.' }))
			.mockResolvedValueOnce(ok({ kind: 'shape', glbUrl: V2, lineage: [L0, { ...L2, index: 1 }], activeIndex: 1 }));
		await load();
		await apply('make it metallic');
		recoverButton(/rebuild the shape/i).click();
		await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
		expect(sentBodies()[1]).toMatchObject({ instruction: 'make it metallic', mode: 'shape' });
	});

	it('an empty instruction sends nothing and says what to type', async () => {
		globalThis.fetch = vi.fn();
		await load();
		type('   ');
		$('iterate-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		expect(globalThis.fetch).not.toHaveBeenCalled();
		expect($('iterate-status').textContent).toMatch(/describe the change/i);
	});

	it('compares two versions side by side, starting with the selected one and its parent', async () => {
		globalThis.fetch = vi.fn().mockResolvedValueOnce(ok({ kind: 'look', glbUrl: V1, lineage: [L0, L1], activeIndex: 1 }));
		await load();
		await apply('make it metallic');
		$('iterate-compare-open').click();
		await vi.waitFor(() => expect($('iterate-compare-view-b').getAttribute('src')).toBe(V1));
		expect($('iterate-compare-view-a').getAttribute('src')).toBe(ORIGIN);
		expect($('iterate-compare').hidden).toBe(false);
	});

	it('keeps the history across a reload of the same model', async () => {
		globalThis.fetch = vi.fn().mockResolvedValueOnce(ok({ kind: 'look', glbUrl: V1, lineage: [L0, L1], activeIndex: 1 }));
		await load();
		await apply('make it metallic');

		mount();
		await load();
		expect($('iterate-strip').querySelectorAll('.iterate-chip')).toHaveLength(2);
		expect($('iterate-status').textContent).toMatch(/restored/i);
	});
});

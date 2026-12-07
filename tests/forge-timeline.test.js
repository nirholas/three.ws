// @vitest-environment jsdom
//
// The /forge generation timeline (src/forge-timeline.js). The property under
// test is the one the module exists to guarantee: every stage state is caused by
// a real /api/forge signal, and a lane that never performs a step never shows a
// row for it. A regression here would put the page back to inventing progress.

import { describe, it, expect, beforeEach } from 'vitest';
import { createForgeTimeline } from '../src/forge-timeline.js';

function mount() {
	document.body.innerHTML = `
		<div id="preview"></div>
		<ol id="stages"></ol>
		<div id="warming" class="is-hidden">
			<p class="gen-warming-title"></p>
			<p class="gen-warming-body"></p>
			<p class="gen-warming-count"></p>
		</div>`;
	return createForgeTimeline({
		list: document.getElementById('stages'),
		preview: document.getElementById('preview'),
		warming: document.getElementById('warming'),
		engineLabel: (id) => ({ nvidia: 'NVIDIA', trellis_selfhost: 'TRELLIS' })[id] || id,
	});
}

const stageIds = () =>
	[...document.querySelectorAll('#stages .step')].map((el) => el.dataset.stage);
const stateOf = (id) => document.querySelector(`#stages .step[data-stage="${id}"]`)?.dataset.state;
const labelOf = (id) =>
	document.querySelector(`#stages .step[data-stage="${id}"] .step-label`)?.textContent;

const detailOf = (id) =>
	document.querySelector(`#stages .step[data-stage="${id}"] .step-detail`)?.textContent;

describe('forge timeline stages', () => {
	let timeline;
	beforeEach(() => {
		timeline = mount();
	});

	it('shows the director and reference stages for a text lane that paints one', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		expect(stageIds()).toEqual(['direct', 'reference', 'mesh', 'finish']);
		// Before any response: the director is the only thing genuinely running.
		expect(stateOf('direct')).toBe('active');
		expect(stateOf('reference')).toBe('pending');
		expect(stateOf('mesh')).toBe('pending');
	});

	it('drops both stages for a lane that reports no reference view', () => {
		timeline.begin({ mode: 'text', backend: 'nvidia', usesReference: false });
		expect(stageIds()).toEqual(['input', 'mesh', 'finish']);
		timeline.applySubmit({ status: 'queued', backend: 'nvidia' });
		expect(stateOf('input')).toBe('done');
		expect(labelOf('mesh')).toContain('NVIDIA');
	});

	it('completes the director stage from directed_prompt, not from elapsed time', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.tick(120); // two minutes of waiting changes nothing on its own
		expect(stateOf('direct')).toBe('active');
		const out = timeline.applySubmit({
			status: 'queued',
			backend: 'trellis_selfhost',
			directed_prompt: 'a chrome toaster, brushed steel body, warm diner light',
			preview_image_url: 'https://cdn.example/ref.png',
		});
		expect(out.directedPrompt).toBe('a chrome toaster, brushed steel body, warm diner light');
		expect(stateOf('direct')).toBe('done');
		expect(labelOf('direct')).toBe('Prompt art-directed');
		expect(stateOf('reference')).toBe('done');
	});

	it('says the prompt was used verbatim when the director reports no rewrite', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		// The KEY is present and null: the director ran and chose to leave the
		// prompt alone, which is a claim we can make about the user's words.
		timeline.applySubmit({
			status: 'queued',
			directed_prompt: null,
			preview_image_url: 'https://cdn.example/ref.png',
		});
		expect(labelOf('direct')).toBe('Prompt used as you wrote it');
	});

	it('claims nothing about the wording when the lane omits directed_prompt', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		// No `directed_prompt` key at all (an older deployment). Silence is not a
		// report that the prompt survived unchanged, so the label must not say so.
		timeline.applySubmit({ status: 'queued', preview_image_url: 'https://cdn.example/ref.png' });
		expect(labelOf('direct')).toBe('Prompt handed to the painter');
		expect(stateOf('direct')).toBe('done');
	});

	// A one-image engine given three photos reads one of them; the row must say
	// what the engine used, not what the person supplied.
	it('counts the views the engine used, not the photos supplied', () => {
		timeline.begin({ mode: 'image', backend: 'trellis2', viewCount: 3 });
		expect(labelOf('input')).toBe('Conditioning on 3 reference views');
		timeline.applySubmit({ status: 'queued', backend: 'trellis2', views_requested: 3, views_used: 1 });
		expect(labelOf('input')).toBe('Conditioning on 1 reference view');
		expect(detailOf('input')).toBe('Reconstructing straight from your photo');
	});

	it('counts painted turnaround views the engine fuses beyond the one photo', () => {
		timeline.begin({ mode: 'image', backend: 'trellis_selfhost', viewCount: 1 });
		timeline.applySubmit({ status: 'queued', backend: 'trellis_selfhost', views_requested: 3, views_used: 3 });
		expect(labelOf('input')).toBe('Conditioning on 3 reference views');
		expect(detailOf('input')).toBe('The engine fuses every view into one mesh');
	});

	// Since 2026-11-26 /api/forge reports a `direction` record. When the director
	// was skipped (every chat model refusing or cooling down, or its rewrite was
	// discarded) `directed_prompt` is null too, and the old label claimed "The
	// director left it unchanged", a director that never answered.
	it('says the prompt assistant was skipped, not that it left the prompt alone', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({
			status: 'queued',
			directed_prompt: null,
			direction: { status: 'skipped', reason: 'chain_cooling', ms: 4 },
			preview_image_url: 'https://cdn.example/ref.png',
		});
		expect(stateOf('direct')).toBe('done');
		expect(labelOf('direct')).toBe('Prompt used as you wrote it');
		expect(detailOf('direct')).toMatch(/assistant was unavailable/i);
		expect(detailOf('direct')).not.toMatch(/left it unchanged/i);
	});

	it('names a discarded rewrite as discarded', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({ status: 'queued', directed_prompt: null, direction: { status: 'skipped', reason: 'off_topic', ms: 900 }, preview_image_url: 'https://cdn.example/ref.png' });
		expect(detailOf('direct')).toMatch(/not usable/i);
	});

	it('says direction was off when the request turned it off', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({ status: 'queued', directed_prompt: null, direction: { status: 'off' }, preview_image_url: 'https://cdn.example/ref.png' });
		expect(labelOf('direct')).toBe('Prompt used as you wrote it');
		expect(detailOf('direct')).toMatch(/turned off/i);
	});

	it('reads the direction record from the pre-submit crumb too', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applyProgress([{ stage: 'directed', at: 1, directed_prompt: null, direction: { status: 'skipped', reason: 'chain_failed', ms: 300 } }]);
		expect(detailOf('direct')).toMatch(/assistant was unavailable/i);
	});

	it('reveals a reference view that only arrives on a later poll', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		// A coalesced job answers with a job id and nothing else.
		timeline.applySubmit({ status: 'queued', coalesced: true, backend: 'trellis_selfhost' });
		expect(stateOf('reference')).toBe('active');
		expect(document.querySelector('#stages .step-thumb')).toBeNull();
		timeline.applyPoll({ status: 'running', preview_image_url: 'https://cdn.example/late.png' });
		expect(stateOf('reference')).toBe('done');
		expect(document.querySelector('#stages .step-thumb')?.getAttribute('href')).toBe(
			'https://cdn.example/late.png',
		);
	});

	it('names the lane a poll-time failover moved the job to', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({ status: 'queued', backend: 'trellis_selfhost' });
		timeline.applyPoll({ status: 'running', backend: 'nvidia', failover_from: 'trellis_selfhost' });
		expect(labelOf('mesh')).toContain('NVIDIA');
		expect(
			document.querySelector('#stages .step[data-stage="mesh"] .step-detail').textContent,
		).toContain('TRELLIS');
	});

	it('starts an image run from the uploaded views, with no director stage', () => {
		timeline.begin({ mode: 'image', backend: 'trellis_selfhost', viewCount: 3 });
		expect(stageIds()).toEqual(['input', 'mesh', 'finish']);
		expect(labelOf('input')).toBe('Conditioning on 3 reference views');
		expect(stateOf('input')).toBe('done');
	});
});

describe('forge timeline cold start', () => {
	let timeline;
	beforeEach(() => {
		timeline = mount();
	});

	const warming = () => document.getElementById('warming');

	it('stays hidden when the API reports a warm lane', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({ status: 'queued', cold_start: false, eta_seconds: 60 });
		expect(warming().classList.contains('is-hidden')).toBe(true);
	});

	it('counts down the real gap between the cold ETA and the warm estimate', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit(
			{ status: 'queued', backend: 'trellis_selfhost', cold_start: true, eta_seconds: 110 },
			{ warmEtaSeconds: 60 },
		);
		expect(warming().classList.contains('is-hidden')).toBe(false);
		timeline.tick(20);
		// 110 - 60 = a 50s boot allowance. It is an allowance, not a promise, so
		// the card states it as one instead of counting down to a finish.
		const count = warming().querySelector('.gen-warming-count').textContent;
		expect(count).toContain('up to about 50 s');
		expect(count).not.toMatch(/left/);
		timeline.tick(80);
		expect(warming().dataset.phase).toBe('over');
		expect(warming().querySelector('.gen-warming-count').textContent).toContain('Past the usual boot allowance');
	});

	it('says why the first request is slower and how long the boot may take', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({
			status: 'queued',
			backend: 'trellis_selfhost',
			cold_start: true,
			cold_start_seconds: 510,
			eta_seconds: 570,
		});
		const copy = warming().textContent;
		expect(copy).toContain('scales to zero');
		expect(copy).toContain('up to about 8 min 30 s');
	});

	it('stops claiming a boot once a poll reports the worker is no longer cold', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit(
			{ status: 'queued', backend: 'trellis_selfhost', cold_start: true, cold_start_seconds: 510, eta_seconds: 570 },
		);
		expect(warming().classList.contains('is-hidden')).toBe(false);
		// Still queued, but the liveness probe now answers: the boot is over and the
		// job is only waiting for a free GPU, which is a different statement.
		timeline.applyPoll({ status: 'queued', backend: 'trellis_selfhost' });
		expect(timeline.isCold()).toBe(false);
		expect(warming().classList.contains('is-hidden')).toBe(true);
	});

	it('keeps the boot card while polls keep reporting a cold worker', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit(
			{ status: 'queued', backend: 'trellis_selfhost', cold_start: true, cold_start_seconds: 510, eta_seconds: 570 },
		);
		timeline.applyPoll({ status: 'queued', backend: 'trellis_selfhost', cold_start: true, cold_start_seconds: 510 });
		expect(timeline.isCold()).toBe(true);
		expect(warming().classList.contains('is-hidden')).toBe(false);
	});

	it('does not blame the old lane for a boot after the job fails over to another lane', () => {
		timeline.begin({ mode: 'image', backend: 'trellis_selfhost', viewCount: 1 });
		timeline.applySubmit(
			{ status: 'queued', backend: 'trellis_selfhost', cold_start: true, cold_start_seconds: 510, eta_seconds: 570 },
		);
		timeline.applyPoll({ status: 'running', backend: 'hunyuan3d', failover_from: 'trellis_selfhost' });
		expect(warming().classList.contains('is-hidden')).toBe(true);
		expect(timeline.backend()).toBe('hunyuan3d');
	});

	it('names the new lane and its own allowance when the lane it fails over to is cold too', () => {
		timeline.begin({ mode: 'image', backend: 'trellis_selfhost', viewCount: 1 });
		timeline.applySubmit(
			{ status: 'queued', backend: 'trellis_selfhost', cold_start: true, cold_start_seconds: 510, eta_seconds: 570 },
		);
		timeline.applyPoll({
			status: 'queued',
			backend: 'hunyuan3d',
			failover_from: 'trellis_selfhost',
			cold_start: true,
			cold_start_seconds: 120,
		});
		const copy = warming().textContent;
		expect(copy).toContain('hunyuan3d');
		expect(copy).toContain('up to about 2 min');
		expect(copy).not.toContain('8 min');
	});

	it('ends the warming state on the first running poll, never on the clock', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit(
			{ status: 'queued', cold_start: true, eta_seconds: 110 },
			{ warmEtaSeconds: 60 },
		);
		timeline.tick(999);
		expect(warming().classList.contains('is-hidden')).toBe(false);
		expect(timeline.isCold()).toBe(true);
		timeline.applyPoll({ status: 'running' });
		expect(warming().classList.contains('is-hidden')).toBe(true);
		expect(timeline.isCold()).toBe(false);
	});

	it('drops the warming card when the job ends', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit(
			{ status: 'queued', cold_start: true, eta_seconds: 110 },
			{ warmEtaSeconds: 60 },
		);
		timeline.fail();
		expect(warming().classList.contains('is-hidden')).toBe(true);
	});
});

describe('forge timeline completion', () => {
	it('only marks the last stage done once the model is on screen', () => {
		const timeline = mount();
		timeline.begin({ mode: 'text', backend: 'nvidia', usesReference: false });
		timeline.applySubmit({ status: 'queued', backend: 'nvidia' });
		timeline.applyPoll({ status: 'running' });
		expect(stateOf('finish')).toBe('pending');
		timeline.finalizing();
		expect(stateOf('finish')).toBe('active');
		expect(stateOf('mesh')).toBe('done');
		timeline.complete();
		expect(stateOf('finish')).toBe('done');
		expect(labelOf('finish')).toBe('Model ready');
	});
});

// The pre-submit progress channel (api/_lib/forge-progress.js writes the crumbs,
// src/forge.js polls them). Its whole point is that the reference view appears
// while the POST is still open instead of arriving with the job id, so these
// pin that the crumbs advance exactly the stages the submit response would have,
// and that a later submit response can never walk that back.
describe('forge timeline pre-submit progress crumbs', () => {
	let timeline;
	beforeEach(() => {
		timeline = mount();
	});


	it('retires the director stage on the crumb, before any submit response', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		expect(stateOf('direct')).toBe('active');
		const changed = timeline.applyProgress([
			{ stage: 'directed', at: 1, directed_prompt: 'a brass sundial, weathered patina, studio light' },
		]);
		expect(changed).toBe(true);
		expect(stateOf('direct')).toBe('done');
		expect(labelOf('direct')).toBe('Prompt art-directed');
		// The next stage is now the one genuinely running.
		expect(stateOf('reference')).toBe('active');
		expect(stateOf('mesh')).toBe('pending');
	});

	it('paints the reference view from the crumb and keeps it after the submit lands', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applyProgress([
			{ stage: 'directed', at: 1, directed_prompt: 'a brass sundial' },
			{ stage: 'reference', at: 2, preview_image_url: 'https://cdn.example/ref.png' },
		]);
		expect(stateOf('reference')).toBe('done');
		expect(
			document.querySelector('#stages .step[data-stage="reference"] .step-thumb')?.getAttribute('href'),
		).toBe('https://cdn.example/ref.png');
		// A submit response that omits the reference must not drop stages the
		// crumbs already proved happened.
		timeline.applySubmit({ status: 'queued', backend: 'trellis_selfhost' });
		expect(stageIds()).toEqual(['direct', 'reference', 'mesh', 'finish']);
		expect(stateOf('reference')).toBe('done');
	});

	it('starts the mesh row on the submitting crumb and names the turnaround views', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applyProgress([
			{ stage: 'directed', at: 1, directed_prompt: null },
			{ stage: 'reference', at: 2, preview_image_url: 'https://cdn.example/ref.png' },
			{ stage: 'views', at: 3, view_count: 3 },
			{ stage: 'submitting', at: 4 },
		]);
		expect(detailOf('reference')).toContain('2 turnaround views');
		expect(stateOf('mesh')).toBe('active');
		expect(detailOf('mesh')).toContain('Handing the reference views to TRELLIS');
		// A director that genuinely left the prompt alone says so, and never
		// claims a rewrite that did not happen.
		expect(labelOf('direct')).toBe('Prompt used as you wrote it');
	});

	it('ignores crumbs once the submit response has landed', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		timeline.applySubmit({
			status: 'queued',
			backend: 'trellis_selfhost',
			preview_image_url: 'https://cdn.example/real.png',
		});
		const changed = timeline.applyProgress([
			{ stage: 'reference', at: 9, preview_image_url: 'https://cdn.example/stale.png' },
		]);
		expect(changed).toBe(false);
		expect(
			document.querySelector('#stages .step[data-stage="reference"] .step-thumb')?.getAttribute('href'),
		).toBe('https://cdn.example/real.png');
	});

	it('does nothing at all when the channel reports nothing', () => {
		timeline.begin({ mode: 'text', backend: 'trellis_selfhost', usesReference: true });
		expect(timeline.applyProgress([])).toBe(false);
		expect(timeline.applyProgress(null)).toBe(false);
		expect(stateOf('direct')).toBe('active');
		expect(stateOf('reference')).toBe('pending');
	});
});

// Screen reader channel: the stage list used to be an aria-live region, so a
// reader heard every rewritten detail line. It now speaks one polite line per
// real stage change, and never repeats it on the per-second tick.
describe('forge timeline announcements', () => {
	let said;
	let timeline;
	beforeEach(() => {
		said = [];
		document.body.innerHTML = `
			<div id="preview"></div>
			<ol id="stages"></ol>
			<div id="warming" class="is-hidden">
				<p class="gen-warming-title"></p>
				<p class="gen-warming-body"></p>
				<p class="gen-warming-count"></p>
			</div>`;
		timeline = createForgeTimeline({
			list: document.getElementById('stages'),
			preview: document.getElementById('preview'),
			warming: document.getElementById('warming'),
			engineLabel: (id) => ({ nvidia: 'NVIDIA', trellis_selfhost: 'TRELLIS' })[id] || id,
			announce: (text) => said.push(text),
		});
	});

	it('announces the active stage once when it changes, never on the tick', () => {
		timeline.begin({ mode: 'text', backend: 'nvidia', usesReference: false });
		expect(said).toHaveLength(1);
		for (let s = 1; s <= 30; s++) timeline.tick(s);
		expect(said).toHaveLength(1);
		timeline.applySubmit({ status: 'queued', backend: 'nvidia' });
		timeline.applyPoll({ status: 'running', backend: 'nvidia' });
		for (let s = 31; s <= 60; s++) timeline.tick(s);
		expect(said).toHaveLength(2);
		expect(said[1]).toContain('NVIDIA');
		expect(said[1]).toMatch(/^Step \d of \d: /);
	});

	it('does not leave the stage list as a live region', () => {
		timeline.begin({ mode: 'text', backend: 'nvidia', usesReference: false });
		expect(document.getElementById('stages').getAttribute('aria-live')).toBe('off');
	});
});

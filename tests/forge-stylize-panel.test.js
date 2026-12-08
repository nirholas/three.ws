// @vitest-environment jsdom
//
// The Forge Stylize panel (src/forge-stylize.js): geometric filters run on
// workers/stylize, so the panel has to behave when the worker is slow, gone or
// switched off, and it has to keep the user's looks reachable.
//
// Bugs reproduced 2026-12-07 against the panel:
//   - the page's main Download kept handing out the original model while a
//     stylized one was on screen (only the panel's own link followed it);
//   - Revert was the only way back: a voxel look could not be reached again
//     after trying brick without spending another tool call on the worker;
//   - a switched-off worker told the user to set GCP_STYLIZE_URL, and no
//     failure pointed at the material presets that run on this device;
//   - a worker that died mid-job left the poll loop answering 502 for the full
//     three minute budget before the user heard anything.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SAVED = 'https://three.ws/cdn/forge/nvidia/4069e114-0f2e-4ec1-ae77-8b2cad540366.glb';
const VOXEL = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/stylize/voxel-c22471f6.glb';
const BRICK = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/stylize/brick-9f01aa2e.glb';
const CANDLE = new Uint8Array(readFileSync(resolve('public/objects/kenney-graveyard/glb/candle.glb')));
const JOB = (n) => `job_${String(n).padEnd(24, 'x')}`;

function mount({ materials = false } = {}) {
	document.body.innerHTML = `
		<div id="state-result">
			<div class="result-bar">
				<p id="result-label">Robot</p>
				<div class="actions">
					<a class="btn btn--ghost" id="download" href="${SAVED}" download="robot.glb">Download GLB</a>
				</div>
			</div>
		</div>
		<model-viewer id="viewer" src="${SAVED}"></model-viewer>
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
	return materials;
}

const $ = (sel) => document.querySelector(sel);
const flush = () => new Promise((r) => setTimeout(r, 0));
const status = () => $('#stylize-status').textContent;
const posts = () => globalThis.fetch.mock.calls.filter(([url, init]) => String(url).includes('/api/forge-stylize') && init?.method === 'POST');
const steps = () => [...document.querySelectorAll('#stylize-history .stylize-step')];
const json = (body, status = 200, headers = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** A worker that finishes each job on the first poll with the next queued result. */
function workerReturning(...results) {
	let n = 0;
	const jobs = new Map();
	return vi.fn(async (url, init) => {
		const u = String(url);
		if (u.includes('/api/forge-stylize') && init?.method === 'POST') {
			const id = JOB(++n);
			jobs.set(id, results[(n - 1) % results.length]);
			return json({ job_id: id, status: 'queued' }, 202);
		}
		if (u.includes('/api/forge-stylize?job=')) {
			const id = decodeURIComponent(u.split('job=')[1]);
			return json({ job_id: id, status: 'done', result_url: jobs.get(id), face_count: 38916 });
		}
		if (u.endsWith('.glb')) return new Response(CANDLE.slice().buffer, { status: 200 });
		return json({ error: 'not_found' }, 404);
	});
}

async function stylize(style) {
	$(`.stylize-card[data-style="${style}"]`).click();
	await vi.waitFor(() => expect(status()).toMatch(/applied/i), { timeout: 6000 });
}

describe('Stylize: downloads follow the model on screen', () => {
	beforeEach(() => {
		vi.resetModules();
		URL.createObjectURL = vi.fn(() => `blob:https://three.ws/${Math.random().toString(36).slice(2)}`);
		URL.revokeObjectURL = vi.fn();
	});
	afterEach(() => {
		delete globalThis.fetch;
	});

	it('the page Download hands out the stylized model while it is shown, and the original after Revert', async () => {
		mount();
		globalThis.fetch = workerReturning(VOXEL);
		await import('../src/forge-stylize.js');
		await stylize('voxel');
		expect($('#viewer').getAttribute('src')).toBe(VOXEL);
		expect($('#download').getAttribute('href')).toBe(VOXEL);
		expect($('#download').getAttribute('download')).toMatch(/voxel-32\.glb$/);

		$('#stylize-revert').click();
		await flush();
		expect($('#viewer').getAttribute('src')).toBe(SAVED);
		expect($('#download').getAttribute('href')).toBe(SAVED);
		expect($('#download').getAttribute('download')).toBe('robot.glb');
	}, 15000);

	it('with Restyle materials on the page: voxel, then a gold look on it, then Revert lands Download on the original', async () => {
		mount();
		globalThis.fetch = workerReturning(VOXEL);
		await import('../src/forge-materials.js');
		await import('../src/forge-stylize.js');
		await stylize('voxel');
		await flush();

		$('#forge-materials-btn').click();
		$('.materials-look[data-look="gold"]').click();
		await vi.waitFor(() => expect($('#materials-status').textContent).toMatch(/Gold applied/));
		expect($('#download').getAttribute('href')).toMatch(/^blob:/);

		$('#stylize-revert').click();
		await flush();
		await flush();
		expect($('#viewer').getAttribute('src')).toBe(SAVED);
		expect($('#download').getAttribute('href')).toBe(SAVED);
		expect($('#download').getAttribute('download')).toBe('robot.glb');
	}, 15000);
});

describe('Stylize: history', () => {
	beforeEach(() => {
		vi.resetModules();
	});
	afterEach(() => {
		delete globalThis.fetch;
	});

	it('steps back to an earlier look and to the original without another worker call', async () => {
		mount();
		globalThis.fetch = workerReturning(VOXEL, BRICK);
		await import('../src/forge-stylize.js');
		await stylize('voxel');
		await stylize('brick');
		expect(posts()).toHaveLength(2);
		expect(steps().map((s) => s.textContent)).toEqual(['Original', expect.stringMatching(/Voxel/), expect.stringMatching(/Brick/)]);
		expect(steps()[2].getAttribute('aria-current')).toBe('true');

		steps()[1].click();
		await flush();
		expect($('#viewer').getAttribute('src')).toBe(VOXEL);
		expect($('#download').getAttribute('href')).toBe(VOXEL);
		expect($('#stylize-download').getAttribute('href')).toBe(VOXEL);
		expect(steps()[1].getAttribute('aria-current')).toBe('true');

		steps()[0].click();
		await flush();
		expect($('#viewer').getAttribute('src')).toBe(SAVED);
		expect($('#download').getAttribute('href')).toBe(SAVED);
		expect(posts()).toHaveLength(2);

		// Stepping through our own looks must not be mistaken for a new model.
		expect(steps()).toHaveLength(3);
	}, 15000);

	it('the same filter at the same density steps to the look it already made instead of paying again', async () => {
		mount();
		globalThis.fetch = workerReturning(VOXEL, BRICK);
		await import('../src/forge-stylize.js');
		await stylize('voxel');
		await stylize('brick');
		$('.stylize-card[data-style="voxel"]').click();
		await flush();
		expect(posts()).toHaveLength(2);
		expect($('#viewer').getAttribute('src')).toBe(VOXEL);
	}, 15000);

	it('a new model clears the history', async () => {
		mount();
		globalThis.fetch = workerReturning(VOXEL);
		await import('../src/forge-stylize.js');
		await stylize('voxel');
		expect(steps()).toHaveLength(2);
		document.dispatchEvent(
			new CustomEvent('forge:model-ready', { detail: { glbUrl: 'https://three.ws/cdn/forge/nvidia/next.glb', label: 'Lamp' } }),
		);
		await flush();
		expect(steps()).toHaveLength(0);
		expect($('#stylize-history').hidden).toBe(true);
	}, 15000);
});

describe('Stylize: an unavailable worker fails honestly and offers the presets', () => {
	beforeEach(() => {
		vi.resetModules();
	});
	afterEach(() => {
		vi.useRealTimers();
		delete globalThis.fetch;
	});

	it('a switched-off worker says so in plain words, never names an env var, and offers Restyle materials', async () => {
		mount();
		globalThis.fetch = vi.fn(async () => json({ error: 'unconfigured', message: 'Set GCP_STYLIZE_URL and GCP_RECONSTRUCTION_KEY' }, 503));
		await import('../src/forge-materials.js');
		await import('../src/forge-stylize.js');
		$('.stylize-card[data-style="voxel"]').click();
		await vi.waitFor(() => expect($('#stylize-panel').dataset.state).toBe('unconfigured'));
		expect(status()).not.toMatch(/GCP_|_URL|env/i);
		expect(status()).toMatch(/off|unavailable/i);
		const offer = $('#stylize-offer');
		expect(offer.hidden).toBe(false);
		offer.click();
		expect($('#materials-panel').classList.contains('is-hidden')).toBe(false);
	});

	it('a failed job says the model is unchanged and offers the presets', async () => {
		mount();
		globalThis.fetch = vi.fn(async (url, init) => {
			if (init?.method === 'POST') return json({ job_id: JOB(1), status: 'queued' }, 202);
			return json({ job_id: JOB(1), status: 'failed', error: 'worker crashed: CUDA out of memory' });
		});
		await import('../src/forge-materials.js');
		await import('../src/forge-stylize.js');
		$('.stylize-card[data-style="voxel"]').click();
		await vi.waitFor(() => expect($('#stylize-status').dataset.kind).toBe('error'), { timeout: 6000 });
		expect(status()).toMatch(/unchanged/i);
		expect(status()).not.toMatch(/CUDA/);
		expect($('#stylize-offer').hidden).toBe(false);
		expect($('#viewer').getAttribute('src')).toBe(SAVED);
	}, 10000);

	it('a worker that stops answering mid-job ends in an honest message within seconds, not after three minutes', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
		mount();
		globalThis.fetch = vi.fn(async (url, init) => {
			if (init?.method === 'POST') return json({ job_id: JOB(1), status: 'queued' }, 202);
			return json({ error: 'stylize_status_failed', message: 'connect ECONNREFUSED 10.0.0.4:8080' }, 502);
		});
		await import('../src/forge-stylize.js');
		$('.stylize-card[data-style="voxel"]').click();
		await vi.advanceTimersByTimeAsync(20_000);
		expect($('#stylize-status').dataset.kind).toBe('error');
		expect(status()).not.toMatch(/ECONNREFUSED/);
		expect(status()).toMatch(/unchanged/i);
		expect($('#stylize-panel').dataset.busy).toBe('false');
		const polls = globalThis.fetch.mock.calls.filter(([u]) => String(u).includes('?job='));
		expect(polls.length).toBeLessThanOrEqual(6);
	});

	it('a status poll that is rate limited waits the stated time instead of counting as a failure', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
		mount();
		let polls = 0;
		globalThis.fetch = vi.fn(async (url, init) => {
			if (init?.method === 'POST') return json({ job_id: JOB(1), status: 'queued' }, 202);
			// The panel's one catalog read (src/forge-tool-availability.js) is not a poll.
			if (!String(url).includes('?job=')) return json({}, 404);
			polls += 1;
			if (polls <= 6) return json({ error: 'rate_limited', retry_after: 5 }, 429, { 'retry-after': '5' });
			return json({ job_id: JOB(1), status: 'done', result_url: VOXEL, face_count: 1200 });
		});
		await import('../src/forge-stylize.js');
		$('.stylize-card[data-style="voxel"]').click();
		await vi.advanceTimersByTimeAsync(12_000);
		expect(polls).toBeLessThanOrEqual(3);
		await vi.advanceTimersByTimeAsync(40_000);
		expect(status()).toMatch(/applied/i);
		expect($('#viewer').getAttribute('src')).toBe(VOXEL);
	});
});

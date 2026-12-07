// @vitest-environment jsdom
//
// Forge result panel tools "Optimize" (src/forge-optimize.js) and "Split into
// parts" (src/forge-segment.js) when their status check stops answering, forge
// hardening order 160 (2026-12-07, page states).
//
// Both panels poll a job until it is done or failed. Neither looked at what the
// status endpoint itself answered: a 502, a 500, a lost job (404 invalid_job) or
// a dropped connection was treated as "still working". Optimize then showed
// "Queued…" for up to 8 minutes and Split showed a ticking timer for up to 6,
// while nothing was running. Stylize already gave up after a few failed checks
// with the authored "status_failed" copy; these pin the same behavior on the
// other two, plus an immediate stop when the server says the job is gone.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const GLB = 'https://three.ws/cdn/forge/nvidia/lamp.glb';
const JOB = 'job_abcdefghijklmnopqrstuvwxyz';

function mount() {
	document.body.innerHTML = `
		<section id="state-result">
			<span id="result-label">Brass desk lamp</span>
			<model-viewer id="viewer" src="${GLB}"></model-viewer>
			<a id="download" href="${GLB}" download>Download GLB</a>
		</section>`;
}

// The submit is accepted; every status check answers `poll()`.
function stubTool(path, poll) {
	const calls = { polls: 0 };
	global.fetch = vi.fn(async (url, init) => {
		const u = String(url);
		if (u === path && init?.method === 'POST') {
			return { ok: true, status: 202, headers: new Headers(), json: async () => ({ job_id: JOB, status: 'queued' }) };
		}
		if (u.startsWith(`${path}?job=`)) {
			calls.polls += 1;
			return poll();
		}
		return { ok: false, status: 404, headers: new Headers(), json: async () => ({}) };
	});
	return calls;
}

const answer = (status, body) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

async function startOptimize() {
	await import('../src/forge-optimize.js');
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB, label: 'Brass desk lamp' } }));
	document.querySelector('.optimize .opt-run').click();
}

async function startSplit() {
	await import('../src/forge-segment.js');
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB, label: 'Brass desk lamp' } }));
	document.querySelector('.seg-run').click();
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.resetModules();
	localStorage.clear();
	mount();
});

afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('Optimize panel: the status check fails', () => {
	it('stops after a few failed checks and says the job was lost, instead of "Queued…" for minutes', async () => {
		const calls = stubTool('/api/forge-remesh', () => answer(502, { error: 'bad_gateway' }));
		await startOptimize();
		await vi.advanceTimersByTimeAsync(30_000);

		const status = document.querySelector('.optimize .opt-status');
		expect(status.dataset.kind).toBe('error');
		expect(status.textContent).not.toMatch(/Queued/);
		expect(status.textContent).toMatch(/could not get the status of this optimize job/i);
		// It gave up: no more checks after the error is shown.
		const after = calls.polls;
		await vi.advanceTimersByTimeAsync(30_000);
		expect(calls.polls).toBe(after);
		expect(after).toBeLessThanOrEqual(5);
		// The run button is usable again.
		expect(document.querySelector('.optimize .opt-run').disabled).toBe(false);
	});

	it('stops at once when the server no longer has the job', async () => {
		const calls = stubTool('/api/forge-remesh', () => answer(404, { error: 'invalid_job' }));
		await startOptimize();
		await vi.advanceTimersByTimeAsync(3_000);

		const status = document.querySelector('.optimize .opt-status');
		expect(status.dataset.kind).toBe('error');
		expect(calls.polls).toBe(1);
	});

	it('rides out one dropped connection and keeps polling', async () => {
		let n = 0;
		stubTool('/api/forge-remesh', () => {
			n += 1;
			if (n === 1) throw new TypeError('Failed to fetch');
			return answer(200, { job_id: JOB, status: 'running' });
		});
		await startOptimize();
		await vi.advanceTimersByTimeAsync(6_000);

		const status = document.querySelector('.optimize .opt-status');
		expect(status.dataset.kind).not.toBe('error');
		expect(status.textContent).toMatch(/Optimizing topology/);
	});
});

describe('Split into parts panel: the status check fails', () => {
	it('stops after a few failed checks and says the job was lost, instead of ticking for minutes', async () => {
		const calls = stubTool('/api/forge-segment', () => answer(500, { error: 'internal_error' }));
		await startSplit();
		await vi.advanceTimersByTimeAsync(30_000);

		const status = document.querySelector('.seg-status');
		expect(status.dataset.kind).toBe('error');
		expect(status.textContent).toMatch(/could not get the status of this split into parts job/i);
		const after = calls.polls;
		await vi.advanceTimersByTimeAsync(30_000);
		expect(calls.polls).toBe(after);
		expect(after).toBeLessThanOrEqual(5);
		expect(document.querySelector('.seg-run').disabled).toBe(false);
	});

	it('stops at once when the server no longer has the job', async () => {
		const calls = stubTool('/api/forge-segment', () => answer(404, { error: 'invalid_job' }));
		await startSplit();
		await vi.advanceTimersByTimeAsync(3_000);

		expect(document.querySelector('.seg-status').dataset.kind).toBe('error');
		expect(calls.polls).toBe(1);
	});

	it('rides out one dropped connection and keeps polling', async () => {
		let n = 0;
		stubTool('/api/forge-segment', () => {
			n += 1;
			if (n === 1) throw new TypeError('Failed to fetch');
			return answer(200, { job_id: JOB, status: 'running' });
		});
		await startSplit();
		await vi.advanceTimersByTimeAsync(6_000);

		const status = document.querySelector('.seg-status');
		expect(status.dataset.kind).toBe('busy');
	});
});

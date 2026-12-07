// @vitest-environment jsdom
//
// Forge result panel "Split into parts" (src/forge-segment.js), forge-hardening
// order 34 (2026-12-07). The segment worker flags a model with nothing to split
// (`single_part: true` plus a plain-language `note`), and /api/forge-segment
// relays both. The panel ignored them: a smooth helmet came back as
// "Split complete." with "1 parts from 56,246 faces. Click a part to isolate",
// one giant "part" offered for isolation. These tests pin that the panel shows
// the worker's explanation instead, and that a normal split still lists parts.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const GLB = 'https://three.ws/cdn/forge/nvidia/helmet.glb';
const RESULT = 'https://storage.googleapis.com/bucket/segment/job.glb';
const NOTE =
	'This model is one continuous surface with no separate pieces or sharp creases, so there is nothing to split.';

function mount() {
	document.body.innerHTML = `
		<section id="state-result">
			<span id="result-label">Knight helmet</span>
			<model-viewer id="viewer"></model-viewer>
		</section>`;
}

function stubSegmentFetch(done) {
	global.fetch = vi.fn(async (url, init) => {
		const u = String(url);
		if (u === '/api/forge-segment' && init?.method === 'POST') {
			return { ok: true, status: 202, json: async () => ({ job_id: 'job_abcdefghijklmnopqrstuvwxyz', status: 'queued' }) };
		}
		if (u.startsWith('/api/forge-segment?job=')) {
			return { ok: true, status: 200, json: async () => done };
		}
		return { ok: false, status: 404, json: async () => ({}) };
	});
}

async function runSplit() {
	await import('../src/forge-segment.js');
	document.dispatchEvent(new CustomEvent('forge:model-ready', { detail: { glbUrl: GLB, label: 'Knight helmet' } }));
	document.querySelector('.seg-run').click();
	// One poll interval, then let the awaited fetches settle.
	await vi.advanceTimersByTimeAsync(3000);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.resetModules();
	mount();
});

afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('Forge panel: a model with nothing to split', () => {
	it('shows the worker note, not "Split complete" and one giant part', async () => {
		stubSegmentFetch({
			status: 'done',
			result_url: RESULT,
			parts: [{ id: 'part_01', name: 'core', face_count: 56246, color: '#f2a65a' }],
			part_count: 1,
			source_faces: 56246,
			single_part: true,
			note: NOTE,
		});
		await runSplit();

		const status = document.querySelector('.seg-status');
		const summary = document.querySelector('.seg-summary');
		expect(status.textContent).not.toMatch(/Split complete/);
		expect(summary.textContent).toContain(NOTE);
		expect(summary.textContent).not.toMatch(/1 parts/);
		expect(summary.classList.contains('is-hidden')).toBe(false);
		// Nothing to isolate: the one "part" is the whole model.
		expect(document.querySelectorAll('.seg-part')).toHaveLength(0);
		// The viewer keeps the original model, since the "split" changed nothing.
		expect(document.getElementById('viewer').getAttribute('src')).not.toBe(RESULT);
	});

	it('still lists every part of a normal split', async () => {
		stubSegmentFetch({
			status: 'done',
			result_url: RESULT,
			parts: [
				{ id: 'part_01', name: 'upper', face_count: 532, color: '#f2a65a' },
				{ id: 'part_02', name: 'lower', face_count: 25178, color: '#5ab0f2' },
			],
			part_count: 2,
			source_faces: 25710,
			single_part: false,
			note: null,
		});
		await runSplit();

		expect(document.querySelectorAll('.seg-part')).toHaveLength(2);
		expect(document.querySelector('.seg-status').textContent).toMatch(/Split complete/);
		expect(document.getElementById('viewer').getAttribute('src')).toBe(RESULT);
	});
});

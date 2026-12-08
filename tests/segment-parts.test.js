// Parts Studio logic (src/segment-parts.js), forge-hardening order 34 (2026-12-07).
//
// What a user needs from "split into parts", each pinned here:
//   - the parts add up to the model: every source face lands in exactly one part,
//     and the page says so (or warns when a worker answer does not add up);
//   - a model with nothing to split gets an explanation, not one giant "part";
//   - a split where one fused lump holds nearly everything says that plainly;
//   - hide, isolate, recolor and delete each change visible state and undo;
//   - the heavy HoloPart route falls back to the light split, with a note,
//     whenever it is not deployed, refuses the job, fails, or stays cold.

import { describe, it, expect, vi } from 'vitest';
import {
	summarizeSplit,
	createPartEdits,
	completeHiddenSurfaces,
	SINGLE_PART_NOTE,
	usesVertexColors,
	partActionIcon,
	classifyStartFailure,
} from '../src/segment-parts.js';
import { readFileSync } from 'node:fs';

const part = (id, faces, name = id) => ({ id, name, face_count: faces, color: '#888888' });

describe('summarizeSplit: the parts add up to the model', () => {
	it('confirms every source face is accounted for', () => {
		const s = summarizeSplit({
			parts: [part('part_01', 532), part('part_02', 1200), part('part_03', 978)],
			part_count: 3,
			source_faces: 2710,
		});
		expect(s.partCount).toBe(3);
		expect(s.coveredFaces).toBe(2710);
		expect(s.facesAddUp).toBe(true);
		expect(s.single).toBe(false);
	});

	it('flags an answer whose parts do not add up to the source', () => {
		const s = summarizeSplit({ parts: [part('part_01', 500), part('part_02', 400)], source_faces: 1000 });
		expect(s.facesAddUp).toBe(false);
		expect(s.coverageNote).toMatch(/900 of 1,000 faces/);
	});

	it('does not claim a check it could not make when the source count is missing', () => {
		const s = summarizeSplit({ parts: [part('part_01', 500), part('part_02', 400)] });
		expect(s.facesAddUp).toBeNull();
		expect(s.coverageNote).toBeNull();
	});
});

describe('summarizeSplit: nothing to split', () => {
	it('uses the worker note for a single_part model', () => {
		const note = 'This model is one continuous surface.';
		const s = summarizeSplit({ parts: [part('part_01', 56246)], part_count: 1, source_faces: 56246, single_part: true, note });
		expect(s.single).toBe(true);
		expect(s.singleNote).toBe(note);
	});

	it('treats a one-part answer from an older worker (no flag) the same way', () => {
		const s = summarizeSplit({ parts: [part('part_01', 900)], part_count: 1, source_faces: 900 });
		expect(s.single).toBe(true);
		expect(s.singleNote).toBe(SINGLE_PART_NOTE);
	});
});

describe('summarizeSplit: one fused lump', () => {
	it('says so when one part holds 90% or more of the faces', () => {
		const s = summarizeSplit({
			parts: [part('part_01', 532, 'upper'), part('part_02', 25178, 'lower')],
			source_faces: 25710,
		});
		expect(s.dominant).toEqual({ id: 'part_02', name: 'lower', share: 0.98 });
		expect(s.dominantNote).toMatch(/98% of the model/);
	});

	it('stays quiet for a balanced split', () => {
		const s = summarizeSplit({ parts: [part('a', 400), part('b', 300), part('c', 300)], source_faces: 1000 });
		expect(s.dominant).toBeNull();
		expect(s.dominantNote).toBeNull();
	});
});

describe('createPartEdits: every action has a visible state and an undo', () => {
	const ids = ['part_01', 'part_02', 'part_03'];

	it('hides a part and undoes it', () => {
		const e = createPartEdits(ids);
		expect(e.toggleVisible('part_02', 'wheel')).toBe(true);
		expect(e.isShown('part_02')).toBe(false);
		expect(e.undoLabel()).toBe('Undo hide wheel');
		expect(e.undo()).toBe('hide wheel');
		expect(e.isShown('part_02')).toBe(true);
		expect(e.canUndo()).toBe(false);
	});

	it('isolates a part, isolating again shows all, and both undo', () => {
		const e = createPartEdits(ids);
		e.isolate('part_01', 'seat');
		expect(ids.map((id) => e.isShown(id))).toEqual([true, false, false]);
		expect(e.isolatedId()).toBe('part_01');
		e.isolate('part_01', 'seat');
		expect(ids.map((id) => e.isShown(id))).toEqual([true, true, true]);
		e.undo();
		expect(ids.map((id) => e.isShown(id))).toEqual([true, false, false]);
		e.undo();
		expect(ids.map((id) => e.isShown(id))).toEqual([true, true, true]);
	});

	it('recolors with a valid hex only, resets, and undoes', () => {
		const e = createPartEdits(ids);
		expect(e.recolor('part_03', 'red', 'hat')).toBe(false);
		expect(e.recolor('part_03', '#FF3366', 'hat')).toBe(true);
		expect(e.get('part_03').color).toBe('#ff3366');
		expect(e.recolor('part_03', '#ff3366', 'hat')).toBe(false); // no-op is not history
		expect(e.resetColor('part_03', 'hat')).toBe(true);
		expect(e.get('part_03').color).toBeNull();
		e.undo();
		expect(e.get('part_03').color).toBe('#ff3366');
		e.undo();
		expect(e.get('part_03').color).toBeNull();
	});

	it('deletes a part, keeps the last one, and undo brings a part back', () => {
		const e = createPartEdits(ids);
		expect(e.remove('part_01', 'a')).toBe(true);
		expect(e.remove('part_02', 'b')).toBe(true);
		expect(e.remove('part_03', 'c')).toBe(false); // a kit needs at least one part
		expect(e.liveIds()).toEqual(['part_03']);
		expect(e.deletedCount()).toBe(2);
		expect(e.isShown('part_01')).toBe(false);
		e.undo();
		expect(e.liveIds()).toEqual(['part_02', 'part_03']);
	});

	it('show all reveals hidden parts but never resurrects a deleted one', () => {
		const e = createPartEdits(ids);
		e.remove('part_01', 'a');
		e.toggleVisible('part_02', 'b');
		e.showAll();
		expect(ids.map((id) => e.isShown(id))).toEqual([false, true, true]);
	});

	it('reports whether the kit differs from what the worker returned', () => {
		const e = createPartEdits(ids);
		expect(e.isPristine()).toBe(true);
		e.toggleVisible('part_01', 'a'); // hiding is a view, not an edit to the kit
		expect(e.isPristine()).toBe(true);
		e.recolor('part_02', '#00ff00', 'b');
		expect(e.isPristine()).toBe(false);
		e.undo();
		e.remove('part_03', 'c');
		expect(e.isPristine()).toBe(false);
	});

	it('caps history so a long session cannot grow it without bound', () => {
		const e = createPartEdits(ids);
		for (let i = 0; i < 250; i++) e.toggleVisible('part_01', 'a');
		let n = 0;
		while (e.undo()) n++;
		expect(n).toBe(100);
	});
});

function jsonResponse(status, body) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('completeHiddenSurfaces: heavy route falls back to the light split', () => {
	const meshUrl = 'https://storage.googleapis.com/b/segment/job.glb';
	const noSleep = async () => {};

	it('does not call HoloPart at all when the catalog says it is not deployed', async () => {
		const fetchImpl = vi.fn();
		const r = await completeHiddenSurfaces({ meshUrl, tools: { holopart: { available: false } }, fetchImpl, sleepImpl: noSleep });
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(r.kind).toBe('fallback');
		expect(r.reason).toBe('unavailable');
		expect(r.note).toMatch(/fast splitter/);
	});

	it('falls back when the endpoint answers 503 unconfigured', async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(503, { error: 'unconfigured' }));
		const r = await completeHiddenSurfaces({ meshUrl, tools: null, fetchImpl, sleepImpl: noSleep });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(r).toMatchObject({ kind: 'fallback', reason: 'unavailable' });
	});

	it('falls back when HoloPart refuses the job (502)', async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(502, { error: 'holopart_failed', message: 'worker refused' }));
		const r = await completeHiddenSurfaces({ meshUrl, tools: { holopart: { available: true } }, fetchImpl, sleepImpl: noSleep });
		expect(r).toMatchObject({ kind: 'fallback', reason: 'unavailable' });
	});

	it('falls back when the tool allowance is spent, and says that is why', async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(429, { error: 'rate_limited', retry_after: 1200 }));
		const r = await completeHiddenSurfaces({ meshUrl, tools: null, fetchImpl, sleepImpl: noSleep });
		expect(r).toMatchObject({ kind: 'fallback', reason: 'rate_limited' });
		expect(r.note).toMatch(/20 minutes/);
	});

	it('falls back when the job fails, keeping the worker reason', async () => {
		const fetchImpl = vi.fn(async (url, init) =>
			init?.method === 'POST'
				? jsonResponse(202, { job_id: 'j'.repeat(24), status: 'queued' })
				: jsonResponse(200, { status: 'failed', error: 'CUDA out of memory' }),
		);
		const r = await completeHiddenSurfaces({ meshUrl, tools: null, fetchImpl, sleepImpl: noSleep });
		expect(r).toMatchObject({ kind: 'fallback', reason: 'failed' });
		expect(r.note).toMatch(/CUDA out of memory/);
	});

	it('falls back when a cold GPU does not finish in time', async () => {
		let t = 0;
		const fetchImpl = vi.fn(async (url, init) =>
			init?.method === 'POST'
				? jsonResponse(202, { job_id: 'j'.repeat(24), status: 'queued' })
				: jsonResponse(200, { status: 'running' }),
		);
		const r = await completeHiddenSurfaces({
			meshUrl,
			tools: null,
			fetchImpl,
			sleepImpl: async (ms) => {
				t += ms;
			},
			now: () => t,
			maxMs: 60_000,
			pollMs: 5_000,
		});
		expect(r).toMatchObject({ kind: 'fallback', reason: 'timeout' });
	});

	it('rides out a transient poll error and returns the completed parts', async () => {
		let polls = 0;
		const done = { status: 'done', result_url: 'https://storage.googleapis.com/b/holopart/x.glb', parts: [part('part_01', 9)] };
		const fetchImpl = vi.fn(async (url, init) => {
			if (init?.method === 'POST') return jsonResponse(202, { job_id: 'j'.repeat(24), status: 'queued' });
			polls++;
			if (polls === 1) throw new TypeError('Failed to fetch');
			if (polls === 2) return jsonResponse(502, { error: 'holopart_status_failed' });
			return jsonResponse(200, done);
		});
		const r = await completeHiddenSurfaces({ meshUrl, tools: { holopart: { available: true } }, fetchImpl, sleepImpl: noSleep });
		expect(r).toEqual({ kind: 'completed', data: done });
		const post = fetchImpl.mock.calls.find(([, init]) => init?.method === 'POST');
		// The page already holds the light split, so it never asks the server to
		// re-run it as a fallback (that would charge a second tool call for the same parts).
		expect(JSON.parse(post[1].body)).toEqual({ mesh_url: meshUrl });
	});

	it('returns null when the caller moved on', async () => {
		let current = true;
		const fetchImpl = vi.fn(async (url, init) => {
			if (init?.method === 'POST') return jsonResponse(202, { job_id: 'j'.repeat(24), status: 'queued' });
			current = false;
			return jsonResponse(200, { status: 'running' });
		});
		const r = await completeHiddenSurfaces({ meshUrl, tools: null, fetchImpl, sleepImpl: noSleep, isCurrent: () => current });
		expect(r).toBeNull();
	});
});

describe('usesVertexColors: textured parts keep their texture on screen', () => {
	// The page set material.vertexColors = true on every mesh. A textured part
	// from the segment worker carries UVs and its image but no COLOR_0, and
	// three.js then reads the missing attribute as black: the texture vanished.
	it('is off for a textured part with no color attribute', () => {
		const geometry = { attributes: { position: {}, normal: {}, uv: {} } };
		expect(usesVertexColors(geometry)).toBe(false);
	});

	it('is on for an untextured part the worker tinted per face', () => {
		const geometry = { attributes: { position: {}, color: { itemSize: 4 } } };
		expect(usesVertexColors(geometry)).toBe(true);
	});
});

describe('partActionIcon: every part action shows an icon on every system', () => {
	// The row buttons used font glyphs (eye and no-entry emoji, U+2B73 for
	// download). Chromium on a machine without those glyphs drew empty boxes,
	// so Hide and Download had no recognisable icon (seen live, 2026-12-08).
	const actions = ['isolate', 'show-all', 'hide', 'show', 'reset-color', 'delete', 'download'];

	it.each(actions)('%s is an inline SVG drawn in the button colour, hidden from screen readers', (name) => {
		const svg = partActionIcon(name);
		expect(svg).toMatch(/^<svg [^>]*aria-hidden="true"/);
		expect(svg).toContain('currentColor');
		expect(svg).toMatch(/<\/svg>$/);
	});

	it('gives hide and show different icons, so the visibility state reads at a glance', () => {
		expect(partActionIcon('hide')).not.toBe(partActionIcon('show'));
	});

	it('throws on an unknown action instead of rendering an empty button', () => {
		expect(() => partActionIcon('nope')).toThrow(/unknown part action/);
	});

	it('the Parts Studio row draws no action with a font glyph', () => {
		const src = readFileSync(new URL('../src/segment.js', import.meta.url), 'utf8');
		const buttons = src.match(/<button class="icon-btn[\s\S]*?<\/button>/g) || [];
		expect(buttons.length).toBeGreaterThanOrEqual(5);
		for (const b of buttons) {
			expect(b).toContain('partActionIcon(');
			expect(b).not.toMatch(/[\u2190-\u2bff\u{1f300}-\u{1faff}]/u);
		}
	});
});

describe('classifyStartFailure: a split that cannot start says why and what to do', () => {
	// Signed out, the page showed "Segmentation failed" with Try again for a
	// 401 sign_in_required, which no retry fixes (seen live, 2026-12-08).
	it('sends a signed-out visitor to sign in and back to this exact split', () => {
		const f = classifyStartFailure(
			401,
			{ error: 'sign_in_required', message: 'Sign in to segment a 3D model. A three.ws account is free.', sign_in_url: '/login' },
			'/segment?mesh=https%3A%2F%2Fthree.ws%2Fa.glb',
		);
		expect(f.kind).toBe('sign_in');
		expect(f.message).toMatch(/Sign in/);
		expect(f.signInHref).toBe('/login?next=%2Fsegment%3Fmesh%3Dhttps%253A%252F%252Fthree.ws%252Fa.glb');
	});

	it('never follows an off-site sign_in_url from the response', () => {
		const f = classifyStartFailure(401, { error: 'sign_in_required', sign_in_url: 'https://evil.example/login' }, '/segment');
		expect(f.signInHref).toBe('/login?next=%2Fsegment');
		const g = classifyStartFailure(401, { error: 'sign_in_required', sign_in_url: '//evil.example/login' }, '/segment');
		expect(g.signInHref).toBe('/login?next=%2Fsegment');
	});

	it('treats a 503 or an unconfigured error as the splitter being off', () => {
		expect(classifyStartFailure(503, {}, '/segment').kind).toBe('unconfigured');
		expect(classifyStartFailure(200, { error: 'unconfigured' }, '/segment').kind).toBe('unconfigured');
	});

	it('turns a 429 into a busy message with the stated wait', () => {
		const f = classifyStartFailure(429, { error: 'rate_limited', retry_after: 42.2 }, '/segment');
		expect(f.kind).toBe('busy');
		expect(f.message).toMatch(/about 43 seconds/);
	});

	it('keeps the server message for any other failure', () => {
		const f = classifyStartFailure(400, { error: 'invalid_mesh_url', message: 'mesh_url must be a public https URL.' }, '/segment');
		expect(f).toEqual({ kind: 'error', message: 'mesh_url must be a public https URL.' });
		expect(classifyStartFailure(502, {}, '/segment').message).toBe('The segmenter returned 502.');
	});

	it('returns null for an accepted job', () => {
		expect(classifyStartFailure(202, { job_id: 'abc', status: 'queued' }, '/segment')).toBeNull();
	});
});

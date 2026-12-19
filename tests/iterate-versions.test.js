// src/shared/iterate-versions.js names, explains, stores and recovers Iterate
// versions for both the /forge and /forge-studio panels. These pin the edges the
// panel tests do not reach: a corrupt parent cycle, a foreign or stale history
// entry, the per-browser cap, and the guard-to-action mapping.

import { describe, it, expect } from 'vitest';
import {
	HISTORY_KEY,
	HISTORY_MAX,
	chainOf,
	inputsSummary,
	tryAgainRequest,
	failureMessage,
	recoveryFor,
	loadHistory,
	saveHistory,
	versionKind,
	KIND_COPY,
} from '../src/shared/iterate-versions.js';

function memoryStorage() {
	const map = new Map();
	return {
		getItem: (k) => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => map.set(k, String(v)),
		raw: map,
	};
}

const A = 'https://three.ws/cdn/a.glb';
const lineage = [
	{ index: 0, glbUrl: A, parentIndex: null, prompt: 'a lamp' },
	{ index: 1, glbUrl: 'https://three.ws/cdn/b.glb', parentIndex: 0, instruction: 'add a shade', refKind: 'text', inputs: { mode: 'shape', seed: 7, backend: 'trellis_selfhost' } },
	{ index: 2, glbUrl: 'https://three.ws/cdn/c.glb', parentIndex: 0, refKind: 'variation', instruction: null, inputs: { mode: 'variation', seed: 9 } },
];

describe('iterate-versions', () => {
	it('chainOf follows parents to the original and survives a cycle', () => {
		expect(chainOf(lineage, 1).map((v) => v.index)).toEqual([0, 1]);
		const cyclic = [{ index: 0, parentIndex: 1 }, { index: 1, parentIndex: 0 }];
		expect(chainOf(cyclic, 1)).toHaveLength(2);
	});

	it('inputsSummary records the seed, engine and prompt, and says nothing when nothing is known', () => {
		expect(inputsSummary({ ...lineage[1], prompt: 'a lamp, add a shade' })).toBe('Made with seed 7, trellis_selfhost, prompt "a lamp, add a shade"');
		expect(inputsSummary({ inputs: { backend: 'material-restyle' } })).toBe('Made with material restyle');
		expect(inputsSummary(null)).toBe('');
	});

	it('tryAgainRequest re-runs a change or a take from its own parent, never from the original', () => {
		expect(tryAgainRequest(lineage[1])).toEqual({ instruction: 'add a shade', mode: 'shape', parentIndex: 0, allowNewSubject: true });
		expect(tryAgainRequest(lineage[2])).toEqual({ instruction: '', mode: 'variation', parentIndex: 0, allowNewSubject: true });
		expect(tryAgainRequest(lineage[0])).toBeNull();
		expect(versionKind(lineage[2])).toBe('variation');
	});

	it('names a part edit as its own kind, records what it replaced, and offers no Try again', () => {
		const part = {
			index: 3,
			glbUrl: 'https://three.ws/cdn/d.glb',
			parentIndex: 1,
			instruction: 'make the shade glass',
			refKind: 'region',
			inputs: { mode: 'region', replacedFaces: 412, backend: 'trellis_nvcf' },
		};
		expect(versionKind(part)).toBe('region');
		expect(versionKind({ ...part, inputs: undefined })).toBe('region');
		expect(KIND_COPY.region.badge).toBe('Part');
		expect(tryAgainRequest(part)).toBeNull();
		expect(inputsSummary(part)).toBe('Made with trellis_nvcf, 412 faces replaced');
	});

	it('the shape hint promises only what a shape change does: a new model from the prompt, not an edit of this mesh', () => {
		// api/forge-iterate.js sends a shape change to /api/forge as { prompt, seed }
		// alone, so the parent's geometry is never an input. A live run on
		// 2026-12-07 ("add a weathervane on the roof" on a windmill) came back as a
		// different object; the hint must not promise the model is edited in place.
		const { hint } = KIND_COPY.shape;
		expect(hint).not.toMatch(/from this version plus/i);
		expect(hint).toMatch(/prompt/i);
		expect(hint).toMatch(/can (change|differ)/i);
	});

	it('every failure message says the version on screen is unchanged', () => {
		expect(failureMessage(504, { message: 'Iteration is taking longer than expected.' })).toMatch(/unchanged/);
		expect(failureMessage(429, { retry_after: 12.2 })).toMatch(/about 13 s/);
		expect(failureMessage(503, { message: 'Nothing was changed.' })).toBe('Nothing was changed.');
	});

	it('maps each guard to the action that fixes it, and input errors to none', () => {
		expect(recoveryFor(422, { error: 'different_object', suggested_prompt: 'a castle' }).map((a) => a.id)).toEqual(['generate', 'anyway']);
		expect(recoveryFor(409, { error: 'same_instruction' }, { active: lineage[1] }).map((a) => a.id)).toEqual(['again']);
		expect(recoveryFor(503, { error: 'look_unavailable' }, { hasMaterials: true }).map((a) => a.id)).toEqual(['rebuild', 'materials']);
		expect(recoveryFor(400, { error: 'missing_instruction' })).toEqual([]);
		expect(recoveryFor(401, {})).toEqual([]);
		expect(recoveryFor(502, { error: 'generation_failed' }).map((a) => a.id)).toEqual(['retry']);
	});

	it('loadHistory only returns a lineage whose original is this exact model', () => {
		const storage = memoryStorage();
		saveHistory(A, lineage, 1, storage);
		expect(loadHistory(A, storage)).toHaveLength(3);
		storage.setItem(HISTORY_KEY, JSON.stringify({ [A]: { lineage: [{ glbUrl: 'https://elsewhere/x.glb' }] } }));
		expect(loadHistory(A, storage)).toBeNull();
		storage.setItem(HISTORY_KEY, 'not json');
		expect(loadHistory(A, storage)).toBeNull();
	});

	it('keeps the newest models only, so history never grows without bound', () => {
		const storage = memoryStorage();
		for (let i = 0; i < HISTORY_MAX + 5; i++) {
			const url = `https://three.ws/cdn/m${i}.glb`;
			saveHistory(url, [{ index: 0, glbUrl: url }], 0, storage);
		}
		const keys = Object.keys(JSON.parse(storage.getItem(HISTORY_KEY)));
		expect(keys).toHaveLength(HISTORY_MAX);
		expect(keys.at(-1)).toBe(`https://three.ws/cdn/m${HISTORY_MAX + 4}.glb`);
		expect(keys).not.toContain('https://three.ws/cdn/m0.glb');
	});
});

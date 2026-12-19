// The critique fix loop (api/_lib/model-critique-loop.js) and the fix runner
// (api/_lib/critique-fixes.js). The loop runs the real runFix and the real
// critiqueModel; only the network is stubbed: /api/gpt-forge (the studio's
// forge client, answering in the shape tests/mcp-studio.test.js pins) and the
// keyless vision lane. Frames are real renders (tests/fixtures/model-critique).
// The mesh repair runs the real src/mesh-ops code on a real GLB built here.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';

import { applyCritiqueFixes, safeFixes, proposedFixes } from '../api/_lib/model-critique-loop.js';
import { runFix, readModel } from '../api/_lib/critique-fixes.js';
import { validateCritique, ALL_VIEWS } from '../api/_lib/model-critique.js';

const BASE = 'https://three.ws';
const ORIGIN = 'https://three.ws/cdn/creations/origin.glb';
const FRAMES = ALL_VIEWS.map((view) => ({ view, png: readFileSync(new URL(`./fixtures/model-critique/${view}.png`, import.meta.url)) }));
const render = vi.fn(async () => ({ frames: FRAMES, failed: [], size: 512 }));
const critiqueDeps = { render, stats: async () => null };

const issue = (id, severity, fix, view = 'side') => ({ id, view, region: 'left hand', problem: `${id} problem`, severity, evidence: 'seen', fix });
const REFINE = { tool: 'refine_model', args: { instruction: 'separate the fingers of the left hand' }, why: 'shape' };
const REGEN = { tool: 'forge_free', args: { prompt: 'a woman in a navy jacket, T-pose' }, why: 'wrong subject' };
const critique = (issues, verdict = issues.length ? 'fixable' : 'clean') => ({ critic: 'platform-vision', ...validateCritique({ verdict, summary: 's', issues }) });

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const chatReply = (answer) => json(200, { choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) } }], usage: { prompt_tokens: 900, completion_tokens: 120 } });

let fetchMock;
let forgeCalls;
let reviews;
const saved = {};
const LANE_KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GROK_API_KEY', 'XAI_API_KEY'];

// Route the stubbed network: each forge submit answers done with the next
// version; each vision call answers with the next queued review.
function network({ forge = 'ok' } = {}) {
	let version = 0;
	fetchMock.mockImplementation(async (url, init) => {
		const u = String(url);
		if (u.startsWith(`${BASE}/api/gpt-forge`)) {
			forgeCalls.push(JSON.parse(init.body));
			if (forge === 'down') return json(503, { error: 'not_configured', message: '3D generation is not configured on this deployment' });
			version++;
			return json(200, { status: 'done', glb_url: `https://three.ws/cdn/creations/v${version}.glb`, job_id: `J${version}` });
		}
		if (u.includes('/chat/completions')) {
			const next = reviews.shift();
			if (!next) return json(503, { error: { message: 'no more reviews queued' } });
			return chatReply(next);
		}
		throw new Error(`unexpected fetch ${u}`);
	});
}

beforeEach(() => {
	for (const k of LANE_KEYS) {
		saved[k] = process.env[k];
		delete process.env[k];
	}
	fetchMock = vi.fn();
	globalThis.fetch = fetchMock;
	forgeCalls = [];
	reviews = [];
	render.mockClear();
});

afterEach(() => {
	for (const k of LANE_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

const run = (start, opts = {}) =>
	applyCritiqueFixes({ critique: start, glbUrl: ORIGIN, prompt: 'a woman in a navy jacket', base: BASE, deps: { critiqueDeps }, ...opts });

describe('applyCritiqueFixes', () => {
	it('stops as soon as the review comes back clean', async () => {
		network();
		reviews.push({ verdict: 'clean', summary: 'Fingers are separate now.', issues: [] });
		const out = await run(critique([issue('fingers', 3, REFINE)]));
		expect(out.stopped).toBe('clean');
		expect(out.rounds).toHaveLength(1);
		expect(out.final.glb_url).toBe('https://three.ws/cdn/creations/v1.glb');
		expect(out.best_glb_url).toBe('https://three.ws/cdn/creations/v1.glb');
		expect(forgeCalls[0].prompt).toBe('a woman in a navy jacket, separate the fingers of the left hand');
		expect(render).toHaveBeenCalledWith(expect.objectContaining({ glbUrl: 'https://three.ws/cdn/creations/v1.glb', views: ALL_VIEWS }));
	});

	it('stops when a round does not make the review lighter, and points back at the better version', async () => {
		network();
		reviews.push({ verdict: 'fixable', summary: 'Still fused.', issues: [issue('fingers', 3, REFINE)] });
		const out = await run(critique([issue('fingers', 3, REFINE)]));
		expect(out.stopped).toBe('no_improvement');
		expect(out.best_glb_url).toBe(ORIGIN);
		expect(out.best_version).toBe(0);
		expect(out.final.version).toBe(1);
	});

	it('stops at maxRounds while every round still improves', async () => {
		network();
		reviews.push(
			{ verdict: 'fixable', summary: 'Better.', issues: [issue('fingers', 2, REFINE)] },
			{ verdict: 'fixable', summary: 'Nearly.', issues: [issue('fingers', 1, REFINE)] },
		);
		const out = await run(critique([issue('fingers', 3, REFINE)]), { maxRounds: 2 });
		expect(out.stopped).toBe('max_rounds');
		expect(out.rounds).toHaveLength(2);
		expect(forgeCalls).toHaveLength(2);
		expect(out.best_glb_url).toBe('https://three.ws/cdn/creations/v2.glb');
	});

	it('never runs a regeneration, and lists it as proposed', async () => {
		network();
		reviews.push({ verdict: 'regenerate', summary: 'Wrong subject.', issues: [issue('subject', 3, REGEN, 'front')] });
		const out = await run(critique([issue('subject', 3, REGEN, 'front'), issue('fingers', 2, REFINE)]));
		expect(forgeCalls).toHaveLength(1);
		expect(forgeCalls[0].prompt).not.toContain('T-pose');
		expect(out.stopped).toBe('no_safe_fixes');
		expect(out.proposed).toEqual([expect.objectContaining({ issue_id: 'subject', fix: expect.objectContaining({ tool: 'forge_free' }) })]);
	});

	it('does nothing when only a regeneration was proposed', async () => {
		network();
		const start = critique([issue('subject', 3, REGEN, 'front')]);
		expect(safeFixes(start)).toEqual([]);
		expect(proposedFixes(start)).toHaveLength(1);
		const out = await run(start);
		expect(out.stopped).toBe('no_safe_fixes');
		expect(forgeCalls).toHaveLength(0);
		expect(out.lineage).toHaveLength(1);
	});

	it('records every version as a lineage the user can go back through', async () => {
		network();
		const second = { tool: 'refine_model', args: { instruction: 'finish the back of the jacket' }, why: 'unfinished' };
		reviews.push({ verdict: 'clean', summary: 'Done.', issues: [] });
		const out = await run(critique([issue('fingers', 3, REFINE), issue('back', 2, second, 'back')]));
		expect(out.lineage.map((v) => [v.index, v.parentIndex, v.glbUrl])).toEqual([
			[0, null, ORIGIN],
			[1, 0, 'https://three.ws/cdn/creations/v1.glb'],
			[2, 1, 'https://three.ws/cdn/creations/v2.glb'],
		]);
		expect(out.lineage[1]).toMatchObject({ refKind: 'text', instruction: 'Refine: separate the fingers of the left hand' });
		expect(forgeCalls[1].prompt).toBe('a woman in a navy jacket, separate the fingers of the left hand, finish the back of the jacket');
		expect(out.rounds[0].applied.map((a) => a.version)).toEqual([1, 2]);
	});

	it('stops with fixes_failed when the generator is down, keeping the original', async () => {
		network({ forge: 'down' });
		const out = await run(critique([issue('fingers', 3, REFINE)]));
		expect(out.stopped).toBe('fixes_failed');
		expect(out.rounds[0].applied[0]).toMatchObject({ status: 'failed' });
		expect(out.final.glb_url).toBe(ORIGIN);
	});

	it('stops when the critic cannot review the new version', async () => {
		network();
		const out = await run(critique([issue('fingers', 3, REFINE)]));
		expect(out.stopped).toBe('critic_unavailable');
		expect(out.rounds[0].critique.critic).toBe('unavailable');
	});

	it('returns at once for a model that is already clean', async () => {
		network();
		const out = await run(critique([]));
		expect(out.stopped).toBe('clean');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

// A real two-triangle GLB with a duplicated, degenerate triangle for repair to drop.
async function quadGlb() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const pos = doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]));
	const uv = doc.createAccessor().setType('VEC2').setBuffer(buffer).setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]));
	const idx = doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(new Uint32Array([0, 1, 2, 0, 2, 3, 0, 2, 3, 1, 1, 1]));
	const prim = doc.createPrimitive().setAttribute('POSITION', pos).setAttribute('TEXCOORD_0', uv).setIndices(idx);
	const mesh = doc.createMesh().addPrimitive(prim);
	doc.createScene().addChild(doc.createNode().setMesh(mesh));
	return new NodeIO().writeBinary(doc);
}

describe('runFix', () => {
	it('repairs a real GLB in process and stores a new version', async () => {
		const bytes = await quadGlb();
		const stored = [];
		const out = await runFix({
			fix: { tool: 'mesh_repair', args: {} },
			glbUrl: ORIGIN,
			base: BASE,
			deps: { fetchModel: async () => ({ bytes }), store: async (b) => (stored.push(b), 'https://three.ws/cdn/critique/abc.glb') },
		});
		expect(out).toMatchObject({ status: 'done', glb_url: 'https://three.ws/cdn/critique/abc.glb', stats: { triangles_before: 4 } });
		expect(out.stats.triangles_after).toBe(2);
		const { doc } = await readModel(stored[0]);
		expect(doc.getRoot().listMeshes()).toHaveLength(1);
	});

	it('reports region repaint as unavailable when the texture worker is not running', async () => {
		const out = await runFix({
			fix: { tool: 'retexture_region', args: { view: 'back', box: [0.2, 0.2, 0.8, 0.8], prompt: 'navy fabric' } },
			glbUrl: ORIGIN,
			base: BASE,
			deps: { regenProvider: () => null },
		});
		expect(out).toMatchObject({ status: 'unavailable', code: 'not_configured' });
	});

	it('refuses a tool outside the allowlist', async () => {
		const out = await runFix({ fix: { tool: 'drop_database', args: {} }, glbUrl: ORIGIN, base: BASE });
		expect(out).toMatchObject({ status: 'failed', code: 'unknown_fix' });
	});
});

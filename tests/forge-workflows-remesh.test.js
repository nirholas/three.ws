// @vitest-environment jsdom
//
// The Remesh node in Forge Workflows calls api/forge-remesh.js, which reads
// `operation` for triangle topology (full, simplify, repair, convert) and
// optimizes full and simplify in process. The node must send the operation it
// is set to; without it the endpoint falls back to full. The headless runner's
// executor (api/_lib/workflow-runner/server-executors.js) is pinned in
// tests/api/workflow-runs.test.js.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ access: { eligible: true } })),
	getTierPass: vi.fn(async () => 'pass'),
	attachTierPass: vi.fn((h = {}) => h),
}));

const MESH = 'https://three.ws/avatars/fox.glb';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers() });
let posts;

beforeEach(() => {
	posts = [];
	global.fetch = vi.fn(async (url, init) => {
		if (String(url) === '/api/forge-remesh' && init?.method === 'POST') {
			posts.push(JSON.parse(init.body));
			// The in-process answer (api/forge-remesh.js recordResponse).
			return reply(200, { job_id: 'opt_1', status: 'done', result_url: 'https://three.ws/cdn/simplified.glb', face_count: 4000, eta_seconds: 0 });
		}
		// The page polls the job once even when the submit answered done (pollOptimized).
		if (String(url) === '/api/forge-remesh?job=opt_1') return reply(200, { job_id: 'opt_1', status: 'done', result_url: 'https://three.ws/cdn/simplified.glb', face_count: 4000 });
		return reply(200, {});
	});
});

async function runRemesh(params) {
	const { EXECUTORS } = await import('../src/forge-workflows/executors.js');
	return EXECUTORS.remesh({
		params,
		inputs: { mesh: { url: MESH, publicUrl: MESH, filename: 'fox.glb' } },
		signal: new AbortController().signal,
		progress: () => {},
		node: { id: 'rm', type: 'remesh', params },
	});
}

describe('Forge Workflows Remesh node', { timeout: 30_000 }, () => {
	it('sends the triangle operation it is set to', async () => {
		const out = await runRemesh({ mode: 'triangle', operation: 'simplify', targetFaces: 4000, textureSize: 1024 });
		expect(out.outputs.mesh.url).toBe('https://three.ws/cdn/simplified.glb');
		expect(posts[0]).toEqual({ mesh_url: MESH, remesh_mode: 'triangle', operation: 'simplify', target_faces: 4000, texture_size: 1024, output_format: 'glb' });
	});

	it('sends no operation for quads, which have none', async () => {
		await runRemesh({ mode: 'quad', operation: 'simplify', targetFaces: 8000, textureSize: 1024 });
		expect(posts[0]).not.toHaveProperty('operation');
		expect(posts[0].remesh_mode).toBe('quad');
	});
});

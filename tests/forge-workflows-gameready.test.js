// @vitest-environment jsdom
//
// The Game-ready node in Forge Workflows calls the same endpoint as the Forge
// panel (api/forge-gameready.js), so it must ask for an engine package the same
// way: send the engine the node is set to, not the retired format list, and
// offer the zip package (one folder, predictable names, a readme) before the
// loose FBX. The engine options come from the shared preset module.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ENGINE_IDS, presetSummary } from '../api/_lib/gameready-presets.js';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ access: { feature: 'forge.gameready', eligible: true } })),
	getTierPass: vi.fn(async () => 'pass'),
	attachTierPass: vi.fn((h = {}) => h),
}));

const MESH = 'https://three.ws/cdn/forge/kart.glb';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers() });
const DONE = {
	job_id: 'job_1',
	status: 'done',
	engine: 'unreal',
	outputs: {
		glb: { url: 'https://three.ws/cdn/forge/gameready/a/b/SM_GoKart_display.glb', format: 'glb' },
		fbx: { url: 'https://three.ws/cdn/forge/gameready/a/b/SM_GoKart.fbx', format: 'fbx' },
		zip: { url: 'https://three.ws/cdn/forge/gameready/a/b/GoKart_gameready_unreal.zip', format: 'zip', name: 'GoKart_gameready_unreal.zip', bytes: 3844708 },
	},
	package: { engine: 'unreal', name: 'GoKart', main_file: 'SM_GoKart.fbx' },
	face_count: 15000,
};

let posts;
beforeEach(() => {
	vi.useFakeTimers();
	posts = [];
	global.fetch = vi.fn(async (url, init) => {
		const u = String(url);
		if (u === '/api/forge-gameready' && init?.method === 'POST') {
			posts.push(JSON.parse(init.body));
			return reply(202, { job_id: 'job_1', status: 'running' });
		}
		if (u.startsWith('/api/forge-gameready?job=')) return reply(200, DONE);
		return reply(200, {});
	});
});
afterEach(() => {
	vi.useRealTimers();
});

async function runNode(params) {
	const { EXECUTORS: executors } = await import('../src/forge-workflows/executors.js');
	const pending = executors.gameready({
		params,
		inputs: { mesh: { url: MESH, publicUrl: MESH, filename: 'kart.glb' } },
		signal: new AbortController().signal,
		progress: () => {},
	});
	await vi.advanceTimersByTimeAsync(10_000);
	return pending;
}

describe('Forge Workflows Game-ready node', () => {
	it('offers every engine preset, Unity by default', async () => {
		const { NODE_TYPES } = await import('../src/forge-workflows/node-types.js');
		const engine = NODE_TYPES.gameready.params.find((p) => p.id === 'engine');
		expect(engine.default).toBe('unity');
		expect(engine.options.map((o) => o.value)).toEqual(ENGINE_IDS);
		expect(engine.options.map((o) => o.label)).toEqual(ENGINE_IDS.map((id) => presetSummary(id).label));
	});

	it('sends the engine and no format list', async () => {
		await runNode({ engine: 'unreal', topology: 'quad', polyBudget: 15000, textureSize: 1024 });
		expect(posts[0]).toMatchObject({ mesh_url: MESH, engine: 'unreal', topology: 'quad', poly_budget: 15000, texture_size: 1024 });
		expect(posts[0]).not.toHaveProperty('formats');
	});

	it('links the zip package first, named as the server named it, then the FBX', async () => {
		const out = await runNode({ engine: 'unreal', topology: 'quad', polyBudget: 15000, textureSize: 1024 });
		expect(out.result.links[0]).toEqual({ label: 'Download package', href: DONE.outputs.zip.url, download: 'GoKart_gameready_unreal.zip' });
		expect(out.result.links[1]).toEqual({ label: 'Download FBX', href: DONE.outputs.fbx.url, download: true });
		expect(out.outputs.mesh.url).toBe(DONE.outputs.glb.url);
	});

	it('still works for a saved graph that has no engine set', async () => {
		await runNode({ topology: 'tri', polyBudget: 5000, textureSize: 2048 });
		expect(posts[0].engine).toBe('unity');
	});
});

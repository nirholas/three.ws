// build_material_graph (api/_mcp3d/tools/material-graph.js): the MCP face of
// materials by prompt. Listed in the 3D Studio catalog, priced like
// generate_material, returns the validated graph, and reports validation
// failures as a tool error with the errors attached.

import { describe, it, expect, vi } from 'vitest';
import { TOOL_CATALOG, TOOLS } from '../api/_mcp3d/catalog.js';
import { priceFor } from '../api/_mcp3d/pricing.js';
import { createBuildMaterialGraphHandler } from '../api/_mcp3d/tools/material-graph.js';
import { MaterialGraphError } from '../api/_lib/material-graph-llm.js';
import { presetGraph } from '../src/scene-studio/tsl-presets.js';

const allow = vi.fn(async () => ({ success: true, reset: Date.now() }));

describe('build_material_graph', () => {
	it('is listed in the 3D Studio catalog with a prompt-only required input, and priced', () => {
		const def = TOOL_CATALOG.find((t) => t.name === 'build_material_graph');
		expect(def.inputSchema.required).toEqual(['prompt']);
		expect(TOOLS.build_material_graph.validate({ prompt: 'x' })).toBe(false);
		expect(TOOLS.build_material_graph.validate({ prompt: 'rusty iron' })).toBe(true);
		expect(priceFor('build_material_graph').amount_usdc).toBe(0.04);
	});

	it('returns the graph, the lane, and how to open it', async () => {
		const build = vi.fn(async () => ({ graph: presetGraph('brushed-metal'), provider: 'xai', model: 'm', repaired: false }));
		const res = await createBuildMaterialGraphHandler({ build, limit: allow })({ prompt: 'brushed steel' }, { userId: 'u-1' });
		expect(build).toHaveBeenCalledWith({ prompt: 'brushed steel', baseGraph: null, userId: 'u-1' });
		expect(res.structuredContent).toMatchObject({ provider: 'xai', editor_url: 'https://three.ws/scene', graph: { version: 2 } });
		expect(res.content[0].text).toMatch(/^Built a 12-node material graph with Grok \(m\)\./);
		expect(res.content[0].text).toMatch(/Base color <- Mix \(base\)/);
	});

	it('reports an invalid result as a tool error with the validation errors', async () => {
		const build = vi.fn(async () => {
			throw new MaterialGraphError('still invalid', { status: 422, code: 'invalid_graph', errors: [{ code: 'cycle', message: 'loop' }] });
		});
		const res = await createBuildMaterialGraphHandler({ build, limit: allow })({ prompt: 'brushed steel' }, {});
		expect(res.isError).toBe(true);
		expect(res.structuredContent).toEqual({ error: true, code: 'invalid_graph', message: 'still invalid', errors: [{ code: 'cycle', message: 'loop' }] });
	});

	it('refuses an invalid base_graph before any model call, and honours the rate limit', async () => {
		const build = vi.fn();
		const bad = await createBuildMaterialGraphHandler({ build, limit: allow })({ prompt: 'make it red', base_graph: { nodes: [{ id: 'a', kind: 'warp' }] } }, {});
		expect(bad.structuredContent.code).toBe('invalid_base_graph');
		// Texture graphs hold images (data URLs up to 1.5 MB); they must never be pasted into a model prompt.
		const textured = presetGraph('brushed-metal');
		textured.nodes.push({ id: 'img', kind: 'texture', inputs: {}, params: { image: 'data:image/png;base64,AAAA' } });
		const tex = await createBuildMaterialGraphHandler({ build, limit: allow })({ prompt: 'make it red', base_graph: textured }, {});
		expect(tex.structuredContent.code).toBe('unsupported_base_graph');
		// The same per-user bucket key as POST /api/material-graph.
		const keyed = vi.fn(async () => ({ success: false, reset: Date.now() + 30_000 }));
		await expect(createBuildMaterialGraphHandler({ build, limit: keyed })({ prompt: 'rusty iron' }, { userId: 'u-9' })).rejects.toThrow();
		expect(keyed).toHaveBeenCalledWith('user:u-9');
		const denied = vi.fn(async () => ({ success: false, reset: Date.now() + 30_000 }));
		await expect(createBuildMaterialGraphHandler({ build, limit: denied })({ prompt: 'rusty iron' }, {})).rejects.toThrow();
		expect(build).not.toHaveBeenCalled();
	});
});

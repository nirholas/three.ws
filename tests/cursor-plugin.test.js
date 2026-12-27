// integrations/cursor/three-ws is the Open Plugins package listed on
// cursor.directory. It is mirrored to a standalone repository because the
// directory reads a whole repo from its root, so a skill copy that drifts from
// its source, or a server URL that points anywhere but the 3D suite (/mcp/3d,
// sign-in only, no payments), would ship to every Cursor install at the next
// mirror sync.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'integrations/cursor/three-ws');
const read = (p) => readFileSync(p, 'utf8');

describe('Cursor plugin package', () => {
	it('declares a valid Open Plugins manifest', () => {
		const m = JSON.parse(read(join(PLUGIN, '.cursor-plugin/plugin.json')));
		expect(m.name).toBe('three-ws');
		expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
		expect(m.repository).toBe('https://github.com/nirholas/three.ws');
		expect(m.license).toBe('Apache-2.0');
		expect(m.displayName).toBe('three.ws');
		expect(m.logo).toBe('assets/logo.png');
		// PNG signature: Cursor's own listings ship a committed PNG logo.
		expect(readFileSync(join(PLUGIN, m.logo)).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
		expect(read(join(PLUGIN, 'LICENSE'))).toBe(read(join(ROOT, 'LICENSE')));
	});

	it('points only at the 3D suite server, which takes a sign-in and never a payment', () => {
		const m = JSON.parse(read(join(PLUGIN, 'mcp.json')));
		expect(m.mcpServers).toEqual({ 'three-ws': { type: 'http', url: 'https://three.ws/mcp/3d' } });
	});

	it('bundles skills byte-identical to the .agents/skills sources, scripts left out', () => {
		const skills = readdirSync(join(PLUGIN, 'skills'));
		expect(skills.sort()).toEqual([
			'build-a-character-select-scene',
			'create-3d-avatar',
			'design-a-3d-character',
			'find-3d-assets',
			'generate-3d-model',
			'make-a-2d-sprite-pack',
			'render-a-character-sheet',
			'rig-a-model',
		]);
		for (const s of skills) {
			for (const f of readdirSync(join(PLUGIN, 'skills', s))) {
				expect(read(join(PLUGIN, 'skills', s, f)), `${s}/${f}`).toBe(read(join(ROOT, '.agents/skills', s, f)));
			}
			// The plugin ships no code, so a skill's scripts stay in the pack; every other file comes along.
			const files = readdirSync(join(ROOT, '.agents/skills', s)).filter((f) => !/\.(mjs|cjs|js|ts|py|sh)$/.test(f)).sort();
			expect(readdirSync(join(PLUGIN, 'skills', s)).sort()).toEqual(files);
		}
	});

	it('ships eval cases whose skills and tools all exist in the plugin', async () => {
		const { validatePluginEvals } = await import('../scripts/validate-plugin-evals.mjs');
		expect(validatePluginEvals('integrations/cursor/three-ws')).toEqual([]);
	});
});

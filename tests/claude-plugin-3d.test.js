// marketplace/plugins/three-ws-3d is the Claude Code plugin this repository
// serves as the `three-ws` marketplace (.claude-plugin/marketplace.json). From
// 2.0.0 it connects one hosted server, the 3D suite at https://three.ws/mcp/3d,
// which takes a sign-in and never a payment. This fails if the manifest points
// anywhere else, brings back a local or payment-capable server, lets a bundled
// skill drift from its .agents/skills source, or lets the marketplace entry and
// the manifest disagree on the version a user is offered.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'marketplace/plugins/three-ws-3d');
const read = (p) => readFileSync(p, 'utf8');
const manifest = JSON.parse(read(join(PLUGIN, '.claude-plugin/plugin.json')));
const SKILLS = ['3d-print', 'anatomy', 'create-3d-avatar', 'find-3d-assets', 'generate-3d-model', 'rig-a-model'];

describe('three-ws-3d Claude Code plugin', () => {
	it('is version 2.0.0 with a valid manifest', () => {
		expect(manifest.name).toBe('three-ws-3d');
		expect(manifest.version).toBe('2.0.0');
		expect(manifest.license).toBe('Apache-2.0');
		expect(manifest.repository).toBe('https://github.com/nirholas/three.ws');
		expect(read(join(PLUGIN, 'LICENSE')).length).toBeGreaterThan(0);
		expect(read(join(PLUGIN, 'CHANGELOG.md'))).toMatch(/^## 2\.0\.0 /m);
	});

	it('connects only the 3D suite over HTTP, with no local process and no payment setting', () => {
		expect(manifest.mcpServers).toEqual({ 'three-ws': { type: 'http', url: 'https://three.ws/mcp/3d' } });
		const text = JSON.stringify(manifest);
		expect(text).not.toMatch(/mcp-studio|npx|MCP_SVM_PAYMENT_ADDRESS|x402/);
	});

	it('says what the suite does without promising a payment path', () => {
		for (const phrase of ['https://three.ws/mcp/3d', 'Anatomy', 'CAD', 'AR', 'rigged']) expect(manifest.description).toContain(phrase);
		const readme = read(join(PLUGIN, 'README.md'));
		expect(readme).not.toMatch(/\$\d+\.\d{2}\b|MCP_SVM_PAYMENT_ADDRESS/);
		expect(readme).not.toMatch(/\bpartner(ed|ship)?\b|endorse/i);
	});

	it('bundles skills byte-identical to the .agents/skills sources', () => {
		const skills = readdirSync(join(PLUGIN, 'skills')).sort();
		expect(skills).toEqual(SKILLS);
		for (const s of skills) {
			const files = readdirSync(join(PLUGIN, 'skills', s)).sort();
			expect(files).toEqual(readdirSync(join(ROOT, '.agents/skills', s)).sort());
			for (const f of files) expect(read(join(PLUGIN, 'skills', s, f)), `${s}/${f}`).toBe(read(join(ROOT, '.agents/skills', s, f)));
		}
		for (const old of ['forge-3d', 'mesh-forge', 'text-to-avatar', 'auto-rig']) expect(existsSync(join(PLUGIN, 'skills', old))).toBe(false);
	});

	it('is offered by the repository marketplace at the manifest version', () => {
		const market = JSON.parse(read(join(ROOT, '.claude-plugin/marketplace.json')));
		const entry = market.plugins.find((p) => p.name === 'three-ws-3d');
		expect(entry.source).toBe('./marketplace/plugins/three-ws-3d');
		expect(entry.version).toBe(manifest.version);
		expect(entry.description).toContain('https://three.ws/mcp/3d');
		expect(entry.description).not.toMatch(/\bpaid\b|\$\d|x402/i);
	});
});

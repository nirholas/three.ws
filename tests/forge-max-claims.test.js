// /forge-max opens the Forge with the High tier selected. Its subtitle and its
// search description promised "200k-poly geometry, 4K PBR textures". Neither is
// what runs: on production a text prompt goes first to the hosted NVIDIA
// TRELLIS lane (FORGE_HOSTED_FIRST), which takes no face budget, and the
// TRELLIS.2 default maps High to the same 1024 preset as Standard
// (workers/model-trellis2/request_policy.py). What High changes on every lane
// is checked here against the server code: a vision check with one possible
// remake, a fresh run that never reuses a cached result, and the $THREE gate.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';

const FORGE_JS = readFileSync('src/forge.js', 'utf8');
const API = readFileSync('api/forge.js', 'utf8');
const PAGES = JSON.parse(readFileSync('data/pages.json', 'utf8'));

function maxSubtitle() {
	const block = FORGE_JS.match(/const isMax = path === '\/forge-max';[\s\S]*?\n\}\)\(\);/)[0];
	return block.match(/tag\.textContent =\s*'([^']+)'/)[1];
}
function maxCatalogEntry() {
	const all = [];
	const walk = (o) => {
		if (Array.isArray(o)) o.forEach(walk);
		else if (o && typeof o === 'object') {
			if (o.path === '/forge-max') all.push(o);
			Object.values(o).forEach(walk);
		}
	};
	walk(PAGES);
	return all[0];
}

let qualityGateAppliesTo;
beforeAll(async () => {
	process.env.NODE_ENV = 'development';
	delete process.env.FORGE_QUALITY_GATE;
	({ qualityGateAppliesTo } = await import('../api/forge.js'));
});

describe('/forge-max says only what the High tier does on the server', () => {
	const copies = () => [maxSubtitle(), maxCatalogEntry().description];

	it('promises no polygon count or texture size the default lanes do not honour', () => {
		for (const text of copies()) {
			expect(text).not.toMatch(/200k|200,000|poly|4K|4096|HD textures/i);
		}
	});

	it('names the vision check, which runs on every High model by default', () => {
		const good = { flag: 'ok', score: 0.95, metrics: { hasTextures: true } };
		expect(qualityGateAppliesTo('high', good)).toBe(true);
		for (const text of copies()) expect(text).toMatch(/vision/i);
	});

	it('names the fresh run, which High never serves from a cache', () => {
		expect(API).toMatch(/cacheEligible = !isImageMode && tier\.id !== 'high'/);
		expect(API).toMatch(/if \(tier\.id !== 'high'\) \{\s*requestHash = forgeRequestHash/);
		for (const text of copies()) expect(text).toMatch(/fresh/i);
	});

	it('still says it is a $THREE holder perk', () => {
		expect(API).toMatch(
			/if \(tier\.id === 'high' && \(BACKENDS\[backendId\]\?\.byok === false/,
		);
		for (const text of copies()) expect(text).toMatch(/\$THREE holder perk/);
	});
});

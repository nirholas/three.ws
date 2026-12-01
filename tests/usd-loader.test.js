import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { scanLayerText, isUsdName, usdExtension, usdRuntimeSupport } from '../src/usd/usd-loader.js';

const layered = readFileSync(new URL('./fixtures/usd/layered.usda', import.meta.url), 'utf8');

describe('usd loader name helpers', () => {
	it('detects USD names and ignores query strings', () => {
		expect(isUsdName('robot.usdz')).toBe(true);
		expect(isUsdName('https://x.test/a/b/Stage.USDC?sig=1#frag')).toBe(true);
		expect(isUsdName('model.glb')).toBe(false);
		expect(usdExtension('a.b.usda')).toBe('usda');
		expect(usdExtension('noext')).toBe('');
	});

	it('reports the basic reader when the page is not cross-origin isolated', () => {
		const s = usdRuntimeSupport();
		expect(s.mode).toBe('basic');
		expect(s.reason.length).toBeGreaterThan(0);
	});
});

describe('scanLayerText', () => {
	const scan = scanLayerText(layered, 'layered.usda');

	it('reads the layer header and sublayers', () => {
		expect(scan.header.upAxis).toBe('Z');
		expect(scan.header.metersPerUnit).toBe('0.01');
		expect(scan.header.defaultPrim).toBe('World');
		expect(scan.subLayers).toEqual(['./base.usda', './overrides.usda']);
	});

	it('finds references with their prim path and target prim', () => {
		const refs = scan.arcs.filter((a) => a.kind === 'reference');
		expect(refs).toEqual([{ primPath: '/World/Chair', kind: 'reference', asset: './chair.usda', target: '/Chair', layer: 'layered.usda' }]);
	});

	it('finds payloads and inherits', () => {
		expect(scan.arcs.find((a) => a.kind === 'payload')).toMatchObject({ primPath: '/World/Heavy', asset: './heavy.usdc' });
		expect(scan.arcs.find((a) => a.kind === 'inherits')).toMatchObject({ primPath: '/World/Box', target: '/World/Chair' });
	});

	it('lists authored variant sets with their variants', () => {
		expect(scan.variantSets).toEqual([{ primPath: '/World/Chair', name: 'color', variants: ['red', 'blue'] }]);
	});

	it('is not fooled by hash characters inside strings', () => {
		expect(scan.header.doc).toContain('# not a comment');
	});
});

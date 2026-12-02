// The spec sheet overlay's decisions: what numbers it prints, how it names a
// texture size, when the wireframe gives way to the surface, and which claims
// its captions are allowed to make. Each one is a line a viewer reads as fact.
import { describe, it, expect } from 'vitest';
import {
	formatCount,
	resolutionLabel,
	summarizeTextures,
	specLines,
	specPhase,
	specCaption,
	captionAlpha,
	stripTextures,
	SPEC_WIRE_END,
	SPEC_SWEEP_END,
} from '../src/shared/spec-sheet.js';

const pbrTextures = [
	{ slot: 'color', width: 2048, height: 2048, image: {} },
	{ slot: 'orm', width: 2048, height: 2048, image: {} },
	{ slot: 'normal', width: 4096, height: 4096, image: {} },
];

describe('formatCount', () => {
	it('separates thousands like a spec sheet', () => {
		expect(formatCount(4853316)).toBe('4,853,316');
		expect(formatCount(999)).toBe('999');
		expect(formatCount(0)).toBe('0');
	});
	it('never prints a negative or fractional count', () => {
		expect(formatCount(-5)).toBe('0');
		expect(formatCount(1234.6)).toBe('1,235');
		expect(formatCount(undefined)).toBe('0');
	});
});

describe('resolutionLabel', () => {
	it('calls a map 4K only when it really is 4096 on its long side', () => {
		expect(resolutionLabel(4096)).toBe('4K');
		expect(resolutionLabel(4095)).toBe('2K');
		expect(resolutionLabel(2048)).toBe('2K');
		expect(resolutionLabel(1024)).toBe('1K');
		expect(resolutionLabel(512)).toBe('512px');
		expect(resolutionLabel(0)).toBe('');
	});
});

describe('summarizeTextures', () => {
	it('orders maps and takes the largest long side', () => {
		const s = summarizeTextures([...pbrTextures].reverse());
		expect(s.maps).toEqual(['color', 'orm', 'normal']);
		expect(s.maxPx).toBe(4096);
		expect(s.label).toBe('4K');
		expect(s.pbr).toBe(true);
	});
	it('does not call a colour-only model PBR', () => {
		const s = summarizeTextures([{ slot: 'color', width: 1024, height: 512 }]);
		expect(s.pbr).toBe(false);
		expect(s.label).toBe('1K');
	});
	it('ignores slots it does not know', () => {
		expect(summarizeTextures([{ slot: 'sheen', width: 4096, height: 4096 }]).maps).toEqual([]);
	});
});

describe('specLines', () => {
	it('prints the file numbers and the engine', () => {
		const lines = specLines({
			stats: { triangles: 1200345, vertices: 600002, textures: pbrTextures },
			engine: 'TRELLIS (self-host)',
		});
		expect(lines).toEqual([
			'THREE.WS FORGE // TRELLIS (SELF-HOST)',
			'FACES 1,200,345',
			'VERTS 600,002',
			'PBR 4K  COLOR / ORM / NORMAL',
		]);
	});
	it('says plainly when a model ships no textures', () => {
		const lines = specLines({ stats: { triangles: 10, vertices: 8, textures: [] } });
		expect(lines[0]).toBe('THREE.WS FORGE');
		expect(lines[3]).toBe('TEXTURES  NONE');
	});
	it('labels a colour-only model as a texture, not PBR', () => {
		const lines = specLines({ stats: { textures: [{ slot: 'color', width: 2048, height: 2048 }] } });
		expect(lines[3]).toBe('TEXTURE 2K  COLOR');
	});
});

describe('specPhase', () => {
	it('holds the full wireframe through the wire beat', () => {
		expect(specPhase(0)).toEqual({ phase: 'wire', split: 1 });
		expect(specPhase(SPEC_WIRE_END - 0.001).split).toBe(1);
	});
	it('sweeps the wireframe away monotonically', () => {
		let last = 1;
		for (let t = SPEC_WIRE_END; t < SPEC_SWEEP_END; t += 0.01) {
			const p = specPhase(t);
			expect(p.phase).toBe('sweep');
			expect(p.split).toBeLessThanOrEqual(last + 1e-9);
			last = p.split;
		}
	});
	it('shows only the surface once the sweep lands, and clamps', () => {
		expect(specPhase(SPEC_SWEEP_END)).toEqual({ phase: 'surface', split: 0 });
		expect(specPhase(5)).toEqual({ phase: 'surface', split: 0 });
		expect(specPhase(-1)).toEqual({ phase: 'wire', split: 1 });
	});
});

describe('specCaption', () => {
	const stats = { triangles: 4853316, vertices: 2474405, textures: pbrTextures };
	it('names the real counts on the wireframe', () => {
		expect(specCaption('wire', { stats }).sub).toBe('4,853,316 triangles, 2,474,405 vertices');
	});
	it('lists the maps on the surface sweep without mangling names', () => {
		expect(specCaption('sweep', { stats }).sub).toBe('PBR 4K textures: color, ORM, normal');
		const noOrm = { textures: [pbrTextures[0], pbrTextures[2]] };
		expect(specCaption('sweep', { stats: noOrm }).sub).toBe('PBR 4K textures: color, normal');
		expect(specCaption('sweep', { stats: { textures: [] } }).sub).toBe('No texture maps in this file');
	});
	it('only claims "one image in" when the source image is known', () => {
		expect(specCaption('surface', { stats, sourceKind: 'photo', engine: 'Hunyuan3D' })).toEqual({
			title: 'ONE IMAGE IN, ONE MODEL OUT',
			sub: 'Forged on three.ws with Hunyuan3D',
		});
		expect(specCaption('surface', { stats }).title).toBe('FORGED ON THREE.WS');
	});
});

describe('captionAlpha', () => {
	it('is fully visible mid-phase and dips at each boundary', () => {
		expect(captionAlpha(0)).toBe(1);
		expect(captionAlpha(0.1)).toBe(1);
		expect(captionAlpha(SPEC_WIRE_END)).toBe(0);
		expect(captionAlpha(SPEC_SWEEP_END)).toBe(0);
		expect(captionAlpha(0.75)).toBe(1);
		expect(captionAlpha(1)).toBe(1);
	});
});

describe('stripTextures', () => {
	it('keeps fixed slot order, labels each tile and skips unreadable ones', () => {
		const strip = stripTextures([
			{ slot: 'normal', image: {} },
			{ slot: 'color', image: {} },
			{ slot: 'orm', image: null },
		]);
		expect(strip.map((t) => t.label)).toEqual(['COLOR', 'NORMAL']);
	});
});

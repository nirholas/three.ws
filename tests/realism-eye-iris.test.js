import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { detectIris, IRIS_TABLE, resolveIris } from '../src/shared/realism/eye-iris.js';

const sharp = createRequire(import.meta.url)('sharp');
const TEMPLATES = 'workers/avatar-reconstruction/templates';

function glb(name) {
	const buf = readFileSync(`${TEMPLATES}/${name}.glb`);
	const jsonLen = buf.readUInt32LE(12);
	const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
	return { buf, json, bin: 20 + jsonLen + 8 };
}

/** RGBA pixels of the base-colour texture of the eye material `materialName`. */
async function eyePixels({ buf, json, bin }, materialName, size) {
	const material = json.materials.find((m) => m.name === materialName);
	const image = json.images[json.textures[material.pbrMetallicRoughness.baseColorTexture.index].source];
	const view = json.bufferViews[image.bufferView];
	const start = bin + (view.byteOffset || 0);
	let pipeline = sharp(buf.subarray(start, start + view.byteLength));
	if (size) pipeline = pipeline.resize(size, size, { fit: 'fill' });
	const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	return { data, width: info.width, height: info.height };
}

const CASES = [
	['default', 'Wolf3D_Eye'],
	['parametric', 'Parametric_Eyes'],
	['mhr', 'MHR_Eye'],
];

describe('iris detector on the shipped templates', () => {
	for (const [template, material] of CASES) {
		for (const size of [null, 128]) {
			it(`${template} (${size ? `${size}px sample` : 'native'}) matches the committed table`, async () => {
				const { data, width, height } = await eyePixels(glb(template), material, size);
				const found = detectIris(data, width, height);
				const row = IRIS_TABLE[material];
				expect(found).not.toBeNull();
				expect(found.cx).toBeCloseTo(row.cx, 1);
				expect(Math.abs(found.cx - row.cx)).toBeLessThan(0.015);
				expect(Math.abs(found.cy - row.cy)).toBeLessThan(0.015);
				expect(Math.abs(found.radius - row.radius)).toBeLessThan(0.012);
				expect(found.flatSclera).toBe(row.flatSclera);
				expect(found.confidence).toBeGreaterThan(0.4);
			});
		}
	}

	it('the cz template has no eye mesh or eye material, so nothing is shaded on it', () => {
		const { json } = glb('cz');
		const names = [...json.meshes.map((m) => m.name), ...(json.materials || []).map((m) => m.name)];
		expect(names.filter((n) => /eye|iris|cornea|sclera/i.test(n))).toEqual([]);
	});
});

describe('detector edge cases', () => {
	const flat = (w, h, v) => new Uint8ClampedArray(w * h * 4).fill(v);

	it('returns null for a texture with no contrast', () => {
		expect(detectIris(flat(64, 64, 200), 64, 64)).toBeNull();
	});

	it('returns null for unreadable input instead of throwing', () => {
		expect(detectIris(null, 64, 64)).toBeNull();
		expect(detectIris(new Uint8ClampedArray(4), 64, 64)).toBeNull();
		expect(detectIris(flat(8, 8, 0), 8, 8)).toBeNull();
	});

	it('finds a synthetic disc and ignores a bright highlight painted inside it', () => {
		const w = 128;
		const px = flat(w, w, 235);
		const cx = 70;
		const cy = 58;
		for (let y = 0; y < w; y++) {
			for (let x = 0; x < w; x++) {
				const d = Math.hypot(x - cx, y - cy);
				if (d < 20) for (let c = 0; c < 3; c++) px[(y * w + x) * 4 + c] = 40;
				if (Math.hypot(x - (cx - 8), y - (cy - 8)) < 4) for (let c = 0; c < 3; c++) px[(y * w + x) * 4 + c] = 250;
			}
		}
		const found = detectIris(px, w, w);
		expect(found.cx).toBeCloseTo(cx / w, 1);
		expect(found.cy).toBeCloseTo(cy / w, 1);
		expect(found.radius).toBeCloseTo(20 / w, 1);
	});

	it('rejects a dark band that is not a disc', () => {
		const w = 128;
		const px = flat(w, w, 235);
		for (let y = 50; y < 60; y++) for (let x = 10; x < 118; x++) for (let c = 0; c < 3; c++) px[(y * w + x) * 4 + c] = 30;
		expect(detectIris(px, w, w)).toBeNull();
	});
});

describe('resolveIris fallback order', () => {
	it('uses the template table by material name when the texture cannot be read', () => {
		const iris = resolveIris({ name: 'Parametric_Eyes', map: null });
		expect(iris.source).toBe('table');
		expect(iris.radius).toBe(IRIS_TABLE.Parametric_Eyes.radius);
	});

	it('returns null for an unknown eye with no readable texture (iris effects are skipped)', () => {
		expect(resolveIris({ name: 'Custom_Eye_Material', map: null })).toBeNull();
	});
});

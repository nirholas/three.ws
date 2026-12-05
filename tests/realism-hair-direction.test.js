// Strand direction for hair meshes (src/shared/realism/hair-direction.js): the UV
// axis vote, the texture tiebreak, the gravity fallback, the per-vertex tangent
// attribute, and the hair meshes of the shipped avatar templates.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
	voteStrandAxis,
	textureStreakAxis,
	resolveStrandTangents,
	forgetStrandTangents,
	STRAND_ATTRIBUTE,
	TIE_MARGIN,
} from '../src/shared/realism/hair-direction.js';

/**
 * A vertical strip of cards in the XY plane, 0.2 wide and 1 tall, facing +Z.
 * `alongV` puts the root-to-tip UV axis on V, else on U. `downIsPlus` makes the
 * UV coordinate grow towards the tip (down) instead of the root.
 */
function strip({ alongV = true, downIsPlus = true, withUv = true, withNormal = true } = {}) {
	const g = new BufferGeometry();
	const pos = [];
	const uv = [];
	const nor = [];
	const index = [];
	const rows = 5;
	const cols = 3;
	for (let r = 0; r <= rows; r++) {
		for (let c = 0; c <= cols; c++) {
			const x = (c / cols) * 0.2;
			const y = 1 - r / rows; // r = 0 is the root (top), r = rows the tip (bottom)
			pos.push(x, y, 0);
			nor.push(0, 0, 1);
			const along = downIsPlus ? r / rows : 1 - r / rows;
			const across = c / cols;
			uv.push(...(alongV ? [across, along] : [along, across]));
		}
	}
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const a = r * (cols + 1) + c;
			const b = a + 1;
			const d = a + cols + 1;
			index.push(a, d, b, b, d, d + 1);
		}
	}
	g.setAttribute('position', new Float32BufferAttribute(pos, 3));
	if (withNormal) g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
	if (withUv) g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
	g.setIndex(index);
	return g;
}

function image(w, h, fn) {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const v = fn(x, y);
			data.set([v, v, v, 255], (y * w + x) * 4);
		}
	}
	return { data, width: w, height: h };
}

describe('voteStrandAxis', () => {
	it('finds the strand axis on V and on U', () => {
		expect(voteStrandAxis(strip({ alongV: true })).axis).toBe('v');
		expect(voteStrandAxis(strip({ alongV: false })).axis).toBe('u');
	});

	it('signs the axis so the tangent points from root to tip (down)', () => {
		expect(voteStrandAxis(strip({ downIsPlus: true })).tipSign).toBe(1);
		expect(voteStrandAxis(strip({ downIsPlus: false })).tipSign).toBe(-1);
	});

	it('is a decisive vote on a card layout and null without UVs', () => {
		expect(voteStrandAxis(strip()).margin).toBeGreaterThan(0.9);
		expect(voteStrandAxis(strip({ withUv: false }))).toBeNull();
	});
});

describe('textureStreakAxis', () => {
	it('reads strands that run along V (vertical streaks) as the V axis', () => {
		const streaks = image(32, 32, (x) => (x % 4 < 2 ? 40 : 220));
		expect(textureStreakAxis(streaks).axis).toBe('v');
	});

	it('reads horizontal streaks as the U axis', () => {
		const streaks = image(32, 32, (_x, y) => (y % 4 < 2 ? 40 : 220));
		expect(textureStreakAxis(streaks).axis).toBe('u');
	});

	it('returns null for a flat or unreadable image', () => {
		expect(textureStreakAxis(image(16, 16, () => 128))).toBeNull();
		expect(textureStreakAxis(null)).toBeNull();
	});
});

describe('resolveStrandTangents', () => {
	it('writes a unit, downward tangent for every vertex of a card strip', () => {
		const g = strip({ downIsPlus: false });
		const r = resolveStrandTangents(g, { name: 'cards' });
		expect(r).toMatchObject({ source: 'uv-geometry', axis: 'v' });
		const t = g.getAttribute(STRAND_ATTRIBUTE);
		expect(t.count).toBe(g.attributes.position.count);
		const v = new Vector3();
		for (let i = 0; i < t.count; i++) {
			v.fromBufferAttribute(t, i);
			expect(v.length()).toBeCloseTo(1, 4);
			expect(v.y).toBeLessThan(-0.99);
		}
	});

	it('follows the U axis when that is the strand axis', () => {
		const g = strip({ alongV: false, downIsPlus: true });
		expect(resolveStrandTangents(g).axis).toBe('u');
		const v = new Vector3().fromBufferAttribute(g.getAttribute(STRAND_ATTRIBUTE), 0);
		expect(v.y).toBeLessThan(-0.99);
	});

	it('caches per geometry and does not rebuild the attribute', () => {
		const g = strip();
		const first = resolveStrandTangents(g);
		const attr = g.getAttribute(STRAND_ATTRIBUTE);
		expect(resolveStrandTangents(g)).toBe(first);
		expect(g.getAttribute(STRAND_ATTRIBUTE)).toBe(attr);
	});

	it('hangs the strands (gravity) when the mesh has no UVs', () => {
		const g = strip({ withUv: false });
		const r = resolveStrandTangents(g);
		expect(r.source).toBe('gravity');
		expect(new Vector3().fromBufferAttribute(g.getAttribute(STRAND_ATTRIBUTE), 3).y).toBeLessThan(-0.99);
	});

	it('uses the texture to break a UV tie, and gravity when the texture cannot', () => {
		// A square patch in the XY plane turned 45 degrees, so U and V are equally vertical: a tie.
		const make = () => {
			const g = new BufferGeometry();
			g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0.7071, 0.7071, 0, -0.7071, 0.7071, 0, 0, 1.4142, 0], 3));
			g.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
			g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
			g.setIndex([0, 1, 2, 2, 1, 3]);
			return g;
		};
		const tie = make();
		expect(voteStrandAxis(tie).margin).toBeLessThan(TIE_MARGIN);
		const streaks = image(32, 32, (_x, y) => (y % 4 < 2 ? 40 : 220));
		const viaTexture = resolveStrandTangents(tie, { textures: [{}], readPixels: () => streaks });
		expect(viaTexture).toMatchObject({ source: 'uv-texture', axis: 'u' });

		const viaGravity = resolveStrandTangents(make(), { textures: [{}], readPixels: () => null });
		expect(viaGravity.source).toBe('gravity');
	});

	it('returns null when there is nothing to derive a direction from', () => {
		const g = strip({ withUv: false, withNormal: false });
		expect(resolveStrandTangents(g)).toBeNull();
		expect(g.getAttribute(STRAND_ATTRIBUTE)).toBeUndefined();
		forgetStrandTangents(g);
	});
});

describe('shipped hair meshes', () => {
	globalThis.self ||= globalThis;
	globalThis.createImageBitmap ||= async () => ({ width: 1, height: 1, close() {} });

	async function hairMeshes(file) {
		const buf = readFileSync(new URL(`../${file}`, import.meta.url));
		const loader = new GLTFLoader();
		loader.setMeshoptDecoder(MeshoptDecoder);
		const gltf = await new Promise((res, rej) =>
			loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej),
		);
		const out = [];
		gltf.scene.traverse((o) => {
			if (o.isMesh && /hair/i.test(`${o.name} ${o.material?.name}`)) out.push(o);
		});
		return out;
	}

	for (const file of [
		'public/avatars/default.glb',
		'public/avatars/realistic-male.glb',
		'public/avatars/realistic-female.glb',
		'public/avatars/selfie-girl.glb',
		'workers/avatar-reconstruction/templates/default.glb',
	]) {
		it(`gives every ${file} hair mesh unit tangents that point down`, async () => {
			const meshes = await hairMeshes(file);
			expect(meshes.length).toBeGreaterThan(0);
			for (const mesh of meshes) {
				const r = resolveStrandTangents(mesh.geometry, { name: mesh.name });
				expect(r).not.toBeNull();
				const t = mesh.geometry.getAttribute(STRAND_ATTRIBUTE);
				expect(t.count).toBe(mesh.geometry.attributes.position.count);
				const v = new Vector3();
				let downward = 0;
				for (let i = 0; i < t.count; i++) {
					v.fromBufferAttribute(t, i);
					expect(v.length()).toBeCloseTo(1, 3);
					if (v.y < 0) downward++;
				}
				// Hair hangs: most of the tangents point down (the crown fans out sideways).
				expect(downward / t.count).toBeGreaterThan(0.6);
			}
		}, 60000);
	}
});

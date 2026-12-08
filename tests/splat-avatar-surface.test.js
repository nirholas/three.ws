// Surface-sampled splat avatars (src/splat-avatar/surface-splats.js) and the
// script that builds one from the stock three.ws avatar
// (scripts/build-splat-avatar-from-glb.mjs).
//
// The sampler is checked on a hand-built strip whose skin weights vary linearly
// along x, so the weight every splat must carry is known in closed form. The
// script is checked end to end on the real public/avatars/default.glb.

import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { SH_C0, quatFromZTo, sampleSkinnedSurface, writeGaussianPly } from '../src/splat-avatar/surface-splats.js';
import { parsePlyHeader, readPlyCenters } from '../src/splat-avatar/gvrm.js';
import { SPLAT_MIME_PLY, parseSplatAvatarGlb, payloadSplatCount } from '../src/splat-avatar/format.js';
import { buildSplatAvatarFromGlb } from '../scripts/build-splat-avatar-from-glb.mjs';

// A 1 m x 0.2 m strip in the XY plane facing +Z, two quads. Joint 0 weighs
// 1 - x and joint 1 weighs x, so a splat at x must carry (1 - x, x).
function strip() {
	const positions = new Float32Array([0, 0, 0, 0.5, 0, 0, 1, 0, 0, 0, 0.2, 0, 0.5, 0.2, 0, 1, 0.2, 0]);
	const normals = new Float32Array(18);
	for (let i = 0; i < 6; i++) normals[i * 3 + 2] = 1;
	const uvs = new Float32Array([0, 0, 0.5, 0, 1, 0, 0, 1, 0.5, 1, 1, 1]);
	const xs = [0, 0.5, 1, 0, 0.5, 1];
	const joints = new Uint16Array(24);
	const weights = new Float32Array(24);
	xs.forEach((x, i) => {
		joints.set([0, 1, 0, 0], i * 4);
		weights.set([1 - x, x, 0, 0], i * 4);
	});
	return { positions, normals, uvs, index: new Uint32Array([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]), joints, weights };
}

describe('sampleSkinnedSurface', () => {
	it('gives every splat the barycentric blend of its triangle weights', () => {
		const s = sampleSkinnedSurface({ parts: [strip()], count: 4000, seed: 7 });
		expect(s.count).toBe(4000);
		expect(s.area).toBeCloseTo(0.2, 6);
		for (let i = 0; i < s.count; i++) {
			const x = s.centers[i * 3];
			expect(s.centers[i * 3 + 2]).toBe(0);
			expect(s.weights[i * 4] + s.weights[i * 4 + 1] + s.weights[i * 4 + 2] + s.weights[i * 4 + 3]).toBe(255);
			let w1 = 0;
			for (let k = 0; k < 4; k++) if (s.joints[i * 4 + k] === 1) w1 += s.weights[i * 4 + k];
			// Byte quantization moves a weight by at most one step.
			expect(Math.abs(w1 / 255 - x)).toBeLessThanOrEqual(1 / 255 + 1e-6);
		}
	});

	it('spreads splats by area and sizes the discs from the area per splat', () => {
		const s = sampleSkinnedSurface({ parts: [strip()], count: 8000, seed: 3, discScale: 1 });
		let left = 0;
		for (let i = 0; i < s.count; i++) if (s.centers[i * 3] < 0.5) left++;
		expect(left / s.count).toBeGreaterThan(0.47);
		expect(left / s.count).toBeLessThan(0.53);
		expect(s.sigma).toBeCloseTo(Math.sqrt(0.2 / 8000), 9);
	});

	it('is deterministic for a seed and different across seeds', () => {
		const a = sampleSkinnedSurface({ parts: [strip()], count: 500, seed: 11 });
		const b = sampleSkinnedSurface({ parts: [strip()], count: 500, seed: 11 });
		const c = sampleSkinnedSurface({ parts: [strip()], count: 500, seed: 12 });
		expect(Array.from(a.centers)).toEqual(Array.from(b.centers));
		expect(Array.from(a.centers)).not.toEqual(Array.from(c.centers));
	});

	it('colours splats from the texture times the factor and redraws below the alpha cutoff', () => {
		const part = {
			...strip(),
			color: [0.5, 1, 1, 1],
			// Left half transparent, right half opaque red.
			sampleTexel: (u) => (u < 0.5 ? [0, 0, 0, 0] : [1, 0, 0, 1]),
			alphaCutoff: 0.5,
		};
		const s = sampleSkinnedSurface({ parts: [part], count: 1000, seed: 5, opacity: 0.9 });
		for (let i = 0; i < s.count; i++) {
			expect(s.centers[i * 3]).toBeGreaterThanOrEqual(0.5 - 1e-6);
			expect(Array.from(s.colors.subarray(i * 4, i * 4 + 4)).map((v) => Number(v.toFixed(4)))).toEqual([0.5, 0, 0, 0.9]);
		}
	});

	it('refuses an empty surface and a surface the cutoff hides entirely', () => {
		expect(() => sampleSkinnedSurface({ parts: [], count: 10 })).toThrow(/no surface parts/);
		const flat = { ...strip(), positions: new Float32Array(18) };
		expect(() => sampleSkinnedSurface({ parts: [flat], count: 10 })).toThrow(/zero area/);
		const hidden = { ...strip(), sampleTexel: () => [1, 1, 1, 0], alphaCutoff: 0.5 };
		expect(() => sampleSkinnedSurface({ parts: [hidden], count: 10 })).toThrow(/alpha cutoff/);
	});
});

describe('quatFromZTo', () => {
	it('turns +Z onto the normal, including the antipode', () => {
		for (const n of [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0.3, -0.5, 0.81], [0, 0, -1], [-0.6, 0.8, 0]]) {
			const len = Math.hypot(...n);
			const target = new Vector3(n[0] / len, n[1] / len, n[2] / len);
			const [w, x, y, z] = quatFromZTo(target.x, target.y, target.z);
			const got = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(x, y, z, w));
			expect(got.distanceTo(target)).toBeLessThan(1e-6);
		}
	});
});

describe('writeGaussianPly', () => {
	it('writes a 3DGS PLY that the payload readers parse back exactly', () => {
		const s = sampleSkinnedSurface({ parts: [strip()], count: 300, seed: 2, thickness: 0.1 });
		const ply = writeGaussianPly(s);
		expect(payloadSplatCount(ply, SPLAT_MIME_PLY)).toBe(300);
		const header = parsePlyHeader(ply);
		expect(header.count).toBe(300);
		expect([...header.props.keys()]).toEqual(['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']);
		expect(Array.from(readPlyCenters(ply, header))).toEqual(Array.from(s.centers));
		const view = new DataView(ply.buffer, ply.byteOffset + header.dataOffset);
		const f = (row, prop) => view.getFloat32(row * header.stride + header.props.get(prop).offset, true);
		for (const row of [0, 150, 299]) {
			expect(0.5 + SH_C0 * f(row, 'f_dc_0')).toBeCloseTo(s.colors[row * 4], 5);
			expect(1 / (1 + Math.exp(-f(row, 'opacity')))).toBeCloseTo(s.colors[row * 4 + 3], 4);
			expect(Math.exp(f(row, 'scale_0'))).toBeCloseTo(s.sigma, 7);
			expect(Math.exp(f(row, 'scale_2'))).toBeCloseTo(s.sigma * 0.1, 8);
			// Facing +Z already: the identity rotation.
			expect([f(row, 'rot_0'), f(row, 'rot_1'), f(row, 'rot_2'), f(row, 'rot_3')]).toEqual([1, -0, 0, 0]);
		}
	});
});

describe('build-splat-avatar-from-glb on the stock avatar', () => {
	const dir = mkdtempSync(join(tmpdir(), 'splat-surface-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it('writes a valid THREEWS_splat_avatar GLB from public/avatars/default.glb', async () => {
		const out = join(dir, 'default.splat-avatar.glb');
		const r = await buildSplatAvatarFromGlb({ out, count: 6000, seed: 1 });
		expect(r.splats).toBe(6000);
		expect(r.joints).toBe(67);
		expect(r.skipped).toEqual(['Wolf3D_Teeth']);

		const glb = parseSplatAvatarGlb((await readFile(out)).buffer);
		expect(glb.count).toBe(6000);
		expect(glb.splatMimeType).toBe(SPLAT_MIME_PLY);
		expect(glb.ext.binding).toEqual({ style: 'bone4', source: 'triangle-barycentric' });
		expect(glb.ext.source.url).toBe('/avatars/default.glb');
		expect(glb.restMatrices.length).toBe(67 * 16);
		// The proxy is a proxy: one neutral material, no textures, no meshopt.
		expect(glb.json.materials.map((m) => m.name)).toEqual(['splat_avatar_proxy']);
		expect(glb.json.images).toBeUndefined();
		expect(glb.json.extensionsUsed).not.toContain('EXT_meshopt_compression');
		// Canonical bone names, so the clip library binds unchanged.
		const jointNames = glb.json.skins[0].joints.map((j) => glb.json.nodes[j].name);
		for (const name of ['Hips', 'Spine', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm', 'LeftUpLeg', 'RightFoot']) expect(jointNames).toContain(name);

		// Every splat sits on the avatar: inside a human-sized box, feet near the floor.
		const centers = readPlyCenters(glb.splatBytes);
		let minY = Infinity, maxY = -Infinity, maxR = 0;
		for (let i = 0; i < glb.count; i++) {
			minY = Math.min(minY, centers[i * 3 + 1]);
			maxY = Math.max(maxY, centers[i * 3 + 1]);
			maxR = Math.max(maxR, Math.hypot(centers[i * 3], centers[i * 3 + 2]));
		}
		expect(minY).toBeGreaterThan(-0.05);
		expect(minY).toBeLessThan(0.05);
		expect(maxY).toBeGreaterThan(1.5);
		expect(maxY).toBeLessThan(2);
		expect(maxR).toBeLessThan(1);

		// Splats on the forearms are weighted to the forearm bones, so they bend with the elbow.
		const foreArms = new Set(['LeftForeArm', 'RightForeArm'].map((n) => jointNames.indexOf(n)));
		let onForeArm = 0;
		for (let i = 0; i < glb.count; i++) if (foreArms.has(glb.joints[i * 4]) && glb.weights[i * 4] > 127) onForeArm++;
		expect(onForeArm).toBeGreaterThan(50);
	}, 60_000);
});

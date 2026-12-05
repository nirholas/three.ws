// The clean-room .gvrm loader (src/splat-avatar/gvrm.js) on a real public
// sample: gaussian-vrm's sample7.gvrm (MIT), fetched into the gitignored
// .cache/splat-avatars/ by scripts/fetch-splat-avatar-samples.mjs, which
// records its source URL, hash and licence. Nothing from the sample is ever
// committed. When the cache is cold and the download fails (offline runner),
// the suite is skipped with the reason printed, never faked.

import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { CACHE_DIR, fetchSamples } from '../scripts/fetch-splat-avatar-samples.mjs';
import { convertGvrmToSplatAvatar, isGvrm, readGvrm } from '../src/splat-avatar/gvrm.js';
import { parseSplatAvatarGlb, isSplatAvatarGlb } from '../src/splat-avatar/format.js';
import { CANONICAL_BONES } from '../src/glb-canonicalize.js';
import { densifySplatAvatar } from '../scripts/build-splat-avatar-perf-fixture.mjs';

async function loadSample(name) {
	const path = join(CACHE_DIR, `${name}.gvrm`);
	if (!existsSync(path)) {
		try {
			await fetchSamples([name]);
		} catch (err) {
			console.warn(`[splat-avatar-sample] ${name}.gvrm unavailable, skipping: ${err.message}`);
			return null;
		}
	}
	return readFile(path);
}

const sample = await loadSample('sample7');
const converted = sample ? convertGvrmToSplatAvatar(sample, { source: { name: 'sample7.gvrm', licence: 'MIT' } }) : null;
const parsed = converted ? parseSplatAvatarGlb(converted.glb) : null;

// The bones the canonical clips animate: idle (which the talk state also
// plays, src/animation-state-machine.js), walk and wave.
const CLIPS = ['idle', 'walk', 'wave'];
const clipBones = (name) => {
	const clip = JSON.parse(readFileSync(new URL(`../public/animations/clips/${name}.json`, import.meta.url), 'utf8'));
	return [...new Set(clip.tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))))];
};

describe.skipIf(!sample)('.gvrm loader on sample7', () => {
	it('recognises the archive and its three entries', () => {
		expect(isGvrm(sample)).toBe(true);
		const { vrm, ply, data } = readGvrm(sample);
		expect(vrm.length).toBeGreaterThan(0);
		expect(new TextDecoder().decode(ply.subarray(0, 3))).toBe('ply');
		expect(data.splatVertexIndices.length).toBeGreaterThan(50_000);
	});

	it('converts to a valid version 1 splat-avatar GLB', () => {
		const { report } = converted;
		expect(isSplatAvatarGlb(converted.glb)).toBe(true);
		expect(parsed.ext.version).toBe(1);
		expect(parsed.ext.binding.source).toBe('gvrm-vertex');
		expect(parsed.count).toBe(report.kept);
		expect(report.kept + report.floaters).toBe(report.splats);
		// Floater removal trims stray splats, not the body.
		expect(report.floaters / report.splats).toBeLessThan(0.02);
		// Splat centres re-derived from the skinned template land on the
		// capture: median residual under 3% of body height (sample7 measures
		// 3.8 cm on a 1.69 m body; the loader itself refuses anything over 8%).
		expect(report.medianResidual / report.height).toBeLessThan(0.03);
		expect(report.height).toBeGreaterThan(1.2);
		expect(report.height).toBeLessThan(2.1);
	});

	it('binds every splat to valid joints with weights summing to 255', () => {
		const numJoints = parsed.json.skins[parsed.skin].joints.length;
		for (let i = 0; i < parsed.count; i++) {
			const o = i * 4;
			expect(parsed.weights[o] + parsed.weights[o + 1] + parsed.weights[o + 2] + parsed.weights[o + 3]).toBe(255);
			for (let k = 0; k < 4; k++) if (parsed.joints[o + k] >= numJoints) throw new Error(`splat ${i} joint ${parsed.joints[o + k]}`);
		}
		expect(parsed.restMatrices).toHaveLength(numJoints * 16);
		expect(parsed.restMatrices.every(Number.isFinite)).toBe(true);
		expect(parsed.splatMatrix.every(Number.isFinite)).toBe(true);
	});

	it('ships plain glTF: no VRM extension left for a VRM runtime to take the bones over', () => {
		const used = parsed.json.extensionsUsed || [];
		expect(used.filter((e) => /^VRM/.test(e))).toEqual([]);
		expect(Object.keys(parsed.json.extensions)).toEqual(['THREEWS_splat_avatar']);
		expect(parsed.json.nodes.some((n) => n.extensions && Object.keys(n.extensions).some((k) => /^VRM/.test(k)))).toBe(false);
		expect(parsed.json.materials.map((m) => m.name)).toEqual(['splat_avatar_proxy']);
		expect(parsed.json.images).toBeUndefined();
	});

	it('retargets the rig onto canonical bone names', () => {
		const names = parsed.json.skins[parsed.skin].joints.map((i) => parsed.json.nodes[i].name);
		for (const bone of ['Hips', 'Spine', 'Neck', 'Head', 'LeftArm', 'RightForeArm', 'LeftUpLeg', 'RightFoot']) {
			expect(names).toContain(bone);
		}
		const canonical = new Set(CANONICAL_BONES);
		expect(names.filter((n) => canonical.has(n)).length).toBeGreaterThanOrEqual(22);
	});

	it.each(CLIPS)('has a node for every bone the %s clip animates', (clip) => {
		const nodeNames = new Set(parsed.json.nodes.map((n) => n.name));
		const missing = clipBones(clip).filter((b) => !nodeNames.has(b));
		expect(missing).toEqual([]);
	});

	it('densifies to an exact count, deterministically, keeping each parent binding', () => {
		const target = parsed.count + 1000;
		const a = densifySplatAvatar(converted.glb, target);
		const b = densifySplatAvatar(converted.glb, target);
		const hash = (buf) => createHash('sha256').update(new Uint8Array(buf)).digest('hex');
		expect(hash(a)).toBe(hash(b));
		const dense = parseSplatAvatarGlb(a);
		expect(dense.count).toBe(target);
		// The first splat is either a single copy or one of two siblings: its
		// binding is always its parent's.
		expect([...dense.joints.subarray(0, 4)]).toEqual([...parsed.joints.subarray(0, 4)]);
		expect(() => densifySplatAvatar(converted.glb, parsed.count - 1)).toThrow(/below the source count/);
	});
});

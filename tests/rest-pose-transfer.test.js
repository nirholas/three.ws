import { describe, it, expect } from 'vitest';
import {
	AnimationClip,
	Bone,
	Euler,
	Object3D,
	Quaternion,
	QuaternionKeyframeTrack,
	VectorKeyframeTrack,
} from 'three';
import { transferClip } from '../scripts/rest-pose-transfer.mjs';
import { clipHipBaselineY } from '../src/animation-retarget.js';

// A miniature Unreal-mannequin source (Z-up `root` above the pelvis, a
// three-joint spine) and a miniature canonical target (Y-up, Spine/Spine1/
// Spine2), the two shapes the CC0 library bake has to bridge.
function bone(name, parent, position = [0, 0, 0], euler = [0, 0, 0]) {
	const b = new Bone();
	b.name = name;
	b.position.fromArray(position);
	b.quaternion.setFromEuler(new Euler(...euler));
	parent.add(b);
	return b;
}

function sourceRig() {
	const scene = new Object3D();
	const root = bone('root', scene, [0, 0, 0], [-Math.PI / 2, 0, 0]);
	// Height 1 along root's Z (world Y); +90°X cancels root's turn.
	const pelvis = bone('pelvis', root, [0, 0, 1], [Math.PI / 2, 0, 0]);
	const s1 = bone('spine_01', pelvis, [0, 0.1, 0]);
	const s2 = bone('spine_02', s1, [0, 0.1, 0]);
	bone('spine_03', s2, [0, 0.1, 0]);
	return scene;
}

function targetRig() {
	const scene = new Object3D();
	const armature = new Object3D();
	armature.name = 'Armature';
	scene.add(armature);
	const hips = bone('Hips', armature, [0, 2, 0]);
	const s = bone('Spine', hips, [0, 0.2, 0]);
	const s1 = bone('Spine1', s, [0, 0.2, 0]);
	bone('Spine2', s1, [0, 0.2, 0]);
	return scene;
}

const bend = new Quaternion().setFromEuler(new Euler(0, 0, Math.PI / 4));

function sourceClip() {
	return new AnimationClip('Test', 2, [
		// Up 0.5 in root's Z-up frame at t=1.
		new VectorKeyframeTrack('pelvis.position', [0, 1, 2], [0, 0, 1, 0, 0, 1.5, 0, 0, 1]),
		// Held, never at rest: the case a per-frame rest reset used to lose.
		new QuaternionKeyframeTrack('spine_02.quaternion', [0, 1, 2], [...bend.toArray(), ...bend.toArray(), ...bend.toArray()]),
	]);
}

const valuesAt = (clip, name) => clip.tracks.find((t) => t.name === name);

describe('transferClip (Unreal-mannequin source onto the canonical rig)', () => {
	const { clip } = transferClip(sourceRig(), sourceClip(), targetRig());

	it('writes the hips height on Y, scaled to the target rig, not left in Z', () => {
		const pos = valuesAt(clip, 'Hips.position');
		const ys = [];
		for (let i = 0; i < pos.values.length; i += 3) {
			expect(Math.abs(pos.values[i + 2])).toBeLessThan(1e-6);
			ys.push(pos.values[i + 1]);
		}
		expect(ys[0]).toBeCloseTo(2, 5);
		expect(Math.max(...ys)).toBeCloseTo(3, 5); // 0.5 up × (2 / 1) height ratio
		expect(clipHipBaselineY(clip)).toBeCloseTo(2, 5);
	});

	it('keeps the three spine joints apart and holds a still bone at its clip pose', () => {
		const names = clip.tracks.map((t) => t.name);
		expect(new Set(names).size).toBe(names.length);
		const s1 = valuesAt(clip, 'Spine1.quaternion');
		for (let i = 0; i < s1.values.length; i += 4) {
			expect(Math.abs(new Quaternion().fromArray(s1.values, i).dot(bend))).toBeCloseTo(1, 6);
		}
		const s2 = valuesAt(clip, 'Spine2.quaternion');
		expect(Math.abs(new Quaternion().fromArray(s2.values, 0).w)).toBeCloseTo(1, 6);
	});
});

describe('clipHipBaselineY', () => {
	const clipWithHips = (xyz) => new AnimationClip('c', 1, [new VectorKeyframeTrack('Hips.position', [0], xyz)]);

	it('reads the first keyframe height of an upright clip', () => {
		expect(clipHipBaselineY(clipWithHips([0.3, 0.95, -0.2]))).toBeCloseTo(0.95, 6);
	});

	it('reports no height for a Z-up hip track instead of a near-zero Y that scales root motion ~20x', () => {
		expect(clipHipBaselineY(clipWithHips([0, 0.0513, 0.882]))).toBe(0);
	});
});

/**
 * Bake a clip from a source rig that does not rest like the canonical one onto
 * the canonical (cz) rig, by replaying every bone's WORLD-space change from its
 * own rest pose.
 *
 * build-animations.mjs's default path renames a source clip's bone tracks and
 * copies their local values. That is only right when the source skeleton has
 * the canonical hierarchy, bone axes and up axis. The CC0 packs
 * (Quaternius UAL2, Mesh2Motion) are Unreal-mannequin rigs and break all three:
 *
 *   - `pelvis` hangs under an animated `root` bone turned −90°X (Unreal is
 *     Z-up), and `root` has no canonical name, so it was dropped. The pelvis
 *     track was left in root's Z-up frame: the hips height landed in Z and Y
 *     read ~0.05, so the runtime's hip-height scaling (rig height ÷ clip hip Y)
 *     multiplied root motion ~20× and flung the avatar ~17 m off the stage.
 *   - `spine_01/02/03` all canonicalize to `Spine`, so three rotation tracks
 *     averaged onto one bone and Spine1/Spine2 never moved.
 *   - Unreal bones point down their local X axis, the canonical ones down Y, so
 *     a local rotation copied across turns the limb about the wrong axis.
 *
 * This transfer evaluates the source skeleton (including `root`) at every
 * keyframe and, for each canonical bone, sets the world rotation
 *
 *     W_target(t) = W_source(t) · W_source_rest⁻¹ · W_target_rest
 *
 * then converts it back to a local rotation under the target parent's world
 * rotation at the same instant. The hips translation is the source pelvis's
 * world offset from its rest mark, scaled by the ratio of rest hip heights and
 * re-expressed in the target hips parent frame. Both packs rest in a T-pose that
 * matches the canonical limbs within ~2°, so no re-aiming is needed.
 */
import { AnimationClip, AnimationMixer, Matrix4, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { canonicalizeBoneName } from '../src/glb-canonicalize.js';

// The generic canonicalizer folds the whole Unreal spine chain onto `Spine` on
// purpose (its stripped `spine02` collides with Mixamo's `Spine_02` de-dup
// suffix). Here the source is known to be an Unreal mannequin, so map the chain
// one-to-one.
const UNREAL_SPINE = { spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2' };

function canonicalFor(name, targetBones) {
	const c = UNREAL_SPINE[name] || canonicalizeBoneName(name);
	return c && targetBones.has(c) ? c : null;
}

function captureRest(root) {
	const rest = [];
	root.traverse((o) => rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
	return rest;
}

function restoreRest(rest) {
	for (const [o, p, q, s] of rest) {
		o.position.copy(p);
		o.quaternion.copy(q);
		o.scale.copy(s);
	}
}

const worldQuat = (o) => o.getWorldQuaternion(new Quaternion());
const worldPos = (o) => o.getWorldPosition(new Vector3());

/**
 * @param {import('three').Object3D} sourceRoot   source GLB scene (bind pose)
 * @param {import('three').AnimationClip} sourceClip
 * @param {import('three').Object3D} targetRoot   canonical reference scene (cz.glb)
 * @returns {{ clip: AnimationClip, matched: number, total: number, dropped: string[] }}
 */
export function transferClip(sourceRoot, sourceClip, targetRoot) {
	const targetBones = new Map();
	targetRoot.traverse((o) => {
		if (o.isBone) targetBones.set(o.name, o);
	});

	const sourceRest = captureRest(sourceRoot);
	restoreRest(sourceRest);
	sourceRoot.updateMatrixWorld(true);
	targetRoot.updateMatrixWorld(true);

	// Source bone → canonical bone, one source per canonical bone.
	const pairs = new Map(); // canonical → { src, srcRestWorld }
	const dropped = [];
	let total = 0;
	sourceRoot.traverse((o) => {
		if (!o.isBone) return;
		total++;
		const c = canonicalFor(o.name, targetBones);
		if (!c || pairs.has(c)) {
			dropped.push(o.name);
			return;
		}
		pairs.set(c, { src: o, srcRestWorld: worldQuat(o) });
	});
	const hipsPair = pairs.get('Hips');
	if (!hipsPair) throw new Error('source rig has no hips/pelvis bone');

	// Target bones in parent-before-child order, with their rest world/local data.
	const order = [];
	targetRoot.traverse((o) => {
		if (o.isBone) order.push(o);
	});
	const tgtRestWorld = new Map(order.map((b) => [b.name, worldQuat(b)]));
	const tgtRestLocal = new Map(order.map((b) => [b.name, b.quaternion.clone()]));
	const tgtHips = targetBones.get('Hips');
	const tgtHipsRestWorldPos = worldPos(tgtHips);
	const tgtHipsParentInv = new Matrix4().copy(tgtHips.parent.matrixWorld).invert();
	const tgtHipsParentWorldQuat = tgtHips.parent ? worldQuat(tgtHips.parent) : new Quaternion();
	const srcHipsRestWorldPos = worldPos(hipsPair.src);
	const heightScale = tgtHipsRestWorldPos.y / srcHipsRestWorldPos.y;

	// Sample on the densest track's own keyframe times.
	const times = sourceClip.tracks.reduce((a, t) => (t.times.length > a.length ? t.times : a), []);
	if (!times.length) throw new Error('source clip has no keyframes');

	const mixer = new AnimationMixer(sourceRoot);
	const action = mixer.clipAction(sourceClip);
	action.play();

	const rotValues = new Map(order.filter((b) => pairs.has(b.name)).map((b) => [b.name, []]));
	const posValues = [];
	const frameWorld = new Map();
	const d = new Quaternion();
	const local = new Quaternion();
	const last = new Map();

	// No rest reset between samples: the mixer only rewrites a property whose
	// value changed since its last write, so a bone held still (folded arms)
	// would keep the reset rest pose instead of the clip's. The skeleton was
	// put at rest once above, which covers every bone this clip never animates.
	for (const t of times) {
		mixer.setTime(t);
		sourceRoot.updateMatrixWorld(true);
		frameWorld.clear();
		for (const bone of order) {
			const parentWorld =
				bone.parent && frameWorld.has(bone.parent.name)
					? frameWorld.get(bone.parent.name)
					: bone.parent?.isBone
						? tgtRestWorld.get(bone.parent.name)
						: tgtHipsParentWorldQuat;
			const pair = pairs.get(bone.name);
			let world;
			if (pair) {
				d.copy(worldQuat(pair.src)).multiply(pair.srcRestWorld.clone().invert());
				world = d.clone().multiply(tgtRestWorld.get(bone.name));
				local.copy(parentWorld).invert().multiply(world).normalize();
				const prev = last.get(bone.name);
				if (prev && prev.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
				last.set(bone.name, local.clone());
				rotValues.get(bone.name).push(local.x, local.y, local.z, local.w);
			} else {
				world = parentWorld.clone().multiply(tgtRestLocal.get(bone.name));
			}
			frameWorld.set(bone.name, world);
		}
		const offset = worldPos(hipsPair.src).sub(srcHipsRestWorldPos).multiplyScalar(heightScale);
		const p = tgtHipsRestWorldPos.clone().add(offset).applyMatrix4(tgtHipsParentInv);
		posValues.push(p.x, p.y, p.z);
	}
	action.stop();
	mixer.uncacheRoot(sourceRoot);
	restoreRest(sourceRest);
	sourceRoot.updateMatrixWorld(true);

	const tracks = [new VectorKeyframeTrack('Hips.position', Array.from(times), posValues)];
	for (const [name, values] of rotValues) {
		tracks.push(new QuaternionKeyframeTrack(`${name}.quaternion`, Array.from(times), values));
	}
	// Drop keys equal to both neighbours (held fingers, a still spine): the
	// motion is unchanged and the file roughly halves.
	const clip = new AnimationClip(sourceClip.name, sourceClip.duration, tracks).optimize();
	return { clip, matched: rotValues.size, total, dropped };
}

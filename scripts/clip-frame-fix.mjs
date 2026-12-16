#!/usr/bin/env node
/**
 * Express a baked clip in the canonical rig's bone frames, facing its way.
 *
 * The build renames a source clip's bones and copies its rotations. That is
 * only right when the source rig rests like the canonical one. Two three.js
 * sample rigs do not:
 *
 *   Xbot.glb     every bone rests with no rotation at all, aligned with the
 *                world. The canonical bones each rest turned (the thigh half
 *                way round), so copied rotations sent the legs up past the head.
 *                Config flag: worldAlignedRig
 *   Soldier.glb  faces -Z. uprightFix stands it up, but it still walked
 *                backwards. Config flag: faceForwardFix
 *
 * Both corrections are exact changes of frame, not adjustments by eye: the
 * motion itself is untouched. Both check the clip first and leave one that is
 * already right alone, so running them twice changes nothing.
 *
 * Usage, for the committed clips whose sources are not in the repo:
 *   node scripts/clip-frame-fix.mjs            repair every flagged clip
 *   node scripts/clip-frame-fix.mjs --check    exit 1 if any still needs it
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Quaternion, Vector3 } from 'three';
import { CANONICAL_PARENT, CANONICAL_REST_WORLD } from '../src/animation-canonical-rest.js';
import { compactClipJson } from './compact-clips.mjs';

const quat = (a) => (a ? new Quaternion(a[0], a[1], a[2], a[3]) : new Quaternion());
const trackOf = (json, name) => json.tracks.find((t) => t.name === name);

/**
 * True when both thighs start well over a right angle away from where the
 * canonical thigh rests, which no standing pose does.
 */
export function isWorldAligned(json) {
	return ['LeftUpLeg', 'RightUpLeg'].every((bone) => {
		const t = trackOf(json, `${bone}.quaternion`);
		if (!t) return false;
		return quat(t.values).normalize().angleTo(quat(CANONICAL_REST_WORLD[bone])) > (5 * Math.PI) / 6;
	});
}

/**
 * On a world-aligned rig a bone's local rotation q turns it about world axes.
 * The same turn on a bone that rests at R under a parent resting at P is
 * P^-1 * q * R. Child bone offsets move into the parent's frame the same way.
 */
export function rebaseWorldAligned(json) {
	if (!isWorldAligned(json)) return false;
	const q = new Quaternion();
	const v = new Vector3();
	for (const t of json.tracks) {
		const dot = t.name.lastIndexOf('.');
		const bone = t.name.slice(0, dot);
		const property = t.name.slice(dot + 1);
		if (!CANONICAL_REST_WORLD[bone]) continue;
		const own = quat(CANONICAL_REST_WORLD[bone]);
		const toParent = quat(CANONICAL_REST_WORLD[CANONICAL_PARENT[bone]]).invert();
		if (property === 'quaternion') {
			for (let i = 0; i < t.values.length; i += 4) {
				q.fromArray(t.values, i).premultiply(toParent).multiply(own).normalize().toArray(t.values, i);
			}
		} else if (property === 'position') {
			for (let i = 0; i < t.values.length; i += 3) {
				v.fromArray(t.values, i).applyQuaternion(toParent).toArray(t.values, i);
			}
		}
	}
	return true;
}

/** Turn a clip that faces backwards (on average) half way round, root motion included. */
export function faceForward(json) {
	const rot = trackOf(json, 'Hips.quaternion');
	if (!rot) return false;
	const q = new Quaternion();
	const v = new Vector3();
	let forward = 0;
	for (let i = 0; i < rot.values.length; i += 4) {
		forward += v.set(0, 0, 1).applyQuaternion(q.fromArray(rot.values, i)).z;
	}
	if (forward >= 0) return false;
	const half = new Quaternion(0, 1, 0, 0);
	for (let i = 0; i < rot.values.length; i += 4) {
		q.fromArray(rot.values, i).premultiply(half).normalize().toArray(rot.values, i);
	}
	const pos = trackOf(json, 'Hips.position');
	if (pos) {
		for (let i = 0; i < pos.values.length; i += 3) {
			v.fromArray(pos.values, i).applyQuaternion(half).toArray(pos.values, i);
		}
	}
	return true;
}

/** Apply whichever corrections a config entry asks for. Returns the ones that changed something. */
export function fixClipFrame(json, def) {
	const done = [];
	if (def.worldAlignedRig && rebaseWorldAligned(json)) done.push('rebased');
	if (def.faceForwardFix && faceForward(json)) done.push('turned to face forward');
	return done;
}

function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const config = JSON.parse(readFileSync(resolve(root, 'scripts/animations.config.json'), 'utf8'));
	const check = process.argv.includes('--check');
	let wrong = 0;
	for (const def of config) {
		if (!def.worldAlignedRig && !def.faceForwardFix) continue;
		const file = resolve(root, 'public/animations/clips', `${def.name}.json`);
		const json = JSON.parse(readFileSync(file, 'utf8'));
		const done = fixClipFrame(json, def);
		if (!done.length) continue;
		wrong++;
		if (!check) writeFileSync(file, JSON.stringify(compactClipJson(json)));
		console.log(`[clip-frame] ${def.name}: ${check ? `needs to be ${done.join(', ')}` : done.join(', ')}`);
	}
	console.log(wrong ? `[clip-frame] ${wrong} clip(s) ${check ? 'need fixing' : 'fixed'}` : '[clip-frame] every flagged clip is in the canonical frame');
	if (check && wrong) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

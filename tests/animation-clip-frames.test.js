/**
 * Every baked clip must be expressed in the canonical rig's bone frames, facing
 * the way the canonical rig faces. Two families of clips were not:
 *
 *   xbot-*     authored on three.js's Xbot.glb, whose bones all rest aligned
 *              with the world. The canonical thigh rests turned half way round,
 *              so the copied rotations sent the legs up past the head.
 *   soldier-*  authored on Soldier.glb, which faces -Z. uprightFix stood it up
 *              but left it walking backwards.
 *
 * Both are measured here the way a viewer would see them: the committed clip,
 * through the production retargeter, on a real avatar, in joint positions.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { AnimationMixer, Vector3 } from 'three';
import { parseClipJSON, retargetClipToObject } from '../src/animation-retarget.js';
import { loadBoneGraph } from './_helpers/glb-bone-graph.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readClip = (name) =>
	JSON.parse(readFileSync(resolve(root, 'public/animations/clips', `${name}.json`), 'utf8'));
const config = JSON.parse(readFileSync(resolve(root, 'scripts/animations.config.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(resolve(root, 'public/animations/manifest.json'), 'utf8'));

const XBOT = config.map((c) => c.name).filter((n) => n.startsWith('xbot-'));
const SOLDIER = config.map((c) => c.name).filter((n) => n.startsWith('soldier-'));

/** Clips that really do put the feet above the hips for a good part of the time. */
const LYING = new Set(['av-chilling']);

const BONES = ['Hips', 'Head', 'LeftUpLeg', 'RightUpLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase'];

/** Joint positions over a clip, played on the reference avatar. */
function play(json, samples = 8) {
	const { root: rig } = loadBoneGraph(resolve(root, 'public/avatars/cz.glb'));
	const { clip } = retargetClipToObject(parseClipJSON(json, json.name), rig);
	if (!clip) return null;
	const mixer = new AnimationMixer(rig);
	mixer.clipAction(clip).play();
	return Array.from({ length: samples }, (_, i) => {
		mixer.setTime((clip.duration * i) / samples);
		rig.updateMatrixWorld(true);
		return Object.fromEntries(
			BONES.map((b) => [b, rig.getObjectByName(b).getWorldPosition(new Vector3())]),
		);
	});
}

const feetUp = (p) => Math.min(p.LeftFoot.y, p.RightFoot.y) > p.Hips.y;

describe('clips authored on a world-aligned rig', () => {
	it('covers the Xbot clips', () => expect(XBOT.length).toBeGreaterThanOrEqual(7));
	it.each(XBOT)('%s stands on its feet', (name) => {
		for (const p of play(readClip(name))) {
			expect(p.LeftFoot.y).toBeLessThan(p.Hips.y - 0.3);
			expect(p.RightFoot.y).toBeLessThan(p.Hips.y - 0.3);
			expect(p.Head.y).toBeGreaterThan(p.Hips.y + 0.3);
		}
	});
});

describe('clips authored facing backwards', () => {
	it('covers the Soldier clips', () => expect(SOLDIER.length).toBeGreaterThanOrEqual(3));
	it.each([...SOLDIER, ...XBOT])('%s faces forward', (name) => {
		for (const p of play(readClip(name))) {
			// The canonical rig faces +Z, which puts its left hip at +X.
			expect(p.LeftUpLeg.x).toBeGreaterThan(p.RightUpLeg.x);
		}
	});
});

describe('the whole library', () => {
	it('has no other clip that stands on its head', () => {
		const wrong = manifest
			.map((c) => c.name)
			.filter((n) => !LYING.has(n))
			.filter((n) => {
				const frames = play(readClip(n));
				return frames && frames.filter(feetUp).length > frames.length / 2;
			});
		expect(wrong).toEqual([]);
	}, 60_000);
});

// Every rig the /club roster lists must be one the clip library can drive.
//
// Two of the three pole dancers pointed at gallery uploads whose skeletons the
// retargeter cannot map: "idle" on one was rejected as a fallen pose (90 deg
// off vertical) and the other collapsed to 2 cm tall. The stage then swapped
// both for the default rig, so the cards named Dylan and Boss Vernington over
// two copies of the same avatar, after the visitor had downloaded 22 MB of
// rigs that were thrown away. Both pickers also offered "Mannequin", a static
// mesh with no skeleton at all, which could never dance.
//
// This loads each listed GLB the way the stage does and plays idle on it.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

import { AnimationManager } from '../src/animation-manager.js';
import { DANCER_META, ENTRANCE_AGENTS, STAGE_BUNDLED_AVATARS, DEFAULT_AVATAR_URL } from '../src/club-roster.js';

// GLTFLoader's texture path reaches for `self` when the file embeds images.
globalThis.self ??= globalThis;

// Matches MIN_IDLE_STANDING_M in src/club.js: anything shorter has collapsed.
const MIN_IDLE_STANDING_M = 1.2;

const IDLE_JSON = JSON.parse(readFileSync(resolve('public/animations/clips/idle.json'), 'utf8'));

function publicPath(url) {
	return resolve('public', url.replace(/^\//, ''));
}

function loadScene(url) {
	const bytes = readFileSync(publicPath(url));
	return new Promise((res, rej) => {
		new GLTFLoader()
			.setMeshoptDecoder(MeshoptDecoder)
			.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', (g) => res(g.scene), rej);
	});
}

async function idleStandingHeight(url) {
	const scene = await loadScene(url);
	const anim = new AnimationManager();
	anim.attach(scene, { avatarUrl: url });
	if (!anim.supportsCanonicalClips()) return { drivable: false, height: 0 };
	anim.setAnimationDefs([{ name: 'idle', url: '/animations/clips/idle.json', loop: true }]);
	anim.injectClip('idle', IDLE_JSON, { loop: true });
	const ok = await anim.play('idle');
	if (!ok) return { drivable: false, height: 0 };
	anim.mixer.update(0.5);
	scene.updateMatrixWorld(true);
	const box = new Box3().setFromObject(scene, true);
	return { drivable: true, height: box.max.y - box.min.y };
}

beforeAll(async () => {
	await MeshoptDecoder.ready;
});

const rigs = [
	...DANCER_META.map((d) => ({ where: `dancer ${d.name}`, url: d.avatar })),
	...ENTRANCE_AGENTS.map((a) => ({ where: `alley agent ${a.name}`, url: a.url })),
	...STAGE_BUNDLED_AVATARS.map((a) => ({ where: `pole picker ${a.name}`, url: a.url })),
	{ where: 'default rig', url: DEFAULT_AVATAR_URL },
];

describe('/club roster rigs', () => {
	it('gives every pole dancer a bundled rig, never a gallery upload', () => {
		for (const d of DANCER_META) {
			expect(d.avatar, `${d.name} has no bundled avatar`).toMatch(/^\/avatars\/[\w-]+\.glb$/);
			expect(existsSync(publicPath(d.avatar)), `${d.avatar} is missing`).toBe(true);
		}
	});

	for (const { where, url } of rigs) {
		it(`${where} (${url}) stands in idle`, async () => {
			expect(url, `${where} has no bundled URL`).toBeTruthy();
			const { drivable, height } = await idleStandingHeight(url);
			expect(drivable, `${where}: the clip library cannot drive ${url}`).toBe(true);
			expect(height, `${where}: idle collapsed to ${height.toFixed(2)} m`).toBeGreaterThanOrEqual(MIN_IDLE_STANDING_M);
		}, 60_000);
	}
});

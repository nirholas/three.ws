#!/usr/bin/env node
/**
 * Record the poses the animation library puts the MHR template in: the build
 * input scripts/build-mhr-template-data.py fits the template's pose-corrective
 * basis to (scripts/data/mhr-clip-poses.json).
 *
 * The template is loaded with three's GLTFLoader and attached to the viewer's
 * own AnimationManager (src/animation-manager.js), so every clip goes through
 * the same retarget the live page runs. Each clip is then sampled at evenly
 * spaced times over its duration and the local quaternion of all 52 canonical
 * bones is written per sample. No renderer and no wall clock: the same inputs
 * give the same file.
 *
 *   node scripts/capture-mhr-clip-poses.mjs [--model=<glb>] [--out=<json>] [--per-clip=24] [--clips=a,b,...]
 *
 * The model only supplies the skeleton (a translation-only rest pose that the
 * pose-corrective fit does not change), so an older mhr.glb gives the same file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AnimationManager } from '../src/animation-manager.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
	process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
		const [k, ...rest] = a.replace(/^--/, '').split('=');
		return [k, rest.length ? rest.join('=') : 'true'];
	}),
);
const MODEL = resolve(args.model || resolve(ROOT, 'workers/avatar-reconstruction/templates/mhr.glb'));
const OUT = resolve(args.out || resolve(ROOT, 'scripts/data/mhr-clip-poses.json'));
const PER_CLIP = Number(args['per-clip'] || 24);
// The canonical viewer clips (idle, walk, wave, talk's idle) plus the library's
// deepest bends: crouch, kneel, sit, bow, digging, jumps, dances, a
// martial-arts kick, a fist-pump celebration and a raised-arm prayer, so the basis
// sees shoulders, elbows, hips and knees near their limits.
const CLIPS = (
	args.clips ||
	'idle,walk,jog,wave,sitloop,av-stand-crouch-stand,farm-kneeling-idle,bow,digging,jump,av-celebrating,dance,av-boxer-dance,capoeira,pray,point'
).split(',');

/** The template's GLB with its images dropped: Node has no image decoder and the pose needs none. */
function geometryOnly(path) {
	const glb = readFileSync(path);
	const jsonLen = glb.readUInt32LE(12);
	const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
	for (const m of json.materials || []) delete m.pbrMetallicRoughness?.baseColorTexture;
	delete json.textures;
	delete json.images;
	delete json.samplers;
	let text = JSON.stringify(json);
	while (Buffer.byteLength(text) % 4) text += ' ';
	const head = Buffer.alloc(20);
	const bin = glb.subarray(20 + jsonLen);
	head.writeUInt32LE(0x46546c67, 0);
	head.writeUInt32LE(2, 4);
	head.writeUInt32LE(20 + Buffer.byteLength(text) + bin.length, 8);
	head.writeUInt32LE(Buffer.byteLength(text), 12);
	head.writeUInt32LE(0x4e4f534a, 16);
	const out = Buffer.concat([head, Buffer.from(text), bin]);
	return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

async function main() {
	const gltf = await new Promise((res, rej) => new GLTFLoader().parse(geometryOnly(MODEL), '', res, rej));
	const model = gltf.scene;
	let body = null;
	model.traverse((n) => {
		if (n.isSkinnedMesh && n.name === 'Body') body = n;
	});
	if (!body) throw new Error(`${MODEL} has no Body skinned mesh`);
	const bones = body.skeleton.bones;

	const manifest = JSON.parse(readFileSync(resolve(ROOT, 'public/animations/manifest.json'), 'utf8'));
	const mgr = new AnimationManager();
	mgr.attach(model);
	const capture = { model: 'workers/avatar-reconstruction/templates/mhr.glb', bones: bones.map((b) => b.name), clips: {} };
	for (const name of CLIPS) {
		const def = manifest.find((d) => d.name === name);
		if (!def) throw new Error(`clip ${name} is not in public/animations/manifest.json`);
		mgr.injectClip(name, JSON.parse(readFileSync(resolve(ROOT, 'public', def.url.replace(/^\//, '')), 'utf8')), { loop: def.loop !== false });
		if (!(await mgr.play(name))) throw new Error(`clip ${name} does not play on the template`);
		const action = mgr.actions.get(name);
		mgr.update(0.05); // past the play() fade-in, so the clip has full weight
		const duration = action.getClip().duration;
		const poses = [];
		for (let i = 0; i < PER_CLIP; i++) {
			action.time = (duration * i) / PER_CLIP;
			mgr.mixer.update(0);
			poses.push(bones.flatMap((b) => b.quaternion.toArray().map((v) => +v.toFixed(5))));
		}
		capture.clips[name] = poses;
		console.log(`${name.padEnd(24)} ${duration.toFixed(2)} s, ${poses.length} poses`);
	}
	mgr.dispose();
	writeFileSync(OUT, JSON.stringify(capture) + '\n');
	console.log(`wrote ${OUT}`);
}

await main();

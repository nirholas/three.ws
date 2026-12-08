#!/usr/bin/env node
// build-splat-avatar-from-glb: turn a skinned, textured three.ws mesh avatar
// into a THREEWS_splat_avatar GLB (docs/splat-avatars.md) by sampling Gaussian
// discs over its skinned surface (src/splat-avatar/surface-splats.js).
//
// Why: the public splat-avatar samples are scans of real people, so no render
// of them is ever committed. A splat avatar made from our own stock avatar is
// real splat data that animates through exactly the same runtime (Spark
// SplatSkinning, the canonical clip library) and can be shown in docs and
// screenshots. Each splat sits on one triangle of the posed surface, so its
// bone4 binding is that triangle's barycentric skin-weight blend, exact by
// construction.
//
// Output goes to the gitignored .cache/splat-avatars/ beside the fetched
// samples. The proxy body keeps the avatar's rig, skin and geometry with one
// neutral material and no textures, as the format requires.
//
// Usage:
//   node scripts/build-splat-avatar-from-glb.mjs
//   node scripts/build-splat-avatar-from-glb.mjs public/avatars/default.glb --count 120000 --seed 1
//   node scripts/build-splat-avatar-from-glb.mjs <in.glb> --out .cache/splat-avatars/x.splat-avatar.glb
//   --skip <mesh names, comma separated>   (default: Wolf3D_Teeth, which sits inside the closed mouth)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { Matrix4 } from 'three';
import { parseSplatAvatarGlb, writeSplatAvatarGlb } from '../src/splat-avatar/format.js';
import { sampleSkinnedSurface, writeGaussianPly } from '../src/splat-avatar/surface-splats.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'splat-avatars');

function parseArgs(argv) {
	const opts = { input: join(ROOT, 'public', 'avatars', 'default.glb'), count: 120000, seed: 1, out: null, skip: ['Wolf3D_Teeth'] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--count') opts.count = Number(argv[++i]);
		else if (a === '--seed') opts.seed = Number(argv[++i]);
		else if (a === '--out') opts.out = resolve(argv[++i]);
		else if (a === '--skip') opts.skip = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
		else if (!a.startsWith('--')) opts.input = resolve(a);
		else throw new Error(`unknown option ${a}`);
	}
	if (!Number.isInteger(opts.count) || opts.count < 1000) throw new Error('--count must be an integer of at least 1000');
	opts.out ||= join(CACHE, `${basename(opts.input, '.glb')}.splat-avatar.glb`);
	return opts;
}

async function openIO() {
	await MeshoptDecoder.ready;
	return new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
}

const srgbFactor = (f) => [f[0] ** (1 / 2.2), f[1] ** (1 / 2.2), f[2] ** (1 / 2.2), f[3]];

async function texelSampler(texture) {
	if (!texture) return null;
	const { data, info } = await sharp(Buffer.from(texture.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const { width: w, height: h } = info;
	return (u, v) => {
		const x = Math.min(w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * w)));
		const y = Math.min(h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * h)));
		const o = (y * w + x) * 4;
		return [data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, data[o + 3] / 255];
	};
}

function readAttribute(prim, name, size) {
	const acc = prim.getAttribute(name);
	if (!acc) return null;
	const n = acc.getCount();
	const out = new Float32Array(n * size);
	const el = new Array(acc.getElementSize());
	for (let i = 0; i < n; i++) {
		acc.getElement(i, el);
		for (let k = 0; k < size; k++) out[i * size + k] = el[k];
	}
	return out;
}

// Pose every skinned primitive at the rig's rest pose in scene space, the way
// a glTF viewer draws it before any clip plays.
async function surfaceParts(doc, skipNames) {
	const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
	const parts = [];
	let skin0 = null;
	const skipped = [];
	const visit = async (node) => {
		const mesh = node.getMesh();
		const skin = node.getSkin();
		if (mesh && skin) {
			if (skipNames.includes(node.getName()) || skipNames.includes(mesh.getName())) skipped.push(node.getName());
			else {
				const joints = skin.listJoints();
				if (!skin0) skin0 = skin;
				const ref = skin0.listJoints();
				if (joints.length !== ref.length || joints.some((j, i) => j !== ref[i])) {
					throw new Error(`mesh ${node.getName()} uses a different joint list from the first skin; one skeleton is required`);
				}
				const ibm = skin.getInverseBindMatrices();
				const skinMats = joints.map((j, k) => {
					const inv = new Matrix4().fromArray(ibm ? ibm.getElement(k, new Array(16)) : new Matrix4().toArray());
					return new Matrix4().fromArray(j.getWorldMatrix()).multiply(inv).elements;
				});
				for (const prim of mesh.listPrimitives()) {
					if (prim.getMode() !== 4) continue;
					const pos = readAttribute(prim, 'POSITION', 3);
					const nrm = readAttribute(prim, 'NORMAL', 3);
					const uv = readAttribute(prim, 'TEXCOORD_0', 2);
					const jnt = readAttribute(prim, 'JOINTS_0', 4);
					const wts = readAttribute(prim, 'WEIGHTS_0', 4);
					if (!pos || !jnt || !wts) throw new Error(`mesh ${node.getName()} has a primitive without POSITION, JOINTS_0 or WEIGHTS_0`);
					const n = pos.length / 3;
					const P = new Float32Array(n * 3);
					const N = nrm ? new Float32Array(n * 3) : null;
					const M = new Float64Array(16);
					for (let i = 0; i < n; i++) {
						M.fill(0);
						let sum = 0;
						for (let k = 0; k < 4; k++) {
							const w = wts[i * 4 + k];
							if (!(w > 0)) continue;
							sum += w;
							const S = skinMats[jnt[i * 4 + k]];
							for (let e = 0; e < 16; e++) M[e] += w * S[e];
						}
						if (!(sum > 0)) throw new Error(`mesh ${node.getName()} vertex ${i} has no skin weight`);
						for (let e = 0; e < 16; e++) M[e] /= sum;
						const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
						P[i * 3] = M[0] * x + M[4] * y + M[8] * z + M[12];
						P[i * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13];
						P[i * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
						if (N) {
							const a = nrm[i * 3], b = nrm[i * 3 + 1], c = nrm[i * 3 + 2];
							N[i * 3] = M[0] * a + M[4] * b + M[8] * c;
							N[i * 3 + 1] = M[1] * a + M[5] * b + M[9] * c;
							N[i * 3 + 2] = M[2] * a + M[6] * b + M[10] * c;
						}
					}
					const mat = prim.getMaterial();
					const alphaMode = mat?.getAlphaMode() || 'OPAQUE';
					const indices = prim.getIndices();
					parts.push({
						name: node.getName(),
						positions: P,
						normals: N,
						uvs: uv,
						index: indices ? Uint32Array.from(indices.getArray()) : null,
						joints: jnt,
						weights: wts,
						color: srgbFactor(mat ? mat.getBaseColorFactor() : [1, 1, 1, 1]),
						sampleTexel: await texelSampler(mat?.getBaseColorTexture()),
						alphaCutoff: alphaMode === 'MASK' ? mat.getAlphaCutoff() : alphaMode === 'BLEND' ? 0.35 : null,
					});
				}
			}
		}
		for (const child of node.listChildren()) await visit(child);
	};
	for (const node of scene.listChildren()) await visit(node);
	if (!skin0) throw new Error('the avatar has no skinned mesh');
	const restMatrices = new Float32Array(skin0.listJoints().length * 16);
	skin0.listJoints().forEach((j, k) => restMatrices.set(j.getWorldMatrix(), k * 16));
	return { parts, restMatrices, skipped };
}

async function proxyGlb(io, bytes) {
	const doc = await io.readBinary(bytes);
	const root = doc.getRoot();
	const neutral = doc.createMaterial('splat_avatar_proxy')
		.setBaseColorFactor([0.62, 0.6, 0.58, 1]).setMetallicFactor(0).setRoughnessFactor(0.85);
	for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) prim.setMaterial(neutral);
	for (const mat of root.listMaterials()) if (mat !== neutral) mat.dispose();
	for (const tex of root.listTextures()) tex.dispose();
	for (const ext of root.listExtensionsUsed()) if (ext.extensionName !== 'KHR_mesh_quantization') ext.dispose();
	await doc.transform(prune());
	return io.writeBinary(doc);
}

export async function buildSplatAvatarFromGlb(options) {
	const opts = { ...parseArgs([]), ...options };
	const io = await openIO();
	const bytes = new Uint8Array(await readFile(opts.input));
	const doc = await io.readBinary(bytes);
	const { parts, restMatrices, skipped } = await surfaceParts(doc, opts.skip);
	const sample = sampleSkinnedSurface({ parts, count: opts.count, seed: opts.seed });
	const ply = writeGaussianPly(sample);
	const glb = writeSplatAvatarGlb({
		glb: await proxyGlb(io, bytes),
		splatBytes: ply,
		joints: sample.joints,
		weights: sample.weights,
		restMatrices,
		binding: { style: 'bone4', source: 'triangle-barycentric' },
		source: { name: `three.ws ${basename(opts.input)} (surface-sampled)`, licence: 'three.ws stock avatar', url: `/${relative(join(ROOT, 'public'), opts.input)}` },
	});
	const check = parseSplatAvatarGlb(glb);
	await mkdir(dirname(opts.out), { recursive: true });
	await writeFile(opts.out, new Uint8Array(glb));
	return {
		out: opts.out,
		bytes: glb.byteLength,
		splats: check.count ?? sample.count,
		joints: restMatrices.length / 16,
		sigma: sample.sigma,
		area: sample.area,
		parts: parts.map((p, i) => `${p.name}:${sample.partCounts[i]}`),
		skipped,
	};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const t0 = Date.now();
	buildSplatAvatarFromGlb(parseArgs(process.argv.slice(2)))
		.then((r) => {
			console.log(`wrote ${relative(ROOT, r.out)}: ${r.splats.toLocaleString()} splats, ${r.joints} joints, ${(r.bytes / 1e6).toFixed(1)} MB, disc sigma ${(r.sigma * 1000).toFixed(2)} mm over ${r.area.toFixed(2)} m2 in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
			console.log(`per mesh: ${r.parts.join(', ')}${r.skipped.length ? `; skipped ${r.skipped.join(', ')}` : ''}`);
		})
		.catch((err) => {
			console.error(`build-splat-avatar-from-glb: ${err.message}`);
			process.exit(1);
		});
}

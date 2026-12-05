#!/usr/bin/env node
// build-splat-avatar-perf-fixture: make the 300k-splat avatar the splat-avatar
// performance numbers in docs/splat-avatars.md are measured on.
//
// The public gaussian-vrm samples hold 72k to 98k splats. This densifies one of
// them to an exact target count: every source splat is split into 3 or 4
// children placed along its own principal axes (seeded, so the output is the
// same bytes on every run), each child shrunk so the union keeps the original
// footprint, and every child keeps its parent's bone binding. The result is a
// real avatar at the target density, not a synthetic point cloud.
//
// Reads and writes only the gitignored cache (.cache/splat-avatars/): the
// samples are never committed (see scripts/fetch-splat-avatar-samples.mjs).
//
// Usage:
//   node scripts/fetch-splat-avatar-samples.mjs sample7
//   node scripts/build-splat-avatar-perf-fixture.mjs [--source sample7] [--count 300000]
//
// Output: .cache/splat-avatars/<source>-<count>.splat-avatar.glb

import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE_DIR } from './fetch-splat-avatar-samples.mjs';
import { convertGvrmToSplatAvatar, filterPlyRows, parsePlyHeader } from '../src/splat-avatar/gvrm.js';
import { parseSplatAvatarGlb, writeGlb, writeSplatAvatarGlb, SPLAT_AVATAR_EXTENSION } from '../src/splat-avatar/format.js';

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : fallback;
}

// mulberry32: small, seeded, and identical everywhere.
function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function rotate(q, v) {
	// q = [w, x, y, z] (3DGS rot_0..rot_3), normalised by the caller.
	const [w, x, y, z] = q;
	const tx = 2 * (y * v[2] - z * v[1]);
	const ty = 2 * (z * v[0] - x * v[2]);
	const tz = 2 * (x * v[1] - y * v[0]);
	return [
		v[0] + w * tx + (y * tz - z * ty),
		v[1] + w * ty + (z * tx - x * tz),
		v[2] + w * tz + (x * ty - y * tx),
	];
}

/**
 * Densify a splat-avatar GLB whose payload is a 3DGS PLY to exactly `target` splats.
 * @param {ArrayBuffer} glb
 * @param {number} target
 * @returns {ArrayBuffer}
 */
export function densifySplatAvatar(glb, target, seed = 897) {
	const avatar = parseSplatAvatarGlb(glb);
	if (avatar.splatMimeType !== 'application/x-ply') throw new Error('densify: the payload must be a PLY');
	const ply = avatar.splatBytes;
	const header = parsePlyHeader(ply);
	const n = header.count;
	if (target < n) throw new Error(`densify: target ${target} is below the source count ${n}`);
	for (const p of ['x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']) {
		if (header.props.get(p)?.getter !== 'getFloat32') throw new Error(`densify: PLY property ${p} must be float32`);
	}

	// Copies per source splat: target / n, spread so the total is exact.
	const base = Math.floor(target / n);
	const extra = target - base * n;
	const copies = new Uint8Array(n).fill(base);
	const r = rng(seed);
	const order = Uint32Array.from({ length: n }, (_, i) => i);
	for (let i = n - 1; i > 0; i--) {
		const j = Math.floor(r() * (i + 1));
		[order[i], order[j]] = [order[j], order[i]];
	}
	for (let k = 0; k < extra; k++) copies[order[k]]++;

	const keep = new Uint32Array(target);
	const joints = new Uint8Array(target * 4);
	const weights = new Uint8Array(target * 4);
	let at = 0;
	for (let i = 0; i < n; i++) {
		for (let c = 0; c < copies[i]; c++) {
			keep[at] = i;
			joints.set(avatar.joints.subarray(i * 4, i * 4 + 4), at * 4);
			weights.set(avatar.weights.subarray(i * 4, i * 4 + 4), at * 4);
			at++;
		}
	}
	const out = filterPlyRows(ply, keep, header);
	const view = new DataView(out.buffer);
	const headLen = out.length - target * header.stride;
	const off = (p) => header.props.get(p).offset;
	const [ox, oy, oz] = ['x', 'y', 'z'].map(off);
	const scaleOff = ['scale_0', 'scale_1', 'scale_2'].map(off);
	const rotOff = ['rot_0', 'rot_1', 'rot_2', 'rot_3'].map(off);
	for (let k = 0; k < target; k++) {
		const m = copies[keep[k]];
		const row = headLen + k * header.stride;
		const s = scaleOff.map((o) => view.getFloat32(row + o, true));
		const q = rotOff.map((o) => view.getFloat32(row + o, true));
		const len = Math.hypot(...q) || 1;
		const qn = q.map((v) => v / len);
		// Children sit within half a standard deviation along each local axis.
		const local = s.map((ls) => (r() * 2 - 1) * 0.5 * Math.exp(ls));
		const d = rotate(qn, local);
		view.setFloat32(row + ox, view.getFloat32(row + ox, true) + d[0], true);
		view.setFloat32(row + oy, view.getFloat32(row + oy, true) + d[1], true);
		view.setFloat32(row + oz, view.getFloat32(row + oz, true) + d[2], true);
		// m children share the parent's volume: each axis shrinks by m^(1/3).
		const shrink = Math.log(m) / 3;
		scaleOff.forEach((o, a) => view.setFloat32(row + o, s[a] - shrink, true));
	}

	// Rewrite on the proxy without the old extension; the old payload's bytes
	// stay in the BIN chunk unreferenced, which is valid glTF.
	const json = structuredClone(avatar.json);
	delete json.extensions[SPLAT_AVATAR_EXTENSION];
	const rest = avatar.restMatrices;
	return writeSplatAvatarGlb({
		glb: writeGlb(json, avatar.bin),
		splatBytes: out,
		splatMimeType: 'application/x-ply',
		joints,
		weights,
		restMatrices: rest,
		splatMatrix: avatar.splatMatrix,
		skin: avatar.skin,
		binding: avatar.ext.binding,
		source: { ...avatar.ext.source, name: `${avatar.ext.source?.name || 'avatar'} densified to ${target}` },
	});
}

async function main() {
	const source = arg('source', 'sample7');
	const count = Number(arg('count', '300000'));
	if (!Number.isInteger(count) || count <= 0) throw new Error('--count must be a positive integer');
	const gvrmPath = join(CACHE_DIR, `${source}.gvrm`);
	const gvrm = await readFile(gvrmPath).catch(() => {
		throw new Error(`${gvrmPath} is missing: run node scripts/fetch-splat-avatar-samples.mjs ${source}`);
	});
	const sources = JSON.parse(await readFile(join(CACHE_DIR, 'SOURCES.json'), 'utf8').catch(() => '{}'));
	const record = sources.files?.[`${source}.gvrm`] || {};
	const { glb, report } = convertGvrmToSplatAvatar(gvrm, { source: { name: `${source}.gvrm`, licence: sources.licence, url: record.url } });
	const dense = densifySplatAvatar(glb, count);
	const outPath = join(CACHE_DIR, `${source}-${count}.splat-avatar.glb`);
	await writeFile(outPath, new Uint8Array(dense));
	console.log(`${outPath}: ${report.kept} splats densified to ${count} (${(dense.byteLength / 1e6).toFixed(1)} MB)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error(err.message || err);
		process.exit(1);
	});
}

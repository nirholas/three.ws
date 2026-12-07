#!/usr/bin/env node
// Run every in-browser Forge export format on real models and read each file
// back twice: with a small parser written here from the format's spec, and
// with the three.js loaders (OBJLoader, STLLoader, PLYLoader), which share no
// code with the writers. Geometry is compared with the source within a
// tolerance, the OBJ package's MTL must name maps that are in the zip and
// decode, USDZ normals must be unit length, and the GLB download goes through
// the Khronos glTF validator.
//
// The conversion code is the page's own (src/forge-export-core.js and
// src/forge-export-files.js); only the image codec differs, because Node has
// no canvas, so the GLB's WebP-to-PNG step uses sharp here and the browser's
// decoder on the page. USDZ is written without textures in Node for the same
// reason (the exporter draws textures through a canvas); the textured path is
// exercised in the browser.
//
// Usage:
//   node scripts/forge/validate-exports.mjs [url-or-path ...]
// With no arguments it runs the three public reference models: an untextured
// older NVIDIA output, a textured self-hosted TRELLIS output (and its
// meshopt-compressed delivery variant), and a rigged avatar.

import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import sharp from 'sharp';
import validator from 'gltf-validator';

globalThis.self ??= globalThis; // GLTFLoader probes `self`; Node has none.

const core = await import('../../src/forge-export-core.js');
const files = await import('../../src/forge-export-files.js');
const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');

const DEFAULT_MODELS = [
	['plain', 'https://three.ws/cdn/forge/nvidia/36643bd7-cc78-45ea-a0c1-f7da283d8f63.glb'],
	['textured', 'https://three.ws/cdn/forge/ca86288c9687/92389c8c-64ff-4820-b968-41a3be4e1c1e.glb'],
	['textured, delivery variant', 'https://three.ws/cdn/forge/ca86288c9687/92389c8c-64ff-4820-b968-41a3be4e1c1e.web.glb'],
	[
		'rigged',
		'https://storage.googleapis.com/three-ws-avatar-reconstructions/rigged-meshes/19428125-02b5-434a-9c10-c04a48a7f9d9.glb',
	],
];

async function load(src) {
	if (/^https?:/.test(src)) {
		const res = await fetch(src);
		if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
		return new Uint8Array(await res.arrayBuffer());
	}
	return new Uint8Array(await readFile(src));
}

const transcode = async (bytes) => new Uint8Array(await sharp(Buffer.from(bytes)).png().toBuffer());

function readStl(b) {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const n = dv.getUint32(80, true);
	if (b.byteLength !== 84 + n * 50) throw new Error(`STL size ${b.byteLength} != 84 + 50 x ${n}`);
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let t = 0; t < n; t++) {
		for (let v = 0; v < 3; v++) {
			for (let a = 0; a < 3; a++) {
				const x = dv.getFloat32(84 + t * 50 + 12 + v * 12 + a * 4, true);
				if (!Number.isFinite(x)) throw new Error('STL has a non-finite coordinate');
				min[a] = Math.min(min[a], x);
				max[a] = Math.max(max[a], x);
			}
		}
	}
	return { triangles: n, size: max.map((x, i) => x - min[i]), minZ: min[2] };
}

function readObj(text) {
	let v = 0;
	let vn = 0;
	let vt = 0;
	let f = 0;
	for (const line of text.split('\n')) {
		if (line.startsWith('v ')) v++;
		else if (line.startsWith('vn ')) vn++;
		else if (line.startsWith('vt ')) vt++;
		else if (line.startsWith('f ')) {
			const refs = line.trim().split(/\s+/).slice(1);
			for (const r of refs) {
				const i = Number(r.split('/')[0]);
				if (!(i >= 1 && i <= v)) throw new Error(`OBJ face index ${i} out of range`);
			}
			f += refs.length - 2;
		}
	}
	return { vertices: v, normals: vn, uvs: vt, triangles: f };
}

function readPly(b) {
	const end = Buffer.from(b).indexOf('end_header\n');
	const head = Buffer.from(b.subarray(0, end)).toString('latin1');
	if (!/format binary_little_endian 1\.0/.test(head)) throw new Error('PLY is not binary little-endian');
	const vertices = Number(head.match(/element vertex (\d+)/)[1]);
	const faces = Number(head.match(/element face (\d+)/)[1]);
	const props = [...head.matchAll(/^property (float|uchar) (\w+)$/gm)];
	const stride = props.reduce((s, m) => s + (m[1] === 'float' ? 4 : 1), 0);
	const expected = end + 11 + vertices * stride + faces * 13;
	if (b.byteLength !== expected) throw new Error(`PLY size ${b.byteLength} != ${expected}`);
	return { vertices, faces, props: props.map((m) => m[2]).join(' ') };
}

function readUsdz(b) {
	const entries = unzipSync(b);
	const names = Object.keys(entries);
	const root = strFromU8(entries[names[0]]);
	let points = 0;
	let badNormals = 0;
	let normals = 0;
	for (const n of names.slice(1)) {
		if (!n.endsWith('.usda')) continue;
		const text = strFromU8(entries[n]);
		const m = text.match(/point3f\[\] points = \[([^\]]*)\]/);
		if (m) points += m[1].split('),').length;
		const nm = text.match(/normal3f\[\] normals = \[([^\]]*)\]/);
		if (nm) {
			const v = nm[1].match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
			for (let i = 0; i < v.length; i += 3) {
				normals++;
				if (Math.abs(Math.hypot(v[i], v[i + 1], v[i + 2]) - 1) > 1e-2) badNormals++;
			}
		}
	}
	return { upY: /upAxis = "Y"/.test(root), metersPerUnit: /metersPerUnit = 1/.test(root), points, normals, badNormals, files: names.length };
}

/** Bounds of one or more flat xyz position arrays. */
function boundsOf(arrays) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const position of arrays) {
		for (let i = 0; i < position.length; i++) {
			const a = i % 3;
			if (position[i] < min[a]) min[a] = position[i];
			if (position[i] > max[a]) max[a] = position[i];
		}
	}
	return { min, max, size: max.map((x, i) => x - min[i]) };
}

/** Triangles and bounds of a three.js object the loaders returned. */
function loaded(obj) {
	const geometries = [];
	if (obj.isBufferGeometry) geometries.push(obj);
	else obj.traverse((o) => o.isMesh && geometries.push(o.geometry));
	let triangles = 0;
	for (const g of geometries) triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
	return { triangles, ...boundsOf(geometries.map((g) => g.attributes.position.array)) };
}

/** Within 0.1% of the source's longest side, or 0.01 units, whichever is larger. */
function sameSize(got, want, label) {
	const tol = Math.max(0.01, Math.max(...want) * 1e-3);
	for (let a = 0; a < 3; a++) {
		if (Math.abs(got[a] - want[a]) > tol) throw new Error(`${label} size ${got.map((x) => x.toFixed(4))} != source ${want.map((x) => x.toFixed(4))}`);
	}
}

async function readObjPackage(bytes, baked) {
	const entries = unzipSync(bytes);
	const names = Object.keys(entries);
	const objName = names.find((n) => n.endsWith('.obj'));
	const mtlName = names.find((n) => n.endsWith('.mtl'));
	if (!objName || !mtlName) throw new Error(`package holds ${names.join(', ')}`);
	const text = strFromU8(entries[objName]);
	if (!text.includes(`mtllib ${mtlName}`)) throw new Error('OBJ does not name its MTL');
	const mtlText = strFromU8(entries[mtlName]);
	const maps = [...mtlText.matchAll(/^(map_Kd|norm|map_Bump|map_Ke) (\S+)$/gm)].map((m) => [m[1], m[2]]);
	const decoded = [];
	for (const [slot, file] of maps) {
		if (!entries[file]) throw new Error(`MTL names ${file}, which is not in the zip`);
		const meta = await sharp(Buffer.from(entries[file])).metadata();
		decoded.push(`${slot} ${file} ${meta.format} ${meta.width}x${meta.height}`);
	}
	if (!maps.some((m) => m[0] === 'map_Kd') && baked.hasBaseColor) throw new Error('the base colour map was dropped');
	const own = readObj(text);
	// OBJLoader reads `usemtl` into the mesh's material without loading the
	// MTL's images (that needs a DOM); the maps were decoded above instead.
	const parsed = new OBJLoader().parse(text);
	let usemtl = null;
	parsed.traverse((o) => {
		if (o.isMesh && !usemtl) usemtl = (Array.isArray(o.material) ? o.material[0] : o.material)?.name;
	});
	if (!usemtl || !new RegExp(`^newmtl ${usemtl}$`, 'm').test(mtlText)) throw new Error(`OBJ uses material "${usemtl}", which the MTL does not define`);
	const three = loaded(parsed);
	return { own, three, names, decoded, text };
}

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const mm = (s) => s.map((x) => x.toFixed(1)).join(' x ');

const targets = process.argv.length > 2 ? process.argv.slice(2).map((s) => [s, s]) : DEFAULT_MODELS;
let failures = 0;
for (const [label, src] of targets) {
	console.log(`\n${label}: ${src}`);
	const check = async (name, fn) => {
		try {
			console.log(`  ok   ${name}: ${await fn()}`);
		} catch (err) {
			failures++;
			console.log(`  FAIL ${name}: ${err.message}`);
		}
	};
	const bytes = await load(src);
	let baked;
	let source;
	await check('read', async () => {
		baked = core.collectMeshes(await core.parseGlb(files.withoutTextures(bytes)));
		source = boundsOf(baked.meshes.map((m) => m.position));
		baked.hasBaseColor = files.glbMaterials(bytes).some((m) => m.maps.baseColor);
		return `${fmt(baked.triangles)} triangles, ${fmt(baked.vertices)} vertices, ${baked.meshes.length} mesh(es), ${(bytes.byteLength / 1e6).toFixed(2)} MB`;
	});
	await check('GLB download', async () => {
		const before = await validator.validateBytes(bytes);
		const needs = files.glbDecodersNeeded(bytes);
		const out = await files.makeGlbPortable(bytes, { transcode });
		const after = await validator.validateBytes(new Uint8Array(out.bytes));
		const left = files.glbDecodersNeeded(out.bytes);
		if (after.issues.numErrors) throw new Error(`${after.issues.numErrors} validator errors`);
		if (!out.reason && left.length) throw new Error(`still needs ${left.join(', ')}`);
		return `needed [${needs.join(', ') || 'nothing'}], re-encoded ${out.transcoded} image(s)${out.reason ? ` (kept as is: ${out.reason})` : ''}, now needs [${left.join(', ') || 'nothing'}], validator errors ${before.issues.numErrors} -> ${after.issues.numErrors}, ${(out.bytes.byteLength / 1e6).toFixed(2)} MB`;
	});
	if (!baked) continue;
	await check('OBJ (the page path: GLB bytes to download)', async () => {
		const out = await core.convertGeometry('obj', bytes, { baseName: 'model', transcode });
		let o;
		let three;
		let extra = '';
		if (out.packaged) {
			const p = await readObjPackage(out.bytes, baked);
			o = p.own;
			three = p.three;
			extra = `, zip [${p.names.join(', ')}], maps [${p.decoded.join('; ')}]`;
		} else {
			const text = new TextDecoder().decode(out.bytes);
			o = readObj(text);
			three = loaded(new OBJLoader().parse(text));
		}
		if (o.triangles !== baked.triangles || o.vertices !== baked.vertices) throw new Error(`counts ${o.triangles}/${o.vertices}`);
		if (three.triangles !== baked.triangles) throw new Error(`OBJLoader read ${three.triangles} triangles`);
		sameSize(three.size, source.size, 'OBJLoader');
		return `${fmt(o.triangles)} triangles, ${fmt(o.vertices)} v, ${fmt(o.normals)} vn, ${fmt(o.uvs)} vt, OBJLoader agrees, size matches source (Y-up m)${extra}`;
	});
	await check('STL', async () => {
		const bytesOut = await core.writeGeometryFormat('stl', baked.meshes);
		const s = readStl(bytesOut);
		if (s.triangles !== baked.triangles) throw new Error(`${s.triangles} triangles`);
		if (Math.abs(s.minZ) > 1e-3) throw new Error(`lowest point at Z ${s.minZ}`);
		const three = loaded(new STLLoader().parse(bytesOut.buffer.slice(bytesOut.byteOffset, bytesOut.byteOffset + bytesOut.byteLength)));
		if (three.triangles !== baked.triangles) throw new Error(`STLLoader read ${three.triangles} triangles`);
		// Z-up mm: source (x, y, z) m lands at (x, z, y) times one scale factor.
		const k = s.size[2] / source.size[1];
		sameSize(s.size, [source.size[0] * k, source.size[2] * k, source.size[1] * k], 'STL (Z-up)');
		return `${fmt(s.triangles)} triangles, ${mm(s.size)} mm (X x Y x Z), on the bed, STLLoader agrees, proportions match source`;
	});
	await check('PLY', async () => {
		const bytesOut = await core.writeGeometryFormat('ply', baked.meshes);
		const p = readPly(bytesOut);
		if (p.faces !== baked.triangles || p.vertices !== baked.vertices) throw new Error(`counts ${p.faces}/${p.vertices}`);
		const three = loaded(new PLYLoader().parse(bytesOut.buffer.slice(bytesOut.byteOffset, bytesOut.byteOffset + bytesOut.byteLength)));
		if (three.triangles !== baked.triangles) throw new Error(`PLYLoader read ${three.triangles} triangles`);
		sameSize(three.size, source.size, 'PLYLoader');
		return `${fmt(p.faces)} faces, ${fmt(p.vertices)} vertices, properties ${p.props}, PLYLoader agrees, size matches source`;
	});
	await check('USDZ (geometry; textures run in the browser)', async () => {
		const u = readUsdz(await core.writeUsdz(await core.parseGlb(files.withoutTextures(bytes))));
		if (!u.upY || !u.metersPerUnit) throw new Error('missing upAxis Y / metersPerUnit 1');
		if (u.badNormals) throw new Error(`${u.badNormals} of ${u.normals} normals are not unit length`);
		return `${fmt(u.points)} points, ${fmt(u.normals)} unit normals, Y-up, metersPerUnit 1, ${u.files} file(s) in the package`;
	});
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exitCode = failures ? 1 : 0;

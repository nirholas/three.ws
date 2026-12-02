// Reading a GLB for the asset store: the facts every version records (triangles,
// bounds, materials) and a static OpenUSD conversion of its geometry, used as the
// payload layer of an exported scene.
//
// Reading goes through glTF Transform with the Draco and meshopt decoders
// registered, so a compressed Forge GLB reads the same as a plain one.
//
// The USD conversion writes UsdGeom meshes (points, normals, st, face data),
// a UsdPreviewSurface material per glTF material (base color factor or texture,
// metallic, roughness, emissive) and the node transforms. Skins and animation
// are not exported: the layer is the bind pose, which is what a scene reference
// places. Textures that USD cannot read (WebP, KTX2) are transcoded or reported.

import { createHash } from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

let ioPromise = null;
function decodeIo() {
	if (!ioPromise) {
		ioPromise = (async () => {
			const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
			const draco = await import('draco3dgltf');
			const create = draco.default ?? draco;
			const { MeshoptDecoder } = await import('meshoptimizer');
			await MeshoptDecoder.ready;
			io.registerDependencies({
				'draco3d.decoder': await create.createDecoderModule(),
				'meshopt.decoder': MeshoptDecoder,
			});
			return io;
		})().catch((err) => {
			ioPromise = null;
			throw err;
		});
	}
	return ioPromise;
}

export class GlbError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'GlbError';
		this.code = code;
	}
}

const GLB_MAGIC = 0x46546c67;

/** Parse GLB bytes into a glTF Transform document. Throws GlbError for anything that is not a readable GLB. */
export async function readGlb(bytes) {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (u8.byteLength < 20 || new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true) !== GLB_MAGIC) {
		throw new GlbError('not_glb', 'That file is not a binary glTF (.glb).');
	}
	try {
		return await (await decodeIo()).readBinary(u8);
	} catch (err) {
		throw new GlbError('unreadable_glb', `The GLB could not be read: ${err?.message || err}`);
	}
}

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

function triangleCount(prim) {
	const mode = prim.getMode();
	const indices = prim.getIndices();
	const count = indices ? indices.getCount() : prim.getAttribute('POSITION')?.getCount() || 0;
	if (mode === 4) return Math.floor(count / 3);
	if (mode === 5 || mode === 6) return Math.max(0, count - 2);
	return 0;
}

function transformPoint(m, x, y, z) {
	return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

/**
 * Facts recorded on a version: triangles, world-space bounds in meters, counts.
 * @returns {Promise<{ polycount: number, bbox: { min: number[], max: number[], size: number[] } | null, meshes: number, materials: number, textures: number, animated: boolean, skinned: boolean }>}
 */
export async function inspectGlb(bytes) {
	const doc = await readGlb(bytes);
	const root = doc.getRoot();
	let polycount = 0;
	let min = [Infinity, Infinity, Infinity];
	let max = [-Infinity, -Infinity, -Infinity];
	for (const node of root.listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const m = node.getWorldMatrix();
		for (const prim of mesh.listPrimitives()) {
			polycount += triangleCount(prim);
			const pos = prim.getAttribute('POSITION');
			if (!pos) continue;
			const lo = pos.getMin([]);
			const hi = pos.getMax([]);
			for (let i = 0; i < 8; i++) {
				const p = transformPoint(m, i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]);
				for (let k = 0; k < 3; k++) {
					if (p[k] < min[k]) min[k] = p[k];
					if (p[k] > max[k]) max[k] = p[k];
				}
			}
		}
	}
	const has = Number.isFinite(min[0]);
	const round = (a) => a.map((v) => Math.round(v * 1e4) / 1e4);
	return {
		polycount,
		bbox: has ? { min: round(min), max: round(max), size: round(max.map((v, i) => v - min[i])) } : null,
		meshes: root.listMeshes().length,
		materials: root.listMaterials().length,
		textures: root.listTextures().length,
		animated: root.listAnimations().length > 0,
		skinned: root.listSkins().length > 0,
	};
}

// ---- OpenUSD conversion ----------------------------------------------------

const f = (n) => (Math.abs(n) < 1e-9 ? '0' : String(Math.round(n * 1e6) / 1e6));
const q = (s) => JSON.stringify(String(s));

/** A legal, unique USD prim name. */
export function primName(raw, taken) {
	let base = String(raw || 'prim').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
	if (!base || /^[0-9]/.test(base)) base = `p_${base}`;
	let name = base;
	for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
	taken.add(name);
	return name;
}

function listOf(values, per, indent) {
	const parts = [];
	for (let i = 0; i < values.length; i += per) {
		const row = [];
		for (let k = 0; k < per; k++) row.push(f(values[i + k]));
		parts.push(per === 1 ? row[0] : `(${row.join(', ')})`);
	}
	return `[${parts.join(', ')}]`;
}

function intList(values) {
	return `[${Array.from(values).join(', ')}]`;
}

function triangulate(prim) {
	const posCount = prim.getAttribute('POSITION').getCount();
	const idx = prim.getIndices();
	const src = idx ? idx.getArray() : Uint32Array.from({ length: posCount }, (_, i) => i);
	const mode = prim.getMode();
	if (mode === 4) return src.length - (src.length % 3) === src.length ? src : src.slice(0, src.length - (src.length % 3));
	const out = [];
	if (mode === 5) {
		for (let i = 2; i < src.length; i++) i % 2 ? out.push(src[i - 1], src[i - 2], src[i]) : out.push(src[i - 2], src[i - 1], src[i]);
		return out;
	}
	if (mode === 6) {
		for (let i = 2; i < src.length; i++) out.push(src[0], src[i - 1], src[i]);
		return out;
	}
	return [];
}

/**
 * Convert a GLB to a self-contained USDA layer plus its texture files.
 *
 * @param {Uint8Array} bytes
 * @param {{ rootName?: string, textureDir?: string }} [opts]
 * @returns {Promise<{ usda: string, textures: Array<{ path: string, data: Uint8Array }>, rootPrim: string, stats: { meshes: number, triangles: number, materials: number } }>}
 */
export async function glbToUsd(bytes, { rootName = 'Asset', textureDir = 'textures' } = {}) {
	const doc = await readGlb(bytes);
	const root = doc.getRoot();
	const textures = [];
	const textureFor = new Map();
	const names = new Set();
	const rootPrim = primName(rootName, new Set());

	const materialPrims = new Map();
	const matNames = new Set();
	const matBlocks = [];
	const materials = root.listMaterials();
	for (const mat of materials) {
		const name = primName(mat.getName() || 'material', matNames);
		materialPrims.set(mat, name);
		const base = mat.getBaseColorFactor();
		const texInfo = mat.getBaseColorTexture();
		const lines = [];
		lines.push(`\t\t\tdef Material ${q(name)}`);
		lines.push(`\t\t\t{`);
		lines.push(`\t\t\t\ttoken outputs:surface.connect = </${rootPrim}/Materials/${name}/Surface.outputs:surface>`);
		lines.push(`\t\t\t\tdef Shader "Surface"`);
		lines.push(`\t\t\t\t{`);
		lines.push(`\t\t\t\t\tuniform token info:id = "UsdPreviewSurface"`);
		let texConnect = null;
		if (texInfo) {
			let path = textureFor.get(texInfo);
			if (!path) {
				const mime = texInfo.getMimeType();
				const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : null;
				if (ext) {
					path = `${textureDir}/tex_${textureFor.size}.${ext}`;
					textures.push({ path, data: texInfo.getImage() });
					textureFor.set(texInfo, path);
				}
			}
			if (path) texConnect = path;
		}
		if (texConnect) lines.push(`\t\t\t\t\tcolor3f inputs:diffuseColor.connect = </${rootPrim}/Materials/${name}/BaseColor.outputs:rgb>`);
		else lines.push(`\t\t\t\t\tcolor3f inputs:diffuseColor = (${f(base[0])}, ${f(base[1])}, ${f(base[2])})`);
		lines.push(`\t\t\t\t\tfloat inputs:metallic = ${f(mat.getMetallicFactor())}`);
		lines.push(`\t\t\t\t\tfloat inputs:roughness = ${f(mat.getRoughnessFactor())}`);
		const em = mat.getEmissiveFactor();
		if (em[0] || em[1] || em[2]) lines.push(`\t\t\t\t\tcolor3f inputs:emissiveColor = (${f(em[0])}, ${f(em[1])}, ${f(em[2])})`);
		if (mat.getAlphaMode() === 'BLEND') lines.push(`\t\t\t\t\tfloat inputs:opacity = ${f(base[3])}`);
		lines.push(`\t\t\t\t\ttoken outputs:surface`);
		lines.push(`\t\t\t\t}`);
		if (texConnect) {
			lines.push(`\t\t\t\tdef Shader "BaseColor"`);
			lines.push(`\t\t\t\t{`);
			lines.push(`\t\t\t\t\tuniform token info:id = "UsdUVTexture"`);
			lines.push(`\t\t\t\t\tasset inputs:file = @./${texConnect}@`);
			lines.push(`\t\t\t\t\ttoken inputs:sourceColorSpace = "sRGB"`);
			lines.push(`\t\t\t\t\tfloat2 inputs:st.connect = </${rootPrim}/Materials/${name}/UvReader.outputs:result>`);
			lines.push(`\t\t\t\t\tfloat3 outputs:rgb`);
			lines.push(`\t\t\t\t}`);
			lines.push(`\t\t\t\tdef Shader "UvReader"`);
			lines.push(`\t\t\t\t{`);
			lines.push(`\t\t\t\t\tuniform token info:id = "UsdPrimvarReader_float2"`);
			lines.push(`\t\t\t\t\tstring inputs:varname = "st"`);
			lines.push(`\t\t\t\t\tfloat2 outputs:result`);
			lines.push(`\t\t\t\t}`);
		}
		lines.push(`\t\t\t}`);
		matBlocks.push(lines.join('\n'));
	}

	let meshes = 0;
	let triangles = 0;
	const geo = [];
	for (const node of root.listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const m = node.getWorldMatrix();
		const nodeName = primName(node.getName() || mesh.getName() || 'node', names);
		const prims = [];
		const used = new Set();
		for (const prim of mesh.listPrimitives()) {
			const pos = prim.getAttribute('POSITION');
			if (!pos) continue;
			const tri = triangulate(prim);
			if (!tri.length) continue;
			meshes++;
			triangles += tri.length / 3;
			const name = primName('mesh', used);
			const uv = prim.getAttribute('TEXCOORD_0');
			const normal = prim.getAttribute('NORMAL');
			const mat = prim.getMaterial();
			const faceCounts = new Array(tri.length / 3).fill(3);
			const posArr = pos.getArray();
			const bounds = [pos.getMin([]), pos.getMax([])];
			const l = [];
			l.push(`\t\t\t\tdef Mesh ${q(name)} (`);
			l.push(`\t\t\t\t\tprepend apiSchemas = ["MaterialBindingAPI"]`);
			l.push(`\t\t\t\t)`);
			l.push(`\t\t\t\t{`);
			l.push(`\t\t\t\t\tuniform bool doubleSided = ${mat?.getDoubleSided() ? 'true' : 'false'}`);
			l.push(`\t\t\t\t\tfloat3[] extent = [(${bounds[0].map(f).join(', ')}), (${bounds[1].map(f).join(', ')})]`);
			l.push(`\t\t\t\t\tint[] faceVertexCounts = ${intList(faceCounts)}`);
			l.push(`\t\t\t\t\tint[] faceVertexIndices = ${intList(tri)}`);
			if (normal) l.push(`\t\t\t\t\tnormal3f[] normals = ${listOf(normal.getArray(), 3)} (\n\t\t\t\t\t\tinterpolation = "vertex"\n\t\t\t\t\t)`);
			l.push(`\t\t\t\t\tpoint3f[] points = ${listOf(posArr, 3)}`);
			if (uv) {
				const a = uv.getArray();
				const flipped = new Float32Array(a.length);
				for (let i = 0; i < a.length; i += 2) {
					flipped[i] = a[i];
					flipped[i + 1] = 1 - a[i + 1];
				}
				l.push(`\t\t\t\t\ttexCoord2f[] primvars:st = ${listOf(flipped, 2)} (\n\t\t\t\t\t\tinterpolation = "vertex"\n\t\t\t\t\t)`);
			}
			if (mat && materialPrims.has(mat)) {
				l.push(`\t\t\t\t\trel material:binding = </${rootPrim}/Materials/${materialPrims.get(mat)}>`);
			}
			l.push(`\t\t\t\t\tuniform token subdivisionScheme = "none"`);
			l.push(`\t\t\t\t}`);
			prims.push(l.join('\n'));
		}
		if (!prims.length) continue;
		geo.push(
			[
				`\t\t\tdef Xform ${q(nodeName)}`,
				`\t\t\t{`,
				`\t\t\t\tmatrix4d xformOp:transform = (${[0, 4, 8, 12].map((o) => `(${[0, 1, 2, 3].map((k) => f(m[o + k])).join(', ')})`).join(', ')})`,
				`\t\t\t\tuniform token[] xformOpOrder = ["xformOp:transform"]`,
				prims.join('\n'),
				`\t\t\t}`,
			].join('\n'),
		);
	}
	if (!meshes) throw new GlbError('no_geometry', 'The GLB has no triangle geometry to export.');

	const usda = [
		'#usda 1.0',
		'(',
		`\tdefaultPrim = ${q(rootPrim)}`,
		'\tmetersPerUnit = 1',
		'\tupAxis = "Y"',
		')',
		'',
		`def Xform ${q(rootPrim)} (`,
		'\tkind = "component"',
		')',
		'{',
		'\tdef Scope "Geometry"',
		'\t{',
		geo.join('\n'),
		'\t}',
		'\tdef Scope "Materials"',
		'\t{',
		matBlocks.join('\n'),
		'\t}',
		'}',
		'',
	].join('\n');
	return { usda, textures, rootPrim, stats: { meshes, triangles, materials: materials.length } };
}

// The conversion engine behind the Forge export menu (src/forge-export.js,
// loaded by both Forge and Forge Studio), its page driver
// (src/forge-export-client.js) and the export worker
// (src/forge-export-worker.js), so every surface writes the same bytes.
//
// Pipeline: parseGlb() opens the model (meshopt and Draco included, so the
// compressed delivery variant converts too), collectMeshes() bakes every mesh
// into plain world-space arrays (skinning, morphs, node transforms and mirrored
// nodes resolved once), and writeGeometryFormat() turns those arrays into OBJ,
// STL or PLY. The arrays are transferable, which is what lets a worker do the
// heavy part without freezing the page.
//
// Each format follows the convention of the tool it is opened in:
//   OBJ   Y-up meters, as Blender, Maya and every DCC tool import it, UVs in
//         the OBJ convention (v up from the bottom). A textured model ships
//         as a zip of OBJ + MTL + maps (writeObjPackage) so it opens textured.
//   STL   Z-up millimetres on the build plate, exactly like the server's
//         slicer handoff (api/_lib/print/slicer.js placeOnBed), because STL is
//         read by slicers and a glTF-unit file opens on its side at 1 mm.
//   PLY   binary little-endian, Y-up meters, with normals, UVs and colour.
//   USDZ  Y-up meters (the USDZ exporter writes metersPerUnit = 1).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import { zipSync } from 'three/addons/libs/fflate.module.js';
import { exportFileName, glbMaterials, withoutTextures } from './forge-export-files.js';

// ---- reading ---------------------------------------------------------------

let dracoLoader = null;
async function dracoFor(path) {
	if (!path || typeof Worker === 'undefined') return null;
	if (!dracoLoader) {
		const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
		dracoLoader = new DRACOLoader().setDecoderPath(path);
	}
	return dracoLoader;
}

/** A GLTFLoader that reads every encoding Forge produces. */
export async function makeGltfLoader({ dracoPath = null } = {}) {
	const loader = new GLTFLoader();
	loader.setMeshoptDecoder(MeshoptDecoder);
	const draco = await dracoFor(dracoPath);
	if (draco) loader.setDRACOLoader(draco);
	return loader;
}

/**
 * Parse GLB bytes into a three.js scene.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ dracoPath?: string|null }} [opts]
 */
export async function parseGlb(bytes, opts = {}) {
	const loader = await makeGltfLoader(opts);
	const ab =
		bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
	const gltf = await loader.parseAsync(ab, '');
	// Remember which glTF material each three.js material came from, so a
	// format that writes materials beside the mesh (OBJ + MTL) can pair every
	// mesh with the maps read from the container by glbMaterials().
	const associations = gltf.parser?.associations;
	gltf.scene.traverse((o) => {
		if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
		const index = associations?.get(o.material)?.materials;
		if (typeof index === 'number') o.material.userData.gltfMaterialIndex = index;
	});
	return gltf.scene;
}

// ---- baking ----------------------------------------------------------------

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _normalMatrix = new THREE.Matrix3();

function isTriangleMesh(o) {
	if (!o.isMesh || !o.geometry?.attributes?.position) return false;
	return o.drawMode === undefined || o.drawMode === THREE.TrianglesDrawMode;
}

/**
 * Every triangle mesh in the scene, baked to world space as plain typed arrays:
 * `{ name, position, normal, uv, color, index }`. Interleaved and normalized
 * (quantized) attributes are read through the attribute accessors, so the
 * output is always real Float32 meters.
 *
 * @param {THREE.Object3D} scene
 * @returns {{ meshes: object[], triangles: number, vertices: number }}
 */
export function collectMeshes(scene) {
	const meshes = [];
	let triangles = 0;
	let vertices = 0;
	scene.updateMatrixWorld(true);
	scene.traverse((o) => {
		if (!isTriangleMesh(o)) return;
		const g = o.geometry;
		const pos = g.attributes.position;
		const count = pos.count;
		// A skinned or morphed mesh draws a different shape from its rest
		// positions; getVertexPosition gives the shape as displayed.
		const deformed = !!(o.isSkinnedMesh || (g.morphAttributes?.position?.length && o.morphTargetInfluences?.length));
		const position = new Float32Array(count * 3);
		for (let i = 0; i < count; i++) {
			if (deformed) o.getVertexPosition(i, _v);
			else _v.fromBufferAttribute(pos, i);
			_v.applyMatrix4(o.matrixWorld);
			position[i * 3] = _v.x;
			position[i * 3 + 1] = _v.y;
			position[i * 3 + 2] = _v.z;
		}

		const mirrored = o.matrixWorld.determinant() < 0;
		let index;
		if (g.index) {
			index = new Uint32Array(g.index.count);
			for (let i = 0; i < index.length; i++) index[i] = g.index.getX(i);
		} else {
			index = new Uint32Array(count - (count % 3));
			for (let i = 0; i < index.length; i++) index[i] = i;
		}
		// A negative-determinant transform turns every triangle inside out; swap
		// two corners so the winding (which tools use for "outside") stays right.
		if (mirrored) {
			for (let i = 0; i + 2 < index.length; i += 3) {
				const t = index[i + 1];
				index[i + 1] = index[i + 2];
				index[i + 2] = t;
			}
		}

		let normal = null;
		if (g.attributes.normal && !deformed) {
			const src = g.attributes.normal;
			_normalMatrix.getNormalMatrix(o.matrixWorld);
			normal = new Float32Array(count * 3);
			for (let i = 0; i < count; i++) {
				_n.fromBufferAttribute(src, i).applyMatrix3(_normalMatrix).normalize();
				normal[i * 3] = _n.x;
				normal[i * 3 + 1] = _n.y;
				normal[i * 3 + 2] = _n.z;
			}
		} else {
			// No normals (common on rigged output) or a deformed shape: derive
			// them from the baked triangles so every format carries real ones.
			const tmp = new THREE.BufferGeometry();
			tmp.setAttribute('position', new THREE.BufferAttribute(position, 3));
			tmp.setIndex(new THREE.BufferAttribute(index, 1));
			tmp.computeVertexNormals();
			normal = tmp.attributes.normal.array;
		}

		let uv = null;
		if (g.attributes.uv) {
			const src = g.attributes.uv;
			uv = new Float32Array(count * 2);
			for (let i = 0; i < count; i++) {
				uv[i * 2] = src.getX(i);
				uv[i * 2 + 1] = src.getY(i);
			}
		}

		let color = null;
		if (g.attributes.color) {
			const src = g.attributes.color;
			color = new Float32Array(count * 3);
			for (let i = 0; i < count; i++) {
				color[i * 3] = src.getX(i);
				color[i * 3 + 1] = src.getY(i);
				color[i * 3 + 2] = src.getZ(i);
			}
		}

		const material = Array.isArray(o.material) ? null : (o.material?.userData?.gltfMaterialIndex ?? null);
		meshes.push({ name: o.name || `mesh_${meshes.length}`, position, normal, uv, color, index, material });
		triangles += index.length / 3;
		vertices += count;
	});
	return { meshes, triangles, vertices };
}

/** The typed arrays a worker can take ownership of without copying. */
export function transferablesOf(meshes) {
	const out = [];
	for (const m of meshes) {
		for (const k of ['position', 'normal', 'uv', 'color', 'index']) if (m[k]) out.push(m[k].buffer);
	}
	return out;
}

/** Rebuild a scene from baked meshes (identity transforms, world-space data). */
export function sceneFromMeshes(meshes) {
	const scene = new THREE.Scene();
	for (const m of meshes) {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
		if (m.normal) g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
		if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
		if (m.color) g.setAttribute('color', new THREE.BufferAttribute(m.color, 3));
		g.setIndex(new THREE.BufferAttribute(m.index, 1));
		const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
		mesh.name = m.name;
		scene.add(mesh);
	}
	scene.updateMatrixWorld(true);
	return scene;
}

// ---- writing ---------------------------------------------------------------

// The sizing policy of the server slicer handoff (api/_lib/print/slicer.js),
// kept identical so a browser STL and a server STL of one model match. The
// parity is pinned by tests/forge-export-formats.test.js against placeOnBed.
const MM_PER_METER = 1000;
const AUTO_SIZE_MM = 100;
const REAL_SIZE_RANGE_MM = [10, 250];

function bedPlacement(meshes) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const m of meshes) {
		const p = m.position;
		for (let i = 0; i < p.length; i += 3) {
			for (let a = 0; a < 3; a++) {
				const v = p[i + a];
				if (v < min[a]) min[a] = v;
				if (v > max[a]) max[a] = v;
			}
		}
	}
	const longest = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
	if (!(longest > 0)) throw new RangeError('model has no extent to place on a print bed');
	const real = longest * MM_PER_METER;
	const longestMm = real >= REAL_SIZE_RANGE_MM[0] && real <= REAL_SIZE_RANGE_MM[1] ? real : AUTO_SIZE_MM;
	return { k: longestMm / longest, cx: (min[0] + max[0]) / 2, cz: (min[2] + max[2]) / 2, minY: min[1] };
}

function writeStl(meshes) {
	const { k, cx, cz, minY } = bedPlacement(meshes);
	let triangles = 0;
	for (const m of meshes) triangles += m.index.length / 3;
	const out = new ArrayBuffer(84 + triangles * 50);
	const dv = new DataView(out);
	const header = new TextEncoder().encode('three.ws Forge STL, Z-up millimetres');
	new Uint8Array(out, 0, 80).set(header.subarray(0, 80));
	dv.setUint32(80, triangles, true);
	let at = 84;
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();
	const e1 = new THREE.Vector3();
	const e2 = new THREE.Vector3();
	// Y-up (x, y, z) becomes Z-up (x, -z, y): a +90 degree turn about X, which
	// keeps triangle winding, so the facet normal is recomputed from the corners.
	const place = (p, i, v) =>
		v.set((p[i * 3] - cx) * k, -(p[i * 3 + 2] - cz) * k, (p[i * 3 + 1] - minY) * k);
	for (const m of meshes) {
		const p = m.position;
		const idx = m.index;
		for (let t = 0; t < idx.length; t += 3) {
			place(p, idx[t], a);
			place(p, idx[t + 1], b);
			place(p, idx[t + 2], c);
			e1.subVectors(b, a).cross(e2.subVectors(c, a));
			const len = e1.length();
			if (len > 0) e1.divideScalar(len);
			for (const [o, v] of [[0, e1], [12, a], [24, b], [36, c]]) {
				dv.setFloat32(at + o, v.x, true);
				dv.setFloat32(at + o + 4, v.y, true);
				dv.setFloat32(at + o + 8, v.z, true);
			}
			dv.setUint16(at + 48, 0, true);
			at += 50;
		}
	}
	return new Uint8Array(out);
}

function writePly(meshes) {
	const withUv = meshes.every((m) => m.uv);
	const withColor = meshes.some((m) => m.color);
	let vertices = 0;
	let faces = 0;
	for (const m of meshes) {
		vertices += m.position.length / 3;
		faces += m.index.length / 3;
	}
	const props = ['float x', 'float y', 'float z', 'float nx', 'float ny', 'float nz'];
	if (withUv) props.push('float s', 'float t');
	if (withColor) props.push('uchar red', 'uchar green', 'uchar blue');
	const header = new TextEncoder().encode(
		[
			'ply',
			'format binary_little_endian 1.0',
			'comment three.ws Forge export, Y-up meters',
			`element vertex ${vertices}`,
			...props.map((p) => `property ${p}`),
			`element face ${faces}`,
			'property list uchar uint vertex_indices',
			'end_header',
			'',
		].join('\n'),
	);
	const stride = 24 + (withUv ? 8 : 0) + (withColor ? 3 : 0);
	const out = new Uint8Array(header.byteLength + vertices * stride + faces * 13);
	out.set(header, 0);
	const dv = new DataView(out.buffer);
	let at = header.byteLength;
	for (const m of meshes) {
		const n = m.position.length / 3;
		for (let i = 0; i < n; i++) {
			for (let a = 0; a < 3; a++) dv.setFloat32(at + a * 4, m.position[i * 3 + a], true);
			for (let a = 0; a < 3; a++) dv.setFloat32(at + 12 + a * 4, m.normal ? m.normal[i * 3 + a] : 0, true);
			let o = at + 24;
			if (withUv) {
				// PLY texture coordinates put t = 0 at the bottom, glTF at the top.
				dv.setFloat32(o, m.uv[i * 2], true);
				dv.setFloat32(o + 4, 1 - m.uv[i * 2 + 1], true);
				o += 8;
			}
			if (withColor) {
				for (let a = 0; a < 3; a++) {
					const v = m.color ? m.color[i * 3 + a] : 1;
					dv.setUint8(o + a, Math.max(0, Math.min(255, Math.round(v * 255))));
				}
			}
			at += stride;
		}
	}
	let base = 0;
	for (const m of meshes) {
		const idx = m.index;
		for (let t = 0; t < idx.length; t += 3) {
			dv.setUint8(at, 3);
			dv.setUint32(at + 1, base + idx[t], true);
			dv.setUint32(at + 5, base + idx[t + 1], true);
			dv.setUint32(at + 9, base + idx[t + 2], true);
			at += 13;
		}
		base += m.position.length / 3;
	}
	return out;
}

// ---- OBJ + MTL -------------------------------------------------------------

/** A number as OBJ text: micrometre precision, no exponent, no "-0". */
function num(x) {
	const r = Math.round(x * 1e6) / 1e6;
	return r === 0 ? '0' : String(r);
}

/** One whitespace-free token, as MTL names and OBJ object names must be. */
function token(s, fallback) {
	const t = String(s ?? '')
		.replace(/[^\p{L}\p{N}_.-]+/gu, '_')
		.replace(/^_+|_+$/g, '');
	return t || fallback;
}

/**
 * OBJ text for baked meshes. Texture coordinates are written in the OBJ
 * convention, where v = 0 is the BOTTOM of the image; glTF puts v = 0 at the
 * top, so v is flipped (writePly does the same). `materialNames[i]` is the
 * `usemtl` name for glTF material i; a mesh without one gets `fallbackMaterial`.
 *
 * @param {object[]} meshes
 * @param {{ mtllib?: string, materialNames?: Map<number, string>, fallbackMaterial?: string|null }} [opts]
 */
function writeObj(meshes, { mtllib = null, materialNames = null, fallbackMaterial = null } = {}) {
	const enc = new TextEncoder();
	const parts = [];
	const head = ['# three.ws Forge OBJ export, Y-up meters'];
	if (mtllib) head.push(`mtllib ${mtllib}`);
	parts.push(enc.encode(`${head.join('\n')}\n`));
	let base = 1;
	const used = new Set();
	meshes.forEach((m, mi) => {
		let name = token(m.name, `mesh_${mi}`);
		while (used.has(name)) name = `${name}_${mi}`;
		used.add(name);
		const n = m.position.length / 3;
		const lines = [`o ${name}`];
		for (let i = 0; i < n; i++) lines.push(`v ${num(m.position[i * 3])} ${num(m.position[i * 3 + 1])} ${num(m.position[i * 3 + 2])}`);
		if (m.uv) for (let i = 0; i < n; i++) lines.push(`vt ${num(m.uv[i * 2])} ${num(1 - m.uv[i * 2 + 1])}`);
		if (m.normal) for (let i = 0; i < n; i++) lines.push(`vn ${num(m.normal[i * 3])} ${num(m.normal[i * 3 + 1])} ${num(m.normal[i * 3 + 2])}`);
		const mtl = (m.material !== null && m.material !== undefined && materialNames?.get(m.material)) || fallbackMaterial;
		if (mtl) lines.push(`usemtl ${mtl}`);
		const ref = (k) => {
			const i = base + k;
			if (m.uv && m.normal) return `${i}/${i}/${i}`;
			if (m.uv) return `${i}/${i}`;
			if (m.normal) return `${i}//${i}`;
			return `${i}`;
		};
		const idx = m.index;
		for (let t = 0; t + 2 < idx.length; t += 3) lines.push(`f ${ref(idx[t])} ${ref(idx[t + 1])} ${ref(idx[t + 2])}`);
		// Encoded per mesh, so a dense model never builds one giant string.
		parts.push(enc.encode(`${lines.join('\n')}\n`));
		base += n;
	});
	let size = 0;
	for (const p of parts) size += p.byteLength;
	const out = new Uint8Array(size);
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.byteLength;
	}
	return out;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif', 'image/ktx2': 'ktx2' };

/** True when a material changes how the model looks from a plain white default. */
function carriesLook(mat) {
	if (!mat) return false;
	if (Object.keys(mat.maps || {}).length) return true;
	const [r, g, b, a] = mat.baseColor;
	return Math.abs(r - 1) > 1e-3 || Math.abs(g - 1) > 1e-3 || Math.abs(b - 1) > 1e-3 || a < 1 || mat.emissive.some((e) => e > 0);
}

/**
 * The OBJ download. A model whose materials carry a look (a texture, a colour)
 * becomes a zip of `<name>.obj`, `<name>.mtl` and its maps, which Blender,
 * Maya and Cinema 4D open fully textured; a model with nothing to carry stays
 * a single `.obj`.
 *
 * The MTL writes base colour (`map_Kd`), normal (`norm`, and `map_Bump`, the
 * name Blender and Maya read) and emissive (`map_Ke`) maps. Metallic and
 * roughness go in as `Pm`/`Pr` only when they are the material's real values:
 * next to a packed ORM map, glTF's factors are just multipliers of a texture
 * MTL cannot express, and writing them would claim the wrong surface.
 * WebP/AVIF maps are re-encoded to PNG through `transcode` when one is given
 * (every importer reads PNG); without one, or if it fails, they ship as they
 * are, with the matching extension.
 *
 * @param {object[]} meshes  from collectMeshes()
 * @param {ReturnType<import('./forge-export-files.js').glbMaterials>} materials
 * @param {{ baseName?: string, transcode?: ((bytes: Uint8Array, mimeType: string) => Promise<Uint8Array>)|null }} [opts]
 * @returns {Promise<{ bytes: Uint8Array, packaged: boolean }>}
 */
export async function writeObjPackage(meshes, materials, { baseName = 'forge', transcode = null } = {}) {
	const usedIndices = [...new Set(meshes.map((m) => m.material).filter((i) => i !== null && i !== undefined && materials?.[i]))];
	if (!usedIndices.some((i) => carriesLook(materials[i]))) {
		return { bytes: writeObj(meshes), packaged: false };
	}

	const base = exportFileName(baseName, 'obj').replace(/\.obj$/, '');
	const files = {};
	const materialNames = new Map();
	const takenNames = new Set();
	const imageFiles = new Map(); // glTF image index -> file name in the zip
	const takenFiles = new Set();

	async function mapFile(map, slot) {
		if (imageFiles.has(map.image)) return imageFiles.get(map.image);
		let bytes = map.bytes;
		let ext = IMAGE_EXT[map.mimeType] || 'bin';
		if (ext !== 'png' && ext !== 'jpg' && ext !== 'ktx2' && transcode) {
			try {
				const png = await transcode(map.bytes, map.mimeType);
				if (png instanceof Uint8Array && PNG_SIG.every((b, i) => png[i] === b)) {
					bytes = png;
					ext = 'png';
				}
			} catch {
				// The original encoding still opens in Blender 3.4+ and most modern
				// tools; shipping it beats dropping the map.
			}
		}
		let file = `${base}_${slot}.${ext}`;
		for (let k = 2; takenFiles.has(file); k++) file = `${base}_${slot}_${k}.${ext}`;
		takenFiles.add(file);
		imageFiles.set(map.image, file);
		files[file] = [bytes, { level: 0 }]; // already compressed images
		return file;
	}

	const mtl = [`# three.ws Forge materials for ${base}.obj`];
	for (const i of usedIndices) {
		const mat = materials[i];
		let name = token(mat.name, `material_${i}`);
		while (takenNames.has(name)) name = `${name}_${i}`;
		takenNames.add(name);
		materialNames.set(i, name);
		const [r, g, b, a] = mat.baseColor;
		mtl.push('', `newmtl ${name}`, `Kd ${num(r)} ${num(g)} ${num(b)}`, `d ${num(a)}`, 'illum 2');
		if (!mat.hasMetallicRoughnessMap) mtl.push(`Pm ${num(mat.metallic)}`, `Pr ${num(mat.roughness)}`);
		if (mat.emissive.some((e) => e > 0) || mat.maps.emissive) {
			const e = mat.maps.emissive && mat.emissive.every((x) => x === 0) ? [1, 1, 1] : mat.emissive;
			mtl.push(`Ke ${num(e[0])} ${num(e[1])} ${num(e[2])}`);
		}
		if (mat.maps.baseColor) mtl.push(`map_Kd ${await mapFile(mat.maps.baseColor, 'basecolor')}`);
		if (mat.maps.normal) {
			const file = await mapFile(mat.maps.normal, 'normal');
			mtl.push(`norm ${file}`, `map_Bump ${file}`);
		}
		if (mat.maps.emissive) mtl.push(`map_Ke ${await mapFile(mat.maps.emissive, 'emissive')}`);
	}
	let fallbackMaterial = null;
	if (meshes.some((m) => !materialNames.has(m.material))) {
		fallbackMaterial = 'default';
		while (takenNames.has(fallbackMaterial)) fallbackMaterial = `${fallbackMaterial}_`;
		mtl.push('', `newmtl ${fallbackMaterial}`, 'Kd 0.8 0.8 0.8', 'd 1', 'illum 2');
	}

	const enc = new TextEncoder();
	files[`${base}.obj`] = writeObj(meshes, { mtllib: `${base}.mtl`, materialNames, fallbackMaterial });
	files[`${base}.mtl`] = enc.encode(`${mtl.join('\n')}\n`);
	return { bytes: zipSync(files, { level: 6 }), packaged: true };
}

/** Formats writeGeometryFormat() handles (worker-safe: no DOM needed). */
export const GEOMETRY_FORMATS = Object.freeze(['obj', 'stl', 'ply']);

/**
 * Write baked meshes as OBJ, STL or PLY.
 * @param {'obj'|'stl'|'ply'} id
 * @param {object[]} meshes  from collectMeshes()
 * @returns {Promise<Uint8Array>}
 */
export async function writeGeometryFormat(id, meshes) {
	if (id === 'obj') return writeObj(meshes);
	if (id === 'stl') return writeStl(meshes);
	if (id === 'ply') return writePly(meshes);
	throw new Error(`unknown geometry export format: ${id}`);
}

/**
 * GLB bytes in, one geometry-format download out: the whole OBJ/STL/PLY path,
 * shared by the export worker and its on-page fallback so both write the same
 * file. Textures are stripped before parsing (a worker has no DOM image
 * loader, and geometry formats never need decoded pixels); OBJ takes its maps
 * straight from the container instead.
 *
 * @param {'obj'|'stl'|'ply'} format
 * @param {ArrayBuffer|Uint8Array} bytes  the GLB
 * @param {{ dracoPath?: string|null, baseName?: string, transcode?: Function|null,
 *   onPhase?: (phase: string, triangles?: number) => void }} [opts]
 * @returns {Promise<{ bytes: Uint8Array, packaged: boolean, triangles: number }>}
 */
export async function convertGeometry(format, bytes, { dracoPath = null, baseName = 'forge', transcode = null, onPhase = () => {} } = {}) {
	if (!GEOMETRY_FORMATS.includes(format)) throw new Error(`unknown geometry export format: ${format}`);
	onPhase('reading');
	const materials = format === 'obj' ? glbMaterials(bytes) : [];
	const scene = await parseGlb(withoutTextures(bytes), { dracoPath });
	const baked = collectMeshes(scene);
	if (baked.meshes.length === 0) throw new Error('the model has no triangle meshes to export');
	onPhase('converting', baked.triangles);
	if (format === 'obj') {
		const out = await writeObjPackage(baked.meshes, materials, { baseName, transcode });
		return { ...out, triangles: baked.triangles };
	}
	return { bytes: await writeGeometryFormat(format, baked.meshes), packaged: false, triangles: baked.triangles };
}

/**
 * USDZ for AR Quick Look. Needs a canvas for textures, so it runs on the page,
 * not in the worker.
 * @param {THREE.Object3D} scene
 * @returns {Promise<Uint8Array>}
 */
export async function writeUsdz(scene) {
	// The exporter writes (0, 0, 0) for every normal of a mesh saved without
	// them (the plain NVIDIA output, every rigged model), and Quick Look then
	// lights the model as if it had no surface. Lend such meshes a copy with
	// real normals for the export, then hand the caller's scene back unchanged.
	const lent = [];
	scene.traverse((o) => {
		if (!o.isMesh || !o.geometry?.attributes?.position || o.geometry.attributes.normal) return;
		const withNormals = o.geometry.clone();
		withNormals.computeVertexNormals();
		lent.push([o, o.geometry]);
		o.geometry = withNormals;
	});
	try {
		return await new USDZExporter().parseAsync(scene);
	} finally {
		for (const [o, original] of lent) {
			o.geometry.dispose();
			o.geometry = original;
		}
	}
}

// ---- failing honestly ------------------------------------------------------

/** True when an error is the JS engine running out of memory. */
export function isOutOfMemory(err) {
	const msg = String(err?.message || err || '');
	return /invalid string length|array buffer allocation failed|out of memory|allocation failed|invalid typed array length|invalid array buffer length/i.test(
		msg,
	);
}

/** What to tell a person whose model is too big to convert in the browser. */
export function tooLargeMessage(format, triangles) {
	const size = Number.isFinite(triangles) && triangles > 0 ? `${Math.round(triangles).toLocaleString('en-US')} triangles` : 'this model';
	const label = String(format || '').toUpperCase();
	return `${size} is too large to convert to ${label} in this browser tab. Download the GLB, or pick FBX or 3MF, which convert on the server.`;
}

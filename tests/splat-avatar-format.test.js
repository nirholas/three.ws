// THREEWS_splat_avatar container (src/splat-avatar/format.js), the VRM-to-plain
// glTF step of the .gvrm loader, the PLY helpers, URL/extension detection, and
// the guards that keep the mesh realism passes off splat avatars.
//
// The proxy GLB and PLY here are built byte by byte in the test, so every
// assertion can name the exact value it expects. The loader on a real .gvrm
// sample is covered in splat-avatar-sample.test.js.

import { describe, it, expect } from 'vitest';
import { Group, Matrix4, Mesh, MeshStandardMaterial, BoxGeometry, Quaternion, Vector3 } from 'three';
import {
	SPLAT_AVATAR_EXTENSION,
	SPLAT_AVATAR_VERSION,
	SPLAT_MIME_PLY,
	detectSplatMimeType,
	hasSplatAvatarExtension,
	isSplatAvatarGlb,
	parseSplatAvatarGlb,
	payloadSplatCount,
	readGlb,
	writeGlb,
	writeSplatAvatarGlb,
} from '../src/splat-avatar/format.js';
import { isGvrmUrl } from '../src/splat-avatar/detect.js';
import { filterPlyRows, parsePlyHeader, plainGltfFromVrm, readPlyCenters } from '../src/splat-avatar/gvrm.js';
import { applyAvatarMaterialRealism, looksLikeAvatarMesh } from '../src/shared/avatar-material-realism.js';
import { applyRealismFeatures } from '../src/shared/realism/registry.js';

const PLY_PROPS = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];

// A binary little-endian 3DGS PLY with float32 rows.
function makePly(rows) {
	const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${rows.length}\n${PLY_PROPS.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
	const head = new TextEncoder().encode(header);
	const out = new Uint8Array(head.length + rows.length * PLY_PROPS.length * 4);
	out.set(head);
	const view = new DataView(out.buffer);
	rows.forEach((row, i) => {
		PLY_PROPS.forEach((p, k) => view.setFloat32(head.length + (i * PLY_PROPS.length + k) * 4, row[p] ?? 0, true));
	});
	return out;
}

const SPLATS = [
	{ x: 0, y: 1, z: 0, opacity: 2, scale_0: -4, scale_1: -4, scale_2: -4, rot_0: 1 },
	{ x: 0.1, y: 1.5, z: 0.05, opacity: 1, scale_0: -5, scale_1: -4.5, scale_2: -4, rot_0: 1 },
	{ x: -0.1, y: 1.7, z: 0, opacity: 0.5, scale_0: -3, scale_1: -3, scale_2: -6, rot_0: 1 },
];

// A three-joint skinned proxy named the way Mixamo exports it, so the writer's
// canonicalization (glb-canonicalize.js) has real work to do.
function makeProxyGlb() {
	const ibm = new Float32Array(48);
	for (let j = 0; j < 3; j++) ibm.set(new Matrix4().makeTranslation(0, -[0, 1, 1.6][j], 0).toArray(), j * 16);
	const json = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [
			{ name: 'mixamorig:Hips', translation: [0, 1, 0], children: [1] },
			{ name: 'mixamorig:Spine', translation: [0, 0.3, 0], children: [2] },
			{ name: 'mixamorig:Head', translation: [0, 0.3, 0] },
		],
		skins: [{ joints: [0, 1, 2], inverseBindMatrices: 0 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'MAT4' }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ibm.byteLength }],
		buffers: [{ byteLength: ibm.byteLength }],
	};
	return writeGlb(json, new Uint8Array(ibm.buffer));
}

function bindings() {
	const joints = Uint8Array.from([0, 0, 0, 0, 1, 2, 0, 0, 2, 0, 0, 0]);
	const weights = Uint8Array.from([255, 0, 0, 0, 200, 55, 0, 0, 255, 0, 0, 0]);
	return { joints, weights };
}

function writeSample(extra = {}) {
	const { joints, weights } = bindings();
	return writeSplatAvatarGlb({
		glb: makeProxyGlb(),
		splatBytes: makePly(SPLATS),
		joints,
		weights,
		splatMatrix: new Matrix4().makeTranslation(0, 0.25, 0).toArray(),
		binding: { style: 'bone4', source: 'gvrm-vertex' },
		source: { name: 'unit fixture', licence: 'CC0-1.0' },
		...extra,
	});
}

describe('THREEWS_splat_avatar round trip', () => {
	it('writes a version 1 extension that parses back to the same payload and bindings', () => {
		const glb = writeSample();
		expect(isSplatAvatarGlb(glb)).toBe(true);
		const parsed = parseSplatAvatarGlb(glb);
		expect(parsed.ext.version).toBe(SPLAT_AVATAR_VERSION);
		expect(parsed.ext.version).toBe(1);
		expect(parsed.splatMimeType).toBe(SPLAT_MIME_PLY);
		expect(parsed.count).toBe(3);
		expect([...parsed.splatBytes]).toEqual([...makePly(SPLATS)]);
		expect([...parsed.joints]).toEqual([...bindings().joints]);
		expect([...parsed.weights]).toEqual([...bindings().weights]);
		expect(parsed.splatMatrix[13]).toBeCloseTo(0.25, 6);
		expect(parsed.restMatrices).toBeNull();
		expect(parsed.ext.binding).toEqual({ style: 'bone4', source: 'gvrm-vertex' });
		expect(parsed.ext.source).toMatchObject({ name: 'unit fixture', licence: 'CC0-1.0' });
	});

	it('lists the extension as used, never required, so any glTF tool still opens the proxy', () => {
		const { json } = readGlb(writeSample());
		expect(json.extensionsUsed).toContain(SPLAT_AVATAR_EXTENSION);
		expect(json.extensionsRequired || []).not.toContain(SPLAT_AVATAR_EXTENSION);
		expect(hasSplatAvatarExtension(json)).toBe(true);
	});

	it('canonicalizes the rig so the clip library drives it unchanged', () => {
		const { json } = readGlb(writeSample());
		expect(json.skins[0].joints.map((i) => json.nodes[i].name)).toEqual(['Hips', 'Spine', 'Head']);
	});

	it('keeps restMatrices when given', () => {
		const rest = new Float32Array(48);
		for (let j = 0; j < 3; j++) rest.set(new Matrix4().makeTranslation(0, [1, 1.3, 1.6][j], 0).toArray(), j * 16);
		const parsed = parseSplatAvatarGlb(writeSample({ restMatrices: rest }));
		expect([...parsed.restMatrices]).toEqual([...rest]);
	});

	it('rejects weights that do not sum to 255', () => {
		const { joints } = bindings();
		const weights = Uint8Array.from([255, 0, 0, 0, 200, 50, 0, 0, 255, 0, 0, 0]);
		expect(() => writeSample({ joints, weights })).toThrow(/do not sum to 255/);
	});

	it('rejects a joint index beyond the skin', () => {
		const { weights } = bindings();
		const joints = Uint8Array.from([0, 0, 0, 0, 1, 3, 0, 0, 2, 0, 0, 0]);
		expect(() => writeSample({ joints, weights })).toThrow(/references joint 3 of 3/);
	});

	it('rejects bindings whose length disagrees with the payload count', () => {
		expect(() => writeSample({ joints: new Uint8Array(8), weights: new Uint8Array(8) })).toThrow(/Uint8Array of 12/);
	});

	it('refuses a version it does not read', () => {
		const { json, bin } = readGlb(writeSample());
		json.extensions[SPLAT_AVATAR_EXTENSION].version = 2;
		const bumped = writeGlb(json, bin);
		expect(isSplatAvatarGlb(bumped)).toBe(false);
		expect(() => parseSplatAvatarGlb(bumped)).toThrow(/version 2 is not supported/);
	});

	it('refuses a count that disagrees with the payload header', () => {
		const { json, bin } = readGlb(writeSample());
		json.extensions[SPLAT_AVATAR_EXTENSION].splats.count = 4;
		expect(() => parseSplatAvatarGlb(writeGlb(json, bin))).toThrow(/payload holds 3 splats/);
	});
});

describe('payload detection', () => {
	it('detects PLY and SPZ by their leading bytes and counts PLY splats from the header', () => {
		const ply = makePly(SPLATS);
		expect(detectSplatMimeType(ply)).toBe(SPLAT_MIME_PLY);
		expect(detectSplatMimeType(Uint8Array.from([0x1f, 0x8b, 8, 0]))).toBe('application/x-spz');
		expect(detectSplatMimeType(Uint8Array.from([1, 2, 3, 4]))).toBeNull();
		expect(payloadSplatCount(ply, SPLAT_MIME_PLY)).toBe(3);
	});

	it('routes .gvrm URLs to the loader, with or without a query string', () => {
		expect(isGvrmUrl('/a/b/avatar.gvrm')).toBe(true);
		expect(isGvrmUrl('https://x.test/avatar.GVRM?v=2')).toBe(true);
		expect(isGvrmUrl('/a/avatar.glb')).toBe(false);
		expect(isGvrmUrl('/a/gvrm/avatar.vrm')).toBe(false);
	});

	it('detects the extension only on glTF JSON that carries it', () => {
		expect(hasSplatAvatarExtension(null)).toBe(false);
		expect(hasSplatAvatarExtension({ extensions: {} })).toBe(false);
	});
});

describe('PLY helpers', () => {
	it('parses the header, reads centres and filters rows', () => {
		const ply = makePly(SPLATS);
		const header = parsePlyHeader(ply);
		expect(header.count).toBe(3);
		expect(header.stride).toBe(PLY_PROPS.length * 4);
		expect([...readPlyCenters(ply, header)]).toEqual([0, 1, 0, 0.1, 1.5, 0.05, -0.1, 1.7, 0].map(Math.fround));

		const kept = filterPlyRows(ply, Uint32Array.from([2, 0]), header);
		expect(parsePlyHeader(kept).count).toBe(2);
		expect([...readPlyCenters(kept)]).toEqual([-0.1, 1.7, 0, 0, 1, 0].map(Math.fround));

		const moved = filterPlyRows(ply, Uint32Array.from([1]), header, Float32Array.from([9, 9, 9, 4, 5, 6, 9, 9, 9]));
		expect([...readPlyCenters(moved)]).toEqual([4, 5, 6]);
	});

	it('refuses ASCII and truncated files', () => {
		const ascii = new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n0\n');
		expect(() => parsePlyHeader(ascii)).toThrow(/binary little-endian/);
		const ply = makePly(SPLATS);
		expect(() => parsePlyHeader(ply.subarray(0, ply.length - 4))).toThrow(/truncated/);
	});
});

describe('plainGltfFromVrm', () => {
	const vrm = () => ({
		asset: { version: '2.0' },
		extensionsUsed: ['VRM', 'VRMC_springBone', 'KHR_texture_transform', 'KHR_materials_emissive_strength'],
		extensionsRequired: ['KHR_texture_transform'],
		extensions: { VRM: { humanoid: {} }, VRMC_springBone: {} },
		scene: 0,
		scenes: [{ nodes: [0, 1] }],
		nodes: [
			{ name: 'Root', translation: [0, 0, 0.5], children: [2], extensions: { VRMC_node_constraint: {} } },
			{ name: 'Body', mesh: 0, skin: 0 },
			{ name: 'Hips', translation: [0, 1, 0] },
		],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 2 }] }],
		materials: [{ name: 'a', extensions: { VRMC_materials_mtoon: {} } }, { name: 'b' }, { name: 'c' }],
		textures: [{ source: 0 }],
		images: [{ uri: 'skin.png' }],
		samplers: [{}],
	});

	it('strips every VRM extension and replaces the template materials with one proxy material', () => {
		const out = plainGltfFromVrm(vrm());
		expect(out.extensions).toBeUndefined();
		expect(out.extensionsUsed).toEqual(['KHR_materials_emissive_strength']);
		expect(out.extensionsRequired).toBeUndefined();
		expect(out.nodes[0].extensions).toBeUndefined();
		expect(out.materials).toHaveLength(1);
		expect(out.materials[0].name).toBe('splat_avatar_proxy');
		expect(out.meshes[0].primitives[0].material).toBe(0);
		expect(out.textures).toBeUndefined();
		expect(out.images).toBeUndefined();
		expect(out.samplers).toBeUndefined();
	});

	it('does not touch its input', () => {
		const input = vrm();
		const before = JSON.stringify(input);
		plainGltfFromVrm(input, true);
		expect(JSON.stringify(input)).toBe(before);
	});

	it('turns VRM 0 avatars to face +Z by rotating only the scene roots half a turn', () => {
		const out = plainGltfFromVrm(vrm(), true);
		const q = new Quaternion().fromArray(out.nodes[0].rotation);
		const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
		expect(Math.abs(q.dot(expected))).toBeCloseTo(1, 6);
		// The root's offset turns with it: (0, 0, 0.5) becomes (0, 0, -0.5).
		expect(out.nodes[0].translation[2]).toBeCloseTo(-0.5, 6);
		expect(Math.abs(new Quaternion().fromArray(out.nodes[1].rotation).dot(expected))).toBeCloseTo(1, 6);
		// Joint-local transforms below the roots are left alone.
		expect(out.nodes[2]).toEqual({ name: 'Hips', translation: [0, 1, 0] });
	});
});

describe('realism passes skip splat avatars', () => {
	function avatarScene() {
		const root = new Group();
		const body = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'Wolf3D_Skin' }));
		body.name = 'Wolf3D_Body';
		root.add(body);
		return { root, body };
	}

	it('applies to an ordinary avatar mesh (control)', () => {
		const { root } = avatarScene();
		expect(looksLikeAvatarMesh(root)).toBe(true);
		expect(applyAvatarMaterialRealism(root).skin).toBeGreaterThan(0);
	});

	it('leaves a splat avatar proxy alone without throwing', () => {
		const { root, body } = avatarScene();
		root.userData.splatAvatar = true;
		const material = body.material;
		expect(looksLikeAvatarMesh(root)).toBe(false);
		expect(applyAvatarMaterialRealism(root)).toEqual({ skin: 0, eye: 0, hair: 0, teeth: 0 });
		expect(applyRealismFeatures(root, { skinDetail: true, eyes: true, sss: true }, { backend: 'webgl' })).toBe(0);
		expect(body.material).toBe(material);
	});
});

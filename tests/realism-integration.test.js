// Integration of the whole render-realism stack (orders 888 to 892) on real
// avatar files. Each feature has its own unit suite; this one loads the
// default avatar, the parametric template and the MHR template through the
// real GLTFLoader, runs the viewer's own two passes (base material realism,
// then the feature registry), and walks every combination of the four realism
// keys on the SAME loaded avatar, in an order that switches features both on
// and off. After every step the patches on every material must match the
// switches exactly: nothing left behind by a feature that was turned off,
// nothing on a mesh class the feature does not own, and a distinct program
// cache key per patch set so three.js never reuses a stale shader.
//
// Textures are stripped from the GLB before parsing (node has no image
// decoder); meshes, names, materials and the BIN chunk are the real file,
// meshopt-decoded with the decoder the viewer itself uses.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Color, MeshPhysicalMaterial, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { applyAvatarMaterialRealism, classifyAvatarNode, looksLikeAvatarMesh } from '../src/shared/avatar-material-realism.js';
import { applyRealismFeatures, listRealismFeatures, registerRealismFeature } from '../src/shared/realism/features.js';
import { resolveRealismOptions, REALISM_KEYS } from '../src/shared/realism/options.js';
import { listMaterialPatches } from '../src/shared/realism/material-hooks.js';
import { applySkinDetailNodes } from '../src/shared/realism/skin-detail-tsl.js';
import { copyToNodeMaterial } from '../src/shared/realism/node-material-copy.js';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { skinSssTslFeature, skinSssSource } from '../src/shared/realism/skin-sss-tsl.js';
import * as tsl from 'three/tsl';

// `classes` is the set of realism classes each file really contains, read from
// its mesh and material names: a template whose eyes or hair silently fall
// through the classifier ships without that feature.
const AVATARS = [
	{ name: 'viewer default (cz)', path: 'public/avatars/cz.glb', classes: ['skin'] },
	{ name: 'wolf3d default', path: 'public/avatars/default.glb', classes: ['skin', 'eye', 'hair', 'teeth'] },
	{ name: 'parametric', path: 'public/avatars/parametric-base.glb', classes: ['skin', 'eye', 'teeth'] },
	{ name: 'mhr', path: 'workers/avatar-reconstruction/templates/mhr.glb', classes: ['skin', 'eye', 'teeth'] },
];

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;

// Rewrite the GLB JSON chunk without images/textures/samplers and without the
// material slots that point at them. The BIN chunk is kept byte for byte.
function stripTextures(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
	const jsonLen = view.getUint32(12, true);
	if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error('first chunk is not JSON');
	const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
	delete json.images;
	delete json.textures;
	delete json.samplers;
	const dropTextureRefs = (obj) => {
		if (!obj || typeof obj !== 'object') return;
		for (const k of Object.keys(obj)) {
			const v = obj[k];
			if (v && typeof v === 'object' && 'index' in v && /texture$/i.test(k)) delete obj[k];
			else dropTextureRefs(v);
		}
	};
	for (const m of json.materials || []) dropTextureRefs(m);
	if (json.extensionsUsed) {
		json.extensionsUsed = json.extensionsUsed.filter((e) => !/texture|KHR_texture_basisu|EXT_texture_webp/.test(e));
	}
	if (json.extensionsRequired) {
		json.extensionsRequired = json.extensionsRequired.filter((e) => !/texture/.test(e));
	}
	let text = JSON.stringify(json);
	while (text.length % 4) text += ' ';
	const jsonBytes = new TextEncoder().encode(text);
	const rest = bytes.subarray(20 + jsonLen);
	const out = new Uint8Array(12 + 8 + jsonBytes.length + rest.length);
	const ov = new DataView(out.buffer);
	ov.setUint32(0, GLB_MAGIC, true);
	ov.setUint32(4, 2, true);
	ov.setUint32(8, out.length, true);
	ov.setUint32(12, jsonBytes.length, true);
	ov.setUint32(16, CHUNK_JSON, true);
	out.set(jsonBytes, 20);
	out.set(rest, 20 + jsonBytes.length);
	return out.buffer;
}

function loadAvatar(path) {
	const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), path)));
	return new Promise((res, rej) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(stripTextures(bytes), '', (g) => res(g.scene), rej));
}

// Mirrors Viewer._syncRealism on the WebGL2 backend: the base pass drops the
// sheen stand-in only when the scattering pass really runs.
function syncRealism(root, resolved) {
	applyAvatarMaterialRealism(root, { sss: resolved.sss });
	applyRealismFeatures(root, resolved, { backend: 'webgl', msaa: 4 });
}

function materialsByClass(root) {
	const out = [];
	root.traverse((node) => {
		if (!node.isMesh || !node.material) return;
		for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
			out.push({ node, material, cls: classifyAvatarNode({ name: node.name, material }) });
		}
	});
	return out;
}

// What the registry should have installed on a material of class `cls` for
// the switches `combo`: every feature whose class and key match.
function expectedPatches(cls, combo, features) {
	return features
		.filter((f) => f.backends.includes('webgl') && f.classes.includes(cls) && combo[f.key])
		.map((f) => f.id)
		.sort();
}

// Every 4-bit combination, in Gray-code order (each step flips exactly one key,
// so every feature is switched both on and off against every other state),
// then back to all-on and all-off.
function grayCombos() {
	const combos = [];
	for (let i = 0; i < 16; i++) {
		const g = i ^ (i >> 1);
		combos.push(Object.fromEntries(REALISM_KEYS.map((k, bit) => [k, !!(g & (1 << bit))])));
	}
	return combos;
}

const label = (combo) => REALISM_KEYS.filter((k) => combo[k]).join(',') || 'off';

describe.each(AVATARS)('realism stack on the $name avatar', ({ path, classes: expectedClasses }) => {
	let root;
	const present = existsSync(resolve(process.cwd(), path));

	beforeAll(async () => {
		if (present) root = await loadAvatar(path);
	}, 60000);

	it('is a real avatar file the viewer would run the realism pass on', () => {
		expect(present).toBe(true);
		expect(looksLikeAvatarMesh(root)).toBe(true);
		const classes = new Set(materialsByClass(root).map((m) => m.cls));
		expect(classes.has('skin')).toBe(true);
	});

	it('classifies every eye, hair, skin and teeth mesh the file contains', () => {
		const classes = [...new Set(materialsByClass(root).map((m) => m.cls).filter(Boolean))].sort();
		expect(classes).toEqual([...expectedClasses].sort());
	});

	it('installs exactly the switched-on patches for all 16 combinations, in both directions', () => {
		const features = listRealismFeatures();
		const keysSeen = new Map();
		for (const combo of [...grayCombos(), REALISM_KEYS.reduce((o, k) => ({ ...o, [k]: true }), {}), {}]) {
			const resolved = resolveRealismOptions(Object.keys(combo).length ? combo : 'off');
			// An object with explicit false keys is the same input the Viewer accepts.
			for (const k of REALISM_KEYS) expect(resolved[k]).toBe(!!combo[k]);
			syncRealism(root, resolved);
			for (const { node, material, cls } of materialsByClass(root)) {
				const got = listMaterialPatches(material).sort();
				const want = cls ? expectedPatches(cls, resolved, features) : [];
				expect(got, `${label(resolved)}: ${node.name} (${cls || 'unclassified'})`).toEqual(want);
				if (got.length) {
					const key = String(material.customProgramCacheKey());
					const sig = `${material.type}:${got.join('+')}`;
					// Same patch set -> same key; different patch sets never collide.
					for (const [otherSig, otherKey] of keysSeen) {
						if (otherSig.split(':')[0] !== material.type) continue;
						if (otherSig === sig) continue;
						expect(key, `${sig} vs ${otherSig}`).not.toBe(otherKey);
					}
					if (!keysSeen.has(sig)) keysSeen.set(sig, key);
				}
			}
		}
	});

	it('leaves no patch at all after realism="off"', () => {
		syncRealism(root, resolveRealismOptions(undefined));
		syncRealism(root, resolveRealismOptions('off'));
		for (const { material } of materialsByClass(root)) expect(listMaterialPatches(material)).toEqual([]);
	});

	it('runs every chained patch on one compile without a patch dropping another', () => {
		syncRealism(root, resolveRealismOptions(undefined));
		for (const { material, cls } of materialsByClass(root)) {
			const ids = listMaterialPatches(material);
			if (ids.length < 2) continue;
			const shader = {
				vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>\n#include <worldpos_vertex>\nvoid main(){}',
				fragmentShader:
					'#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>\n#include <lights_fragment_begin>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <opaque_fragment>\nvoid main(){}',
				uniforms: {},
				defines: {},
			};
			const before = shader.fragmentShader + shader.vertexShader;
			material.onBeforeCompile(shader, {});
			expect(shader.fragmentShader + shader.vertexShader, `${cls}: ${ids.join('+')}`).not.toBe(before);
		}
	});
});

// The WebGPU backend swaps a slot for a node material instead of patching it,
// and the viewer re-runs both passes on every realism change (the <agent-3d>
// realism attribute, Viewer.setRealism). Each re-sync must leave the swapped
// slot exactly as the feature built it.
describe('realism stack on WebGPU, re-synced on every switch change', () => {
	const nodeLib = { tsl, MeshPhysicalNodeMaterial };
	nodeLib.applySkinDetail = (material, mesh, ctx) => applySkinDetailNodes(material, mesh, ctx, nodeLib);
	const hasFeature = (id) => listRealismFeatures().some((f) => f.id === id && f.backends.includes('webgpu'));
	let root;

	beforeAll(async () => {
		registerRealismFeature(skinSssTslFeature);
		root = await loadAvatar('public/avatars/default.glb');
	}, 60000);

	function syncWebGPU(resolved) {
		applyAvatarMaterialRealism(root, { sss: resolved.sss });
		applyRealismFeatures(root, resolved, { backend: 'webgpu', nodeLib, msaa: 4 });
	}

	it('swaps exactly the switched-on slots and keeps each swapped slot as the feature built it', async () => {
		expect(hasFeature('skin-detail') && hasFeature('hair-shading') && hasFeature('eye-shading')).toBe(true);
		const warn = vi.spyOn(console, 'warn');
		const built = new Map(); // hair node material -> the values the hair feature set on it
		for (const combo of [...grayCombos(), {}]) {
			const resolved = resolveRealismOptions(Object.keys(combo).length ? combo : 'off');
			syncWebGPU(resolved);
			await vi.waitFor(() => {
				for (const { material, cls } of materialsByClass(root)) {
					if (cls === 'eye') expect(!!material.userData?.eyeShadingTSL).toBe(resolved.eyes);
				}
			});
			for (const { node, material, cls } of materialsByClass(root)) {
				const where = `${label(resolved)}: ${node.name}`;
				if (cls === 'skin') {
					expect(!!material.userData?.skinDetailNode, where).toBe(resolved.skinDetail);
					expect(!!skinSssSource(material), where).toBe(resolved.sss);
					if (resolved.sss) expect(material.sheen, where).toBeCloseTo(0.08);
				}
				if (cls !== 'hair') continue;
				expect(!!material.userData?.hairShadingNode, where).toBe(resolved.hair);
				if (!resolved.hair) continue;
				const look = { sheen: material.sheen, sheenRoughness: material.sheenRoughness, side: material.side };
				if (!built.has(material)) built.set(material, look);
				expect(look, where).toEqual(built.get(material));
			}
		}
		expect(built.size).toBeGreaterThan(0);
		// No deprecation or fallback warning from any swap (the console must stay clean).
		expect(warn.mock.calls.map((c) => c.join(' '))).toEqual([]);
		warn.mockRestore();
	});
});

// A lost WebGPU device moves the viewer onto a fresh WebGL2 renderer with the
// avatar already loaded (Viewer._fallBackToWebGL). The node materials the
// WebGPU features swapped in cannot be drawn by WebGLRenderer, and the hair
// coverage choice was made for the WebGPU pipeline's sample count. Re-syncing
// on the new backend must put every original back, patch it the WebGL way and
// read the new pipeline's MSAA samples.
describe('realism stack moved from WebGPU to WebGL2 with the avatar loaded', () => {
	const nodeLib = { tsl, MeshPhysicalNodeMaterial };
	nodeLib.applySkinDetail = (material, mesh, ctx) => applySkinDetailNodes(material, mesh, ctx, nodeLib);
	let root;

	beforeAll(async () => {
		registerRealismFeature(skinSssTslFeature);
		root = await loadAvatar('public/avatars/default.glb');
		// The GLB's textures are stripped for node; give the hair cards back a
		// cutout map so the coverage path is the one a browser takes.
		for (const { material, cls } of materialsByClass(root)) {
			if (cls === 'hair') material.map = new Texture();
		}
	}, 60000);

	function sync(backend, msaa) {
		const resolved = resolveRealismOptions(undefined);
		applyAvatarMaterialRealism(root, { sss: resolved.sss });
		applyRealismFeatures(root, resolved, { backend, nodeLib, msaa });
	}

	it('restores the originals, patches them for WebGL and takes the new sample count', () => {
		sync('webgpu', 4);
		const hairNodes = materialsByClass(root).filter(({ cls, material }) => cls === 'hair' && material.isNodeMaterial);
		expect(hairNodes.length).toBeGreaterThan(0);

		sync('webgl', 4);
		const after = materialsByClass(root);
		const left = after.filter(({ material }) => material.isNodeMaterial).map(({ node }) => node.name);
		expect(left).toEqual([]);
		const hair = after.filter(({ cls }) => cls === 'hair');
		expect(hair.length).toBe(hairNodes.length);
		for (const { node, material } of hair) {
			expect(listMaterialPatches(material), node.name).toContain('hair-shading');
			expect(material.alphaToCoverage, node.name).toBe(true);
		}

		sync('webgl', 0);
		for (const { node, material } of materialsByClass(root).filter(({ cls }) => cls === 'hair')) {
			expect(material.alphaToCoverage, node.name).toBe(false);
			expect(material.alphaTest, node.name).toBeGreaterThan(0);
		}
	});
});

describe('copyToNodeMaterial', () => {
	it('carries what NodeMaterial.copy carries, iridescence range included, without the deprecation warning', () => {
		const source = new MeshPhysicalMaterial({
			name: 'Wolf3D_Skin',
			color: new Color(0.8, 0.6, 0.5),
			map: new Texture(),
			roughness: 0.52,
			sheen: 0.35,
			sheenColor: new Color(1, 0.88, 0.76),
			specularIntensity: 0.6,
			iridescence: 0.2,
			iridescenceThicknessMinimum: 120,
			iridescenceThicknessMaximum: 380,
			envMapIntensity: 0.7,
		});
		source.userData.tag = 'skin';
		// three warns once per message, so the helper runs before the reference copy.
		const warn = vi.spyOn(console, 'warn');
		const copied = copyToNodeMaterial(new MeshPhysicalNodeMaterial(), source);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
		const reference = new MeshPhysicalNodeMaterial().copy(source);
		for (const key of ['name', 'map', 'roughness', 'sheen', 'specularIntensity', 'iridescence', 'iridescenceThicknessMinimum', 'iridescenceThicknessMaximum', 'envMapIntensity']) {
			expect(copied[key], key).toBe(reference[key]);
		}
		expect(copied.color.equals(source.color)).toBe(true);
		expect(copied.sheenColor.equals(source.sheenColor)).toBe(true);
		expect(copied.userData).toEqual({ tag: 'skin' });
	});
});

describe('low-power devices', () => {
	it('drop the full-screen SSS pass by default and keep the per-material features', () => {
		const r = resolveRealismOptions(undefined, { lowPower: true });
		expect(r).toEqual({ sss: false, skinDetail: true, eyes: true, hair: true });
	});

	it('keep SSS when the embed asks for it by name', () => {
		expect(resolveRealismOptions('sss', { lowPower: true }).sss).toBe(true);
	});
});

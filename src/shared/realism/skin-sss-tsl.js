/**
 * Skin subsurface scattering for the WebGPU (TSL) renderer, at parity with the
 * WebGL2 path in skin-sss.js.
 *
 * Two halves, same as WebGL:
 *
 *  1. Material: a skin MeshPhysicalMaterial is rebuilt as a MeshSSSNodeMaterial
 *     (three's subsurface node material) carrying every parameter and map of
 *     the original. Its thickness term reproduces `skinTranslucencyPatch`: a
 *     grazing-angle transmittance, tinted red-orange by the skin's own albedo,
 *     lit by light arriving from behind. A baked thickness map (the glTF
 *     KHR_materials_volume `thicknessMap`) replaces the grazing estimate when
 *     the GLB has one. Skinning and morph targets are properties of the mesh,
 *     so blink and viseme animation keep working on the swapped material.
 *  2. Screen space: a skin mask pass (only SKIN_MASK_LAYER, flat override
 *     material) plus a depth aware separable blur over the lit frame, built
 *     from the SAME kernel, width and knee as SkinSSSPass, so both renderers
 *     scatter alike. `buildSkinSssNode` returns the node for
 *     CinematicPipelineTSL to splice in after AO and before tone mapping.
 *
 * This module imports three/webgpu and three/tsl, so it is only ever loaded by
 * the WebGPU path (cinematic-tsl.js registers the feature below on load).
 * features.js, which every renderer imports, never references it.
 */

import { Layers, Vector2 } from 'three';
import { MeshSSSNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import {
	pass,
	uniform,
	convertToTexture,
	screenUV,
	vec2,
	vec3,
	vec4,
	float,
	dot,
	abs,
	min,
	max,
	select,
	saturate,
	pow,
	texture,
	materialColor,
	normalView,
	positionViewDirection,
	perspectiveDepthToViewZ,
	orthographicDepthToViewZ,
} from 'three/tsl';
import { SKIN_MASK_LAYER, isSkinMaterial } from './skin-mask.js';
import {
	buildSkinKernel,
	SSS_CONTINUITY_FRACTION,
	SSS_SKIN_DEPTH_FRACTION,
	SSS_WIDTH_FRACTION,
	TRANSLUCENCY_STRENGTH,
} from './skin-sss.js';

export const SKIN_SSS_TSL_ID = 'skin-sss-tsl';

/** Same knee as the WebGL blur: colour above it is specular and stays sharp. */
export const SSS_KNEE = 0.85;
/** Blur continuity tolerance as a fraction of the model size, as in SkinSSSPass._syncUniforms. */
export const SSS_DEPTH_TOLERANCE_FRACTION = SSS_CONTINUITY_FRACTION;

const originals = new WeakMap();

/** Own keys that must never be copied between materials. */
const SKIP_KEYS = new Set(['uuid', 'id', 'type', 'version', 'userData', 'defines', 'plugins']);

/** three stores these behind accessors that bump a program version, so the backing field is what we copy. */
const ACCESSOR_BACKED = ['_alphaTest', '_clearcoat', '_dispersion', '_iridescence', '_sheen', '_transmission', '_anisotropy'];

/**
 * Copy every plain parameter and map that exists on both materials. Colours and
 * vectors are copied by value, textures and numbers by reference. Works in both
 * directions (physical to node material and back), because it only touches keys
 * both sides define.
 */
export function copyMaterialFields(from, to) {
	for (const key of ACCESSOR_BACKED) {
		if (key in from && key in to) to[key] = from[key];
	}
	for (const key of Object.keys(from)) {
		if (key.startsWith('_') || key.startsWith('is') || SKIP_KEYS.has(key)) continue;
		const value = from[key];
		if (typeof value === 'function' || !(key in to)) continue;
		const current = to[key];
		if (value && typeof value === 'object' && !value.isTexture && typeof current?.copy === 'function') {
			current.copy(value);
		} else {
			to[key] = value;
		}
	}
	to.name = from.name;
	return to;
}

/** The skin thickness term: 1 where the skin is thin, 0 where it is thick. */
function thinness(source) {
	if (source.thicknessMap?.isTexture) {
		// KHR_materials_volume stores thickness in G; a baked map beats the grazing guess.
		return float(1).sub(texture(source.thicknessMap).g);
	}
	return pow(float(1).sub(saturate(dot(normalView, positionViewDirection))), 1.5);
}

/**
 * Rebuild `source` (a MeshPhysicalMaterial) as a MeshSSSNodeMaterial that
 * matches the WebGL translucency patch. The caller owns the result and the
 * original; `restoreSkinMaterial` undoes it.
 */
export function toSkinSssMaterial(source, strength = TRANSLUCENCY_STRENGTH) {
	const dst = new MeshSSSNodeMaterial();
	copyMaterialFields(source, dst);
	dst.userData = { ...source.userData };
	// view . (-light) ^ 3, tinted like `vec3(1.0, 0.32, 0.18)` times the albedo
	// and weighted by thinness: the exact terms of skinTranslucencyPatch.
	dst.thicknessColorNode = materialColor.mul(vec3(1.0, 0.32, 0.18)).mul(thinness(source));
	dst.thicknessDistortionNode = float(0);
	dst.thicknessAmbientNode = float(0);
	dst.thicknessAttenuationNode = float(strength);
	dst.thicknessPowerNode = float(3);
	dst.thicknessScaleNode = float(1);
	dst.needsUpdate = true;
	originals.set(dst, source);
	return dst;
}

/** The material a skin node material was built from, or null. */
export function skinSssSource(material) {
	return originals.get(material) ?? null;
}

/**
 * Skin detail (skin-detail-tsl.js) keeps `mesh[Symbol.for(...)]`, a Map from the
 * uuid of the node material it put on the mesh to the material it replaced, and
 * restores from it. When this module swaps that node material for an SSS one,
 * the entry moves to the new uuid so detail can still be switched off.
 */
const DETAIL_ORIGINALS = Symbol.for('three.ws.skinDetail.originals');

function rekeyDetailOriginals(mesh, fromUuid, toUuid) {
	const map = mesh[DETAIL_ORIGINALS];
	if (map?.has(fromUuid)) {
		map.set(toUuid, map.get(fromUuid));
		map.delete(fromUuid);
	}
}

function slotsOf(mesh) {
	return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function setSlot(mesh, index, material) {
	if (Array.isArray(mesh.material)) mesh.material[index] = material;
	else mesh.material = material;
}

/**
 * Put the original material back on `mesh` (keeping any tuning the realism pass
 * applied to the node material since) and free the node material. Returns the
 * original, or null when `material` is not one this module built.
 */
export function restoreSkinMaterial(material, mesh) {
	const source = originals.get(material);
	if (!source) return null;
	copyMaterialFields(material, source);
	source.needsUpdate = true;
	const i = slotsOf(mesh).indexOf(material);
	if (i >= 0) {
		setSlot(mesh, i, source);
		rekeyDetailOriginals(mesh, material.uuid, source.uuid);
	}
	originals.delete(material);
	material.dispose();
	return source;
}

/**
 * Registry descriptor. cinematic-tsl.js registers it when the WebGPU chain
 * loads. The registry hands every feature the material it saw at the start of
 * the pass, which another feature may already have swapped, so both hooks work
 * from the live slots of the mesh and are idempotent.
 */
export const skinSssTslFeature = {
	id: SKIN_SSS_TSL_ID,
	key: 'sss',
	classes: ['skin'],
	backends: ['webgpu'],
	apply(_material, mesh) {
		slotsOf(mesh).forEach((slot, i) => {
			if (!slot || originals.has(slot) || !slot.isMeshPhysicalMaterial || !isSkinMaterial(slot, mesh)) return;
			const sss = toSkinSssMaterial(slot);
			setSlot(mesh, i, sss);
			rekeyDetailOriginals(mesh, slot.uuid, sss.uuid);
		});
	},
	remove(_material, mesh) {
		for (const slot of [...slotsOf(mesh)]) if (slot) restoreSkinMaterial(slot, mesh);
	},
};

/* ------------------------------------------------------------------ */
/* Screen-space blur                                                   */
/* ------------------------------------------------------------------ */

/**
 * The per-frame inputs of the blur. CinematicPipelineTSL owns one and writes
 * it before every render.
 */
export function createSssUniforms() {
	return {
		projScale: uniform(new Vector2(1, 1)),
		near: uniform(0.1),
		far: uniform(1000),
		widthWorld: uniform(0.006),
		depthTol: uniform(0.01),
		skinTol: uniform(0.0008),
	};
}

/** Write the camera and model size into the blur uniforms. */
export function syncSssUniforms(u, camera, contentSize) {
	const p = camera.projectionMatrix.elements;
	u.projScale.value.set(p[0], p[5]);
	u.near.value = camera.near;
	u.far.value = camera.far;
	u.widthWorld.value = contentSize * SSS_WIDTH_FRACTION;
	u.depthTol.value = contentSize * SSS_DEPTH_TOLERANCE_FRACTION;
	u.skinTol.value = contentSize * SSS_SKIN_DEPTH_FRACTION;
}

/**
 * Splice skin scattering into a frame.
 *
 * @param {object} args
 * @param {import('three').Scene} args.scene
 * @param {import('three').Camera} args.camera
 * @param {object} args.scenePass the main PassNode
 * @param {object} args.lit the lit frame (a texture node, after AO)
 * @param {ReturnType<typeof createSssUniforms>} args.u
 * @returns {{ node: object, dispose: () => void }}
 */
export function buildSkinSssNode({ scene, camera, scenePass, lit, u }) {
	const ortho = !!camera.isOrthographicCamera;
	const kernel = buildSkinKernel();

	const maskLayers = new Layers();
	maskLayers.set(SKIN_MASK_LAYER);
	const maskPass = pass(scene, camera, { samples: 0 });
	maskPass.setLayers(maskLayers);
	maskPass.overrideMaterial = new MeshBasicNodeMaterial({ color: 0xffffff });
	maskPass.overrideMaterial.fog = false;

	const sceneDepth = scenePass.getTextureNode('depth');
	const maskColor = maskPass.getTextureNode('output');
	const maskDepth = maskPass.getTextureNode('depth');

	const lin = (d) => (ortho ? orthographicDepthToViewZ(d, u.near, u.far) : perspectiveDepthToViewZ(d, u.near, u.far)).negate();

	// Skin only where the skin-only render is the nearest surface in the scene
	// to within skinTol, so hair and glasses frames resting a few millimetres over
	// the face are not skin (and the mask pass drew geometry there: a cleared
	// depth of 1 is background).
	const skinAt = (uv) => {
		const z = lin(sceneDepth.sample(uv).r);
		const md = maskDepth.sample(uv).r;
		const isSkin = maskColor
			.sample(uv)
			.r.greaterThan(0.5)
			.and(md.lessThan(0.99999))
			.and(abs(lin(md).sub(z)).lessThan(u.skinTol));
		return { z, isSkin };
	};

	const kneeV = vec3(SSS_KNEE);
	const pass1 = (vertical, src, orig) => {
		const uv = screenUV;
		const dir = vertical ? vec2(0, 1) : vec2(1, 0);
		const c = src.sample(uv);
		const here = skinAt(uv);
		const centre = vertical ? c.rgb : min(c.rgb, kneeV);
		const step = dir.mul(u.widthWorld).mul(0.5).mul(u.projScale).div(ortho ? float(1) : here.z);

		let acc = centre.mul(vec3(...kernel[0].weight));
		for (let i = 1; i < kernel.length; i++) {
			const tapUv = uv.add(step.mul(kernel[i].offset));
			const t = skinAt(tapUv);
			const usable = t.isSkin.and(abs(t.z.sub(here.z)).lessThan(u.depthTol));
			const raw = src.sample(tapUv).rgb;
			const tap = select(usable, vertical ? raw : min(raw, kneeV), centre);
			acc = acc.add(tap.mul(vec3(...kernel[i].weight)));
		}

		if (vertical) {
			const o = orig.sample(uv);
			const spec = max(o.rgb.sub(kneeV), vec3(0));
			return select(here.isSkin, vec4(acc.add(spec), o.a), o);
		}
		return select(here.isSkin, vec4(acc, c.a), vec4(centre, c.a));
	};

	const source = lit.isTextureNode ? lit : convertToTexture(lit);
	const horizontal = convertToTexture(pass1(false, source));
	const vertical = convertToTexture(pass1(true, horizontal, source));

	return {
		node: vertical,
		dispose() {
			if (source !== lit) source.dispose?.();
			vertical.dispose?.();
			horizontal.dispose?.();
			maskPass.overrideMaterial.dispose();
			maskPass.dispose();
		},
	};
}

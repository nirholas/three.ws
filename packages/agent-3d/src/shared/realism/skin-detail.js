/**
 * Pore-level micro-detail, cavity and specular occlusion for skin.
 *
 * Real skin breaks its highlight into thousands of glints from pores and fine
 * creases. Avatars ship a smooth 1K to 2K normal map (or none), so the
 * highlight smears into wax. This feature adds a tiling detail normal on top
 * of whatever normal the material already has, plus a cavity term that dims
 * specular (and a little diffuse) inside pores and creases.
 *
 * The map stores the normal XY in R,G and the cavity in B. Technique:
 *
 *   - The detail normal is applied to the final view-space normal as a
 *     perturbation in the derivative-based tangent frame (Schueler, "Followup:
 *     Normal Mapping Without Precomputed Tangents"). Perturbing the already
 *     perturbed normal is the reoriented blend of the two maps, and it works
 *     for avatars that have no tangents or no base normal map.
 *   - Tiling is calibrated in world units: the tile covers TILE_METERS, so a
 *     pore is about a millimetre on an adult head whatever the UV layout. The
 *     UV-to-world density is measured once per mesh (`measureUvDensity`).
 *   - Meshes whose UVs cannot carry a uniform tiling (no UVs, collapsed
 *     triangles, or a wide spread of texel density, as in packed atlases) use
 *     triplanar sampling in object space instead.
 *   - The detail fades with the screen-space texel footprint, so full-body
 *     framing shows no shimmer or moire; mip filtering and anisotropy handle
 *     the rest.
 *
 * Shader hooks go through addMaterialPatch, so the feature stacks with skin
 * translucency and any later realism patch on the same material.
 */

import { Texture, TextureLoader, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter, NoColorSpace, Vector3 } from 'three';
import { addMaterialPatch, removeMaterialPatch, hasMaterialPatch } from './material-hooks.js';

export const SKIN_DETAIL_PATCH_ID = 'skin-detail';

/** Metres of skin one tile of the detail map covers (64 pore cells, about 1 mm each). */
export const TILE_METERS = 0.064;
export const DETAIL_STRENGTH = 0.9;
export const CAVITY_STRENGTH = 0.85;
export const DETAIL_TEXELS = 512;

/** Max triangles sampled per mesh when measuring UV density. */
const MAX_SAMPLE_TRIS = 60000;
/** Collapsed UV triangles above this share make a mesh unfit for UV tiling. */
const MAX_COLLAPSED_SHARE = 0.25;
/** p90/p10 texel-density ratio above which the UVs are too uneven to tile uniformly. */
const MAX_DENSITY_SPREAD = 8;

/* ------------------------------------------------------------------ */
/* UV density                                                          */
/* ------------------------------------------------------------------ */

/**
 * Measure how many UV units one metre of this mesh's surface spans.
 *
 * Triangles are sampled in world space (the mesh's matrixWorld is applied, so
 * node scale counts). Skinned meshes are measured at bind pose, which is what
 * the glTF geometry holds.
 *
 * @param {import('three').BufferGeometry} geometry
 * @param {import('three').Matrix4} [matrixWorld]
 * @param {import('three').Mesh} [mesh] pass the SkinnedMesh so skinning is applied
 * @returns {{ density: number, spread: number, collapsedShare: number,
 *   uvArea: number, worldArea: number, triangles: number, worldScale: number,
 *   usable: boolean, reason: string|null }}
 *   `density` is UV units per metre (sqrt of uvArea/worldArea), `spread` the
 *   p90/p10 ratio of per-triangle density, `worldScale` the mean linear scale
 *   of matrixWorld. `usable` is false (with a `reason`) when UV tiling is
 *   unsafe and triplanar sampling should be used.
 */
export function measureUvDensity(geometry, matrixWorld, mesh) {
	const out = {
		density: 0,
		spread: Infinity,
		collapsedShare: 1,
		uvArea: 0,
		worldArea: 0,
		triangles: 0,
		worldScale: 1,
		usable: false,
		reason: null,
	};
	const pos = geometry?.getAttribute?.('position');
	const uv = geometry?.getAttribute?.('uv');
	if (matrixWorld) {
		const e = matrixWorld.elements;
		const sx = Math.hypot(e[0], e[1], e[2]);
		const sy = Math.hypot(e[4], e[5], e[6]);
		const sz = Math.hypot(e[8], e[9], e[10]);
		out.worldScale = (sx + sy + sz) / 3 || 1;
	}
	if (!pos) {
		out.reason = 'no position attribute';
		return out;
	}
	if (!uv) {
		out.reason = 'no uv attribute';
		return out;
	}
	const index = geometry.getIndex();
	const triCount = Math.floor((index ? index.count : pos.count) / 3);
	if (!triCount) {
		out.reason = 'no triangles';
		return out;
	}
	const stride = Math.max(1, Math.ceil(triCount / MAX_SAMPLE_TRIS));

	const a = new Vector3();
	const b = new Vector3();
	const c = new Vector3();
	const ab = new Vector3();
	const ac = new Vector3();
	// A skinned mesh stores its geometry in bind space (often quantised and
	// normalised), so world size comes from the skinned vertex, not the raw one.
	// Meshes that cannot skin (plain geometry, test fixtures) use the raw vertex.
	const skinned = !!mesh?.isSkinnedMesh && !!mesh.skeleton && typeof mesh.getVertexPosition === 'function';
	const vertex = (target, i) => {
		if (skinned) mesh.getVertexPosition(i, target);
		else target.fromBufferAttribute(pos, i);
		if (matrixWorld) target.applyMatrix4(matrixWorld);
	};
	const raw = [new Vector3(), new Vector3(), new Vector3()];
	let objArea = 0;
	let allWorldArea = 0;

	const densities = [];
	let uvArea = 0;
	let worldArea = 0;
	let collapsed = 0;
	let sampled = 0;
	for (let t = 0; t < triCount; t += stride) {
		const i0 = index ? index.getX(t * 3) : t * 3;
		const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
		const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
		vertex(a, i0);
		vertex(b, i1);
		vertex(c, i2);
		if (skinned) {
			raw[0].fromBufferAttribute(pos, i0);
			raw[1].fromBufferAttribute(pos, i1);
			raw[2].fromBufferAttribute(pos, i2);
			objArea += ab.subVectors(raw[1], raw[0]).cross(ac.subVectors(raw[2], raw[0])).length() * 0.5;
		}
		const wArea = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() * 0.5;
		allWorldArea += wArea;
		const ux = uv.getX(i1) - uv.getX(i0);
		const uy = uv.getY(i1) - uv.getY(i0);
		const vx = uv.getX(i2) - uv.getX(i0);
		const vy = uv.getY(i2) - uv.getY(i0);
		const tArea = Math.abs(ux * vy - uy * vx) * 0.5;
		sampled++;
		if (!(wArea > 1e-12)) continue;
		if (!(tArea > 1e-12)) {
			collapsed++;
			continue;
		}
		uvArea += tArea;
		worldArea += wArea;
		densities.push(Math.sqrt(tArea / wArea));
	}
	out.triangles = sampled;
	// Object-space to world scale of a skinned mesh: what triplanar sampling needs.
	if (skinned && objArea > 0 && allWorldArea > 0) out.worldScale = Math.sqrt(allWorldArea / objArea);
	out.uvArea = uvArea;
	out.worldArea = worldArea;
	out.collapsedShare = sampled ? collapsed / sampled : 1;
	if (!densities.length || !(worldArea > 0) || !(uvArea > 0)) {
		out.reason = 'uv area is zero';
		return out;
	}
	densities.sort((x, y) => x - y);
	const at = (q) => densities[Math.min(densities.length - 1, Math.floor(q * densities.length))];
	out.density = Math.sqrt(uvArea / worldArea);
	out.spread = at(0.9) / Math.max(at(0.1), 1e-12);
	if (!Number.isFinite(out.density) || out.density <= 0) out.reason = 'uv density is not finite';
	else if (out.collapsedShare > MAX_COLLAPSED_SHARE) out.reason = 'too many collapsed uv triangles';
	else if (out.spread > MAX_DENSITY_SPREAD) out.reason = 'uneven uv density';
	else out.usable = true;
	return out;
}

/**
 * Detail-map repeats per UV unit (UV mode) or per object unit (triplanar mode).
 *
 * @param {ReturnType<typeof measureUvDensity>} m
 */
export function detailScaleFor(m, tileMeters = TILE_METERS) {
	if (m.usable) return 1 / (tileMeters * m.density);
	return m.worldScale / tileMeters;
}

/* ------------------------------------------------------------------ */
/* Shader patch                                                        */
/* ------------------------------------------------------------------ */

const VERTEX_PARS = /* glsl */ `
varying vec3 vSkinDetailPos;
varying vec3 vSkinDetailN;
varying vec2 vSkinDetailUv;
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vSkinDetailPos;
varying vec3 vSkinDetailN;
varying vec2 vSkinDetailUv;
uniform sampler2D uSkinDetailMap;
uniform float uSkinDetailScale;
uniform float uSkinDetailStrength;
uniform float uSkinDetailCavity;
uniform float uSkinDetailTexels;
float skinDetailCavityTerm = 1.0;

// Detail sample at \`uv\`: xyz = normal offset in the screen-derived tangent frame, w = cavity.
vec4 skinDetailSample( vec2 uv, vec3 N, vec3 p ) {
	vec3 dp1 = dFdx( p );
	vec3 dp2 = dFdy( p );
	vec2 duv1 = dFdx( uv );
	vec2 duv2 = dFdy( uv );
	vec3 dp2perp = cross( dp2, N );
	vec3 dp1perp = cross( N, dp1 );
	vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
	vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
	float invmax = inversesqrt( max( dot( T, T ), dot( B, B ) ) + 1e-20 );
	vec3 texel = texture2D( uSkinDetailMap, uv ).rgb;
	vec2 d = texel.xy * 2.0 - 1.0;
	// Fade once a pore cell (8 texels) is under 2 pixels (distance, grazing angles).
	float footprint = max( length( duv1 ), length( duv2 ) ) * uSkinDetailTexels;
	float fade = 1.0 - smoothstep( 4.0, 10.0, footprint );
	vec3 offset = ( T * d.x + B * d.y ) * invmax * fade;
	return vec4( offset, mix( 1.0, texel.b, fade ) );
}
`;

const FRAGMENT_APPLY_UV = /* glsl */ `
{
	vec4 skinDetail = skinDetailSample( vSkinDetailUv * uSkinDetailScale, normal, - vViewPosition );
	normal = normalize( normal + skinDetail.xyz * uSkinDetailStrength );
	skinDetailCavityTerm = skinDetail.w;
}
`;

const FRAGMENT_APPLY_TRIPLANAR = /* glsl */ `
{
	vec3 w = pow( abs( normalize( vSkinDetailN ) ), vec3( 4.0 ) );
	w /= w.x + w.y + w.z + 1e-5;
	vec3 sp = vSkinDetailPos * uSkinDetailScale;
	vec4 dx = skinDetailSample( sp.zy, normal, - vViewPosition );
	vec4 dy = skinDetailSample( sp.xz, normal, - vViewPosition );
	vec4 dz = skinDetailSample( sp.xy, normal, - vViewPosition );
	vec3 offset = dx.xyz * w.x + dy.xyz * w.y + dz.xyz * w.z;
	normal = normalize( normal + offset * uSkinDetailStrength );
	skinDetailCavityTerm = dot( vec3( dx.w, dy.w, dz.w ), w );
}
`;

const FRAGMENT_CAVITY = /* glsl */ `
{
	float skinCavity = mix( 1.0, skinDetailCavityTerm, uSkinDetailCavity );
	float skinSpecOcc = skinCavity * skinCavity;
	reflectedLight.directSpecular *= skinSpecOcc;
	reflectedLight.indirectSpecular *= skinSpecOcc;
	reflectedLight.indirectDiffuse *= mix( 1.0, skinCavity, 0.4 );
}
`;

/** GLSL for one mode ('uv' or 'triplanar'), exposed for tests. */
export function skinDetailGlsl(mode) {
	return {
		vertexPars: VERTEX_PARS,
		fragmentPars: FRAGMENT_PARS,
		apply: mode === 'triplanar' ? FRAGMENT_APPLY_TRIPLANAR : FRAGMENT_APPLY_UV,
		cavity: FRAGMENT_CAVITY,
	};
}

/**
 * One chainable patch. `state` carries the live uniforms, so tuning scale or
 * strength never recompiles.
 *
 * @param {'uv'|'triplanar'} mode
 * @param {{ map: object, scale: {value:number}, strength: {value:number}, cavity: {value:number} }} state
 */
export function skinDetailPatch(mode, state) {
	const glsl = skinDetailGlsl(mode);
	return {
		id: SKIN_DETAIL_PATCH_ID,
		key: `${SKIN_DETAIL_PATCH_ID}:v1:${mode}`,
		apply(shader) {
			shader.uniforms.uSkinDetailMap = state.map;
			shader.uniforms.uSkinDetailScale = state.scale;
			shader.uniforms.uSkinDetailStrength = state.strength;
			shader.uniforms.uSkinDetailCavity = state.cavity;
			shader.uniforms.uSkinDetailTexels = { value: DETAIL_TEXELS };
			shader.vertexShader = shader.vertexShader
				.replace('#include <common>', `#include <common>\n${glsl.vertexPars}`)
				.replace(
					'#include <begin_vertex>',
					`#include <begin_vertex>\nvSkinDetailPos = transformed;\nvSkinDetailN = objectNormal;\nvSkinDetailUv = uv;`,
				);
			shader.fragmentShader = shader.fragmentShader
				.replace('#include <common>', `#include <common>\n${glsl.fragmentPars}`)
				.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${glsl.apply}`)
				.replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${glsl.cavity}`);
		},
	};
}

/* ------------------------------------------------------------------ */
/* Texture                                                             */
/* ------------------------------------------------------------------ */

let sharedMap = null;

/**
 * The shared detail texture uniform. The image streams in after first use;
 * until it lands the strength uniform stays zero, so a half-loaded map never
 * shows as a black normal.
 *
 * @param {() => void} [onLoad] called once per call when the image is ready
 * @returns {{ value: import('three').Texture, loaded: boolean }}
 */
// Served from public/realism/. Resolved root-absolute against this module so
// the third-party <agent-3d> embed fetches it from three.ws (which sends
// CORS headers for it), not from the embedding page's origin. A bundled
// asset would be inlined as base64 by the single-file embed build, and the path
// is a variable rather than a literal so Vite leaves it to runtime.
const SKIN_DETAIL_PATH = '/realism/skin-micro-detail.webp';

export function getSkinDetailMap(onLoad) {
	if (!sharedMap) {
		const url = new URL(SKIN_DETAIL_PATH, import.meta.url).href;
		const uniform = { value: null, loaded: false, failed: false, waiting: [] };
		let texture;
		if (typeof document === 'undefined') {
			// No DOM to decode an image (SSR, a worker): the detail stays off.
			texture = new Texture();
			uniform.failed = true;
		} else {
			texture = new TextureLoader().load(
				url,
				() => {
					uniform.loaded = true;
					for (const fn of uniform.waiting.splice(0)) fn();
				},
				undefined,
				() => {
					uniform.failed = true;
					uniform.waiting.length = 0;
				},
			);
		}
		texture.wrapS = texture.wrapT = RepeatWrapping;
		texture.colorSpace = NoColorSpace;
		texture.generateMipmaps = true;
		texture.minFilter = LinearMipmapLinearFilter;
		texture.magFilter = LinearFilter;
		texture.anisotropy = 8;
		uniform.value = texture;
		sharedMap = uniform;
	}
	if (onLoad) {
		if (sharedMap.loaded) onLoad();
		else if (!sharedMap.failed) sharedMap.waiting.push(onLoad);
	}
	return sharedMap;
}

/* ------------------------------------------------------------------ */
/* Per-material state and the registry descriptor                      */
/* ------------------------------------------------------------------ */

const STATES = new WeakMap();

function stateFor(material) {
	let s = STATES.get(material);
	if (!s) {
		s = {
			map: getSkinDetailMap(),
			scale: { value: 1 / TILE_METERS },
			strength: { value: 0 },
			cavity: { value: CAVITY_STRENGTH },
			meshes: new Map(),
			patches: {},
			mode: 'uv',
		};
		STATES.set(material, s);
	}
	return s;
}

/** Fold every mesh that uses `material` into one scale and mode decision. */
function resolveCalibration(state) {
	let usable = true;
	let uvArea = 0;
	let worldArea = 0;
	let worldScale = 0;
	for (const m of state.meshes.values()) {
		if (!m.usable) usable = false;
		uvArea += m.uvArea;
		worldArea += m.worldArea;
		worldScale += m.worldScale;
	}
	const n = state.meshes.size || 1;
	const merged = {
		usable,
		density: worldArea > 0 ? Math.sqrt(uvArea / worldArea) : 0,
		worldScale: worldScale / n,
	};
	return { mode: usable ? 'uv' : 'triplanar', scale: detailScaleFor(merged) };
}

/** Compatible materials: the ones that expose onBeforeCompile's physical/standard program. */
function supported(material) {
	return !!material && (material.isMeshPhysicalMaterial || material.isMeshStandardMaterial) && !material.isNodeMaterial;
}

/** Bring every ancestor and the skeleton's bones up to date so skinned vertices are right. */
function settleWorld(mesh) {
	let top = mesh;
	while (top.parent) top = top.parent;
	top.updateMatrixWorld?.(true);
}

export function applySkinDetail(material, mesh, ctx = {}) {
	if (!supported(material)) return false;
	const state = stateFor(material);
	if (mesh?.geometry) {
		settleWorld(mesh);
		state.meshes.set(mesh.uuid, measureUvDensity(mesh.geometry, mesh.matrixWorld, mesh));
	}
	const cal = resolveCalibration(state);
	state.scale.value = cal.scale;
	state.mode = cal.mode;
	state.patches[cal.mode] ||= skinDetailPatch(cal.mode, state);
	addMaterialPatch(material, state.patches[cal.mode]);
	state.map = getSkinDetailMap(() => {
		if (!hasMaterialPatch(material, SKIN_DETAIL_PATCH_ID)) return;
		state.strength.value = DETAIL_STRENGTH;
		ctx.invalidate?.();
	});
	return true;
}

export function removeSkinDetail(material) {
	if (!material || !STATES.has(material)) return false;
	const state = STATES.get(material);
	state.strength.value = 0;
	state.meshes.clear();
	return removeMaterialPatch(material, SKIN_DETAIL_PATCH_ID);
}

export const SKIN_DETAIL_ORIGINALS = Symbol.for('three.ws.skinDetail.originals');

/** WebGPU: put the original materials back on `mesh`. Returns how many slots were restored. */
export function removeSkinDetailNodes(mesh) {
	const originals = mesh?.[SKIN_DETAIL_ORIGINALS];
	if (!originals?.size) return 0;
	let restored = 0;
	const slots = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
	slots.forEach((slot, i) => {
		const orig = slot && originals.get(slot.uuid);
		if (!orig) return;
		if (Array.isArray(mesh.material)) mesh.material[i] = orig;
		else mesh.material = orig;
		slot.dispose?.();
		originals.delete(slot.uuid);
		restored++;
	});
	return restored;
}

/** Registry descriptor: features.js registers it, applyRealismFeatures drives it. */
export const skinDetailFeature = {
	id: SKIN_DETAIL_PATCH_ID,
	key: 'skinDetail',
	classes: ['skin'],
	backends: ['webgl', 'webgpu'],
	apply(material, mesh, ctx) {
		if (ctx?.backend === 'webgpu') return ctx.nodeLib?.applySkinDetail?.(material, mesh, ctx);
		return applySkinDetail(material, mesh, ctx);
	},
	remove(material, mesh) {
		if (material?.userData?.skinDetailNode) return removeSkinDetailNodes(mesh);
		return removeSkinDetail(material);
	},
};

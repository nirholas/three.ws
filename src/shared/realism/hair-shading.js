/**
 * Hair shading: a stretched, tinted dual highlight and order-independent cutout
 * edges for card and cap hair.
 *
 * Real hair does not shine in a round blob. Light scatters inside each fibre, so
 * a head of hair shows two bands that run across the strands: a sharp, white
 * primary highlight (reflection off the cuticle, shifted towards the root) and a
 * broader secondary highlight tinted by the hair colour (light that went through
 * the fibre, shifted towards the tip). Kajiya and Kay's strand model and
 * Marschner's fibre model are the sources; the form below is the real-time one
 * from Scheuermann's "Hair Rendering and Shading" (GDC 2004):
 *
 *   t' = normalize(T + shift * N)           tangent bent along the normal
 *   spec = smoothstep(-1, 0, t'.H) * (sqrt(1 - (t'.H)^2)) ^ exponent
 *
 * with T the strand tangent (root to tip), N the surface normal and H the half
 * vector. A value-noise shift breaks the uniformity card to card. The same two
 * lobes are fed through the environment map: the normal is first pulled onto the
 * plane perpendicular to the strand (a fibre has a ring of normals, not one),
 * biased towards the viewer, then shifted along T for each lobe and sent through
 * three's own prefiltered radiance lookup. That is what makes the highlight
 * stretch and slide along the strands as the camera or the light moves.
 *
 * Why not three's built-in `anisotropy`: it produces one stretched lobe, has no
 * root and tip shift and no tinted second lobe, and it needs a tangent frame from
 * a normal map or tangent attribute that hair assets rarely have. The direction
 * source here is hair-direction.js (per-vertex tangents from the UV layout,
 * carried through skinning like a normal).
 *
 * Tint: the secondary lobe uses the hair albedo normalised to its brightest
 * channel, so it keeps the hue of dark hair (the wardrobe tint writes
 * `material.color`, which is `diffuseColor` in the shader, so a tint recolours
 * both lobes with no recompile and no stale uniform).
 *
 * Transparency: hair cards are alpha-textured cutouts. A hard alpha test aliases
 * every edge and blending needs sorting, which flickers while the head turns.
 * With 4x MSAA the alpha is sharpened to one pixel of coverage (Castano's
 * "Computing alpha mipmaps" resharpening) and written as alpha-to-coverage, so
 * the edge gets 5 coverage levels, depth is still written and no sorting exists.
 * Without MSAA (low power) the original alpha test stays. The pipeline has no
 * temporal accumulation stage, so a dithered alpha would show as noise and is
 * not used.
 *
 * The WebGPU twin is hair-shading-tsl.js.
 */

import { addMaterialPatch, removeMaterialPatch } from './material-hooks.js';
import { resolveStrandTangents } from './hair-direction.js';
import { applyHairShadingTSL, removeHairShadingTSL } from './hair-shading-tsl.js';

export const HAIR_PATCH_ID = 'hair-shading';

/** Strand-shift of the primary (towards the root) and secondary (towards the tip) lobe. */
export const PRIMARY_SHIFT = -0.09;
export const SECONDARY_SHIFT = 0.22;
/** Kajiya-Kay exponents: tight white primary, broad tinted secondary. */
export const PRIMARY_EXPONENT = 140;
export const SECONDARY_EXPONENT = 36;
/** Strength of each lobe against the light colour (direct) and the environment (IBL). */
export const DIRECT_STRENGTH = [0.16, 0.1];
export const IBL_STRENGTH = [0.035, 0.05];
/** How far the environment normal is pulled to the viewer's side of the fibre ring. */
export const IBL_BEND = 0.55;
/** Shift of the environment lobes per unit of the direct shift (the lookup is a normal, not a half vector). */
export const IBL_SHIFT_SCALE = 1.4;
/** Per-card shift jitter amplitude. */
export const SHIFT_JITTER = 0.14;
/** Cards only count as cutouts above this alpha; also the coverage midpoint. */
export const DEFAULT_CUTOFF = 0.35;
/** A2C needs this many MSAA samples to have enough coverage levels. */
export const MIN_ALPHA_COVERAGE_SAMPLES = 4;

const EYE_PART_RE = /eyebrow|eyelash|brow|lash/i;

const log = (...args) => globalThis.console?.debug?.('[realism:hair]', ...args);

/** The JS mirror of the shader's secondary tint: hair albedo scaled so its brightest channel is 1. */
export function secondaryTint(color, floor = 0.04) {
	const peak = Math.max(color.r, color.g, color.b, floor);
	return { r: color.r / peak, g: color.g / peak, b: color.b / peak };
}

const f = (n) => Number(n).toFixed(4);

/** The GLSL pieces, exposed so tests can read the constants the shader gets. */
export function hairShadingPatch({ alphaCoverage = false, cutoff = DEFAULT_CUTOFF } = {}) {
	const flags = alphaCoverage ? `A${f(cutoff)}` : '-';
	return {
		id: HAIR_PATCH_ID,
		key: `${HAIR_PATCH_ID}:v1:${flags}:${f(PRIMARY_SHIFT)}:${f(SECONDARY_SHIFT)}:${PRIMARY_EXPONENT}:${SECONDARY_EXPONENT}`,
		apply(shader) {
			shader.vertexShader = shader.vertexShader
				.replace('void main() {', 'attribute vec3 strandTangent;\nvarying vec3 vHairT;\nvarying vec3 vHairObj;\nvoid main() {')
				.replace(
					'#include <defaultnormal_vertex>',
					/* glsl */ `#include <defaultnormal_vertex>
vec3 hairObjT = strandTangent;
#ifdef USE_SKINNING
hairObjT = ( skinMatrix * vec4( hairObjT, 0.0 ) ).xyz;
#endif
vHairT = normalMatrix * hairObjT;
vHairObj = position;`,
				);

			const helpers = /* glsl */ `
varying vec3 vHairT;
varying vec3 vHairObj;
float hairHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float hairNoise(vec3 p) {
	vec3 i = floor(p);
	vec3 fr = fract(p);
	fr = fr * fr * (3.0 - 2.0 * fr);
	float a = mix(mix(hairHash(i), hairHash(i + vec3(1.0, 0.0, 0.0)), fr.x), mix(hairHash(i + vec3(0.0, 1.0, 0.0)), hairHash(i + vec3(1.0, 1.0, 0.0)), fr.x), fr.y);
	float b = mix(mix(hairHash(i + vec3(0.0, 0.0, 1.0)), hairHash(i + vec3(1.0, 0.0, 1.0)), fr.x), mix(hairHash(i + vec3(0.0, 1.0, 1.0)), hairHash(i + vec3(1.0, 1.0, 1.0)), fr.x), fr.y);
	return mix(a, b, fr.z);
}
float hairKK(vec3 T, vec3 N, vec3 H, float shift, float exponent) {
	vec3 t = normalize(T + N * shift);
	float d = dot(t, H);
	float s = sqrt(max(1.0 - d * d, 0.0));
	return smoothstep(-1.0, 0.0, d) * pow(s, exponent);
}
vec3 hairDirect(vec3 L, vec3 lightColor, vec3 N, vec3 T, vec3 V, float jitter, vec3 tint) {
	vec3 H = normalize(L + V);
	float lit = smoothstep(-0.25, 0.4, dot(N, L));
	float p = hairKK(T, N, H, ${f(PRIMARY_SHIFT)} + jitter, ${f(PRIMARY_EXPONENT)});
	float s = hairKK(T, N, H, ${f(SECONDARY_SHIFT)} + jitter * 1.5, ${f(SECONDARY_EXPONENT)});
	return lightColor * lit * (p * ${f(DIRECT_STRENGTH[0])} + s * ${f(DIRECT_STRENGTH[1])} * tint);
}
void main() {`;

			const maskedAlpha = /* glsl */ `{
	float hairAw = max(fwidth(diffuseColor.a), 1e-4);
	diffuseColor.a = clamp((diffuseColor.a - ${f(cutoff)}) / hairAw + 0.5, 0.0, 1.0);
	if (diffuseColor.a <= 0.0) discard;
}`;

			const tail = /* glsl */ `{
	vec3 hairT = vHairT;
	vec3 hairN = geometryNormal;
	hairT -= hairN * dot(hairN, hairT);
	if (dot(hairT, hairT) > 1e-8) {
		hairT = normalize(hairT);
		vec3 hairV = geometryViewDir;
		float hairJitter = (hairNoise(vHairObj * 90.0) - 0.5) * 2.0 * ${f(SHIFT_JITTER)};
		vec3 hairTint = diffuseColor.rgb / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.04);
		vec3 hairSpec = vec3(0.0);
		IncidentLight hairLight;
		#if NUM_DIR_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
			getDirectionalLightInfo( directionalLights[ i ], hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairJitter, hairTint);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_POINT_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
			getPointLightInfo( pointLights[ i ], geometryPosition, hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairJitter, hairTint);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_SPOT_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
			getSpotLightInfo( spotLights[ i ], geometryPosition, hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairJitter, hairTint);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_SUN_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_SUN_LIGHTS; i ++ ) {
			getSunLightInfo( sunLights[ i ], hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairJitter, hairTint);
		}
		#pragma unroll_loop_end
		#endif
		reflectedLight.directSpecular += hairSpec;
		#if defined( USE_ENVMAP )
		{
			vec3 ring = normalize(hairN - hairT * dot(hairN, hairT));
			vec3 toView = hairV - hairT * dot(hairV, hairT);
			vec3 bent = dot(toView, toView) > 1e-8 ? normalize(toView) : ring;
			vec3 nEff = normalize(mix(ring, bent, ${f(IBL_BEND)}));
			vec3 n1 = normalize(nEff + hairT * (${f(PRIMARY_SHIFT * IBL_SHIFT_SCALE)} + hairJitter));
			vec3 n2 = normalize(nEff + hairT * (${f(SECONDARY_SHIFT * IBL_SHIFT_SCALE)} + hairJitter * 1.5));
			vec3 r1 = getIBLRadiance(hairV, n1, max(material.roughness * 0.7, 0.12));
			vec3 r2 = getIBLRadiance(hairV, n2, min(material.roughness + 0.25, 1.0));
			float fres = 0.35 + 0.65 * pow(1.0 - saturate(dot(hairN, hairV)), 3.0);
			reflectedLight.indirectSpecular += fres * (r1 * ${f(IBL_STRENGTH[0])} + r2 * hairTint * ${f(IBL_STRENGTH[1])});
		}
		#endif
	}
}
#include <aomap_fragment>`;

			let frag = shader.fragmentShader.replace('void main() {', helpers).replace('#include <aomap_fragment>', tail);
			if (alphaCoverage) frag = frag.replace('#include <alphatest_fragment>', maskedAlpha);
			shader.fragmentShader = frag;
		},
	};
}

const states = new WeakMap(); // material -> { alphaToCoverage }

function applyWebGL(material, mesh, ctx) {
	if (!material.isMeshPhysicalMaterial && !material.isMeshStandardMaterial) return;
	if (EYE_PART_RE.test(`${mesh.name} ${material.name}`)) return;
	const geometry = mesh.geometry;
	const tangents = resolveStrandTangents(geometry, {
		textures: [material.alphaMap, material.map],
		name: mesh.name || material.name,
	});
	if (!tangents) {
		removeWebGL(material);
		return;
	}

	const hasCutout = !!(material.map || material.alphaMap) && material.alphaTest > 0;
	const alphaCoverage = hasCutout && (ctx.msaa || 0) >= MIN_ALPHA_COVERAGE_SAMPLES;
	let state = states.get(material);
	if (!state) {
		state = { alphaToCoverage: material.alphaToCoverage === true };
		states.set(material, state);
	}
	if (material.alphaToCoverage !== alphaCoverage) {
		material.alphaToCoverage = alphaCoverage;
		material.needsUpdate = true;
	}
	addMaterialPatch(material, hairShadingPatch({ alphaCoverage, cutoff: material.alphaTest || DEFAULT_CUTOFF }));
	if (!alphaCoverage && hasCutout) log(`"${material.name}" keeps its alpha test (MSAA samples ${ctx.msaa || 0})`);
}

function removeWebGL(material) {
	removeMaterialPatch(material, HAIR_PATCH_ID);
	const state = states.get(material);
	if (state) {
		if (material.alphaToCoverage !== state.alphaToCoverage) {
			material.alphaToCoverage = state.alphaToCoverage;
			material.needsUpdate = true;
		}
		states.delete(material);
	}
}

/** Registry descriptor: features.js registers it, applyRealismFeatures drives it. */
export const hairShadingFeature = {
	id: HAIR_PATCH_ID,
	key: 'hair',
	classes: ['hair'],
	backends: ['webgl', 'webgpu'],
	apply(material, mesh, ctx = {}) {
		if (ctx.backend === 'webgpu') applyHairShadingTSL(material, mesh, ctx);
		else applyWebGL(material, mesh, ctx);
	},
	remove(material, mesh) {
		removeWebGL(material);
		removeHairShadingTSL(material, mesh);
	},
};

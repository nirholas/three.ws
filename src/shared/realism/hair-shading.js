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
 * vector. The shader expands t'.H into (T.H + shift * N.H) / sqrt(1 + shift^2),
 * so each light costs two dot products and the shifts are worked out once per
 * pixel. A value-noise shift, read from one shared 3D lattice texture, breaks the
 * uniformity card to card. Every direct light (directional, point, spot, sun)
 * feeds both lobes, which is what makes the highlight stretch and slide along
 * the strands as the camera or the light moves. The environment adds a sheen
 * from the prefiltered radiance three has already sampled for the pixel,
 * masked strand by strand and weighted white plus tinted. The texture noise,
 * the hoisted shifts and reusing that environment sample instead of a second
 * lookup are what keep the feature inside its 2% frame-time budget on a Tesla T4
 * (measurements in docs/realism/hair.md).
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

import { Data3DTexture, LinearFilter, RepeatWrapping, RGFormat, UnsignedByteType, Vector3 } from 'three';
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
export const DIRECT_STRENGTH = [0.05, 0.03];
export const IBL_STRENGTH = [0.012, 0.016];
/** Linear albedo at and above which the secondary lobe reaches full strength. */
export const SECONDARY_TINT_KNEE = 0.5;
/** Per-strand shift jitter amplitude. */
export const SHIFT_JITTER = 0.14;
/**
 * Frequencies (cycles per object unit, metres on the shipped avatars) of the
 * strand noise across and along the fibre. Stretched along the strand, the
 * jitter and the mask read as fibres; isotropic noise read as blotches.
 */
export const STRAND_FREQ_ACROSS = 180;
export const STRAND_FREQ_ALONG = 5;
/** Darkest strand under the lobe mask (1 is no mask). */
export const STRAND_MASK_FLOOR = 0.3;

/**
 * The JS mirror of the shader's strand noise coordinate: the position with its
 * component along the strand tangent scaled to the along frequency and the rest
 * to the across frequency.
 *
 * @param {{x:number,y:number,z:number}} p object-space position
 * @param {{x:number,y:number,z:number}} t unit object-space strand tangent
 */
export function strandNoiseCoord(p, t) {
	const along = p.x * t.x + p.y * t.y + p.z * t.z;
	const k = along * (STRAND_FREQ_ALONG - STRAND_FREQ_ACROSS);
	return new Vector3(p.x * STRAND_FREQ_ACROSS + t.x * k, p.y * STRAND_FREQ_ACROSS + t.y * k, p.z * STRAND_FREQ_ACROSS + t.z * k);
}
/** Cards only count as cutouts above this alpha; also the coverage midpoint. */
export const DEFAULT_CUTOFF = 0.35;
/** A2C needs this many MSAA samples to have enough coverage levels. */
export const MIN_ALPHA_COVERAGE_SAMPLES = 4;

const EYE_PART_RE = /eyebrow|eyelash|brow|lash/i;

const log = (...args) => globalThis.console?.debug?.('[realism:hair]', ...args);

/**
 * The JS mirror of the shader's secondary tint. The secondary lobe is light that
 * crossed the fibre twice, so pigment absorbs it: hair whose brightest linear
 * channel reaches the knee (blonde, red, dyed colours) is scaled to a peak of 1,
 * and darker hair keeps its albedo in proportion, so dark brown and black hair
 * get a dim secondary instead of one as bright as blonde.
 */
export function secondaryTint(color, knee = SECONDARY_TINT_KNEE) {
	const peak = Math.max(color.r, color.g, color.b, knee);
	return { r: color.r / peak, g: color.g / peak, b: color.b / peak };
}

/**
 * The JS mirror of the shader's hairKK: one Kajiya-Kay lobe from t.H and n.H,
 * with T and N orthonormal. The bent tangent normalize(T + shift N) has length
 * sqrt(1 + shift^2), so its dot with H is a ratio of the two dot products, and
 * sin(t', H)^exponent is (1 - d^2)^(exponent / 2).
 */
export function kajiyaKayLobe(th, nh, shift, exponent) {
	const d = (th + shift * nh) / Math.sqrt(1 + shift * shift);
	const x = Math.min(Math.max(d + 1, 0), 1);
	return x * x * (3 - 2 * x) * Math.max(1 - d * d, 1e-6) ** (exponent / 2);
}

/**
 * Lattice cells per side of the shared strand-noise texture. At the strand
 * frequencies above the pattern repeats every 36 cm across strands and 12.8 m
 * along them, wider than any hairstyle.
 */
export const NOISE_CELLS = 64;
/** Name of the noise sampler uniform the patch adds. */
export const NOISE_UNIFORM = 'hairNoiseTex';

let noiseTexture = null;

/**
 * The strand-noise lattice: two independent random channels per cell, filtered
 * trilinearly and wrapped, shared by every hair material. One fetch replaces
 * the eight hashed corners of an arithmetic value noise, which measured as a
 * third of the feature's GPU cost on a T4. Values come from a fixed-seed
 * xorshift, so every page and every renderer sees the same strands.
 */
export function hairNoiseTexture() {
	if (noiseTexture) return noiseTexture;
	const n = NOISE_CELLS;
	const data = new Uint8Array(n * n * n * 2);
	let x = 0x9e3779b9;
	for (let i = 0; i < data.length; i++) {
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		data[i] = (x >>> 24) & 0xff;
	}
	const texture = new Data3DTexture(data, n, n, n);
	texture.name = 'hair-strand-noise';
	texture.format = RGFormat;
	texture.type = UnsignedByteType;
	texture.minFilter = LinearFilter;
	texture.magFilter = LinearFilter;
	texture.wrapS = RepeatWrapping;
	texture.wrapT = RepeatWrapping;
	texture.wrapR = RepeatWrapping;
	texture.generateMipmaps = false;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	noiseTexture = texture;
	return texture;
}

const f = (n) => Number(n).toFixed(4);

/** The GLSL pieces, exposed so tests can read the constants the shader gets. */
export function hairShadingPatch({ alphaCoverage = false, cutoff = DEFAULT_CUTOFF } = {}) {
	const flags = alphaCoverage ? `A${f(cutoff)}` : '-';
	return {
		id: HAIR_PATCH_ID,
		key: `${HAIR_PATCH_ID}:v8:${flags}:${f(PRIMARY_SHIFT)}:${f(SECONDARY_SHIFT)}:${PRIMARY_EXPONENT}:${SECONDARY_EXPONENT}:${f(SECONDARY_TINT_KNEE)}:${f(STRAND_FREQ_ACROSS)}:${f(STRAND_FREQ_ALONG)}:${f(STRAND_MASK_FLOOR)}:${f(DIRECT_STRENGTH[0])}:${f(DIRECT_STRENGTH[1])}`,
		apply(shader) {
			shader.uniforms[NOISE_UNIFORM] = { value: hairNoiseTexture() };
			shader.vertexShader = shader.vertexShader
				.replace('void main() {', 'attribute vec3 strandTangent;\nvarying vec3 vHairT;\nvarying vec3 vHairObj;\nvarying vec3 vHairObjT;\nvoid main() {')
				.replace(
					'#include <defaultnormal_vertex>',
					/* glsl */ `#include <defaultnormal_vertex>
vec3 hairObjT = strandTangent;
#ifdef USE_SKINNING
hairObjT = ( skinMatrix * vec4( hairObjT, 0.0 ) ).xyz;
#endif
vHairT = normalMatrix * hairObjT;
vHairObj = position;
vHairObjT = strandTangent;`,
				);

			const helpers = /* glsl */ `
varying vec3 vHairT;
varying vec3 vHairObj;
varying vec3 vHairObjT;
uniform highp sampler3D ${NOISE_UNIFORM};
// Two independent value-noise channels: x jitters the highlight shift, y masks
// strand brightness. The cell position is smoothstepped before one trilinear
// fetch of the shared lattice, which is value noise with a smooth fade.
vec2 hairNoise2(vec3 p) {
	vec3 i = floor(p);
	vec3 fr = fract(p);
	fr = fr * fr * (3.0 - 2.0 * fr);
	return texture(${NOISE_UNIFORM}, (i + fr + 0.5) * ${f(1 / NOISE_CELLS)}).rg;
}
vec3 hairStrandCoord(vec3 p, vec3 t) {
	float along = dot(p, t);
	return p * ${f(STRAND_FREQ_ACROSS)} + t * (along * (${f(STRAND_FREQ_ALONG)} - ${f(STRAND_FREQ_ACROSS)}));
}
// Kajiya-Kay lobe from t.H and n.H. T and N are orthonormal in the tail, so
// the bent tangent normalize(T + shift N) dotted with H is exactly
// (t.H + shift n.H) / sqrt(1 + shift^2): no per-lobe normalize, and both lobes
// share the two dot products. sin^e = (1 - d^2)^(e/2) drops the square root.
float hairKK(float th, float nh, float shift, float invLen, float exponent) {
	float d = (th + shift * nh) * invLen;
	return smoothstep(-1.0, 0.0, d) * pow(max(1.0 - d * d, 1e-6), exponent);
}
// lobe: primary shift, secondary shift, and 1 / sqrt(1 + shift^2) of each, per pixel.
vec3 hairDirect(vec3 L, vec3 lightColor, vec3 N, vec3 T, vec3 V, vec4 lobe, vec3 tint, float mask) {
	vec3 H = normalize(L + V);
	float lit = smoothstep(-0.25, 0.4, dot(N, L));
	float th = dot(T, H);
	float nh = dot(N, H);
	float p = hairKK(th, nh, lobe.x, lobe.z, ${f(PRIMARY_EXPONENT / 2)});
	float s = hairKK(th, nh, lobe.y, lobe.w, ${f(SECONDARY_EXPONENT / 2)});
	return lightColor * (lit * mask) * (p * ${f(DIRECT_STRENGTH[0])} + s * ${f(DIRECT_STRENGTH[1])} * tint);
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
		vec3 hairSC = hairStrandCoord(vHairObj, normalize(vHairObjT));
		// Fade the strand noise to its mean once a pixel spans a noise cell, so
		// distant hair gets an even sheen instead of sparkling.
		float hairAA = 1.0 - smoothstep(0.5, 1.5, length(fwidth(hairSC)));
		vec2 hairNz = hairNoise2(hairSC);
		float hairJitter = (hairNz.x - 0.5) * 2.0 * ${f(SHIFT_JITTER)} * hairAA;
		float hairMask = mix(${f((1 + STRAND_MASK_FLOOR) / 2)}, mix(${f(STRAND_MASK_FLOOR)}, 1.0, hairNz.y), hairAA);
		// Per-pixel lobe shifts and their bent-tangent lengths, shared by every light.
		vec2 hairShift = vec2(${f(PRIMARY_SHIFT)} + hairJitter, ${f(SECONDARY_SHIFT)} + hairJitter * 1.5);
		vec4 hairLobe = vec4(hairShift, inversesqrt(1.0 + hairShift * hairShift));
		vec3 hairTint = diffuseColor.rgb / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), ${f(SECONDARY_TINT_KNEE)});
		vec3 hairSpec = vec3(0.0);
		IncidentLight hairLight;
		#if NUM_DIR_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
			getDirectionalLightInfo( directionalLights[ i ], hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairLobe, hairTint, hairMask);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_POINT_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
			getPointLightInfo( pointLights[ i ], geometryPosition, hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairLobe, hairTint, hairMask);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_SPOT_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
			getSpotLightInfo( spotLights[ i ], geometryPosition, hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairLobe, hairTint, hairMask);
		}
		#pragma unroll_loop_end
		#endif
		#if NUM_SUN_LIGHTS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_SUN_LIGHTS; i ++ ) {
			getSunLightInfo( sunLights[ i ], hairLight );
			hairSpec += hairDirect(hairLight.direction, hairLight.color, hairN, hairT, hairV, hairLobe, hairTint, hairMask);
		}
		#pragma unroll_loop_end
		#endif
		reflectedLight.directSpecular += hairSpec;
		#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
		{
			// Three has already sampled the prefiltered environment for this pixel
			// at the hair's roughness (iblRadiance, lights_fragment_maps). The lobes
			// reuse that sample, masked strand by strand and weighted white plus
			// tinted: a second cube-UV lookup along a fibre-bent normal cost half
			// the feature's frame time on a T4 for a change the blur hides.
			float fres = 0.35 + 0.65 * pow(1.0 - saturate(dot(hairN, hairV)), 3.0);
			reflectedLight.indirectSpecular += fres * hairMask * iblRadiance * (${f(IBL_STRENGTH[0])} + hairTint * ${f(IBL_STRENGTH[1])});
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
		state = {
			alphaToCoverage: material.alphaToCoverage === true,
			transparent: material.transparent,
			depthWrite: material.depthWrite,
		};
		states.set(material, state);
	}
	// Coverage alpha needs no sorting, so blended hair (glTF BLEND) moves to the
	// opaque pass with depth writes on: left transparent, its cards sort per object
	// and never occlude each other, which flickers as the head turns. Without
	// coverage the material's own blend comes back.
	setTransparency(material, {
		alphaToCoverage: alphaCoverage,
		transparent: alphaCoverage ? false : state.transparent,
		depthWrite: alphaCoverage ? true : state.depthWrite,
	});
	addMaterialPatch(material, hairShadingPatch({ alphaCoverage, cutoff: material.alphaTest || DEFAULT_CUTOFF }));
	if (!alphaCoverage && hasCutout) log(`"${material.name}" keeps its alpha test (MSAA samples ${ctx.msaa || 0})`);
}

function removeWebGL(material) {
	removeMaterialPatch(material, HAIR_PATCH_ID);
	const state = states.get(material);
	if (state) {
		setTransparency(material, state);
		states.delete(material);
	}
}

function setTransparency(material, { alphaToCoverage, transparent, depthWrite }) {
	if (
		material.alphaToCoverage === alphaToCoverage &&
		material.transparent === transparent &&
		material.depthWrite === depthWrite
	) {
		return;
	}
	material.alphaToCoverage = alphaToCoverage;
	material.transparent = transparent;
	material.depthWrite = depthWrite;
	material.needsUpdate = true;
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

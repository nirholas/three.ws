/**
 * Eye shading: iris parallax under the cornea, limbal ring, sclera veins, lid
 * occlusion that follows blinks, and a wet line along the lower lid.
 *
 * Avatar eyes paint iris, pupil and sclera into one flat texture. Three cheap
 * techniques from film and game character shaders give that texture depth
 * without new geometry:
 *
 *  1. Iris parallax. The iris is not on the surface: it sits about 2.5 mm
 *     behind a transparent cornea of refractive index 1.376 (measured human
 *     value; the base pass already sets the material's ior to it). Per pixel the
 *     view ray is refracted through the cornea, followed `depth` into the eye,
 *     and the texture is read where it lands. The offset is converted from
 *     metres to UV with the surface Jacobian taken from screen-space
 *     derivatives, so no tangents or UV scale are assumed. The iris disc is
 *     composited over the sclera using the iris radius, so the iris slides
 *     under the cornea while the sclera and the clearcoat highlight stay put.
 *     Depth is stated relative to the iris radius (2.5 mm over a 5.9 mm adult
 *     iris radius), so every avatar scale keeps the same proportion.
 *  2. Limbal ring. A soft dark band where the iris meets the sclera, which is
 *     what makes an eye read as deep instead of printed.
 *  3. Lid occlusion. The eyeball is darkened where the lids lie on it, using the
 *     surface normal against the head's up direction (an eyeball is a sphere, so
 *     the normal is the position in head space and does not rotate with
 *     look-at). The upper lid edge descends with the avatar's eyeBlink morph
 *     weight, so the shading follows blinks. A wet highlight is drawn along the
 *     lower lid only on an avatar whose rig has blink morphs (a usable lid
 *     region); other avatars skip it.
 *
 * Flat white scleras (the parametric and MHR templates) also get faint veins
 * and a soft shade towards the corners. Painted scleras (wolf3d) are kept as
 * authored.
 *
 * The iris position comes from eye-iris.js (detected from the texture, then the
 * shipped-template table). An eye whose iris cannot be located keeps lid
 * occlusion only and logs one debug line: the eye is never broken and a face
 * texture is never warped. Avatars with no eye mesh (some templates have none) match no
 * eye material, so nothing here runs on them.
 *
 * WebGL2 path: a material patch through material-hooks.js (several realism
 * features stack on one material). The WebGPU twin is eye-shading-tsl.js.
 */

import { Vector3 } from 'three';
import { addMaterialPatch, removeMaterialPatch } from './material-hooks.js';
import { resolveIris } from './eye-iris.js';
import { applyEyeShadingTSL, removeEyeShadingTSL } from './eye-shading-tsl.js';
import { createEyeDriver } from './eye-driver.js';

export const EYE_PATCH_ID = 'eye-shading';

/** 2.5 mm iris depth over a 5.9 mm adult iris radius. */
export const IRIS_DEPTH_RATIO = 2.5 / 5.9;
export const CORNEA_IOR = 1.376;
export const LIMBAL_STRENGTH = 0.5;
export const WET_STRENGTH = 0.55;
/**
 * Where the iris slides off its painted disc the uncovered sclera is filled from
 * a ring just outside the iris, pushed out by this many pixel footprints in UV.
 * At grazing angles the texture is read several mip levels down, and a ring at a
 * fixed 1.08 radii still blends in the dark iris edge, which the radial fill then
 * smears into grey streaks. Two footprints clear the trilinear kernel.
 */
export const SCLERA_FILL_FOOTPRINTS = 2;

const log = (...args) => globalThis.console?.debug?.('[realism:eyes]', ...args);

/**
 * Build the material patch.
 *
 * @param {{ iris: object|null, veins: boolean, wet: boolean, uniforms: object }} cfg
 *   `uniforms` holds the live `{ value }` objects the driver updates each frame:
 *   iris (Vector3 centre.xy, radius), blink, up.
 */
export function eyeShadingPatch({ iris, veins, wet, uniforms, ior = CORNEA_IOR }) {
	const flags = `${iris ? 'I' : '-'}${veins ? 'V' : '-'}${wet ? 'W' : '-'}`;
	const f = (n) => n.toFixed(4);
	return {
		id: EYE_PATCH_ID,
		key: `${EYE_PATCH_ID}:v1:${flags}:${f(ior)}:${f(IRIS_DEPTH_RATIO)}`,
		apply(shader) {
			shader.uniforms.uEyeIris = uniforms.iris;
			shader.uniforms.uEyeBlink = uniforms.blink;
			shader.uniforms.uEyeUp = uniforms.up;

			const defines = [iris ? '#define EYE_IRIS' : '', veins ? '#define EYE_VEINS' : '', wet ? '#define EYE_WET' : '']
				.filter(Boolean)
				.join('\n');

			const helpers = /* glsl */ `
uniform vec3 uEyeIris;
uniform float uEyeBlink;
uniform vec3 uEyeUp;
float eyeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float eyeNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(eyeHash(i), eyeHash(i + vec2(1.0, 0.0)), f.x), mix(eyeHash(i + vec2(0.0, 1.0)), eyeHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {`;

			const body = /* glsl */ `#include <map_fragment>
float eyeOcc = 1.0;
float eyeWet = 0.0;
{
	vec3 eyeV = normalize(vViewPosition);
	#ifdef FLAT_SHADED
	vec3 eyeN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
	#else
	vec3 eyeN = normalize(vNormal);
	#endif
	eyeN *= gl_FrontFacing ? 1.0 : -1.0;
	#if defined(EYE_IRIS) && defined(USE_MAP)
	{
		vec2 uv0 = vMapUv;
		vec3 posV = -vViewPosition;
		vec3 dpx = dFdx(posV);
		vec3 dpy = dFdy(posV);
		vec2 dux = dFdx(uv0);
		vec2 duy = dFdy(uv0);
		float det = dux.x * duy.y - dux.y * duy.x;
		vec2 shiftUv = vec2(0.0);
		if (abs(det) > 1e-12) {
			vec3 Tu = (dpx * duy.y - dpy * dux.y) / det;
			vec3 Tv = (dpy * dux.x - dpx * duy.x) / det;
			float g11 = dot(Tu, Tu);
			float g12 = dot(Tu, Tv);
			float g22 = dot(Tv, Tv);
			float gd = g11 * g22 - g12 * g12;
			if (gd > 1e-18) {
				float depth = ${IRIS_DEPTH_RATIO.toFixed(5)} * uEyeIris.z * 0.5 * (sqrt(g11) + sqrt(g22));
				vec3 rr = refract(-eyeV, eyeN, ${(1 / ior).toFixed(6)});
				float cosR = max(-dot(rr, eyeN), 0.2);
				vec3 w = rr * (depth / cosR) + eyeN * depth;
				float a = dot(w, Tu);
				float b = dot(w, Tv);
				shiftUv = vec2(g22 * a - g12 * b, g11 * b - g12 * a) / gd;
				float sl = length(shiftUv);
				shiftUv *= min(1.0, uEyeIris.z * 0.8 / max(sl, 1e-6));
			}
		}
		vec2 gx = dFdx(uv0);
		vec2 gy = dFdy(uv0);
		vec2 uvS = uv0 + shiftUv;
		vec2 d0 = uv0 - uEyeIris.xy;
		float r0 = length(d0);
		float rS = length(uvS - uEyeIris.xy);
		float irisMask = 1.0 - smoothstep(uEyeIris.z * 0.97, uEyeIris.z * 1.03, rS);
		float fillR = uEyeIris.z * 1.08 + ${SCLERA_FILL_FOOTPRINTS.toFixed(1)} * max(length(gx), length(gy));
		vec2 scleraUv = r0 < fillR ? uEyeIris.xy + d0 / max(r0, 1e-5) * fillR : uv0;
		vec3 irisCol = textureGrad(map, uvS, gx, gy).rgb;
		vec3 scleraCol = textureGrad(map, scleraUv, gx, gy).rgb;
		#ifdef EYE_VEINS
		{
			float rim = smoothstep(uEyeIris.z * 2.2, uEyeIris.z * 4.6, r0);
			vec2 dir = d0 / max(r0, 1e-5);
			float n1 = eyeNoise(dir * 9.0 + vec2(r0 * 14.0, r0 * -9.0));
			float ridge = 1.0 - smoothstep(0.0, 0.055, abs(n1 - 0.5));
			scleraCol = mix(scleraCol, scleraCol * vec3(1.0, 0.66, 0.62), ridge * rim * 0.45);
			scleraCol *= 1.0 - 0.10 * rim;
			float l = dot(scleraCol, vec3(0.2126, 0.7152, 0.0722));
			scleraCol = mix(vec3(l), scleraCol, 0.92);
		}
		#endif
		vec3 eyeCol = mix(scleraCol, irisCol, irisMask);
		float ringIn = smoothstep(uEyeIris.z * 0.70, uEyeIris.z * 0.98, rS);
		float ringOut = 1.0 - smoothstep(uEyeIris.z * 0.98, uEyeIris.z * 1.07, rS);
		eyeCol *= 1.0 - ${LIMBAL_STRENGTH.toFixed(3)} * ringIn * ringOut;
		diffuseColor.rgb = diffuse * eyeCol;
	}
	#endif
	float eyeUp = dot(eyeN, uEyeUp);
	float lidTop = mix(0.46, -0.30, uEyeBlink);
	float upperOcc = smoothstep(lidTop, lidTop + 0.42, eyeUp);
	float lowerOcc = smoothstep(-0.58, -0.95, eyeUp);
	eyeOcc = 1.0 - 0.58 * upperOcc - 0.26 * lowerOcc;
	diffuseColor.rgb *= eyeOcc;
	#ifdef EYE_WET
	eyeWet = (1.0 - smoothstep(0.0, 0.05, abs(eyeUp + 0.80))) * (1.0 - uEyeBlink);
	#endif
}`;

			const tail = /* glsl */ `#include <aomap_fragment>
reflectedLight.indirectSpecular *= mix(1.0, eyeOcc, 0.5);
#ifdef EYE_WET
reflectedLight.indirectSpecular += radiance * eyeWet * ${WET_STRENGTH.toFixed(3)};
#endif`;

			shader.fragmentShader =
				defines +
				'\n' +
				shader.fragmentShader
					.replace('void main() {', helpers)
					.replace('#include <map_fragment>', body)
					.replace('#include <aomap_fragment>', tail);
		},
	};
}

// One shading state per eye material: the live uniforms and the per-frame driver.
const states = new WeakMap();

function eyeMeshesShareMaterial(material, mesh) {
	return material.userData?.eyeShadingOwner && material.userData.eyeShadingOwner !== mesh.uuid;
}

function ownMaterial(material, mesh) {
	if (!eyeMeshesShareMaterial(material, mesh)) {
		material.userData.eyeShadingOwner = mesh.uuid;
		return material;
	}
	// Left and right eye share one glTF material, but blink and look-at differ per
	// eye and a material's uniforms are uploaded once per draw batch. Give each
	// eye its own copy.
	const own = material.clone();
	own.userData.eyeShadingOwner = mesh.uuid;
	if (Array.isArray(mesh.material)) {
		const i = mesh.material.indexOf(material);
		if (i >= 0) mesh.material[i] = own;
	} else {
		mesh.material = own;
	}
	return own;
}

function applyWebGL(material, mesh) {
	if (!material.isMeshPhysicalMaterial && !material.isMeshStandardMaterial) return;
	const own = ownMaterial(material, mesh);
	let state = states.get(own);
	const iris = own.map ? resolveIris(own) : null;
	if (!state) {
		state = {
			uniforms: {
				iris: { value: new Vector3(0.5, 0.5, 0.1) },
				blink: { value: 0 },
				up: { value: new Vector3(0, 1, 0) },
			},
			driver: null,
			irisKey: undefined,
		};
		states.set(own, state);
	}
	if (iris) state.uniforms.iris.value.set(iris.cx, iris.cy, iris.radius);
	else if (state.irisKey !== 'none') log(`no iris found for "${own.name || mesh.name}", lid occlusion only`);
	state.irisKey = iris ? iris.source : 'none';

	state.driver ||= createEyeDriver(mesh, state.uniforms);
	const wet = state.driver.hasLid;
	addMaterialPatch(
		own,
		eyeShadingPatch({
			iris: !!iris,
			veins: !!iris?.flatSclera,
			wet,
			uniforms: state.uniforms,
			ior: own.ior || CORNEA_IOR,
		}),
	);
}

function removeWebGL(material, mesh) {
	const state = states.get(material);
	state?.driver?.dispose();
	if (state) state.driver = null;
	removeMaterialPatch(material, EYE_PATCH_ID);
}

/** Registry descriptor: features.js registers it, applyRealismFeatures drives it. */
export const eyeShadingFeature = {
	id: EYE_PATCH_ID,
	key: 'eyes',
	classes: ['eye'],
	backends: ['webgl', 'webgpu'],
	apply(material, mesh, ctx = {}) {
		if (ctx.backend === 'webgpu') applyEyeShadingTSL(material, mesh, ctx);
		else applyWebGL(material, mesh);
	},
	remove(material, mesh) {
		removeWebGL(material, mesh);
		removeEyeShadingTSL(material, mesh);
	},
};

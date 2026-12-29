// Foliage materials. Every plant material is a stock MeshStandardMaterial
// patched in onBeforeCompile with one shared set of uniforms, so wind, snow
// and back-light translucency stay in lockstep across thousands of instances
// and the materials still export as plain PBR through GLTFExporter.

import * as THREE from 'three';

/**
 * One uniform set shared by every material this package makes. Advance uTime
 * (seconds) each frame for wind; call updateSunView for light through leaves.
 */
export const ENV = {
	uTime: { value: 0 },
	uWindStrength: { value: 0.6 },
	uWindDir: { value: new THREE.Vector2(1, 0.25).normalize() },
	uGust: { value: 0.5 },
	uSnow: { value: 0 },
	uSunDirView: { value: new THREE.Vector3(0, 1, 0) },
	uSunColor: { value: new THREE.Color(1, 0.96, 0.88) },
	uTranslucency: { value: 0.6 },
};

const VERTEX_DECL = /* glsl */ `
attribute vec4 aWind;
uniform float uTime;
uniform float uWindStrength;
uniform vec2 uWindDir;
uniform float uGust;
`;

const VERTEX_WIND = /* glsl */ `
{
	#ifdef USE_INSTANCING
		mat4 fsM = modelMatrix * instanceMatrix;
	#else
		mat4 fsM = modelMatrix;
	#endif
	vec2 fsOrigin = vec2(fsM[3][0], fsM[3][2]);
	float fsPh = dot(fsOrigin, vec2(0.173, 0.217));
	vec3 fsWorldDir = normalize(vec3(uWindDir.x, 0.0, uWindDir.y));
	vec3 fsDir = normalize(transpose(mat3(fsM)) * fsWorldDir);
	vec3 fsSide = normalize(transpose(mat3(fsM)) * vec3(-fsWorldDir.z, 0.0, fsWorldDir.x));
	// Gusts roll across the field: a slow travelling wave plus a beat.
	float fsWave = dot(fsOrigin, fsWorldDir.xz) * 0.08;
	float fsGust = 0.55 + 0.45 * sin(uTime * 0.6 - fsWave) * (0.6 + 0.4 * sin(uTime * 0.23 + fsPh * 0.2));
	fsGust = mix(1.0, fsGust, uGust);
	float fsS = uWindStrength;
	float fsSway = aWind.x * fsS * (fsGust * 0.8 + 0.2 * sin(uTime * 1.4 + fsPh));
	transformed += fsDir * fsSway;
	transformed.y -= abs(fsSway) * 0.12 * step(0.0001, aWind.x);
	float fsBr = aWind.y * fsS * fsGust * sin(uTime * 2.3 + aWind.z * 6.2831 + fsPh);
	transformed += (fsDir * 0.5 + fsSide * 0.5 + vec3(0.0, 0.35, 0.0)) * fsBr;
	float fsFl = aWind.w * (0.15 + fsS) * 0.018 * sin(uTime * 8.0 + aWind.z * 40.0 + dot(position, vec3(6.1, 3.7, 5.3)) + fsPh);
	// The raw attribute, not objectNormal: depth materials never declare it.
	transformed += normal * fsFl;
}
`;

const FRAGMENT_DECL = /* glsl */ `
uniform float uSnow;
uniform vec3 uSunDirView;
uniform vec3 uSunColor;
uniform float uTranslucency;
`;

const FRAGMENT_SNOW = /* glsl */ `
{
	vec3 fsWorldN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
	float fsSnow = uSnow * smoothstep(0.25, 0.85, fsWorldN.y);
	diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), fsSnow);
}
`;

const FRAGMENT_TRANSLUCENT = /* glsl */ `
{
	// Sun shining through thin leaves when the viewer looks toward it.
	float fsBack = pow(max(dot(normalize(-vViewPosition), uSunDirView), 0.0), 5.0);
	outgoingLight += diffuseColor.rgb * uSunColor * fsBack * uTranslucency * 1.4;
}
`;

/**
 * Patches a material with wind (vertex), snow (fragment) and, for thin
 * foliage, translucency plus double-sided normals that don't flip.
 */
export function patchFoliage(material, { foliage = false, wind = true } = {}) {
	material.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, ENV);
		if (wind) {
			shader.vertexShader = VERTEX_DECL + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_WIND}`);
		}
		if (material.isMeshDepthMaterial || material.isMeshDistanceMaterial) return;
		let frag = FRAGMENT_DECL + shader.fragmentShader;
		if (foliage) {
			// Cards carry outward canopy normals on both faces; undo the
			// back-face flip so the inside of a crown is not shaded as a hole.
			// tbn holds a copy of the normal, which a normal map would bring back.
			frag = frag.replace(
				'#include <normal_fragment_begin>',
				`#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
	normal *= faceDirection;
	#ifdef USE_NORMALMAP_TANGENTSPACE
		tbn[2] *= faceDirection;
	#endif
#endif`,
			);
			frag = frag.replace('#include <opaque_fragment>', `${FRAGMENT_TRANSLUCENT}\n#include <opaque_fragment>`);
		}
		frag = frag.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAGMENT_SNOW}`);
		shader.fragmentShader = frag;
	};
	material.customProgramCacheKey = () => `foliage:${foliage ? 1 : 0}:${wind ? 1 : 0}`;
	return material;
}

/** A shadow-pass material that sways and cuts out like the visible one. */
function depthFor(map, alphaTest) {
	const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: map || null, alphaTest: map ? alphaTest : 0 });
	patchFoliage(depth, { wind: true });
	return depth;
}

export function barkMaterial({ map, normalMap }) {
	const m = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.92, metalness: 0 });
	m.normalScale.set(1.2, 1.2);
	m.name = 'bark';
	patchFoliage(m);
	m.userData.depth = depthFor(null, 0);
	return m;
}

export function leafMaterial({ map, normalMap, name = 'leaves', roughness = 0.72 }) {
	// No alphaToCoverage: three.js fades alpha in only above alphaTest, which
	// makes thin leaves vanish within a few dozen metres.
	const m = new THREE.MeshStandardMaterial({
		map,
		normalMap,
		alphaTest: 0.45,
		side: THREE.DoubleSide,
		roughness,
		metalness: 0,
	});
	m.normalScale.set(0.6, 0.6);
	// Leaves are matte and thin: keep sky reflections from greying them out.
	m.envMapIntensity = 0.55;
	m.name = name;
	patchFoliage(m, { foliage: true });
	m.userData.depth = depthFor(map, 0.45);
	return m;
}

export function vertexColorFoliage(name, { roughness = 0.8 } = {}) {
	const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness, metalness: 0 });
	m.name = name;
	patchFoliage(m, { foliage: true });
	m.userData.depth = depthFor(null, 0);
	return m;
}

export function solidMaterial(name, color, { map = null, roughness = 0.8, side = THREE.FrontSide, normalMap = null } = {}) {
	const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), map, roughness, metalness: 0, side, normalMap });
	m.name = name;
	patchFoliage(m);
	m.userData.depth = depthFor(null, 0);
	return m;
}

/** Points the translucency term at the sun, in view space, once per frame. */
export function updateSunView(camera, sunDirectionWorld) {
	ENV.uSunDirView.value.copy(sunDirectionWorld).transformDirection(camera.matrixWorldInverse);
}

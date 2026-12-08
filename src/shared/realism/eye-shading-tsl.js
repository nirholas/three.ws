/**
 * WebGPU (TSL) twin of eye-shading.js.
 *
 * WebGPURenderer cannot run `onBeforeCompile`, and a plain MeshPhysicalMaterial
 * is converted to its node twin internally where custom nodes cannot be
 * attached. So on the node renderer each eye mesh gets a MeshPhysicalNodeMaterial
 * built from its material (same textures and surface values) with a `colorNode`
 * that runs the same shading as the GLSL patch: refracted iris parallax, limbal
 * ring, flat-sclera veins and lid occlusion that follows the blink weight. The
 * wet lower-lid line is added through `emissiveNode`-free specular boost on the
 * clearcoat: the node path has no per-fragment access to the environment
 * radiance, so it is carried by `clearcoatNode` instead.
 *
 * The modules `three/webgpu` and `three/tsl` are loaded lazily; the viewer has
 * already loaded them by the time a WebGPU renderer exists, so the swap lands in
 * the same task burst as the model. The material swap is skipped when the mesh
 * has been given a different material meanwhile.
 */

import { Vector3 } from 'three';
import { resolveIris } from './eye-iris.js';
import { createEyeDriver } from './eye-driver.js';

const IRIS_DEPTH_RATIO = 2.5 / 5.9;
const LIMBAL_STRENGTH = 0.5;
const WET_CLEARCOAT_BOOST = 0.55;
const CORNEA_IOR = 1.376;
// Same as eye-shading.js: the sclera fill ring sits this many pixel footprints
// outside the iris so grazing-angle mip levels do not pull the iris edge in.
const SCLERA_FILL_FOOTPRINTS = 2;

// Surface values carried from the source material onto the node material.
const CARRY = [
	'name', 'color', 'map', 'normalMap', 'normalScale', 'roughness', 'roughnessMap', 'metalness', 'metalnessMap',
	'aoMap', 'aoMapIntensity', 'emissive', 'emissiveMap', 'emissiveIntensity', 'envMap', 'envMapIntensity',
	'clearcoat', 'clearcoatRoughness', 'ior', 'specularIntensity', 'specularColor', 'side', 'transparent',
	'opacity', 'alphaTest', 'flatShading',
];

const states = new WeakMap(); // mesh -> { driver, material }

const log = (...args) => globalThis.console?.debug?.('[realism:eyes]', ...args);

function buildNodeMaterial(webgpu, tsl, source, iris, hasLid, uniforms) {
	const {
		Fn, uv, texture, positionView, normalView, frontFacing, dFdx, dFdy, normalize, dot, length, sqrt, max, min,
		abs, mix, smoothstep, select, float, vec2, vec3, refract, floor, fract, sin, clamp,
	} = tsl;
	const material = new webgpu.MeshPhysicalNodeMaterial();
	for (const key of CARRY) {
		const value = source[key];
		if (value === undefined || value === null) continue;
		if (value.isColor || value.isVector2) material[key].copy(value);
		else material[key] = value;
	}
	material.userData = { ...source.userData, eyeShadingTSL: true };

	const hash = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
	const noise = (p) => {
		const i = floor(p);
		const f = fract(p);
		const s = f.mul(f).mul(float(3).sub(f.mul(2)));
		const a = hash(i);
		const b = hash(i.add(vec2(1, 0)));
		const c = hash(i.add(vec2(0, 1)));
		const d = hash(i.add(vec2(1, 1)));
		return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
	};

	const irisU = uniforms.iris;
	const blinkU = uniforms.blink;
	const upU = uniforms.up;
	const ior = source.ior || CORNEA_IOR;

	material.colorNode = Fn(() => {
		const base = vec3(float(source.color?.r ?? 1), float(source.color?.g ?? 1), float(source.color?.b ?? 1));
		const V = normalize(positionView.negate());
		const N = normalize(normalView).mul(select(frontFacing, float(1), float(-1)));
		let rgb = base;

		if (iris && source.map) {
			const uv0 = uv();
			const dpx = dFdx(positionView);
			const dpy = dFdy(positionView);
			const dux = dFdx(uv0);
			const duy = dFdy(uv0);
			const det = dux.x.mul(duy.y).sub(dux.y.mul(duy.x));
			const safeDet = select(abs(det).greaterThan(1e-12), det, float(1));
			const Tu = dpx.mul(duy.y).sub(dpy.mul(dux.y)).div(safeDet);
			const Tv = dpy.mul(dux.x).sub(dpx.mul(duy.x)).div(safeDet);
			const g11 = dot(Tu, Tu);
			const g12 = dot(Tu, Tv);
			const g22 = dot(Tv, Tv);
			const gd = g11.mul(g22).sub(g12.mul(g12));
			const safeGd = select(gd.greaterThan(1e-18), gd, float(1));
			const depth = float(IRIS_DEPTH_RATIO).mul(irisU.z).mul(0.5).mul(sqrt(g11).add(sqrt(g22)));
			const rr = refract(V.negate(), N, float(1 / ior));
			const cosR = max(dot(rr, N).negate(), 0.2);
			const w = rr.mul(depth.div(cosR)).add(N.mul(depth));
			const a = dot(w, Tu);
			const b = dot(w, Tv);
			let shift = vec2(g22.mul(a).sub(g12.mul(b)), g11.mul(b).sub(g12.mul(a))).div(safeGd);
			const valid = abs(det).greaterThan(1e-12).and(gd.greaterThan(1e-18));
			shift = select(valid, shift, vec2(0, 0));
			shift = shift.mul(min(float(1), irisU.z.mul(0.8).div(max(length(shift), 1e-6))));

			const centre = vec2(irisU.x, irisU.y);
			const R = irisU.z;
			const uvS = uv0.add(shift);
			const d0 = uv0.sub(centre);
			const r0 = length(d0);
			const rS = length(uvS.sub(centre));
			const irisMask = float(1).sub(smoothstep(R.mul(0.97), R.mul(1.03), rS));
			const fillR = R.mul(1.08).add(max(length(dux), length(duy)).mul(SCLERA_FILL_FOOTPRINTS));
			const clampedUv = centre.add(d0.div(max(r0, 1e-5)).mul(fillR));
			const scleraUv = select(r0.lessThan(fillR), clampedUv, uv0);
			const irisCol = texture(source.map, uvS).grad(dux, duy).rgb;
			let scleraCol = texture(source.map, scleraUv).grad(dux, duy).rgb;
			if (iris.flatSclera) {
				const rim = smoothstep(R.mul(2.2), R.mul(4.6), r0);
				const dir = d0.div(max(r0, 1e-5));
				const n1 = noise(dir.mul(9).add(vec2(r0.mul(14), r0.mul(-9))));
				const ridge = float(1).sub(smoothstep(0, 0.055, abs(n1.sub(0.5))));
				scleraCol = mix(scleraCol, scleraCol.mul(vec3(1, 0.66, 0.62)), ridge.mul(rim).mul(0.45));
				scleraCol = scleraCol.mul(float(1).sub(rim.mul(0.1)));
				const l = dot(scleraCol, vec3(0.2126, 0.7152, 0.0722));
				scleraCol = mix(vec3(l, l, l), scleraCol, 0.92);
			}
			let eyeCol = mix(scleraCol, irisCol, irisMask);
			const ringIn = smoothstep(R.mul(0.7), R.mul(0.98), rS);
			const ringOut = float(1).sub(smoothstep(R.mul(0.98), R.mul(1.07), rS));
			eyeCol = eyeCol.mul(float(1).sub(ringIn.mul(ringOut).mul(LIMBAL_STRENGTH)));
			rgb = base.mul(eyeCol);
		} else if (source.map) {
			rgb = base.mul(texture(source.map).rgb);
		}

		const eyeUp = dot(N, upU);
		const lidTop = mix(float(0.46), float(-0.3), blinkU);
		const upperOcc = smoothstep(lidTop, lidTop.add(0.42), eyeUp);
		const lowerOcc = smoothstep(float(-0.58), float(-0.95), eyeUp);
		const occ = clamp(float(1).sub(upperOcc.mul(0.58)).sub(lowerOcc.mul(0.26)), 0, 1);
		return rgb.mul(occ);
	})();

	if (hasLid) {
		material.clearcoatNode = Fn(() => {
			const N = normalize(normalView);
			const eyeUp = dot(N, upU);
			const wet = float(1).sub(smoothstep(0, 0.05, abs(eyeUp.add(0.8)))).mul(float(1).sub(blinkU));
			return clamp(float(source.clearcoat ?? 1).add(wet.mul(WET_CLEARCOAT_BOOST)), 0, 1);
		})();
	}
	material.needsUpdate = true;
	return material;
}

/** Swap `mesh`'s eye material for its node twin (WebGPU renderer only). */
export function applyEyeShadingTSL(material, mesh) {
	if (material.isNodeMaterial || states.has(mesh)) return;
	const iris = material.map ? resolveIris(material) : null;
	const uniformsReady = Promise.all([import('three/webgpu'), import('three/tsl')]);
	states.set(mesh, { driver: null, material: null, original: material });
	uniformsReady
		.then(([webgpu, tsl]) => {
			const state = states.get(mesh);
			if (!state || mesh.material !== material) return;
			const uniforms = {
				iris: tsl.uniform(new Vector3(iris?.cx ?? 0.5, iris?.cy ?? 0.5, iris?.radius ?? 0.1)),
				blink: tsl.uniform(0),
				up: tsl.uniform(new Vector3(0, 1, 0)),
			};
			const driver = createEyeDriver(mesh, uniforms);
			if (!iris) log(`no iris found for "${material.name || mesh.name}", lid occlusion only`);
			const nodeMaterial = buildNodeMaterial(webgpu, tsl, material, iris, driver.hasLid, uniforms);
			state.driver = driver;
			state.material = nodeMaterial;
			mesh.material = nodeMaterial;
		})
		.catch((err) => {
			states.delete(mesh);
			globalThis.console?.warn?.('[realism:eyes] WebGPU eye shading unavailable, keeping the stock eye:', err?.message || err);
		});
}

/** Put the original material back on `mesh`. */
export function removeEyeShadingTSL(material, mesh) {
	const state = mesh ? states.get(mesh) : null;
	if (!state) return;
	state.driver?.dispose();
	if (state.material && mesh.material === state.material) mesh.material = state.original;
	states.delete(mesh);
}

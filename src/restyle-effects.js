// Restyle view effects that run on whichever backend the renderer factory chose.
//
// The Restyle Studio edits plain glTF PBR materials. A view effect is something
// the live preview adds on top of those materials without changing the exported
// asset, so it must never leak into the GLB. Two implementations of the same
// look share one parameter set:
//
//   webgl   MeshStandardMaterial + an `onBeforeCompile` patch that adds a
//           Fresnel rim term to `totalEmissiveRadiance`.
//   webgpu  MeshStandardNodeMaterial / MeshPhysicalNodeMaterial with an
//           `emissiveNode` built from TSL (`three/tsl`), the same term.
//
// The second effect, hidden-line, redraws the model as depth-tested coordinate
// lines on a dark fill: the look of C++ 3D Styles #536 "Hidden-line wireframe"
// (github.com/petergpt/cpp-3d-styles, MIT). The film draws lines along each
// surface's own parameters; a GLB's UVs are a texture atlas, so here the lines
// are the model's sections by evenly spaced x, y and z planes, measured in
// bind pose. Each family fades where the surface lies flat to its planes, so a
// torso reads as rings and verticals and an outstretched arm as rings around
// the arm. The lines ride a skinned surface when the model animates, the
// opaque fill hides the back lines, and a contour closes the silhouette.
//
// Because node materials are not glTF-exportable, the WebGPU path swaps the
// loaded materials for node materials on mount and `withClassicMaterials`
// swaps the original classic materials back for the duration of an export, so
// the exported GLB is identical regardless of backend.

import { Box3, Color, Vector3 } from 'three';

export const RIM_POWER = 3;
/** Section planes across the model's height; the same spacing runs in x and z. */
export const HIDDEN_LINE_DIVISIONS = 28;
/** Brand stage (#0a0a0b) under white-blue ink, as in the three.ws wireframe film. */
export const HIDDEN_LINE_FILL = '#0a0a0b';
export const HIDDEN_LINE_INK = '#ced4e4';

// GLSL shared by the WebGL patch. `hlInk` is the coverage of a one-pixel line
// at every integer of `c`, antialiased with its screen-space derivative `w`.
// `hlFamily` keeps a family only where the surface cuts its planes steeply
// (`n` is that axis of the normal) and where its lines are not too dense to read.
const HIDDEN_LINE_GLSL = `
uniform float uHlAmount;
uniform vec3 uHlInk;
uniform vec3 uHlFill;
uniform vec3 uHlCentre;
uniform float uHlStep;
varying vec3 vHlPos;
varying vec3 vHlNormal;
float hlInk(float c, float w) {
	float d = abs(fract(c - 0.5) - 0.5) / max(w, 1e-5);
	return 1.0 - smoothstep(0.55, 1.45, d);
}
float hlFamily(float c, float w, float n) {
	return hlInk(c, w) * (1.0 - smoothstep(0.55, 0.85, n)) * (1.0 - smoothstep(0.3, 0.5, w));
}`;

const classicOf = new WeakMap(); // node material -> the glTF material it replaced

function isGltfPbr(m) {
	return !!m && 'metalness' in m && 'roughness' in m && !!m.color && typeof m.color.getHex === 'function';
}

function eachMaterialSlot(root, visit) {
	root.traverse((node) => {
		if (!node.material) return;
		if (Array.isArray(node.material)) {
			node.material = node.material.map((m) => visit(m, node));
		} else {
			node.material = visit(node.material, node);
		}
	});
}

/**
 * Backend adapter for one Restyle session.
 *
 * @param {'webgpu' | 'webgl'} backend
 * @returns {Promise<{
 *   backend: string,
 *   adopt: (root: import('three').Object3D) => void,
 *   fit: (root: import('three').Object3D) => void,
 *   setRim: (p: { strength?: number, color?: string }) => void,
 *   setHiddenLine: (p: { amount?: number, color?: string }) => void,
 *   withClassicMaterials: <T>(root: import('three').Object3D, fn: () => Promise<T>) => Promise<T>,
 * }>}
 */
export async function createRestyleEffects(backend) {
	const rim = { color: new Color('#6ea8ff'), strength: 0 };
	const webgpu = backend === 'webgpu';

	let tsl = null;
	let nodes = null;
	let rimNodeUniforms = null;
	if (webgpu) {
		const [tslMod, webgpuMod] = await Promise.all([import('three/tsl'), import('three/webgpu')]);
		tsl = tslMod;
		nodes = webgpuMod;
		rimNodeUniforms = { color: tsl.uniform(rim.color), strength: tsl.uniform(rim.strength) };
	}
	const glslUniforms = { uRimColor: { value: rim.color }, uRimStrength: { value: rim.strength } };

	// Hidden-line. The WebGL patch writes after tone mapping and colour-space
	// conversion, so its colours are sRGB; the node path works in linear and
	// lets the renderer's output transform convert, so it reads the Colors.
	const line = {
		amount: 0,
		ink: new Color(HIDDEN_LINE_INK),
		fill: new Color(HIDDEN_LINE_FILL),
		centre: new Vector3(),
		step: 1 / HIDDEN_LINE_DIVISIONS,
	};
	const hlGl = {
		uHlAmount: { value: 0 },
		uHlInk: { value: new Vector3() },
		uHlFill: { value: new Vector3() },
		uHlCentre: { value: line.centre },
		uHlStep: { value: line.step },
	};
	const toSrgb = (color, out) => {
		const c = color.clone().convertLinearToSRGB();
		// Color stores linear values when colour management is on (the default).
		return out.set(c.r, c.g, c.b);
	};
	const syncLineColors = () => {
		toSrgb(line.ink, hlGl.uHlInk.value);
		toSrgb(line.fill, hlGl.uHlFill.value);
	};
	syncLineColors();
	let lineNodeUniforms = null;
	if (webgpu) {
		lineNodeUniforms = {
			amount: tsl.uniform(0),
			ink: tsl.uniform(line.ink),
			fill: tsl.uniform(line.fill),
			centre: tsl.uniform(line.centre),
			step: tsl.uniform(line.step),
		};
	}

	const patched = new WeakSet();

	function patchClassic(m) {
		if (!isGltfPbr(m) || patched.has(m)) return m;
		m.onBeforeCompile = (shader) => {
			shader.uniforms.uRimColor = glslUniforms.uRimColor;
			shader.uniforms.uRimStrength = glslUniforms.uRimStrength;
			Object.assign(shader.uniforms, hlGl);
			if (shader.vertexShader) {
				// Bind-pose position in world units: interpolated per vertex, so the
				// lines ride a skinned surface the way a texture would.
				shader.vertexShader = shader.vertexShader
					.replace('#include <common>', '#include <common>\nvarying vec3 vHlPos;\nvarying vec3 vHlNormal;')
					.replace(
						'#include <project_vertex>',
						'#include <project_vertex>\n\tvHlPos = (modelMatrix * vec4(position, 1.0)).xyz;\n\tvHlNormal = mat3(modelMatrix) * normal;',
					);
			}
			shader.fragmentShader = shader.fragmentShader
				.replace(
					'#include <common>',
					`#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;${HIDDEN_LINE_GLSL}`,
				)
				.replace(
					'#include <dithering_fragment>',
					`#include <dithering_fragment>
	if (uHlAmount > 0.0) {
		vec3 hlC = (vHlPos - uHlCentre) / uHlStep;
		vec3 hlW = fwidth(hlC);
		vec3 hlN = abs(normalize(vHlNormal));
		float hlLines = max(max(hlFamily(hlC.x, hlW.x, hlN.x), hlFamily(hlC.y, hlW.y, hlN.y)), hlFamily(hlC.z, hlW.z, hlN.z));
		float hlEdge = smoothstep(0.78, 0.97, 1.0 - abs(dot(normalize(normal), normalize(vViewPosition))));
		vec3 hlLook = mix(uHlFill, uHlInk, max(hlLines, hlEdge));
		gl_FragColor.rgb = mix(gl_FragColor.rgb, hlLook, uHlAmount);
	}`,
				)
				.replace(
					'#include <emissivemap_fragment>',
					`#include <emissivemap_fragment>
totalEmissiveRadiance += uRimColor * uRimStrength * pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), ${RIM_POWER.toFixed(1)});`,
				);
		};
		m.customProgramCacheKey = () => 'restyle-fx';
		// A WeakSet, not userData: userData is serialised into the GLB.
		patched.add(m);
		m.needsUpdate = true;
		return m;
	}

	function toNodeMaterial(m) {
		if (!isGltfPbr(m) || m.isNodeMaterial) return m;
		const Cls = m.isMeshPhysicalMaterial ? nodes.MeshPhysicalNodeMaterial : nodes.MeshStandardNodeMaterial;
		const node = new Cls();
		for (const key in m) node[key] = m[key];
		const { materialEmissive, normalView, positionViewDirection, dot, saturate, oneMinus, pow, float } = tsl;
		const fresnel = pow(oneMinus(saturate(dot(normalView, positionViewDirection))), float(RIM_POWER));
		node.emissiveNode = materialEmissive.add(rimNodeUniforms.color.mul(rimNodeUniforms.strength).mul(fresnel));
		node.outputNode = hiddenLineNode();
		classicOf.set(node, m);
		node.needsUpdate = true;
		return node;
	}

	// The node twin of the GLSL above, applied to the material's final output.
	function hiddenLineNode() {
		const {
			output, vec4, float, fract, abs, max, fwidth, smoothstep, mix, dot, normalize,
			positionGeometry, normalGeometry, modelWorldMatrix, normalView, positionViewDirection,
		} = tsl;
		const u = lineNodeUniforms;
		const ink = (c, w) => float(1).sub(smoothstep(0.55, 1.45, abs(fract(c.sub(0.5)).sub(0.5)).div(max(w, 1e-5))));
		const family = (c, w, n) => ink(c, w)
			.mul(float(1).sub(smoothstep(0.55, 0.85, n)))
			.mul(float(1).sub(smoothstep(0.3, 0.5, w)));
		const c = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz.sub(u.centre).div(u.step);
		const w = fwidth(c);
		const n = abs(normalize(modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz));
		const lines = max(max(family(c.x, w.x, n.x), family(c.y, w.y, n.y)), family(c.z, w.z, n.z));
		const edge = smoothstep(0.78, 0.97, float(1).sub(abs(dot(normalView, positionViewDirection))));
		const look = mix(u.fill, u.ink, max(lines, edge));
		return vec4(mix(output.rgb, look, u.amount), output.a);
	}

	/**
	 * Measure a mounted, framed model so the hidden lines scale with it: the
	 * section planes are centred on its bounds and divide its height evenly.
	 * Call after the model has its final transform.
	 */
	function fit(root) {
		const box = new Box3().setFromObject(root);
		if (box.isEmpty()) return;
		const centre = box.getCenter(new Vector3());
		line.centre.copy(centre);
		const height = Math.max(box.max.y - box.min.y, 1e-3);
		line.step = height / HIDDEN_LINE_DIVISIONS;
		hlGl.uHlStep.value = line.step;
		if (lineNodeUniforms) lineNodeUniforms.step.value = line.step;
	}

	function setHiddenLine({ amount, color } = {}) {
		if (typeof amount === 'number' && Number.isFinite(amount)) {
			line.amount = Math.min(1, Math.max(0, amount));
			hlGl.uHlAmount.value = line.amount;
			if (lineNodeUniforms) lineNodeUniforms.amount.value = line.amount;
		}
		if (color) {
			line.ink.set(color);
			syncLineColors();
		}
	}

	function adopt(root) {
		const done = new Map();
		eachMaterialSlot(root, (m) => {
			if (done.has(m)) return done.get(m);
			const next = webgpu ? toNodeMaterial(m) : patchClassic(m);
			done.set(m, next);
			return next;
		});
	}

	function setRim({ strength, color } = {}) {
		if (typeof strength === 'number' && Number.isFinite(strength)) {
			rim.strength = Math.max(0, strength);
			glslUniforms.uRimStrength.value = rim.strength;
			if (rimNodeUniforms) rimNodeUniforms.strength.value = rim.strength;
		}
		if (color) {
			rim.color.set(color);
			// The uniforms hold the same Color instance, so both paths follow it.
		}
	}

	async function withClassicMaterials(root, fn) {
		if (!webgpu) return fn();
		const restore = new Map(); // classic -> node material
		eachMaterialSlot(root, (m) => {
			const classic = classicOf.get(m);
			if (!classic) return m;
			// Sync every live edit made on the node material back onto the classic
			// one it replaced, so the export carries the user's changes.
			for (const key of SYNCED_KEYS) if (key in m) copyProp(classic, key, m[key]);
			restore.set(classic, m);
			return classic;
		});
		try {
			return await fn();
		} finally {
			eachMaterialSlot(root, (m) => restore.get(m) ?? m);
		}
	}

	return { backend, adopt, fit, setRim, setHiddenLine, withClassicMaterials };
}

const SYNCED_KEYS = [
	'color', 'metalness', 'roughness', 'emissive', 'emissiveIntensity', 'opacity', 'transparent',
	'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap',
	'envMapIntensity', 'side', 'alphaTest',
	'clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'sheen', 'sheenRoughness',
	'sheenColor', 'iridescence', 'iridescenceIOR', 'specularIntensity', 'specularColor',
];

function copyProp(target, key, value) {
	const cur = target[key];
	if (cur && cur.isColor && value && value.isColor) cur.copy(value);
	else target[key] = value;
}

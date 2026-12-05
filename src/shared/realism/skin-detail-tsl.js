/**
 * WebGPU (TSL) twin of skin-detail.js: the same detail normal, cavity and
 * specular occlusion, built as node graphs on a MeshPhysicalNodeMaterial.
 *
 * The node renderer converts a plain MeshPhysicalMaterial on its own but throws
 * away any custom nodes, so a skin slot is swapped for a node material copied
 * from the original and the original is kept on the mesh for `restore`. The
 * viewer hands this module the `three/tsl` namespace and the node material
 * class (`nodeLib.tsl`, `nodeLib.MeshPhysicalNodeMaterial`), which keeps
 * `three/webgpu` out of the WebGL bundle.
 *
 * Calibration (tile size, UV density, triplanar fallback) is shared with the
 * WebGL path through `measureUvDensity` and `detailScaleFor`.
 */

import {
	measureUvDensity,
	detailScaleFor,
	getSkinDetailMap,
	SKIN_DETAIL_ORIGINALS as ORIGINALS,
	DETAIL_STRENGTH,
	CAVITY_STRENGTH,
	DETAIL_TEXELS,
} from './skin-detail.js';
import { copyToNodeMaterial } from './node-material-copy.js';

function slotsOf(mesh) {
	return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/** Build the node graph pieces for one material. Exposed for tests. */
export function buildSkinDetailNodes(tsl, texture, { mode, scale }) {
	const {
		Fn, uniform, vec2, vec3, float, mix, smoothstep, dFdx, dFdy, cross, dot, normalize, length, max, abs, pow,
		inverseSqrt, uv, positionView, positionGeometry, normalGeometry, materialNormal,
	} = tsl;

	const uScale = uniform(scale);
	const uStrength = uniform(0);
	const uCavity = uniform(CAVITY_STRENGTH);

	// vec4: xyz normal offset in the screen-derived tangent frame, w cavity.
	const sampleDetail = Fn(([uvIn, N, p]) => {
		const dp1 = dFdx(p);
		const dp2 = dFdy(p);
		const duv1 = dFdx(uvIn);
		const duv2 = dFdy(uvIn);
		const dp2perp = cross(dp2, N);
		const dp1perp = cross(N, dp1);
		const T = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x));
		const B = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y));
		const invmax = inverseSqrt(max(dot(T, T), dot(B, B)).add(1e-20));
		const texel = texture.sample(uvIn).rgb;
		const d = texel.xy.mul(2).sub(1);
		const footprint = max(length(duv1), length(duv2)).mul(DETAIL_TEXELS);
		const fade = float(1).sub(smoothstep(4, 10, footprint));
		const offset = T.mul(d.x).add(B.mul(d.y)).mul(invmax).mul(fade);
		return offset.toVec4 ? offset.toVec4(mix(1, texel.b, fade)) : tsl.vec4(offset, mix(1, texel.b, fade));
	});

	const N = materialNormal;
	const p = positionView.negate();
	let detail;
	if (mode === 'triplanar') {
		const w0 = pow(abs(normalize(normalGeometry)), vec3(4));
		const w = w0.div(w0.x.add(w0.y).add(w0.z).add(1e-5));
		const sp = positionGeometry.mul(uScale);
		const dx = sampleDetail(vec2(sp.z, sp.y), N, p);
		const dy = sampleDetail(vec2(sp.x, sp.z), N, p);
		const dz = sampleDetail(vec2(sp.x, sp.y), N, p);
		const offset = dx.xyz.mul(w.x).add(dy.xyz.mul(w.y)).add(dz.xyz.mul(w.z));
		const cav = dx.w.mul(w.x).add(dy.w.mul(w.y)).add(dz.w.mul(w.z));
		detail = { offset, cav };
	} else {
		const d = sampleDetail(uv().mul(uScale), N, p);
		detail = { offset: d.xyz, cav: d.w };
	}

	const normalNode = normalize(N.add(detail.offset.mul(uStrength)));
	const cavity = mix(float(1), detail.cav, uCavity);
	return { normalNode, cavity, uniforms: { scale: uScale, strength: uStrength, cavity: uCavity } };
}

/**
 * Swap one skin slot of `mesh` for a node material carrying the detail graph.
 *
 * @param {object} nodeLib `{ tsl, MeshPhysicalNodeMaterial }`
 * @returns {boolean} true when the mesh slot now carries the detail graph
 */
export function applySkinDetailNodes(material, mesh, ctx = {}, nodeLib = ctx.nodeLib) {
	const tsl = nodeLib?.tsl;
	const Node = nodeLib?.MeshPhysicalNodeMaterial;
	if (!tsl || !Node || !material || !mesh) return false;
	if (material.userData?.skinDetailNode) return true;
	if (!(material.isMeshPhysicalMaterial || material.isMeshStandardMaterial)) return false;

	let top = mesh;
	while (top.parent) top = top.parent;
	top.updateMatrixWorld?.(true);
	const m = measureUvDensity(mesh.geometry, mesh.matrixWorld, mesh);
	const mode = m.usable ? 'uv' : 'triplanar';
	const mapUniform = getSkinDetailMap();
	const texNode = tsl.texture(mapUniform.value);

	const node = new Node();
	copyToNodeMaterial(node, material);
	node.name = material.name;
	node.userData = { ...material.userData, skinDetailNode: true };
	const built = buildSkinDetailNodes(tsl, texNode, { mode, scale: detailScaleFor(m) });
	node.normalNode = built.normalNode;
	const baseAo = tsl.materialAO;
	node.aoNode = baseAo ? baseAo.mul(built.cavity) : built.cavity;
	node.needsUpdate = true;

	mesh[ORIGINALS] ||= new Map();
	const slots = slotsOf(mesh);
	const i = slots.indexOf(material);
	if (i < 0) return false;
	mesh[ORIGINALS].set(node.uuid, material);
	if (Array.isArray(mesh.material)) mesh.material[i] = node;
	else mesh.material = node;

	getSkinDetailMap(() => {
		built.uniforms.strength.value = DETAIL_STRENGTH;
		ctx.invalidate?.();
	});
	return true;
}

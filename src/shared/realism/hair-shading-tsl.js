/**
 * WebGPU (TSL) twin of hair-shading.js.
 *
 * WebGPURenderer cannot run `onBeforeCompile`, and a plain MeshPhysicalMaterial
 * is converted to its node twin internally where custom nodes cannot be
 * attached. So each hair slot gets a MeshPhysicalNodeMaterial built from its
 * material (same textures and surface values), and the shading uses the node
 * material's own physically based terms instead of a hand-written Kajiya-Kay:
 *
 *  - Stretched highlight: the built-in `anisotropy`, with `anisotropyRotation`
 *    set from the strand axis hair-direction.js detected, so the highlight is
 *    stretched across the strands. The node material derives its tangent frame
 *    from the UVs (`computeTangents`), which needs an indexed mesh with normals
 *    and UVs; a mesh without them keeps isotropic sheen and logs one debug line.
 *  - Tinted second lobe: the node material's sheen lobe, coloured by the live
 *    textured albedo with the same knee as the WebGL tint (dark hair keeps a
 *    dim lobe), so a wardrobe tint recolours it with no rebuild.
 *  - Transparency: alpha-to-coverage when the pipeline samples 4 times, else the
 *    original alpha test.
 *
 * The root/tip shift and the per-card jitter of the WebGL path have no node
 * equivalent in the physical material, so on WebGPU the highlight is the
 * anisotropic primary plus the sheen lobe. The WebGL path is the reference look.
 *
 * `three/webgpu` and `three/tsl` arrive through `ctx.nodeLib` (loaded by the
 * viewer when the WebGPU renderer was chosen), which keeps them out of the WebGL
 * bundle. Turning the feature off puts the original material back.
 */

import { resolveStrandTangents } from './hair-direction.js';
// Circular with hair-shading.js; the knee is only read when a material is built.
import { SECONDARY_TINT_KNEE } from './hair-shading.js';

export const HAIR_TSL_ID = 'hair-shading-tsl';
const MIN_ALPHA_COVERAGE_SAMPLES = 4;
const ANISOTROPY = 0.7;
const SHEEN_ROUGHNESS = 0.35;
const EYE_PART_RE = /eyebrow|eyelash|brow|lash/i;

// Surface values carried from the source material onto the node material.
const CARRY = [
	'name', 'color', 'map', 'normalMap', 'normalScale', 'roughness', 'roughnessMap', 'metalness', 'metalnessMap',
	'aoMap', 'aoMapIntensity', 'emissive', 'emissiveMap', 'emissiveIntensity', 'envMap', 'envMapIntensity',
	'alphaMap', 'sheenRoughness', 'ior', 'specularIntensity', 'specularColor', 'side', 'transparent', 'opacity',
	'alphaTest', 'depthWrite', 'flatShading', 'vertexColors',
];

const log = (...args) => globalThis.console?.debug?.('[realism:hair]', ...args);

const originals = new WeakMap(); // node material -> source material

function slotsOf(mesh) {
	return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function setSlot(mesh, index, material) {
	if (Array.isArray(mesh.material)) mesh.material[index] = material;
	else mesh.material = material;
}

/** The secondary-lobe strength and spread this feature owns on its node material. */
function setHairSheen(node) {
	node.sheen = 1;
	node.sheenRoughness = SHEEN_ROUGHNESS;
}

/** A mesh can take the node renderer's tangent frame only with an index, normals and UVs. */
function canDeriveTangents(geometry) {
	return !!(geometry?.index && geometry.attributes?.normal && geometry.attributes?.uv);
}

/**
 * @param {import('three').Material} material a hair slot (MeshStandard/Physical)
 * @param {import('three').Mesh} mesh
 * @param {{ nodeLib?: { tsl: object, MeshPhysicalNodeMaterial: Function }, msaa?: number, invalidate?: Function }} ctx
 * @returns {import('three').Material|null} the node material now on the slot, or null when nothing changed
 */
export function applyHairShadingTSL(material, mesh, ctx = {}) {
	const tsl = ctx.nodeLib?.tsl;
	const Node = ctx.nodeLib?.MeshPhysicalNodeMaterial;
	if (!tsl || !Node || !material || !mesh) return null;
	if (material.userData?.hairShadingNode) {
		// Already swapped: the viewer re-runs the base material pass on every
		// realism change, and that pass writes its own sheen onto this slot.
		// The registry always runs after it, so restore the lobe this feature owns.
		setHairSheen(material);
		return material;
	}
	if (!(material.isMeshPhysicalMaterial || material.isMeshStandardMaterial)) return null;
	if (EYE_PART_RE.test(`${mesh.name} ${material.name}`)) return null;

	const slots = slotsOf(mesh);
	const index = slots.indexOf(material);
	if (index < 0) return null;

	const direction = resolveStrandTangents(mesh.geometry, {
		textures: [material.alphaMap, material.map],
		name: mesh.name || material.name,
	});
	const anisotropic = !!direction && direction.axis !== 'gravity' && canDeriveTangents(mesh.geometry);
	if (!anisotropic) log(`"${mesh.name || material.name}" has no UV tangent frame, sheen only on WebGPU`);

	const { diffuseColor, max, vec3, float } = tsl;
	const node = new Node();
	for (const key of CARRY) {
		const value = material[key];
		if (value === undefined || value === null || !(key in node)) continue;
		if (value.isColor || value.isVector2) node[key].copy(value);
		else node[key] = value;
	}
	node.userData = { ...material.userData, hairShadingNode: true };

	// Secondary lobe colour: the live textured albedo, scaled like the WebGL
	// tint (secondaryTint), so dark hair keeps a dim lobe and light hair a full one.
	const albedo = diffuseColor.rgb;
	const peak = max(max(albedo.r, albedo.g), max(albedo.b, float(SECONDARY_TINT_KNEE)));
	setHairSheen(node);
	node.sheenNode = vec3(albedo).div(peak);

	if (anisotropic) {
		node.anisotropy = ANISOTROPY;
		// The detected axis runs along the strand: stretch across it. Rotation 0
		// stretches along U, so a V strand axis needs none and a U axis needs a quarter turn.
		node.anisotropyRotation = direction.axis === 'v' ? 0 : Math.PI / 2;
	}

	const hasCutout = !!(material.map || material.alphaMap) && material.alphaTest > 0;
	node.alphaToCoverage = hasCutout && (ctx.msaa || 0) >= MIN_ALPHA_COVERAGE_SAMPLES;
	if (node.alphaToCoverage) {
		// Coverage alpha needs no sorting: blended (glTF BLEND) hair draws in the
		// opaque pass with depth writes on, so its cards occlude each other instead
		// of flickering as they re-sort. The original keeps its blend for removal.
		node.transparent = false;
		node.depthWrite = true;
	}
	node.needsUpdate = true;

	originals.set(node, material);
	setSlot(mesh, index, node);
	ctx.invalidate?.();
	return node;
}

/** Put the original material back and carry a wardrobe tint across. */
export function removeHairShadingTSL(material, mesh) {
	const source = originals.get(material);
	if (!source || !mesh) return false;
	const slots = slotsOf(mesh);
	const index = slots.indexOf(material);
	if (index < 0) return false;
	if (material.color && source.color) source.color.copy(material.color);
	setSlot(mesh, index, source);
	originals.delete(material);
	source.needsUpdate = true;
	return true;
}

/** The material a hair node material was built from, or null. */
export function hairShadingSource(material) {
	return originals.get(material) ?? null;
}

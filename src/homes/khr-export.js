// Writes a configured house's material options into a GLB as KHR_materials_variants,
// so any glTF viewer that supports the extension (the AR viewer included) can switch
// flooring, wall paint and the like without a rebuild.
//
// The house GLB comes from the three.js exporter, which keeps material names and
// material userData as extras. A material option targets the same surfaces here as
// on the 3D page (src/homes/house.js applyMaterialEffect): floor materials are named
// "Floor <kind>", walls "Wall", and the rest carry their target in extras.target.
// The buyer's selection becomes each primitive's default material.
//
// glTF-Transform (Apache-2.0) does the reading and writing, as in src/khr-variants.js.

import { WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsVariants } from '@gltf-transform/extensions';
import { selectedIds } from './rules.js';

const WOOD_KINDS = new Set(['living', 'bedroom', 'circulation', 'other']);

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function linear(hex) {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map(toLinear);
}

/** Which surface a material belongs to: { surface, kind } or null. */
function surfaceOf(material) {
	const name = material.getName() || '';
	const floor = /^Floor (.+)$/.exec(name);
	if (floor) return { surface: 'floors', kind: floor[1] };
	if (name === 'Wall') return { surface: 'walls', kind: null };
	const target = material.getExtras()?.target;
	return typeof target === 'string' ? { surface: target, kind: null } : null;
}

function hits(effect, found) {
	const [surface, sub] = effect.target.split(':');
	if (found.surface !== surface) return false;
	if (surface !== 'floors') return true;
	return sub === found.kind || sub === 'all' || (sub === 'living' && WOOD_KINDS.has(found.kind));
}

/**
 * @param {ArrayBuffer|Uint8Array} glbBytes the house GLB
 * @param {object} options the validated options file
 * @param {object} selection the buyer's selection
 * @returns {Promise<Uint8Array>} the GLB with variants (the input bytes when no option varies a material)
 */
export async function addVariantsToGlb(glbBytes, options, selection) {
	const bytes = glbBytes instanceof Uint8Array ? glbBytes : new Uint8Array(glbBytes);
	const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
	const doc = await io.readBinary(bytes);
	const chosen = selectedIds(options, selection);
	const ext = doc.createExtension(KHRMaterialsVariants);
		const claimed = new Set();
	let added = 0;

	for (const group of options.groups) {
		if (group.select !== 'one') continue;
		const choices = group.options.filter((o) => o.effect?.type === 'material');
		if (!choices.length) continue;
		const variants = new Map(choices.map((o) => [o.id, ext.createVariant(o.id)]));
		const prims = [];
		for (const mesh of doc.getRoot().listMeshes()) {
			for (const prim of mesh.listPrimitives()) {
				const material = prim.getMaterial();
				const found = material && surfaceOf(material);
				if (!found || claimed.has(prim)) continue;
				if (choices.some((o) => hits(o.effect, found))) prims.push({ prim, material, found });
			}
		}
		for (const { prim, material, found } of prims) {
			claimed.add(prim);
			const mappings = [];
			let current = null;
			for (const option of choices) {
				if (!hits(option.effect, found)) continue;
				const m = material.clone().setName(`${material.getName()}:${option.id}`);
				const [r, g, b] = linear(option.effect.color);
				const [, , , a] = material.getBaseColorFactor();
				m.setBaseColorFactor([r, g, b, a]);
				if (option.effect.roughness != null) m.setRoughnessFactor(option.effect.roughness);
				if (option.effect.metalness != null) m.setMetalnessFactor(option.effect.metalness);
				mappings.push(ext.createMapping().setMaterial(m).addVariant(variants.get(option.id)));
				if (chosen.has(option.id)) current = m;
			}
			if (current) prim.setMaterial(current);
			const holder = ext.createMappingList();
			for (const m of mappings) holder.addMapping(m);
			prim.setExtension('KHR_materials_variants', holder);
			added++;
		}
	}
	if (!added) return bytes;
	return io.writeBinary(doc);
}

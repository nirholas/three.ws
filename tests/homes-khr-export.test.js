import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { validateOptions, defaultSelection, applyChoice } from '../src/homes/rules.js';
import { addVariantsToGlb } from '../src/homes/khr-export.js';
import { parseVariantTable } from '../src/khr-variants.js';

const raw = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/options.json', import.meta.url), 'utf8'));
const options = validateOptions(raw);
const plan = null;

const hex = (n) => [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];

async function houseGlb() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene('house');
	const prim = (name, material) => {
		const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer);
		const p = doc.createPrimitive().setAttribute('POSITION', pos).setMaterial(material);
		scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
	};
	prim('living', doc.createMaterial('Floor living').setBaseColorFactor(hex(0xb98a5e)));
	prim('kitchen', doc.createMaterial('Floor kitchen').setBaseColorFactor(hex(0xe7e2d8)));
	prim('wall', doc.createMaterial('Wall').setBaseColorFactor(hex(0xffffff)));
	return new WebIO().registerExtensions(ALL_EXTENSIONS).writeBinary(doc);
}

describe('addVariantsToGlb', () => {
	it('adds one variant per option of a material group and targets only the matching surfaces', async () => {
		const out = await addVariantsToGlb(await houseGlb(), options, defaultSelection(options));
		const table = await parseVariantTable(out);
		expect(table.names).toEqual(expect.arrayContaining(['floor-oak', 'floor-walnut', 'floor-concrete']));
		const mapped = table.primitives.filter((p) => p.byVariant.size);
		expect(mapped.length).toBe(1);
	});

	it('makes the buyer selection the default material', async () => {
		const sel = applyChoice(options, defaultSelection(options), 'flooring', 'floor-walnut', { plan }).selection;
		const out = await addVariantsToGlb(await houseGlb(), options, sel);
		const doc = await new WebIO().registerExtensions(ALL_EXTENSIONS).readBinary(out);
		const floor = doc.getRoot().listMeshes().find((m) => m.getName() === 'living').listPrimitives()[0].getMaterial();
		const [r, g, b] = floor.getBaseColorFactor();
		expect(r).toBeCloseTo(0.159, 1);
		expect(r).toBeGreaterThan(g);
		expect(g).toBeGreaterThan(b);
	});

	it('leaves a file with nothing to vary untouched', async () => {
		const doc = new Document();
		doc.createBuffer();
		const bytes = await new WebIO().registerExtensions(ALL_EXTENSIONS).writeBinary(doc);
		const out = await addVariantsToGlb(bytes, options, defaultSelection(options));
		expect(await parseVariantTable(out)).toBeNull();
	});
});

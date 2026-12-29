// Every look is applied to a hand-built GLB that has each kind of material:
// textured, metal/rough mapped, cut-out, blended, spec/gloss, unlit, coated, and
// a vertex-colored primitive with no material at all.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import gltfValidator from 'gltf-validator';
import {
	BROWSER_LOOKS,
	LAYER_EXTENSIONS,
	LOOK_GROUPS,
	applyLookToJson,
	lookById,
	readGlb,
	restyleGlb,
	srgbHexToLinear,
	surfaceFromParams,
	writeGlb,
} from '../src/restyle.js';

const PNG_1x1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64',
);

const pad4 = (n) => (n + 3) & ~3;

/** A triangle with UVs and vertex colors, one primitive per material, plus one
 *  primitive that has no material and one textured image. */
function buildFixture() {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
	const colors = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
	const indices = new Uint16Array([0, 1, 2]);

	const parts = [
		new Uint8Array(positions.buffer),
		new Uint8Array(uvs.buffer),
		colors,
		new Uint8Array(indices.buffer),
		new Uint8Array(PNG_1x1),
	];
	const bufferViews = [];
	let offset = 0;
	const chunks = [];
	parts.forEach((p, i) => {
		const view = { buffer: 0, byteOffset: offset, byteLength: p.byteLength };
		if (i < 3) view.target = 34962;
		if (i === 3) view.target = 34963;
		bufferViews.push(view);
		chunks.push(p);
		const padded = pad4(p.byteLength);
		if (padded > p.byteLength) chunks.push(new Uint8Array(padded - p.byteLength));
		offset += padded;
	});
	const bin = new Uint8Array(offset);
	let at = 0;
	for (const c of chunks) {
		bin.set(c, at);
		at += c.byteLength;
	}

	const prim = (material, withColor = false) => {
		const p = { attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 3 };
		if (withColor) p.attributes.COLOR_0 = 2;
		if (material != null) p.material = material;
		return p;
	};

	const json = {
		asset: { version: '2.0', generator: 'mesh-refine test' },
		extensionsUsed: [
			'KHR_materials_pbrSpecularGlossiness',
			'KHR_materials_unlit',
			'KHR_materials_clearcoat',
			'KHR_texture_transform',
		],
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, name: 'tri' }],
		meshes: [
			{
				name: 'tri',
				primitives: [prim(0), prim(1), prim(2), prim(3), prim(4), prim(5), prim(null, true)],
			},
		],
		materials: [
			{
				name: 'textured',
				pbrMetallicRoughness: {
					baseColorTexture: { index: 0 },
					baseColorFactor: [1, 0.9, 0.8, 1],
					metallicRoughnessTexture: { index: 0 },
					metallicFactor: 1,
					roughnessFactor: 1,
				},
				normalTexture: { index: 0, scale: 0.7, extensions: { KHR_texture_transform: { scale: [2, 2] } } },
				occlusionTexture: { index: 0, strength: 0.5 },
				emissiveTexture: { index: 0 },
				emissiveFactor: [0.2, 0.1, 0],
				doubleSided: true,
			},
			{
				name: 'leaves',
				alphaMode: 'MASK',
				alphaCutoff: 0.42,
				pbrMetallicRoughness: { baseColorTexture: { index: 0 }, baseColorFactor: [1, 1, 1, 0.8] },
			},
			{
				name: 'veil',
				alphaMode: 'BLEND',
				pbrMetallicRoughness: { baseColorFactor: [0.3, 0.4, 0.5, 0.35] },
			},
			{
				name: 'specgloss',
				extensions: {
					KHR_materials_pbrSpecularGlossiness: {
						diffuseFactor: [0.5, 0.2, 0.1, 1],
						diffuseTexture: { index: 0 },
						glossinessFactor: 0.8,
					},
				},
			},
			{ name: 'flat', extensions: { KHR_materials_unlit: {} } },
			{
				name: 'coated',
				pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.9, 1] },
				extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1 } },
			},
		],
		textures: [{ source: 0, sampler: 0 }],
		samplers: [{ magFilter: 9729, minFilter: 9987 }],
		images: [{ bufferView: 4, mimeType: 'image/png' }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
			{ bufferView: 2, componentType: 5121, normalized: true, count: 3, type: 'VEC4' },
			{ bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
		],
		bufferViews,
		buffers: [{ byteLength: bin.byteLength }],
	};
	return glbFrom(json, bin);
}

function glbFrom(json, bin) {
	const binHeader = new Uint8Array(8);
	const dv = new DataView(binHeader.buffer);
	dv.setUint32(0, bin.byteLength, true);
	dv.setUint32(4, 0x004e4942, true);
	const rest = new Uint8Array(8 + bin.byteLength);
	rest.set(binHeader, 0);
	rest.set(bin, 8);
	return new Uint8Array(writeGlb(json, rest));
}

const fixture = buildFixture();
const fixtureParts = readGlb(fixture);

async function validate(bytes) {
	const report = await gltfValidator.validateBytes(new Uint8Array(bytes));
	return report.issues;
}

const UNTOUCHED_KEYS = ['accessors', 'bufferViews', 'buffers', 'images', 'textures', 'samplers', 'nodes', 'scenes', 'skins', 'animations', 'asset'];

function stripPrimitiveMaterials(meshes) {
	return (meshes || []).map((m) => ({
		...m,
		primitives: m.primitives.map(({ material, ...rest }) => rest),
	}));
}

describe('the fixture itself', () => {
	it('is a valid glTF before any restyle (so a failure below is the restyle’s)', async () => {
		const issues = await validate(fixture);
		assert.deepEqual(issues.messages.filter((m) => m.severity === 0), []);
	});
});

describe('every look keeps the model intact', () => {
	for (const lookDef of BROWSER_LOOKS) {
		describe(lookDef.label, () => {
			const result = restyleGlb(fixture, lookDef.id);
			const out = readGlb(result.buffer);

			it('copies geometry, UVs, vertex colors and image bytes byte for byte', () => {
				assert.equal(Buffer.from(out.rest).equals(Buffer.from(fixtureParts.rest)), true);
			});

			it('leaves accessors, buffer views, images, textures, nodes and meshes alone', () => {
				for (const key of UNTOUCHED_KEYS) assert.deepEqual(out.json[key], fixtureParts.json[key]);
				assert.deepEqual(stripPrimitiveMaterials(out.json.meshes), stripPrimitiveMaterials(fixtureParts.json.meshes));
			});

			it('passes glTF validation with zero errors', async () => {
				const issues = await validate(result.buffer);
				assert.deepEqual(issues.messages.filter((m) => m.severity === 0), []);
			});

			it('keeps metal and rough inside [0, 1] and drops the per-texel metal/rough map', () => {
				for (const m of out.json.materials) {
					const pbr = m.pbrMetallicRoughness;
					assert.ok(pbr.metallicFactor >= 0);
					assert.ok(pbr.metallicFactor <= 1);
					assert.ok(pbr.roughnessFactor >= 0);
					assert.ok(pbr.roughnessFactor <= 1);
					assert.equal(pbr.metallicRoughnessTexture, undefined);
				}
			});

			it('keeps transparent parts transparent', () => {
				const [leaves, veil] = [out.json.materials[1], out.json.materials[2]];
				assert.equal(leaves.alphaMode, 'MASK');
				assert.equal(leaves.alphaCutoff, 0.42);
				// The cutout lives in the base color texture's alpha, so it must survive
				// even a look that replaces the colors.
				assert.deepEqual(leaves.pbrMetallicRoughness.baseColorTexture, { index: 0 });
				assert.equal(leaves.pbrMetallicRoughness.baseColorFactor[3], 0.8);
				assert.equal(veil.alphaMode, 'BLEND');
				assert.equal(veil.pbrMetallicRoughness.baseColorFactor[3], 0.35);
			});

			it('keeps normal and occlusion maps, double-sidedness and the material count', () => {
				const textured = out.json.materials[0];
				assert.deepEqual(textured.normalTexture, fixtureParts.json.materials[0].normalTexture);
				assert.deepEqual(textured.occlusionTexture, fixtureParts.json.materials[0].occlusionTexture);
				assert.equal(textured.doubleSided, true);
				// six authored materials plus one for the primitive that had none
				assert.equal(out.json.materials.length, 7);
				assert.equal(result.materialsCreated, 1);
				assert.equal(result.materialsEdited, 7);
			});

			it('declares exactly the extensions the result uses, and requires none it added', () => {
				const used = new Set();
				const scan = (node) => {
					if (Array.isArray(node)) node.forEach(scan);
					else if (node && typeof node === 'object') {
						for (const [k, v] of Object.entries(node)) {
							if (k === 'extensions' && v && typeof v === 'object') Object.keys(v).forEach((n) => used.add(n));
							scan(v);
						}
					}
				};
				scan(out.json);
				assert.deepEqual(new Set(out.json.extensionsUsed || []), used);
				assert.equal(out.json.extensionsRequired, undefined);
				// the texture transform on the kept normal map is still declared
				assert.ok(out.json.extensionsUsed.includes('KHR_texture_transform'));
				assert.ok(!out.json.extensionsUsed.includes('KHR_materials_pbrSpecularGlossiness'));
				assert.ok(!out.json.extensionsUsed.includes('KHR_materials_unlit'));
			});
		});
	}
});

describe('color space and look semantics', () => {
	it('converts sRGB preset hex to linear glTF factors', () => {
		assert.deepEqual(srgbHexToLinear('#ffffff'), [1, 1, 1]);
		assert.deepEqual(srgbHexToLinear('#000'), [0, 0, 0]);
		const [r] = srgbHexToLinear('#c9ced4');
		assert.ok(Math.abs(r - 0.5841) < 0.0005);
		// mid gray is about 0.216 linear, not 0.5: the classic gamma mistake would fail here
		assert.ok(Math.abs(srgbHexToLinear('#808080')[0] - 0.2158) < 0.0005);
		assert.throws(() => srgbHexToLinear('not-a-color'));
	});

	it('a Material look replaces the paint with the linear preset color and keeps alpha', () => {
		const out = readGlb(restyleGlb(fixture, 'chrome').buffer).json;
		const textured = out.materials[0].pbrMetallicRoughness;
		assert.equal(textured.baseColorTexture, undefined);
		assert.deepEqual(textured.baseColorFactor.slice(0, 3), srgbHexToLinear('#c9ced4'));
		assert.equal(textured.baseColorFactor[3], 1);
		assert.equal(textured.metallicFactor, 1);
		assert.equal(textured.roughnessFactor, 0.05);
		assert.equal(out.materials[0].emissiveTexture, undefined);
		assert.equal(out.materials[0].emissiveFactor, undefined);
	});

	it('a Finish look keeps the model’s own paint and only changes the shine', () => {
		const out = readGlb(restyleGlb(fixture, 'matte').buffer).json;
		const textured = out.materials[0];
		assert.deepEqual(textured.pbrMetallicRoughness.baseColorTexture, { index: 0 });
		assert.deepEqual(textured.pbrMetallicRoughness.baseColorFactor, [1, 0.9, 0.8, 1]);
		assert.deepEqual(textured.emissiveTexture, { index: 0 });
		assert.deepEqual(textured.emissiveFactor, [0.2, 0.1, 0]);
		assert.equal(textured.pbrMetallicRoughness.metallicFactor, 0);
		assert.equal(textured.pbrMetallicRoughness.roughnessFactor, 0.9);
	});

	it('a Finish look carries spec/gloss paint into the core model before dropping the extension', () => {
		const out = readGlb(restyleGlb(fixture, 'glossy').buffer).json;
		const sg = out.materials[3];
		assert.equal(sg.extensions, undefined);
		assert.deepEqual(sg.pbrMetallicRoughness.baseColorFactor, [0.5, 0.2, 0.1, 1]);
		assert.deepEqual(sg.pbrMetallicRoughness.baseColorTexture, { index: 0 });
	});

	it('a look clears unlit, so lighting reaches a material that ignored it', () => {
		const out = readGlb(restyleGlb(fixture, 'satin').buffer).json;
		assert.equal(out.materials[4].extensions, undefined);
	});

	it('gives a material-less primitive an explicit material so it stops rendering as raw metal', () => {
		const out = readGlb(restyleGlb(fixture, 'clay').buffer).json;
		const prim = out.meshes[0].primitives[6];
		assert.equal(prim.material, 6);
		assert.equal(prim.attributes.COLOR_0, 2);
		assert.equal(out.materials[6].pbrMetallicRoughness.metallicFactor, 0);
	});

	it('Glass writes transmission, volume and IOR; switching to Chrome removes every one of them', () => {
		const glass = readGlb(restyleGlb(fixture, 'glass').buffer);
		const ext = glass.json.materials[0].extensions;
		assert.equal(ext.KHR_materials_transmission.transmissionFactor, 1);
		assert.ok(ext.KHR_materials_volume.thicknessFactor > 0);
		assert.ok(ext.KHR_materials_volume.attenuationDistance > 0);
		assert.equal(ext.KHR_materials_ior.ior, 1.45);
		for (const name of ['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior']) assert.ok(glass.json.extensionsUsed.includes(name));

		// No layer may leak from one look into the next.
		const chrome = readGlb(restyleGlb(restyleGlb(fixture, 'glass').buffer, 'chrome').buffer).json;
		for (const m of chrome.materials) {
			for (const name of ['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior']) {
				assert.equal(m.extensions?.[name], undefined);
			}
		}
		for (const name of ['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior']) {
			assert.ok(!(chrome.extensionsUsed || []).includes(name));
		}
	});

	it('Neon keeps the hue in the factor and puts brightness past 1 in emissive_strength', () => {
		const out = readGlb(restyleGlb(fixture, 'neon').buffer).json;
		const m = out.materials[0];
		assert.deepEqual(m.emissiveFactor, srgbHexToLinear('#00ffd5'));
		assert.equal(m.extensions.KHR_materials_emissive_strength.emissiveStrength, 1.6);
		for (const v of m.emissiveFactor) assert.ok(v <= 1);
	});

	it('Velvet folds sheen intensity into a linear sheen color', () => {
		const out = readGlb(restyleGlb(fixture, 'velvet').buffer).json;
		const sheen = out.materials[0].extensions.KHR_materials_sheen;
		assert.deepEqual(sheen.sheenColorFactor, [0.6, 0.6, 0.6]);
		assert.equal(sheen.sheenRoughnessFactor, 0.7);
	});

	it('Lacquer, Metallic paint and Brushed steel write their layers', () => {
		const first = (id) => readGlb(restyleGlb(fixture, id).buffer).json.materials[0];
		assert.deepEqual(first('lacquer').extensions.KHR_materials_clearcoat, { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.03 });
		const paint = lookById('metallic-paint').params;
		assert.ok(paint.clearcoat > 0);
		assert.deepEqual(first('metallic-paint').extensions.KHR_materials_clearcoat, {
			clearcoatFactor: paint.clearcoat,
			clearcoatRoughnessFactor: paint.clearcoatRoughness,
		});
		const steel = lookById('brushed-steel').params;
		assert.ok(steel.anisotropy > 0);
		assert.equal(first('brushed-steel').extensions.KHR_materials_anisotropy.anisotropyStrength, steel.anisotropy);
	});

	it('writes specular intensity', () => {
		const { extensions } = surfaceFromParams({ specularIntensity: 0.4 });
		assert.deepEqual(extensions, { KHR_materials_specular: { specularFactor: 0.4 } });
	});

	it('a Finish look keeps the emission strength of the model', () => {
		const strength = { KHR_materials_emissive_strength: { emissiveStrength: 5 } };
		const json = { asset: { version: '2.0' }, materials: [{ emissiveFactor: [1, 1, 1], extensions: strength }] };
		assert.deepEqual(applyLookToJson(json, lookById('matte')).json.materials[0].extensions, strength);
		assert.equal(applyLookToJson(json, lookById('clay')).json.materials[0].extensions, undefined);
	});

	it('a removed extension is no longer required, others still are', () => {
		const json = {
			asset: { version: '2.0' },
			extensionsUsed: ['KHR_materials_unlit', 'KHR_mesh_quantization'],
			extensionsRequired: ['KHR_materials_unlit', 'KHR_mesh_quantization'],
			materials: [{ extensions: { KHR_materials_unlit: {} } }],
		};
		const out = applyLookToJson(json, lookById('matte')).json;
		assert.deepEqual(out.extensionsRequired, ['KHR_mesh_quantization']);
		assert.deepEqual(out.extensionsUsed, ['KHR_mesh_quantization']);
	});

	it('does not mutate the JSON it was given', () => {
		const before = JSON.stringify(fixtureParts.json);
		applyLookToJson(fixtureParts.json, lookById('gold'));
		assert.equal(JSON.stringify(fixtureParts.json), before);
	});

	it('every look has a known group and only uses known layer extensions', () => {
		const groups = new Set(LOOK_GROUPS.map((g) => g.id));
		const ids = new Set();
		for (const l of BROWSER_LOOKS) {
			assert.equal(groups.has(l.group), true);
			assert.equal(ids.has(l.id), false);
			ids.add(l.id);
			const out = applyLookToJson(fixtureParts.json, l).json;
			for (const name of Object.keys(out.materials[0].extensions || {})) assert.ok(LAYER_EXTENSIONS.includes(name));
		}
	});

	it('refuses a file that is not a GLB, and an unknown look', () => {
		assert.throws(() => restyleGlb(new TextEncoder().encode('{"asset":{}}'), 'chrome'), /not a binary glTF/);
		assert.throws(() => restyleGlb(fixture, 'plaid'), /Unknown look/);
	});
});

describe('files from outside', () => {
	const withHeader = (change) => {
		const bytes = fixture.slice();
		change(new DataView(bytes.buffer), bytes);
		return bytes;
	};

	it('reads a view that starts inside its buffer', () => {
		const larger = new Uint8Array(fixture.byteLength + 13);
		larger.set(fixture, 13);
		assert.deepEqual(readGlb(larger.subarray(13)), fixtureParts);
		assert.deepEqual(readGlb(new DataView(larger.buffer, 13)), fixtureParts);
	});

	it('refuses a second JSON chunk, which three.js would read instead of the first', () => {
		const chunks = new Uint8Array(writeGlb({ asset: { version: '2.0' } }, new Uint8Array(0))).subarray(12);
		const bin = fixtureParts.rest;
		for (const rest of [chunks, Uint8Array.of(...bin, ...chunks)]) {
			assert.throws(() => readGlb(writeGlb(fixtureParts.json, rest)), /two JSON chunks/);
		}
		// A chunk of an unknown type is allowed.
		const unknown = Uint8Array.of(...bin, 4, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0);
		assert.deepEqual(readGlb(writeGlb(fixtureParts.json, unknown)).rest, unknown);
	});

	it('refuses a file that ends inside a chunk header', () => {
		assert.throws(() => readGlb(writeGlb(fixtureParts.json, new Uint8Array(4))), /chunk header/);
	});

	it('drops bytes past the declared length', () => {
		const padded = new Uint8Array(fixture.byteLength + 64).fill(7);
		padded.set(fixture);
		assert.deepEqual(new Uint8Array(restyleGlb(padded, 'gold').buffer), new Uint8Array(restyleGlb(fixture, 'gold').buffer));
	});

	it('refuses a file that ends too early', () => {
		assert.throws(() => restyleGlb(fixture.subarray(0, fixture.byteLength - 4), 'gold'), /ends too early/);
	});

	it('refuses a JSON chunk longer than the file, and a different glTF version', () => {
		assert.throws(() => restyleGlb(withHeader((dv) => dv.setUint32(12, 0xfffffff0, true)), 'gold'), /damaged/);
		assert.throws(() => restyleGlb(withHeader((dv) => dv.setUint32(4, 1, true)), 'gold'), /version 1/);
	});

	it('refuses JSON it cannot use, without quoting it', () => {
		const broken = withHeader((dv, bytes) => bytes.set(new TextEncoder().encode('secret'), 20));
		assert.throws(() => readGlb(broken), (error) => /damaged/.test(error.message) && !/secret/.test(error.message));
		assert.throws(() => readGlb(writeGlb(null, new Uint8Array(0))), /damaged/);
	});
});

describe('custom looks', () => {
	it('takes a parameter set that is not built in', async () => {
		const result = restyleGlb(fixture, { params: { color: '#8a5a34', roughness: 0.72 } });
		assert.equal(readGlb(result.buffer).json.materials[0].pbrMetallicRoughness.roughnessFactor, 0.72);
		assert.deepEqual((await validate(result.buffer)).messages.filter((m) => m.severity === 0), []);
	});

	it('leaves out numbers glTF does not allow', async () => {
		const bad = [
			{ ior: Infinity },
			{ ior: 0.5 },
			{ transmission: 1, thickness: Infinity },
			{ transmission: 1, thickness: -1 },
			{ emissive: '#ffffff', emissiveIntensity: Infinity },
			{ anisotropy: 1, anisotropyRotation: NaN },
		];
		for (const params of bad) {
			const result = restyleGlb(fixture, { params });
			const errors = (await validate(result.buffer)).messages.filter((m) => m.severity === 0);
			assert.deepEqual(errors, [], JSON.stringify(params));
		}
		assert.deepEqual(surfaceFromParams({ ior: 0 }).extensions.KHR_materials_ior, { ior: 0 });
		assert.deepEqual(surfaceFromParams({ ior: 1.5 }).extensions.KHR_materials_ior, { ior: 1.5 });
	});

	it('leaves out an infinite attenuation distance, which JSON cannot hold', () => {
		const surface = surfaceFromParams({ transmission: 1, thickness: 1, attenuationDistance: Infinity });
		assert.deepEqual(surface.extensions.KHR_materials_volume, { thicknessFactor: 1 });
	});
});

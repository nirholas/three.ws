// Hair shading (src/shared/realism/hair-shading.js and its TSL twin): the GLSL
// patch, the registry wiring on shipped-style hair meshes, alpha-to-coverage per
// MSAA setting, the wardrobe tint, and the WebGPU node material.
import { describe, it, expect } from 'vitest';
import {
	Group,
	Mesh,
	BufferGeometry,
	Float32BufferAttribute,
	MeshPhysicalMaterial,
	MeshStandardMaterial,
	Texture,
	Color,
	ShaderChunk,
	Vector3,
	RepeatWrapping,
	LinearFilter,
} from 'three';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import * as tsl from 'three/tsl';
import { applyRealismFeatures, listRealismFeatures } from '../src/shared/realism/features.js';
import {
	hairShadingPatch,
	hairShadingFeature,
	secondaryTint,
	HAIR_PATCH_ID,
	PRIMARY_SHIFT,
	SECONDARY_SHIFT,
	SECONDARY_TINT_KNEE,
	STRAND_FREQ_ACROSS,
	STRAND_FREQ_ALONG,
	STRAND_MASK_FLOOR,
	strandNoiseCoord,
	kajiyaKayLobe,
	PRIMARY_EXPONENT,
	SECONDARY_EXPONENT,
	NOISE_CELLS,
	NOISE_UNIFORM,
	hairNoiseTexture,
} from '../src/shared/realism/hair-shading.js';
import { applyHairShadingTSL, removeHairShadingTSL, hairShadingSource } from '../src/shared/realism/hair-shading-tsl.js';
import { STRAND_ATTRIBUTE } from '../src/shared/realism/hair-direction.js';
import { listMaterialPatches, hasMaterialPatch } from '../src/shared/realism/material-hooks.js';
import { applyAvatarMaterialRealism } from '../src/shared/avatar-material-realism.js';
import { resolveRealismOptions } from '../src/shared/realism/options.js';

function hairGeometry() {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 1, 0, 0.2, 1, 0, 0, 0, 0, 0.2, 0, 0], 3));
	g.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
	g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
	g.setIndex([0, 2, 1, 1, 2, 3]);
	return g;
}

function hairMaterial({ cutout = true } = {}) {
	const m = new MeshPhysicalMaterial({ name: 'Wolf3D_Hair', roughness: 0.4 });
	m.color = new Color(0x3b2417);
	if (cutout) {
		m.map = new Texture();
		m.alphaTest = 0.35;
	}
	return m;
}

function avatar(material = hairMaterial(), name = 'Wolf3D_Hair') {
	const root = new Group();
	const hair = new Mesh(hairGeometry(), material);
	hair.name = name;
	root.add(hair);
	return { root, hair, material };
}

const vertexSource = '#include <beginnormal_vertex>\nvoid main() {\n#include <defaultnormal_vertex>\n}';
const fragmentSource =
	'uniform float x;\nvoid main() {\n#include <alphatest_fragment>\n#include <aomap_fragment>\n}';

function compile(material) {
	const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
	material.onBeforeCompile(shader, {});
	return shader;
}

const on = (extra = {}) => ({ ...resolveRealismOptions(), ...extra });

describe('hair shading patch', () => {
	it('carries the strand tangent through skinning into the fragment shader', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		const { vertexShader } = shader;
		expect(vertexShader).toContain(`attribute vec3 ${STRAND_ATTRIBUTE};`);
		expect(vertexShader).toContain('skinMatrix * vec4( hairObjT, 0.0 )');
		expect(vertexShader.indexOf('#include <defaultnormal_vertex>')).toBeLessThan(vertexShader.indexOf('vHairT ='));
	});

	it('adds two Kajiya-Kay lobes with the root and tip shifts, before the ambient occlusion chunk', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		const f = shader.fragmentShader;
		expect(f).toContain('float hairKK(');
		expect(f).toContain(PRIMARY_SHIFT.toFixed(4));
		expect(f).toContain(SECONDARY_SHIFT.toFixed(4));
		expect(PRIMARY_SHIFT).toBeLessThan(0); // towards the root
		expect(SECONDARY_SHIFT).toBeGreaterThan(0); // towards the tip
		expect(f).toContain('reflectedLight.directSpecular += hairSpec;');
		// The environment sheen reuses the radiance three already fetched for the
		// pixel; a second cube-UV lookup cost half the feature's frame time.
		expect(f).toContain('#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )');
		expect(f).toContain('fres * hairMask * iblRadiance * (');
		expect(f).not.toContain('getIBLRadiance(hairV');
		expect(f.indexOf('reflectedLight.indirectSpecular')).toBeLessThan(f.lastIndexOf('#include <aomap_fragment>'));
	});

	it('breaks the highlight into streaks along the strand, not round blotches', () => {
		// Isotropic noise drove the shift jitter, so on a low-poly hair cap (one
		// strand direction over a whole facet) the highlight broke into silver
		// blotches. The noise coordinate is stretched along the strand.
		const p = new Vector3(0.02, 1.6, 0.05);
		const t = new Vector3(0, -1, 0.2).normalize();
		const across = new Vector3().crossVectors(t, new Vector3(1, 0, 0)).normalize();
		const base = strandNoiseCoord(p, t);
		const stepAlong = strandNoiseCoord(p.clone().addScaledVector(t, 0.01), t).distanceTo(base);
		const stepAcross = strandNoiseCoord(p.clone().addScaledVector(across, 0.01), t).distanceTo(base);
		expect(stepAcross / stepAlong).toBeGreaterThan(20);
		expect(stepAcross).toBeGreaterThan(1); // a new noise cell every few millimetres across
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		expect(shader.vertexShader).toContain('vHairObjT = strandTangent;');
		expect(shader.fragmentShader).toContain("hairStrandCoord(vHairObj, normalize(vHairObjT))");
		expect(shader.fragmentShader).toContain(STRAND_FREQ_ACROSS.toFixed(4));
		expect(shader.fragmentShader).toContain(STRAND_FREQ_ALONG.toFixed(4));
		// Strand-to-strand brightness, so the lobe reads as fibres even with no jitter.
		expect(shader.fragmentShader).toContain('float hairMask = mix(');
		// Under-sampled noise fades to its mean instead of sparkling.
		expect(shader.fragmentShader).toContain('length(fwidth(hairSC))');
		expect(STRAND_MASK_FLOOR).toBeGreaterThan(0);
		expect(STRAND_MASK_FLOOR).toBeLessThan(1);
	});

	it('tints the secondary lobe from the live albedo, not from a baked uniform', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		expect(shader.fragmentShader).toContain('vec3 hairTint = diffuseColor.rgb / max(');
		// The only uniform the patch adds is the shared noise lattice; no colour is baked.
		expect(Object.keys(shader.uniforms)).toEqual([NOISE_UNIFORM]);
	});

	it('uses hard-edged alpha test by default and swaps in coverage alpha only when asked', () => {
		const plain = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(plain);
		expect(plain.fragmentShader).toContain('#include <alphatest_fragment>');

		const cov = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch({ alphaCoverage: true, cutoff: 0.5 }).apply(cov);
		expect(cov.fragmentShader).not.toContain('#include <alphatest_fragment>');
		expect(cov.fragmentShader).toContain('fwidth(diffuseColor.a)');
		expect(cov.fragmentShader).toContain('- 0.5000) / hairAw');
	});

	it('changes the program cache key with the transparency mode', () => {
		expect(hairShadingPatch().key).not.toBe(hairShadingPatch({ alphaCoverage: true }).key);
		expect(hairShadingPatch({ alphaCoverage: true, cutoff: 0.3 }).key).not.toBe(
			hairShadingPatch({ alphaCoverage: true, cutoff: 0.5 }).key,
		);
	});

	it('only uses lighting symbols that three r187 ships', () => {
		for (const fn of ['getDirectionalLightInfo', 'getPointLightInfo', 'getSpotLightInfo', 'getSunLightInfo']) {
			expect(ShaderChunk.lights_pars_begin).toContain(fn);
		}
		// The hair tail runs after lights_fragment_maps, where iblRadiance is declared.
		expect(ShaderChunk.lights_fragment_maps).toContain('vec3 iblRadiance = getIBLRadiance(');
		expect(ShaderChunk.meshphysical_frag.indexOf('#include <lights_fragment_maps>')).toBeLessThan(
			ShaderChunk.meshphysical_frag.indexOf('#include <aomap_fragment>'),
		);
		expect(ShaderChunk.skinnormal_vertex).toContain('mat4 skinMatrix');
	});
});

describe('hair shading feature', () => {
	it('registers for the hair class on both backends under the hair key', () => {
		const f = listRealismFeatures().find((x) => x.id === HAIR_PATCH_ID);
		expect(f).toBeTruthy();
		expect(f).toMatchObject({ key: 'hair', classes: ['hair'], backends: ['webgl', 'webgpu'] });
	});

	it('patches the hair material, writes the tangent attribute, and removes cleanly when switched off', () => {
		const { root, hair, material } = avatar();
		expect(applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 })).toBeGreaterThan(0);
		expect(hasMaterialPatch(material, HAIR_PATCH_ID)).toBe(true);
		expect(hair.geometry.getAttribute(STRAND_ATTRIBUTE)).toBeTruthy();
		expect(compile(material).fragmentShader).toContain('hairKK');

		applyRealismFeatures(root, on({ hair: false }), { backend: 'webgl', msaa: 4 });
		expect(listMaterialPatches(material)).not.toContain(HAIR_PATCH_ID);
		expect(material.alphaToCoverage).toBe(false);
		expect(material.alphaTest).toBe(0.35);
	});

	it('enables alpha-to-coverage with 4 MSAA samples and keeps the alpha test below that', () => {
		const withMsaa = avatar();
		applyRealismFeatures(withMsaa.root, on(), { backend: 'webgl', msaa: 4 });
		expect(withMsaa.material.alphaToCoverage).toBe(true);
		expect(compile(withMsaa.material).fragmentShader).toContain('fwidth(diffuseColor.a)');

		const lowPower = avatar();
		applyRealismFeatures(lowPower.root, on(), { backend: 'webgl', msaa: 2 });
		expect(lowPower.material.alphaToCoverage).toBe(false);
		expect(compile(lowPower.material).fragmentShader).toContain('#include <alphatest_fragment>');

		const none = avatar();
		applyRealismFeatures(none.root, on(), { backend: 'webgl' });
		expect(none.material.alphaToCoverage).toBe(false);
	});

	it('drops back from coverage alpha when MSAA turns off, and keeps depth writes on', () => {
		const { root, material } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 });
		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 0 });
		expect(material.alphaToCoverage).toBe(false);
		expect(material.depthWrite).toBe(true);
		expect(material.transparent).toBe(false);
	});

	it('takes blended hair out of the sorted transparent pass while coverage alpha is on, and puts it back', () => {
		// A glTF BLEND hair (dancing-twerk's Ch17_hair) loads transparent with depth
		// writes off, and the base hair pass adds its 0.35 alpha test. Left in the
		// transparent pass its cards sort per object and never occlude each other,
		// which flickers as the head turns, however soft the coverage edge is.
		const material = hairMaterial();
		material.transparent = true;
		material.depthWrite = false;
		const { root } = avatar(material);
		const blendState = () => [material.alphaToCoverage, material.transparent, material.depthWrite];

		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 });
		expect(blendState()).toEqual([true, false, true]);

		// Without MSAA (low power) the original blend and alpha test come back.
		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 0 });
		expect(blendState()).toEqual([false, true, false]);
		expect(material.alphaTest).toBe(0.35);

		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 });
		applyRealismFeatures(root, on({ hair: false }), { backend: 'webgl', msaa: 4 });
		expect(blendState()).toEqual([false, true, false]);
	});

	it('leaves a material with no cutout texture alone for alpha, but still shades it', () => {
		const { root, material } = avatar(hairMaterial({ cutout: false }));
		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 });
		expect(material.alphaToCoverage).toBe(false);
		expect(hasMaterialPatch(material, HAIR_PATCH_ID)).toBe(true);
	});

	it('does not touch eyebrows or eyelashes', () => {
		const brow = avatar(new MeshPhysicalMaterial({ name: 'Wolf3D_Hair' }), 'Eyebrow_Left');
		applyRealismFeatures(brow.root, on(), { backend: 'webgl', msaa: 4 });
		expect(hasMaterialPatch(brow.material, HAIR_PATCH_ID)).toBe(false);
	});

	it('is a no-op for realism off and stacks with the base hair pass', () => {
		const { root } = avatar(new MeshStandardMaterial({ name: 'Wolf3D_Hair' }));
		applyAvatarMaterialRealism(root);
		const upgraded = root.children[0].material;
		expect(upgraded.isMeshPhysicalMaterial).toBe(true);
		applyRealismFeatures(root, resolveRealismOptions('off'), { backend: 'webgl', msaa: 4 });
		expect(hasMaterialPatch(upgraded, HAIR_PATCH_ID)).toBe(false);
		applyRealismFeatures(root, resolveRealismOptions('hair'), { backend: 'webgl', msaa: 4 });
		expect(hasMaterialPatch(upgraded, HAIR_PATCH_ID)).toBe(true);
	});
});

describe('wardrobe tint', () => {
	it('recolours both lobes through the material colour with no recompile', () => {
		const { root, material } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgl', msaa: 4 });
		const keyBefore = material.customProgramCacheKey();
		// What the wardrobe does (src/agent-accessories.js _tintMaterial): set the colour.
		material.color.set('#e2604a');
		expect(material.customProgramCacheKey()).toBe(keyBefore);
		const tint = secondaryTint(material.color);
		expect(Math.max(tint.r, tint.g, tint.b)).toBeCloseTo(1, 6);
		expect(tint.r).toBeGreaterThan(tint.b);
		const blonde = secondaryTint(new Color('#d8b34a'));
		expect(blonde.b).toBeLessThan(blonde.r);
		expect(secondaryTint(new Color('#4a86d6')).b).toBe(1);
	});

	it('keeps the hue of near-black hair instead of dropping the lobe', () => {
		const tint = secondaryTint(new Color('#0e0e0e'));
		expect(tint.r).toBeGreaterThan(0);
		const warm = secondaryTint(new Color('#1a0d08'));
		expect(warm.r).toBeGreaterThan(warm.b);
	});

	it('keeps the secondary lobe of dark hair dim, the way pigment absorbs it', () => {
		// The secondary lobe is light that crossed the fibre twice, so a dark
		// (pigment-heavy) fibre absorbs most of it. Normalising every albedo to a
		// peak of 1 lit dark grey hair as brightly as blonde and turned it silver.
		const peak = (c) => Math.max(c.r, c.g, c.b);
		const blonde = peak(secondaryTint(new Color('#d8b34a')));
		const darkGrey = peak(secondaryTint(new Color('#3a3a3a')));
		const black = peak(secondaryTint(new Color('#0e0e0e')));
		expect(blonde).toBeCloseTo(1, 6);
		expect(darkGrey).toBeLessThan(0.15);
		expect(black).toBeLessThan(darkGrey);
		expect(black).toBeGreaterThan(0);
	});

	it('evaluates each lobe from t.H and n.H exactly as the normalised bent tangent would', () => {
		// The shader skips normalize(T + shift N) per lobe: with T and N
		// orthonormal its dot with H is (t.H + shift n.H) / sqrt(1 + shift^2).
		// Check the closed form against the textbook form on scattered frames.
		let seed = 7;
		const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
		for (let i = 0; i < 200; i++) {
			const N = new Vector3(rnd(), rnd(), rnd()).normalize();
			const T = new Vector3(rnd(), rnd(), rnd());
			T.addScaledVector(N, -T.dot(N)).normalize();
			const H = new Vector3(rnd(), rnd(), rnd()).normalize();
			for (const [shift, exponent] of [[PRIMARY_SHIFT, PRIMARY_EXPONENT], [SECONDARY_SHIFT + 0.2, SECONDARY_EXPONENT]]) {
				const t = T.clone().addScaledVector(N, shift).normalize();
				const d = t.dot(H);
				const x = Math.min(Math.max(d + 1, 0), 1);
				const reference = x * x * (3 - 2 * x) * Math.sqrt(Math.max(1 - d * d, 0)) ** exponent;
				expect(kajiyaKayLobe(T.dot(H), N.dot(H), shift, exponent)).toBeCloseTo(reference, 9);
			}
		}
	});

	it('hands the shader half exponents, since it raises 1 - d^2 instead of the sine', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		expect(shader.fragmentShader).toContain(`${(PRIMARY_EXPONENT / 2).toFixed(4)})`);
		expect(shader.fragmentShader).toContain(`${(SECONDARY_EXPONENT / 2).toFixed(4)})`);
		expect(shader.fragmentShader).toContain('vec4 hairLobe = vec4(hairShift, inversesqrt(1.0 + hairShift * hairShift));');
		expect(shader.fragmentShader).toContain('float d = (th + shift * nh) * invLen;');
	});

	it('computes the lobe shifts once per pixel, outside the light loops', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		const f = shader.fragmentShader;
		const firstLoop = f.indexOf('hairSpec += hairDirect(');
		expect(f.indexOf('vec4 hairLobe =')).toBeGreaterThan(-1);
		expect(f.indexOf('vec4 hairLobe =')).toBeLessThan(firstLoop);
		expect(f.match(/inversesqrt\(/g)).toHaveLength(1);
	});

	it('reads strand noise from one shared, deterministic, wrapping 3D texture', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		const tex = shader.uniforms[NOISE_UNIFORM].value;
		expect(tex.isData3DTexture).toBe(true);
		expect([tex.image.width, tex.image.height, tex.image.depth]).toEqual([NOISE_CELLS, NOISE_CELLS, NOISE_CELLS]);
		expect(tex.image.data).toHaveLength(NOISE_CELLS ** 3 * 2);
		expect(tex.generateMipmaps).toBe(false);
		expect([tex.wrapS, tex.wrapT, tex.wrapR]).toEqual([RepeatWrapping, RepeatWrapping, RepeatWrapping]);
		expect([tex.minFilter, tex.magFilter]).toEqual([LinearFilter, LinearFilter]);
		// One texture for every hair material, and the same values on every load.
		const again = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(again);
		expect(again.uniforms[NOISE_UNIFORM].value).toBe(tex);
		expect(hairNoiseTexture()).toBe(tex);
		const data = tex.image.data;
		// Fixed-seed xorshift32: every page and renderer draws the same strands.
		let x = 0x9e3779b9;
		const expected = [];
		for (let i = 0; i < 8; i++) {
			x ^= x << 13;
			x ^= x >>> 17;
			x ^= x << 5;
			expected.push((x >>> 24) & 0xff);
		}
		expect(Array.from(data.slice(0, 8))).toEqual(expected);
		// Both channels are spread across the byte range, not degenerate.
		let mean = 0;
		for (const v of data) mean += v;
		mean /= data.length;
		expect(mean).toBeGreaterThan(118);
		expect(mean).toBeLessThan(137);
		expect(new Set(data).size).toBeGreaterThan(250);
		expect(shader.fragmentShader).toContain(`uniform highp sampler3D ${NOISE_UNIFORM};`);
		expect(shader.fragmentShader).toContain(`texture(${NOISE_UNIFORM}, (i + fr + 0.5) * ${(1 / NOISE_CELLS).toFixed(4)}).rg`);
	});

	it('gives the shader and its JS mirror the same tint knee', () => {
		const shader = { vertexShader: vertexSource, fragmentShader: fragmentSource, uniforms: {} };
		hairShadingPatch().apply(shader);
		expect(shader.fragmentShader).toContain(`max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), ${SECONDARY_TINT_KNEE.toFixed(4)})`);
	});
});

describe('hair shading on WebGPU', () => {
	const nodeLib = { tsl, MeshPhysicalNodeMaterial };

	it('swaps a hair slot for a node material with anisotropy, a tinted sheen lobe and coverage alpha', () => {
		const { root, hair, material } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgpu', nodeLib, msaa: 4 });
		const node = hair.material;
		expect(node.isMeshPhysicalNodeMaterial).toBe(true);
		expect(node).not.toBe(material);
		expect(hairShadingSource(node)).toBe(material);
		expect(node.sheenNode).toBeTruthy();
		expect(node.anisotropy).toBeGreaterThan(0);
		expect(node.anisotropyRotation).toBe(0);
		expect(node.alphaToCoverage).toBe(true);
		expect(node.color.getHex()).toBe(material.color.getHex());
		expect(node.map).toBe(material.map);
	});

	it('tints the sheen lobe from the textured albedo, so a dark hair texture under a white factor stays dark', () => {
		const { root, hair } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgpu', nodeLib, msaa: 4 });
		const reads = new Set();
		hair.material.sheenNode.traverse((n) => reads.add(n));
		expect(reads.has(tsl.diffuseColor)).toBe(true);
		expect(reads.has(tsl.materialColor)).toBe(false);
	});

	it('draws blended hair in the opaque pass with coverage alpha, and leaves the original blended', () => {
		const material = hairMaterial();
		material.transparent = true;
		material.depthWrite = false;
		const withMsaa = avatar(material);
		applyRealismFeatures(withMsaa.root, on(), { backend: 'webgpu', nodeLib, msaa: 4 });
		const node = withMsaa.hair.material;
		expect([node.alphaToCoverage, node.transparent, node.depthWrite]).toEqual([true, false, true]);
		expect([material.transparent, material.depthWrite]).toEqual([true, false]);
		applyRealismFeatures(withMsaa.root, on({ hair: false }), { backend: 'webgpu', nodeLib, msaa: 4 });
		expect(withMsaa.hair.material).toBe(material);
		expect([material.transparent, material.depthWrite]).toEqual([true, false]);

		const lowPowerMaterial = hairMaterial();
		lowPowerMaterial.transparent = true;
		lowPowerMaterial.depthWrite = false;
		const lowPower = avatar(lowPowerMaterial);
		applyRealismFeatures(lowPower.root, on(), { backend: 'webgpu', nodeLib, msaa: 1 });
		const blended = lowPower.hair.material;
		expect([blended.alphaToCoverage, blended.transparent, blended.depthWrite]).toEqual([false, true, false]);
	});

	it('keeps the alpha test below 4 samples', () => {
		const { root, hair } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgpu', nodeLib, msaa: 1 });
		expect(hair.material.alphaToCoverage).toBe(false);
	});

	it('puts the original back, with the wardrobe tint, when switched off', () => {
		const { root, hair, material } = avatar();
		applyRealismFeatures(root, on(), { backend: 'webgpu', nodeLib, msaa: 4 });
		const node = hair.material;
		node.color.set('#9b5cc0');
		applyRealismFeatures(root, on({ hair: false }), { backend: 'webgpu', nodeLib, msaa: 4 });
		expect(hair.material).toBe(material);
		expect(material.color.getHexString()).toBe(new Color('#9b5cc0').getHexString());
	});

	it('does nothing without the node library or on eyebrows', () => {
		const { hair, material } = avatar();
		expect(applyHairShadingTSL(material, hair, {})).toBeNull();
		const brow = avatar(new MeshPhysicalMaterial({ name: 'Wolf3D_Hair' }), 'Eyebrow_Left');
		expect(applyHairShadingTSL(brow.material, brow.hair, { nodeLib })).toBeNull();
		expect(removeHairShadingTSL(material, hair)).toBe(false);
	});

	it('feature descriptor routes by backend', () => {
		const { hair, material } = avatar();
		hairShadingFeature.apply(material, hair, { backend: 'webgpu', nodeLib, msaa: 4 });
		expect(hair.material.isMeshPhysicalNodeMaterial).toBe(true);
	});
});

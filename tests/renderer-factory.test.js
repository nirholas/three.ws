import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MeshStandardMaterial, Mesh, BoxGeometry, Group } from 'three';

const createWebGL = vi.fn((options) => ({ kind: 'webgl', options, domElement: { dataset: {} } }));
vi.mock('../src/webgl-support.js', () => ({ createRenderer: (...a) => createWebGL(...a) }));

// The node renderer, reduced to what createAutoRenderer touches: it records the
// options it was built with and initialises onto a WebGPU backend.
const webgpuOptions = [];
vi.mock('three/webgpu', async () => ({
	...(await vi.importActual('three/webgpu')),
	WebGPURenderer: class {
		constructor(options) {
			webgpuOptions.push(options);
			this.backend = { isWebGPUBackend: true };
			this.domElement = { dataset: {} };
		}
		async init() {}
	},
}));

const { resolveRendererPreference, isWebGPUAvailable, createAutoRenderer } = await import('../src/renderer-factory.js');
const { createRestyleEffects, HIDDEN_LINE_DIVISIONS } = await import('../src/restyle-effects.js');

describe('resolveRendererPreference', () => {
	it('defaults to webgl with no opt-in', () => {
		expect(resolveRendererPreference()).toBe('webgl');
		expect(resolveRendererPreference({ search: '?url=x.glb' })).toBe('webgl');
	});
	it('opts in from the query string, case-insensitively', () => {
		expect(resolveRendererPreference({ search: '?renderer=webgpu' })).toBe('webgpu');
		expect(resolveRendererPreference({ search: '?a=1&renderer=WebGPU' })).toBe('webgpu');
	});
	it('treats any other value as webgl', () => {
		expect(resolveRendererPreference({ search: '?renderer=vulkan' })).toBe('webgl');
		expect(resolveRendererPreference({ search: '?renderer=' })).toBe('webgl');
	});
	it('lets the element attribute win over the query string both ways', () => {
		expect(resolveRendererPreference({ search: '?renderer=webgl', attr: 'webgpu' })).toBe('webgpu');
		expect(resolveRendererPreference({ search: '?renderer=webgpu', attr: 'webgl' })).toBe('webgl');
		expect(resolveRendererPreference({ search: '?renderer=webgpu', attr: '' })).toBe('webgpu');
	});
});

describe('createAutoRenderer fallback', () => {
	beforeEach(() => createWebGL.mockClear());
	afterEach(() => vi.unstubAllGlobals());

	it('never touches WebGPU unless asked', async () => {
		const gpu = { requestAdapter: vi.fn() };
		vi.stubGlobal('navigator', { gpu });
		const r = await createAutoRenderer({ antialias: true });
		expect(r.backend).toBe('webgl');
		expect(gpu.requestAdapter).not.toHaveBeenCalled();
		expect(r.renderer.domElement.dataset.renderer).toBe('webgl');
		expect(createWebGL).toHaveBeenCalledWith({ antialias: true }, { fallback: undefined });
	});

	it('falls back when navigator.gpu is missing', async () => {
		vi.stubGlobal('navigator', {});
		expect(await isWebGPUAvailable()).toBe(false);
		const r = await createAutoRenderer({}, { prefer: 'webgpu' });
		expect(r.backend).toBe('webgl');
		expect(r.reason).toMatch(/no adapter/);
	});

	it('falls back when the adapter request resolves to null', async () => {
		vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => null } });
		expect(await isWebGPUAvailable()).toBe(false);
		expect((await createAutoRenderer({}, { prefer: 'webgpu' })).backend).toBe('webgl');
	});

	it('asks the device for every morph-texture layer the adapter has', async () => {
		// The parametric template's head carries 306 morph targets, one array layer
		// each; the WebGPU default of 256 layers made its morph texture invalid.
		webgpuOptions.length = 0;
		const adapter = { limits: { maxTextureArrayLayers: 2048 } };
		vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => adapter } });
		const r = await createAutoRenderer({ antialias: true }, { prefer: 'webgpu' });
		expect(r.backend).toBe('webgpu');
		expect(webgpuOptions[0]).toMatchObject({ antialias: true, forceWebGL: false });
		expect(webgpuOptions[0].requiredLimits).toEqual({ maxTextureArrayLayers: 2048 });
	});

	it('keeps the default device limits when the adapter reports none above them', async () => {
		webgpuOptions.length = 0;
		vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ limits: { maxTextureArrayLayers: 256 } }) } });
		await createAutoRenderer({}, { prefer: 'webgpu' });
		expect(webgpuOptions[0].requiredLimits).toBeUndefined();
	});

	it('falls back when requestAdapter throws', async () => {
		vi.stubGlobal('navigator', {
			gpu: {
				requestAdapter: async () => {
					throw new Error('blocked');
				},
			},
		});
		expect(await isWebGPUAvailable()).toBe(false);
	});
});

describe('restyle effects (webgl path)', () => {
	it('patches glTF PBR materials with a rim term that stays out of the export', async () => {
		const fx = await createRestyleEffects('webgl');
		const mat = new MeshStandardMaterial();
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), mat));
		fx.adopt(root);
		expect(root.children[0].material).toBe(mat);
		expect(mat.userData).toEqual({});

		const shader = {
			uniforms: {},
			fragmentShader: '#include <common>\n#include <emissivemap_fragment>\n',
		};
		mat.onBeforeCompile(shader);
		expect(shader.fragmentShader).toContain('uniform vec3 uRimColor;');
		expect(shader.fragmentShader).toMatch(/totalEmissiveRadiance \+= uRimColor \* uRimStrength/);

		fx.setRim({ strength: 2, color: '#ff0000' });
		expect(shader.uniforms.uRimStrength.value).toBe(2);
		expect(shader.uniforms.uRimColor.value.r).toBeGreaterThan(0.9);
	});

	it('runs the export callback untouched when no node materials are in play', async () => {
		const fx = await createRestyleEffects('webgl');
		const out = await fx.withClassicMaterials(new Group(), async () => 'glb');
		expect(out).toBe('glb');
	});

	it('ignores non-finite strengths', async () => {
		const fx = await createRestyleEffects('webgl');
		const mat = new MeshStandardMaterial();
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), mat));
		fx.adopt(root);
		const shader = { uniforms: {}, fragmentShader: '#include <common>\n#include <emissivemap_fragment>' };
		mat.onBeforeCompile(shader);
		fx.setRim({ strength: 1 });
		fx.setRim({ strength: Number.NaN });
		expect(shader.uniforms.uRimStrength.value).toBe(1);
	});
});

describe('restyle hidden-line effect', () => {
	const shaderFor = (mat) => {
		const shader = {
			uniforms: {},
			vertexShader: '#include <common>\n#include <project_vertex>\n',
			fragmentShader: '#include <common>\n#include <emissivemap_fragment>\n#include <dithering_fragment>\n',
		};
		mat.onBeforeCompile(shader);
		return shader;
	};

	it('draws bind-pose section lines after the output transform, off by default', async () => {
		const fx = await createRestyleEffects('webgl');
		const mat = new MeshStandardMaterial();
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), mat));
		fx.adopt(root);
		const shader = shaderFor(mat);
		expect(shader.vertexShader).toContain('vHlPos = (modelMatrix * vec4(position, 1.0)).xyz;');
		expect(shader.vertexShader).toContain('vHlNormal = mat3(modelMatrix) * normal;');
		expect(shader.fragmentShader).toContain('varying vec3 vHlPos;');
		// Injected after dithering, so the brand colours land unconverted.
		expect(shader.fragmentShader.indexOf('gl_FragColor.rgb = mix(gl_FragColor.rgb, hlLook, uHlAmount)'))
			.toBeGreaterThan(shader.fragmentShader.indexOf('#include <dithering_fragment>'));
		expect(shader.uniforms.uHlAmount.value).toBe(0);
		expect(mat.userData).toEqual({});
	});

	it('clamps the amount, ignores non-finite values and keeps colours in sRGB', async () => {
		const fx = await createRestyleEffects('webgl');
		const mat = new MeshStandardMaterial();
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), mat));
		fx.adopt(root);
		const shader = shaderFor(mat);
		fx.setHiddenLine({ amount: 4 });
		expect(shader.uniforms.uHlAmount.value).toBe(1);
		fx.setHiddenLine({ amount: Number.NaN });
		expect(shader.uniforms.uHlAmount.value).toBe(1);
		fx.setHiddenLine({ amount: -1 });
		expect(shader.uniforms.uHlAmount.value).toBe(0);
		fx.setHiddenLine({ color: '#808080' });
		// #80 is 0.502 in sRGB; a linear value would be about 0.216.
		expect(shader.uniforms.uHlInk.value.x).toBeCloseTo(128 / 255, 3);
		expect(shader.uniforms.uHlFill.value.x).toBeCloseTo(10 / 255, 3);
	});

	it('fits the line spacing and section centre to the framed model', async () => {
		const fx = await createRestyleEffects('webgl');
		const mat = new MeshStandardMaterial();
		const root = new Group();
		const mesh = new Mesh(new BoxGeometry(2, 3.6, 1), mat);
		mesh.position.set(4, 1.8, -2);
		root.add(mesh);
		fx.adopt(root);
		fx.fit(root);
		const shader = shaderFor(mat);
		expect(shader.uniforms.uHlStep.value).toBeCloseTo(3.6 / HIDDEN_LINE_DIVISIONS, 6);
		expect(shader.uniforms.uHlCentre.value.x).toBeCloseTo(4, 6);
		expect(shader.uniforms.uHlCentre.value.y).toBeCloseTo(1.8, 6);
		expect(shader.uniforms.uHlCentre.value.z).toBeCloseTo(-2, 6);
	});

	it('gives WebGPU node materials the same look on their output node', async () => {
		const fx = await createRestyleEffects('webgpu');
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
		fx.adopt(root);
		const node = root.children[0].material;
		expect(node.isNodeMaterial).toBe(true);
		expect(node.outputNode).toBeTruthy();
		fx.setHiddenLine({ amount: 0.5 });
		fx.setHiddenLine({ amount: Number.POSITIVE_INFINITY });
		expect(node.outputNode).toBeTruthy();
	});
});

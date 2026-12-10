// @vitest-environment jsdom
// The materialize reveal (src/forge-reveal.js) draws a freshly forged model
// with a patched dissolve material in its own WebGL overlay. Its first
// renderer.render used to compile every shader program synchronously, so the
// opening frame of the reveal blocked the main thread until the GPU driver
// finished: 913 ms inside getProgramInfoLog in a profiled /forge generation
// (2026-12-08, desktop, software GL). The programs must be compiled with
// renderer.compileAsync (parallel shader compile) before the first frame.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardTimers, stopTimers, trackTimers } from './helpers/timer-hygiene.js';

const events = [];
let compileDelayMs = 30;
let parallelCompile = true;

class V3 {
	constructor(x = 0, y = 0, z = 0) {
		this.x = x;
		this.y = y;
		this.z = z;
	}
	set(x, y, z) {
		this.x = x;
		this.y = y;
		this.z = z;
		return this;
	}
	setScalar(v) {
		return this.set(v, v, v);
	}
	multiplyScalar() {
		return this;
	}
}

class Obj {
	constructor() {
		this.position = new V3();
		this.scale = new V3(1, 1, 1);
		this.rotation = new V3();
		this.children = [];
	}
	add(...kids) {
		this.children.push(...kids);
		return this;
	}
	traverse(fn) {
		fn(this);
		for (const kid of this.children) kid.traverse(fn);
	}
	clone() {
		const copy = new Obj();
		for (const kid of this.children) copy.add(kid.clone());
		return copy;
	}
	lookAt() {}
	updateProjectionMatrix() {}
}

class Mesh extends Obj {
	constructor(geometry = { dispose() {} }, material = { dispose() {} }) {
		super();
		this.isMesh = true;
		this.geometry = geometry;
		this.material = material;
	}
	clone() {
		return new Mesh(this.geometry, this.material);
	}
}

vi.mock('three', () => ({
	WebGLRenderer: class {
		constructor() {
			this.domElement = document.createElement('canvas');
			this.extensions = { has: (name) => name === 'KHR_parallel_shader_compile' && parallelCompile };
		}
		setPixelRatio() {}
		setSize() {}
		render() {
			events.push('render');
		}
		compileAsync() {
			events.push('compile:start');
			return new Promise((resolve) =>
				setTimeout(() => {
					events.push('compile:done');
					resolve();
				}, compileDelayMs),
			);
		}
		dispose() {
			events.push('dispose');
		}
	},
	ACESFilmicToneMapping: 4,
	Scene: Obj,
	PMREMGenerator: class {
		fromScene() {
			return { texture: { dispose() {} } };
		}
		dispose() {}
	},
	HemisphereLight: Obj,
	DirectionalLight: Obj,
	PerspectiveCamera: Obj,
	Vector3: V3,
	Box3: class {
		constructor() {
			this.min = new V3();
		}
		setFromObject() {
			return this;
		}
		getSize(v) {
			return v.set(1, 1, 1);
		}
		getCenter(v) {
			return v.set(0, 0.5, 0);
		}
	},
	Color: class {},
	MeshBasicMaterial: class {
		constructor(opts) {
			Object.assign(this, opts);
		}
		dispose() {}
	},
	CanvasTexture: class {},
	Mesh,
	PlaneGeometry: class {
		dispose() {}
	},
	MathUtils: { degToRad: (d) => (d * Math.PI) / 180, radToDeg: (r) => (r * 180) / Math.PI },
}));
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
	GLTFLoader: class {
		setMeshoptDecoder() {}
		async loadAsync() {
			const scene = new Obj();
			scene.add(new Mesh({ dispose() {} }, { dispose() {} }));
			return { scene };
		}
	},
}));
vi.mock('three/addons/environments/RoomEnvironment.js', () => ({ RoomEnvironment: class {} }));
vi.mock('../src/viewer/internal.js', () => ({ getMeshoptDecoder: async () => ({}) }));
vi.mock('../src/shared/dev-r2-proxy.js', () => ({ resolveDevR2Url: (url) => url }));
// The reveal builds its renderer through the guarded factory. jsdom has no
// WebGL, so the factory hands back the fake renderer above without probing.
vi.mock('../src/webgl-support.js', async () => {
	const { WebGLRenderer } = await import('three');
	return { createRenderer: (options) => new WebGLRenderer(options) };
});

beforeEach(() => {
	trackTimers();
	events.length = 0;
	compileDelayMs = 30;
	parallelCompile = true;
	document.body.innerHTML = '<div id="shell" style="width:400px;height:300px"></div>';
	// Frames stamped with the same clock the reveal reads (jsdom's own frame
	// timestamps start from a different origin than performance.now()).
	vi.stubGlobal('requestAnimationFrame', (cb) => setTimeout(() => cb(performance.now()), 16));
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
		createRadialGradient: () => ({ addColorStop() {} }),
		fillRect() {},
		fillStyle: null,
	}));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	stopTimers();
});

describe('playForgeReveal', () => {
	it('compiles the shaders asynchronously before drawing the first frame', async () => {
		const { playForgeReveal } = await import('../src/forge-reveal.js');
		const end = await playForgeReveal({
			container: document.getElementById('shell'),
			glbUrl: 'https://three.ws/cdn/forge/example.glb',
			waitFor: Promise.resolve(),
		});
		expect(end).toEqual({ azimuthDeg: expect.any(Number), polarDeg: expect.any(Number) });
		expect(events.indexOf('compile:start')).toBeGreaterThanOrEqual(0);
		expect(events.indexOf('compile:done')).toBeLessThan(events.indexOf('render'));
		expect(events.filter((e) => e === 'render').length).toBeGreaterThan(1);
		expect(events.at(-1)).toBe('dispose');
		expect(document.querySelector('.forge-reveal-overlay')).toBeNull();
	}, 20_000);

	it('draws nothing when a newer reveal replaces it while the shaders compile', async () => {
		compileDelayMs = 200;
		const { playForgeReveal } = await import('../src/forge-reveal.js');
		const container = document.getElementById('shell');
		const first = playForgeReveal({ container, glbUrl: 'https://three.ws/cdn/forge/a.glb', waitFor: Promise.resolve() });
		await vi.waitFor(() => expect(events).toContain('compile:start'));
		const rendersBefore = events.filter((e) => e === 'render').length;
		const second = playForgeReveal({ container, glbUrl: 'https://three.ws/cdn/forge/b.glb', waitFor: Promise.resolve() });
		await expect(first).resolves.toBeNull();
		expect(rendersBefore).toBe(0);
		await second;
	}, 20_000);

	it('leaves compiling to the first frame, without a console warning, where the browser has no parallel compile', async () => {
		parallelCompile = false;
		const warn = vi.spyOn(console, 'warn');
		const { playForgeReveal } = await import('../src/forge-reveal.js');
		const end = await playForgeReveal({
			container: document.getElementById('shell'),
			glbUrl: 'https://three.ws/cdn/forge/example.glb',
			waitFor: Promise.resolve(),
		});
		expect(end).not.toBeNull();
		expect(events).not.toContain('compile:start');
		expect(events.filter((e) => e === 'render').length).toBeGreaterThan(1);
		expect(warn).not.toHaveBeenCalled();
	}, 20_000);
});

guardTimers('forge-reveal');

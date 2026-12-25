// On-device photo to 3D (/forge-local): the geometry and file writing, the
// resumable model download, the device rule, and the words the page shows.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
	DENSITY_THRESHOLD,
	EmptySurfaceError,
	FEATURES,
	INPUT_SIZE,
	SUBJECT_SHARE,
	TRIPLANE,
	alphaBounds,
	buildGlb,
	dropIslands,
	extractSurface,
	frameCutout,
	marchGrid,
	vertexNormals,
} from '../src/forge-local/core.js';
import { MODEL_BYTES, MODEL_FILES, PART_BYTES, loadModelFile, partsOf, savedModelBytes } from '../src/forge-local/model.js';
import { supportProblem } from '../src/forge-local/client.js';
import { paintTexture, unwrap } from '../src/forge-local/texture.js';
import { QUALITY, availableQualities, resolveQuality } from '../src/forge-local/quality.js';
import { SUPPORT_COPY, downloadNotice, errorCopy, progressView } from '../src/forge-local/copy.js';
import { inspectGlb } from '../api/_lib/glb-inspect.js';

const CAPS = { worker: true, offscreenCanvas: true, gpu: true, adapter: true, maxBuffer: 2 ** 30, deviceMemory: 8 };

function square(w, h, box, rgb = [255, 0, 0]) {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = box.y; y < box.y + box.s; y++) for (let x = box.x; x < box.x + box.s; x++) data.set([...rgb, 255], (y * w + x) * 4);
	return { width: w, height: h, data };
}

describe('framing the cutout', () => {
	it('centres the object at a fixed share of the frame on mid grey', () => {
		const input = frameCutout(square(200, 100, { x: 150, y: 10, s: 40 }));
		expect(input).toHaveLength(3 * INPUT_SIZE * INPUT_SIZE);
		const at = (c, x, y) => input[c * INPUT_SIZE * INPUT_SIZE + y * INPUT_SIZE + x];
		const mid = INPUT_SIZE / 2;
		expect([0, 1, 2].map((c) => Math.round(at(c, mid, mid)))).toEqual([1, 0, 0]);
		expect(at(0, 4, 4)).toBeCloseTo(0.5, 2);
		let run = 0;
		for (let x = 0; x < INPUT_SIZE; x++) if (at(0, x, mid) > 0.9) run++;
		expect(run / INPUT_SIZE).toBeGreaterThan(SUBJECT_SHARE - 0.03);
		expect(run / INPUT_SIZE).toBeLessThan(SUBJECT_SHARE + 0.03);
	});

	it('refuses a cutout with nothing in it', () => {
		const empty = { width: 8, height: 8, data: new Uint8ClampedArray(256) };
		expect(alphaBounds(empty)).toBeNull();
		expect(() => frameCutout(empty)).toThrow(EmptySurfaceError);
	});
});

describe('surface', () => {
	it('closes a ball, keeps its size, and drops a stray speck', () => {
		const side = 33;
		const density = new Float32Array(side ** 3);
		const at = (i) => (i / (side - 1)) * 2 - 1;
		for (let i = 0; i < density.length; i++) {
			const [x, y, z] = [at(i % side), at(Math.floor(i / side) % side), at(Math.floor(i / side ** 2))];
			const ball = 0.5 - Math.hypot(x, y, z);
			const speck = 0.08 - Math.hypot(x - 0.85, y - 0.85, z - 0.85);
			density[i] = DENSITY_THRESHOLD + Math.max(ball, speck) * 100;
		}
		const all = marchGrid(density, side);
		const { positions, indices } = dropIslands(all);
		expect(all.indices.length).toBeGreaterThan(indices.length);
		for (let i = 0; i < positions.length; i += 3) expect(Math.hypot(positions[i], positions[i + 1], positions[i + 2])).toBeCloseTo(0.5, 1);
		// Watertight: every edge is shared by exactly two triangles, in opposite directions.
		const edges = new Map();
		for (let i = 0; i < indices.length; i += 3)
			for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) edges.set(`${indices[i + a]}>${indices[i + b]}`, true);
		for (const key of edges.keys()) expect(edges.has(key.split('>').reverse().join('>'))).toBe(true);
		// Outward facing: a positive signed volume, close to a ball of radius 0.5.
		let volume = 0;
		for (let i = 0; i < indices.length; i += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => positions.subarray(indices[i + k] * 3, indices[i + k] * 3 + 3));
			volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
		}
		expect(volume).toBeCloseTo((4 / 3) * Math.PI * 0.125, 1);
	});

	it('reports a photo with no surface instead of an empty file', async () => {
		const triplane = new Float32Array(TRIPLANE.planes * TRIPLANE.channels * TRIPLANE.size ** 2);
		const decode = async (features, n) => {
			expect(features).toHaveLength(n * FEATURES);
			return { density: new Float32Array(n), color: new Float32Array(n * 3) };
		};
		await expect(extractSurface({ triplane, decode, resolution: 32 })).rejects.toMatchObject({ code: 'empty_surface' });
	});
});

describe('GLB', () => {
	it('writes a file our own reader accepts, with the counts it was given', () => {
		const mesh = {
			positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
			normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
			colors: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
			indices: new Uint32Array([0, 1, 2]),
		};
		const glb = Buffer.from(buildGlb(mesh, { name: 'Test' }));
		expect(inspectGlb(glb)).not.toBeNull();
		const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
		const prim = json.meshes[0].primitives[0];
		expect(json.accessors[prim.attributes.POSITION].count).toBe(3);
		expect(json.accessors[prim.indices].count).toBe(3);
		expect(prim.attributes).toHaveProperty('COLOR_0');
		expect(glb.readUInt32LE(8)).toBe(glb.length);
	});
});

describe('model download', () => {
	const data = new Uint8Array(PART_BYTES + 1000).map((_, i) => i % 251);
	const file = { name: 'f.bin', bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
	let store;
	let ranges;
	let failFrom;
	let asked;
	let ownDown;

	beforeEach(() => {
		store = new Map();
		ranges = [];
		failFrom = Infinity;
		asked = [];
		ownDown = null;
		vi.stubGlobal('caches', {
			open: async () => ({
				match: async (k) => store.get(k)?.clone(),
				put: async (k, v) => void store.set(k, v),
				delete: async (k) => store.delete(k),
				keys: async () => [...store.keys()].map((url) => ({ url })),
			}),
		});
		vi.stubGlobal('fetch', async (url, { headers } = {}) => {
			// Our CDN ignores Range and sends the whole object, so there each part is
			// an object of its own.
			const own = url.match(/^\/cdn\/forge-local\/triposr\/\w+\/f\.bin\.(\d+)-(\d+)$/);
			if (own) expect(headers?.range).toBeUndefined();
			const source = own ? 0 : 1;
			asked.push(source);
			const [a, b] = own ? [Number(own[1]), Number(own[2]) - 1] : headers.range.slice(6).split('-').map(Number);
			if (source === 0 && ownDown) return ownDown(a, b);
			if (ranges.at(-1) !== a) ranges.push(a);
			if (a >= failFrom) throw new TypeError('network');
			return new Response(data.slice(a, b + 1), { status: own ? 200 : 206 });
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('continues from what is saved after a dropped connection', async () => {
		failFrom = PART_BYTES;
		await expect(loadModelFile(file)).rejects.toMatchObject({ code: 'model_download' });
		failFrom = Infinity;
		ranges = [];
		let network = 0;
		let saved = 0;
		const got = await loadModelFile(file, (n, fromCache) => (fromCache ? (saved += n) : (network += n)));
		expect(ranges).toEqual([PART_BYTES]);
		expect([saved, network]).toEqual([PART_BYTES, 1000]);
		expect(Buffer.compare(Buffer.from(got), Buffer.from(data))).toBe(0);
	});

	it('asks our own storage first, and nobody else when it answers', async () => {
		await loadModelFile(file);
		expect(asked).toEqual([0, 0]);
	});

	it('takes a part from the original host when ours fails, without counting bytes twice', async () => {
		const broken = [() => new Response('no', { status: 503 }), (a) => new Response(data.slice(a, a + 500), { status: 200 })];
		for (const answer of broken) {
			store.clear();
			asked = [];
			ownDown = answer;
			let counted = 0;
			const got = await loadModelFile(file, (n) => (counted += n));
			expect(asked).toEqual([0, 1, 0, 1]);
			expect(counted).toBe(data.length);
			expect(Buffer.compare(Buffer.from(got), Buffer.from(data))).toBe(0);
		}
	});

	it('throws away a file that does not match its checksum', async () => {
		await expect(loadModelFile({ ...file, sha256: 'bad' })).rejects.toMatchObject({ code: 'model_checksum' });
		expect(store.size).toBe(0);
	});

	it('works when the browser blocks storage', async () => {
		vi.stubGlobal('caches', { open: async () => { throw new Error('blocked'); } });
		expect(await loadModelFile(file)).toHaveLength(data.length);
		expect(await savedModelBytes()).toBe(0);
	});

	it('splits every real file into parts that cover it exactly', () => {
		for (const f of Object.values(MODEL_FILES)) {
			const parts = partsOf(f);
			expect(parts[0].start).toBe(0);
			expect(parts.at(-1).end).toBe(f.bytes);
			for (let i = 1; i < parts.length; i++) expect(parts[i].start).toBe(parts[i - 1].end);
		}
	});
});

describe('who can run it', () => {
	it('accepts a desktop with a graphics card and names the first thing missing', () => {
		expect(supportProblem(CAPS)).toBeNull();
		expect(supportProblem({ ...CAPS, deviceMemory: undefined })).toBeNull();
		expect(supportProblem({ ...CAPS, worker: false })).toBe('browser');
		expect(supportProblem({ ...CAPS, gpu: false, mobile: true })).toBe('phone');
		expect(supportProblem({ ...CAPS, gpu: false })).toBe('webgpu');
		expect(supportProblem({ ...CAPS, adapter: false })).toBe('gpu');
		expect(supportProblem({ ...CAPS, maxBuffer: 2 ** 27 })).toBe('gpu_small');
		expect(supportProblem({ ...CAPS, deviceMemory: 2 })).toBe('memory');
	});
});

describe('words', () => {
	it('has copy for every reason, and a safe default for an unknown error', () => {
		for (const id of ['browser', 'webgpu', 'gpu', 'gpu_small', 'memory', 'phone']) expect(SUPPORT_COPY[id].title).toBeTruthy();
		for (const code of ['model_download', 'model_checksum', 'empty_surface', 'worker_crashed', 'prep_timeout']) expect(errorCopy(code)).not.toBe(errorCopy('nope'));
		expect(errorCopy('nope').title).toBeTruthy();
	});

	it('says what will download, and nothing when it is all here', () => {
		expect(downloadNotice(0, MODEL_BYTES)).toContain('485 MB');
		expect(downloadNotice(MODEL_BYTES - 5e6, MODEL_BYTES)).toContain('5 MB');
		expect(downloadNotice(MODEL_BYTES, MODEL_BYTES)).toContain('already');
	});

	it('shows real shares only where there is a real total', () => {
		expect(progressView({ stage: 'download', loaded: 5e6, total: 1e7, network: true })).toMatchObject({ value: 0.5, sub: '5 MB of 10 MB' });
		expect(progressView({ stage: 'shape' }).value).toBeNull();
	});
});

describe('quality levels', () => {
	it('gets finer from low to high and falls back to medium', () => {
		const { low, medium, high } = QUALITY;
		expect(low.resolution).toBeLessThan(medium.resolution);
		expect(medium.resolution).toBeLessThan(high.resolution);
		expect(high.texture).toBeGreaterThan(medium.texture);
		expect(resolveQuality('nope')).toBe(medium);
		expect(resolveQuality(undefined)).toBe(medium);
	});

	it('leaves out high only on a device that reports too little memory', () => {
		expect(availableQualities(4)).toEqual(['low', 'medium']);
		expect(availableQualities(8)).toEqual(['low', 'medium', 'high']);
		expect(availableQualities(undefined)).toEqual(['low', 'medium', 'high']);
	});

	it('suggests a lower level only for a failure that one can avoid', () => {
		expect(errorCopy('worker_crashed', 'high').text).toContain('lower quality');
		expect(errorCopy('worker_crashed', 'low').text).not.toContain('lower quality');
		expect(errorCopy('model_download', 'high').text).not.toContain('lower quality');
	});
});

describe('photo texture', () => {
	// A ball in front of the camera, and a photo of it: red on the left, blue on the right.
	const ball = (radius) => {
		const side = 49;
		const density = new Float32Array(side ** 3);
		const at = (i) => (i / (side - 1)) * 2 - 1;
		for (let i = 0; i < density.length; i++) density[i] = DENSITY_THRESHOLD + (radius - Math.hypot(at(i % side), at(Math.floor(i / side) % side), at(Math.floor(i / side ** 2)))) * 100;
		const { positions, indices } = marchGrid(density, side);
		return { positions, normals: vertexNormals(positions, indices), indices };
	};
	const photoOf = (inside, size = 400) => {
		const data = new Uint8ClampedArray(size * size * 4);
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (inside(x / size - 0.5, y / size - 0.5)) data.set(x < size / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * size + x) * 4);
		return { data, width: size, height: size };
	};
	const green = async (positions) => new Float32Array(positions.length).map((_, i) => (i % 3 === 1 ? 1 : 0));
	const colourNear = (mesh, picture, target) => {
		let best = 0;
		let far = Infinity;
		for (let i = 0; i < mesh.positions.length / 3; i++) {
			const d = Math.hypot(...[0, 1, 2].map((k) => mesh.positions[i * 3 + k] - target[k]));
			if (d < far) [far, best] = [d, i];
		}
		const x = Math.floor(mesh.uvs[best * 2] * picture.size);
		const y = Math.floor(mesh.uvs[best * 2 + 1] * picture.size);
		return [...picture.rgba.subarray((y * picture.size + x) * 4, (y * picture.size + x) * 4 + 3)];
	};

	it('gives every triangle its own place on the texture', () => {
		const surface = ball(0.5);
		const mesh = unwrap(surface, 256);
		expect(mesh.indices.length).toBe(surface.indices.length);
		expect(Math.min(...mesh.uvs)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...mesh.uvs)).toBeLessThanOrEqual(1);
		// No two triangles share a spot: the drawn areas add up to the covered area.
		const owners = new Uint8Array(1024 * 1024);
		let clashes = 0;
		for (let i = 0; i < mesh.indices.length; i += 3) {
			const [u, v] = [0, 1].map((k) => ([0, 1, 2].reduce((sum, c) => sum + mesh.uvs[mesh.indices[i + c] * 2 + k], 0) / 3) * 1024);
			const spot = Math.floor(v) * 1024 + Math.floor(u);
			if (owners[spot]) clashes++;
			owners[spot] = 1;
		}
		expect(clashes / (mesh.indices.length / 3)).toBeLessThan(0.01);
	});

	it('puts the photo on the side it shows and the model colours on the back', async () => {
		const mesh = unwrap(ball(0.5), 512);
		const picture = await paintTexture({ mesh, image: photoOf((x, y) => Math.hypot(x, y) < 0.4), colorAt: green, size: 512 });
		expect(picture.usedPhoto).toBe(true);
		expect(picture.match).toBeGreaterThan(0.95);
		const [left, right, back] = [[-0.15, 0, 0.47], [0.15, 0, 0.47], [0, 0, -0.5]].map((p) => colourNear(mesh, picture, p));
		expect(left[0]).toBeGreaterThan(240);
		expect(left[2]).toBeLessThan(15);
		expect(right[2]).toBeGreaterThan(240);
		expect(back).toEqual([0, 255, 0]);
	});

	it('keeps the model colours when the shape does not match the photo', async () => {
		const mesh = unwrap(ball(0.5), 256);
		const picture = await paintTexture({ mesh, image: photoOf((x, y) => Math.abs(x) < 0.4 && Math.abs(y) < 0.06), colorAt: green, size: 256 });
		expect(picture.usedPhoto).toBe(false);
		expect(colourNear(mesh, picture, [0, 0, 0.5])).toEqual([0, 255, 0]);
	});

	it('writes the texture into the GLB', () => {
		const bytes = new Uint8Array([1, 2, 3, 4, 5]);
		const glb = Buffer.from(buildGlb({
			positions: new Float32Array(9).map((_, i) => i),
			normals: new Float32Array(9),
			uvs: new Float32Array(6),
			indices: new Uint32Array([0, 1, 2]),
			texture: { bytes, mimeType: 'image/jpeg' },
		}));
		const jsonLength = glb.readUInt32LE(12);
		const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
		const attributes = json.meshes[0].primitives[0].attributes;
		expect(attributes).toHaveProperty('TEXCOORD_0');
		expect(attributes).not.toHaveProperty('COLOR_0');
		const view = json.bufferViews[json.images[0].bufferView];
		expect(view.byteLength).toBe(5);
		expect([...glb.subarray(28 + jsonLength + view.byteOffset, 28 + jsonLength + view.byteOffset + 5)]).toEqual([...bytes]);
		expect(glb.length % 4).toBe(0);
	});
});

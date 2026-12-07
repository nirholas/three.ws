// The compare feature's one piece of judgement: deciding when an A/B is worth
// offering. The rule is strict on purpose. Two runs of one prompt on one engine
// is a re-roll, not an engine comparison, and offering it as one would make the
// side-by-side dishonest. These tests pin that boundary.
import { describe, it, expect } from 'vitest';
import {
	findComparablePrompts,
	parseGlbHeader,
	countGeometry,
	readGlbFacts,
	formatBytes,
	formatGenerationTime,
} from '../src/forge-compare.js';

const row = (over = {}) => ({
	id: Math.random().toString(36).slice(2),
	prompt: 'a knight in armor',
	glb_url: 'https://example.test/model.glb',
	backend: 'trellis_selfhost',
	...over,
});

describe('findComparablePrompts', () => {
	it('finds one prompt generated on two different engines', () => {
		const found = findComparablePrompts([row(), row({ backend: 'hunyuan3d' })]);
		expect(found).toHaveLength(1);
		expect(found[0].rows).toHaveLength(2);
	});

	it('ignores case and surrounding whitespace when grouping', () => {
		const found = findComparablePrompts([
			row({ prompt: '  A Knight In Armor ' }),
			row({ prompt: 'a knight in armor', backend: 'triposg' }),
		]);
		expect(found).toHaveLength(1);
	});

	it('treats collapsed inner whitespace as the same prompt', () => {
		const found = findComparablePrompts([
			row({ prompt: 'a knight   in armor' }),
			row({ prompt: 'a knight in armor', backend: 'triposg' }),
		]);
		expect(found).toHaveLength(1);
	});

	it('does not offer a re-roll: same prompt, same engine, twice', () => {
		expect(findComparablePrompts([row(), row()])).toEqual([]);
	});

	it('does not group two different prompts', () => {
		expect(
			findComparablePrompts([row(), row({ prompt: 'a red sports car', backend: 'hunyuan3d' })]),
		).toEqual([]);
	});

	it('skips rows with no model to show', () => {
		expect(
			findComparablePrompts([row({ glb_url: null }), row({ backend: 'hunyuan3d' })]),
		).toEqual([]);
	});

	it('skips rows with a missing or empty prompt', () => {
		expect(
			findComparablePrompts([
				row({ prompt: '' }),
				row({ prompt: undefined, backend: 'hunyuan3d' }),
			]),
		).toEqual([]);
	});

	it('does not count a missing backend as a distinct engine', () => {
		expect(findComparablePrompts([row({ backend: null }), row({ backend: null })])).toEqual([]);
	});

	it('handles an empty gallery', () => {
		expect(findComparablePrompts([])).toEqual([]);
	});

	it('reports every comparable prompt, not just the first', () => {
		const found = findComparablePrompts([
			row(),
			row({ backend: 'hunyuan3d' }),
			row({ prompt: 'a red sports car' }),
			row({ prompt: 'a red sports car', backend: 'triposg' }),
		]);
		expect(found).toHaveLength(2);
	});
});

// Build a real GLB: 12-byte header, a JSON chunk padded to 4 bytes, and a BIN
// chunk standing in for vertex data the facts reader must never need to read.
function makeGlb(gltf, binBytes = 4096) {
	let json = new TextEncoder().encode(JSON.stringify(gltf));
	const pad = (4 - (json.byteLength % 4)) % 4;
	if (pad) json = new Uint8Array([...json, ...new Array(pad).fill(0x20)]);
	const total = 12 + 8 + json.byteLength + 8 + binBytes;
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, json.byteLength, true);
	view.setUint32(16, 0x4e4f534a, true);
	out.set(json, 20);
	view.setUint32(20 + json.byteLength, binBytes, true);
	view.setUint32(24 + json.byteLength, 0x004e4942, true);
	return out;
}

const scene = {
	asset: { version: '2.0' },
	scene: 0,
	scenes: [{ nodes: [0, 3] }],
	nodes: [
		{ children: [1, 2] },
		{ mesh: 0 },
		{ mesh: 0 },
		{ mesh: 1, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 6 } } } },
		{ mesh: 2 }, // not in the scene: never drawn, never counted
	],
	meshes: [
		{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] },
		{ primitives: [{ attributes: { POSITION: 2 }, mode: 5 }, { attributes: { POSITION: 3 }, mode: 1 }] },
		{ primitives: [{ attributes: { POSITION: 4 }, indices: 5 }] },
	],
	accessors: [
		{ count: 300 }, // mesh 0 positions
		{ count: 900 }, // mesh 0 indices: 300 triangles
		{ count: 10 }, // mesh 1 strip: 8 triangles
		{ count: 4 }, // mesh 1 lines: no triangles
		{ count: 50 },
		{ count: 60 },
		{ count: 3 }, // three instances of mesh 1
	],
};

describe('countGeometry', () => {
	it('counts every placed mesh, instances included, and skips nodes outside the scene', () => {
		// mesh 0 placed twice: 600 triangles, 600 vertices.
		// mesh 1 three times: 3 x 8 triangles, 3 x (10 + 4) vertices.
		expect(countGeometry(scene)).toEqual({ triangles: 624, vertices: 642 });
	});

	it('counts each mesh once when the file has no scene graph', () => {
		const bare = { meshes: scene.meshes, accessors: scene.accessors };
		expect(countGeometry(bare)).toEqual({ triangles: 300 + 8 + 20, vertices: 300 + 14 + 50 });
	});

	it('handles a file with no meshes', () => {
		expect(countGeometry({ asset: { version: '2.0' } })).toEqual({ triangles: 0, vertices: 0 });
	});
});

describe('parseGlbHeader', () => {
	it('reads the file length and the JSON chunk length', () => {
		const glb = makeGlb(scene);
		const head = parseGlbHeader(glb.subarray(0, 20));
		expect(head.version).toBe(2);
		expect(head.length).toBe(glb.byteLength);
		expect(head.jsonLength % 4).toBe(0);
	});

	it('rejects bytes that are not a glTF binary', () => {
		expect(parseGlbHeader(new TextEncoder().encode('<!DOCTYPE html><html>'))).toBeNull();
		expect(parseGlbHeader(new Uint8Array(8))).toBeNull();
	});
});

// A transport that answers Range requests from real bytes, the way the CDN does.
function rangeServer(bytes, { honourRange = true } = {}) {
	const calls = [];
	const fetchImpl = async (url, init = {}) => {
		const range = init.headers?.Range;
		calls.push(range || 'full');
		const m = honourRange && range ? /bytes=(\d+)-(\d+)/.exec(range) : null;
		if (!m) return new Response(bytes, { status: 200 });
		const start = Number(m[1]);
		const end = Math.min(Number(m[2]), bytes.byteLength - 1);
		return new Response(bytes.slice(start, end + 1), {
			status: 206,
			headers: { 'content-range': `bytes ${start}-${end}/${bytes.byteLength}` },
		});
	};
	return { fetchImpl, calls };
}

describe('readGlbFacts', () => {
	it('reads triangles, vertices and size from two small range requests', async () => {
		const glb = makeGlb(scene, 200000);
		const { fetchImpl, calls } = rangeServer(glb);
		const facts = await readGlbFacts('https://cdn.test/a.glb', { fetchImpl });
		expect(facts).toEqual({ bytes: glb.byteLength, triangles: 624, vertices: 642 });
		expect(calls).toEqual(['bytes=0-19', `bytes=20-${19 + parseGlbHeader(glb).jsonLength}`]);
	});

	it('falls back to the whole body when the server ignores Range', async () => {
		const glb = makeGlb(scene);
		const { fetchImpl } = rangeServer(glb, { honourRange: false });
		expect(await readGlbFacts('https://cdn.test/a.glb', { fetchImpl })).toEqual({
			bytes: glb.byteLength,
			triangles: 624,
			vertices: 642,
		});
	});

	it('refuses a file that is not a GLB', async () => {
		const { fetchImpl } = rangeServer(new TextEncoder().encode('Not Found, nothing to see here'));
		await expect(readGlbFacts('https://cdn.test/missing.glb', { fetchImpl })).rejects.toThrow(/glTF/);
	});

	it('reports an HTTP failure instead of parsing an error page', async () => {
		const fetchImpl = async () => new Response('gone', { status: 404 });
		await expect(readGlbFacts('https://cdn.test/gone.glb', { fetchImpl })).rejects.toThrow(/404/);
	});
});

describe('fact formatting', () => {
	it('formats file sizes', () => {
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(293848)).toBe('287 KB');
		expect(formatBytes(1498816)).toBe('1.4 MB');
		expect(formatBytes(48 * 1024 * 1024)).toBe('48 MB');
		expect(formatBytes(null)).toBe('');
	});

	it('formats the time from submit to finish and drops impossible values', () => {
		expect(formatGenerationTime('2026-12-04T05:13:47.965Z', '2026-12-04T05:15:04.685Z')).toBe('1 min 17 s');
		expect(formatGenerationTime('2026-12-04T05:13:47Z', '2026-12-04T05:14:30Z')).toBe('43 s');
		expect(formatGenerationTime('2026-12-04T05:13:47Z', null)).toBe('');
		expect(formatGenerationTime('2026-12-04T05:13:47Z', '2026-12-04T05:13:40Z')).toBe('');
		expect(formatGenerationTime('2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z')).toBe('');
	});
});

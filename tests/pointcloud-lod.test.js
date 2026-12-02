// COPC level-of-detail selection (src/pointcloud/copc-lod.js): octree keys and
// bounds, best-first node choice under a point budget, frustum and section-box
// culling, lazy hierarchy pages, and the LRU node cache.

import { describe, it, expect } from 'vitest';
import { rootKey, childKeys, parentKey, parseKey, nodeBounds, projectedSpacingPx, selectNodes, NodeCache } from '../src/pointcloud/copc-lod.js';

const cube = [0, 0, 0, 64, 64, 64];

/** A full octree to `depth`, 1000 points per node. */
function fullTree(depth, per = 1000) {
	const nodes = new Map();
	const walk = (key) => {
		nodes.set(key, { pointCount: per });
		if (parseKey(key).d < depth) for (const c of childKeys(key)) walk(c);
	};
	walk(rootKey);
	return nodes;
}

const seeAll = () => true;
const base = { cube, spacing: 8, origin: [0, 0, 0], fovY: Math.PI / 3, viewportHeight: 1000, visible: seeAll };

describe('keys and bounds', () => {
	it('derives children and parents', () => {
		expect(childKeys('0-0-0-0')).toHaveLength(8);
		expect(childKeys('1-1-0-1')).toContain('2-3-1-3');
		expect(parentKey('2-3-1-3')).toBe('1-1-0-1');
		expect(parentKey(rootKey)).toBe(null);
	});

	it('halves the cell each level and shifts by the origin', () => {
		expect(nodeBounds(cube, rootKey).size).toBe(64);
		const b = nodeBounds(cube, '1-1-0-1', [10, 0, 0]);
		expect(b.size).toBe(32);
		expect(b.min).toEqual([22, 0, 32]);
		expect(b.center).toEqual([38, 16, 48]);
	});

	it('projects spacing to pixels', () => {
		const near = projectedSpacingPx(1, 10, Math.PI / 2, 1000);
		const far = projectedSpacingPx(1, 100, Math.PI / 2, 1000);
		expect(near).toBeCloseTo(50, 5);
		expect(far).toBeCloseTo(5, 5);
	});
});

describe('selectNodes', () => {
	const nodes = fullTree(4);

	it('refines nodes near the camera before nodes far away', () => {
		const out = selectNodes({ ...base, nodes, camera: [1, 1, 1], budget: 12_000 });
		expect(out.points).toBeLessThanOrEqual(12_000);
		const deepest = out.keys.map((k) => ({ k, ...parseKey(k) })).sort((a, b) => b.d - a.d)[0];
		const b = nodeBounds(cube, deepest.k);
		// the deepest node is the one nearest the camera corner
		expect(Math.hypot(b.center[0], b.center[1], b.center[2])).toBeLessThan(40);
	});

	it('never exceeds the budget and always keeps the root', () => {
		for (const budget of [1000, 5000, 50_000]) {
			const out = selectNodes({ ...base, nodes, camera: [32, 32, 120], budget });
			expect(out.points).toBeLessThanOrEqual(Math.max(budget, 1000));
			expect(out.keys[0]).toBe(rootKey);
		}
	});

	it('selects ancestors of every selected node', () => {
		const out = selectNodes({ ...base, nodes, camera: [5, 5, 5], budget: 30_000 });
		const set = new Set(out.keys);
		for (const k of out.keys) if (k !== rootKey) expect(set.has(parentKey(k))).toBe(true);
	});

	it('stops refining once spacing is below the target', () => {
		const out = selectNodes({ ...base, nodes, camera: [32, 32, 5000], budget: 1e9 });
		expect(out.keys).toEqual([rootKey]);
	});

	it('drops nodes outside the frustum', () => {
		const half = (c) => c[0] < 32;
		const out = selectNodes({ ...base, nodes, camera: [5, 5, 5], budget: 1e9, visible: half });
		for (const k of out.keys) expect(nodeBounds(cube, k).center[0]).toBeLessThan(32 + 1e-6 + nodeBounds(cube, k).size / 2);
		expect(out.keys.length).toBeLessThan(nodes.size);
	});

	it('drops nodes outside the section box', () => {
		const out = selectNodes({ ...base, nodes, camera: [5, 5, 5], budget: 1e9, cullBox: (k, b) => b.min[2] > 20 });
		for (const k of out.keys) expect(nodeBounds(cube, k).min[2]).toBeLessThanOrEqual(20);
	});

	it('asks for unloaded hierarchy pages instead of guessing', () => {
		const shallow = fullTree(1);
		const out = selectNodes({ ...base, nodes: shallow, camera: [5, 5, 5], budget: 1e9, hasPage: (k) => k === '2-0-0-0' });
		expect(out.needPages).toContain('2-0-0-0');
	});

	it('returns nothing but the page request while the root is unloaded', () => {
		const out = selectNodes({ ...base, nodes: new Map(), camera: [0, 0, 0], budget: 1e9, hasPage: (k) => k === rootKey });
		expect(out.keys).toEqual([]);
		expect(out.needPages).toEqual([rootKey]);
	});
});

describe('NodeCache', () => {
	it('evicts least recently used nodes first and spares the kept ones', () => {
		const c = new NodeCache(2500);
		c.add('a', 1000);
		c.add('b', 1000);
		c.add('c', 1000);
		c.touch(['a']);
		const gone = c.evict(new Set(['b']));
		expect(gone).toEqual(['c']);
		expect(c.has('a')).toBe(true);
		expect(c.has('b')).toBe(true);
		expect(c.total).toBe(2000);
	});

	it('does nothing under capacity', () => {
		const c = new NodeCache(10_000);
		c.add('a', 1000);
		expect(c.evict()).toEqual([]);
	});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BUILDING_PRESETS, SPECIES, buildBuilding, buildCactus, buildGrass, buildMushroom, buildRock, buildTree } from '../src/index.js';
import { MAX_VERTICES, MeshBuilder } from '../src/geometry.js';
import { crownEnvelope, growSkeleton } from '../src/grow-tree.js';
import { backwardTriangles, byId, eachTriangle, geometriesOf, openEdges } from './helpers.js';

const oak = byId('oak').params;
const building = (id) => BUILDING_PRESETS.find((p) => p.id === id).params;

test('every species builds finite, indexed or plain geometry with wind data, twice the same', () => {
	for (const s of SPECIES) {
		const again = new Map(geometriesOf(s.params));
		const parts = geometriesOf(s.params);
		assert.ok(parts.length, s.id);
		for (const [name, g] of parts) {
			const { position, normal, uv, aWind } = g.attributes;
			assert.ok(position.count > 3, `${s.id}.${name}`);
			assert.ok([position, normal, uv, aWind].every((a) => a.count === position.count && a.array.every(Number.isFinite)), `${s.id}.${name}`);
			assert.equal(aWind.itemSize, 4);
			assert.deepEqual(again.get(name).attributes.position.array, position.array, `${s.id}.${name}`);
		}
	}
});

test('solid parts are wound to face outward, so front-side materials show them', () => {
	const solid = new Set(['bark', 'stems', 'heads', 'caps', 'centers', 'body', 'rock', 'gills']);
	let checked = 0;
	for (const s of SPECIES) {
		for (const [name, g] of geometriesOf(s.params)) {
			if (!solid.has(name)) continue;
			const { bad, total } = backwardTriangles(g);
			assert.ok(bad <= total * 0.01, `${s.id}.${name}: ${bad} of ${total} triangles face the wrong way`);
			checked++;
		}
	}
	assert.ok(checked > 40);
});

test('crown envelopes stay within (0, 1]', () => {
	for (const shape of ['spherical', 'conical', 'hemispherical', 'cylindrical', 'tapered', 'flame', 'inverse', 'umbrella']) {
		for (let h = 0; h <= 1; h += 0.05) {
			const v = crownEnvelope(shape, h);
			assert.ok(v > 0 && v <= 1.0001, `${shape} at ${h}: ${v}`);
		}
	}
});

test('a tree reaches about the height asked for', () => {
	const { bark } = buildTree(oak, 'h');
	bark.computeBoundingBox();
	const top = bark.boundingBox.max.y;
	assert.ok(top > oak.height * 0.6 && top < oak.height * 1.6, String(top));
});

test('the low level keeps the main branches at far fewer triangles', () => {
	const mains = (detail) =>
		growSkeleton(oak, 'lod', detail)
			.filter((b) => b.level === 1)
			.map((b) => b.pts[0].toArray());
	assert.deepEqual(mains(0.5), mains(1));
	const triangles = (detail) => {
		const g = buildTree(oak, 'lod', { detail });
		return (g.bark.index.count + g.leaves.index.count) / 3;
	};
	assert.ok(triangles(0.5) < triangles(1) * 0.6);
});

test('wind: sway grows with height, only leaves flutter', () => {
	const { bark, leaves } = buildTree(oak, 'w');
	const { position, aWind } = bark.attributes;
	let low = 0;
	let high = 0;
	for (let i = 0; i < position.count; i++) {
		if (position.getY(i) < 1) low = Math.max(low, aWind.getX(i));
		if (position.getY(i) > oak.height * 0.7) high = Math.max(high, aWind.getX(i));
		assert.equal(aWind.getW(i), 0);
	}
	assert.ok(high > low);
	for (let i = 0; i < leaves.attributes.aWind.count; i++) assert.equal(leaves.attributes.aWind.getW(i), 1);
});

test('a palm frond and a grass blade each sway as one piece', () => {
	// Triangles join the vertices of one frond or blade; its phase (z) is one value.
	const palm = buildTree(byId('coconut').params, 'p').fronds;
	const grass = buildGrass(byId('meadow-grass').params, 'g').blades;
	for (const g of [palm, grass]) {
		const phase = g.attributes.aWind;
		const phases = new Set();
		eachTriangle(g, (a, b, c) => {
			assert.equal(phase.getZ(a), phase.getZ(b));
			assert.equal(phase.getZ(a), phase.getZ(c));
			phases.add(phase.getZ(a));
		});
		assert.ok(phases.size > 5);
	}
	const { fronds } = byId('coconut').params;
	const distinct = new Set(Array.from({ length: palm.attributes.aWind.count }, (_, i) => palm.attributes.aWind.getZ(i)));
	assert.ok(distinct.size <= fronds, `${distinct.size} phases for ${fronds} fronds`);
});

test('winter takes the leaves of an oak but not the needles of a spruce', () => {
	assert.equal(buildTree(oak, 'x', { season: 'winter' }).leaves, null);
	assert.ok(buildTree(byId('spruce').params, 'x', { season: 'winter' }).leaves);
});

test('zero branches and zero leaves give none', () => {
	const bare = { ...oak, branches: [0, 6, 3] };
	assert.equal(growSkeleton(bare, 's').filter((b) => b.level > 0).length, 0);
	assert.equal(buildTree({ ...oak, leafDensity: 0 }, 's').leaves, null);
});

test('runaway parameters end in an error, not in a full memory', (t) => {
	assert.throws(() => buildTree({ ...oak, branches: [1e6, 1e6, 1e6] }, 's'), RangeError);
	const quads = t.mock.method(MeshBuilder.prototype, 'quad');
	const wood = (buildTree({ ...oak, leafDensity: 0 }, 's'), quads.mock.callCount());
	assert.throws(() => buildTree({ ...oak, leafDensity: 1e6 }, 's'), /vertices/);
	assert.equal(quads.mock.callCount(), wood * 2, 'refused before the first leaf is made');
	const mb = new MeshBuilder();
	assert.throws(() => {
		for (let i = 0; i <= MAX_VERTICES; i++) mb.vertex(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), 0, 0, [0, 0, 0, 0]);
	}, /vertices/);
});

test('cactus columns have no hole on top', () => {
	// The arms of a saguaro start open, inside the trunk.
	for (const [id, above] of [
		['organ-pipe', 0.3],
		['barrel', 0.3],
		['saguaro', 0.8],
	]) {
		const p = byId(id).params;
		const holes = openEdges(buildCactus(p, 's').body).filter((e) => e.y > p.height * above);
		assert.equal(holes.length, 0, `${id}: open edges at ${holes.slice(0, 3).map((e) => e.y)}`);
	}
});

test('trunks and branches are closed at the end, at both levels of detail', () => {
	for (const id of ['baobab', 'oak', 'spruce', 'hazel', 'coconut']) {
		for (const detail of [1, 0.5]) {
			const p = byId(id).params;
			// A tube without a hole at its end has one rim: its start, inside the parent
			// or in the ground. Tubes have 10, 7 or 4 sides, or 7, 5 or 3 at the low level.
			const sides = detail < 1 ? [7, 5, 3] : [10, 7, 4];
			const branches = growSkeleton(p.kind === 'palm' ? { ...p, levels: 0 } : p, 's', detail).filter((b) => detail === 1 || b.radii[0] >= 0.006);
			const starts = branches.reduce((n, b) => n + sides[Math.min(2, b.level)], 0);
			const { length } = openEdges(buildTree(p, 's', { detail, season: 'winter' }).bark);
			assert.ok(length <= starts, `${id} at ${detail}: ${length} open edges, ${starts} at the starts`);
		}
	}
});

test('grass stands on the ground and carries colours; rocks build without warnings', (t) => {
	const { blades } = buildGrass(byId('meadow-grass').params, 'g');
	blades.computeBoundingBox();
	assert.ok(blades.boundingBox.min.y >= -0.003);
	assert.ok(blades.attributes.color);
	const warn = t.mock.method(console, 'warn', () => {});
	buildRock(byId('boulder').params, 'quiet');
	assert.equal(warn.mock.callCount(), 0);
});

test('mushroom gills face down and out of the cap', () => {
	const { gills } = buildMushroom(byId('fly-agaric').params, 's');
	const n = gills.attributes.normal;
	let down = 0;
	for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) down++;
	assert.ok(down > n.count * 0.6, `${down} of ${n.count}`);
});

test('building walls face away from the middle', () => {
	for (const { id, params } of BUILDING_PRESETS) {
		const { position, normal } = buildBuilding(params, 's').walls.attributes;
		assert.ok(position.count > 8, id);
		for (let i = 0; i < position.count; i++) {
			if (Math.abs(normal.getY(i)) > 0.5) continue;
			assert.ok(position.getX(i) * normal.getX(i) + position.getZ(i) * normal.getZ(i) > -1e-6, `${id} vertex ${i}`);
		}
	}
});

test('every roof covers the building from above, whatever its shape and proportions', () => {
	const down = new THREE.Vector3(0, -1, 0);
	const types = ['flat', 'gable', 'hip', 'shed'];
	const cases = BUILDING_PRESETS.map((b) => [b.id, b.params]);
	for (const roof of types) for (const [width, depth] of [[12, 8], [8, 12], [9, 9]]) cases.push([`${roof} ${width}x${depth}`, { ...building('townhouse'), roof, width, depth }]);
	for (const [id, params] of cases) {
		const g = buildBuilding(params, 's');
		const mesh = new THREE.Mesh(g.roof, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
		for (const [fx, fz] of [[0.1, 0.1], [0.4, 0.05], [-0.4, 0.2], [0.05, -0.42], [0.3, 0.44], [-0.45, -0.3]]) {
			const ray = new THREE.Raycaster(new THREE.Vector3(params.width * fx, 500, params.depth * fz), down);
			assert.ok(ray.intersectObject(mesh).length, `${id}: hole at ${fx}, ${fz}`);
		}
		const { bad } = backwardTriangles(g.roof);
		assert.equal(bad, 0, `${id}: roof normals disagree with the winding`);
	}
});

test('roof textures keep their scale on every face', () => {
	for (const roof of ['flat', 'gable', 'hip', 'shed']) {
		for (const [width, depth] of [[12, 8], [8, 12]]) {
			const g = buildBuilding({ ...building('townhouse'), roof, width, depth }, 's').roof;
			const { position, uv } = g.attributes;
			eachTriangle(g, (a, b, c) => {
				const p = [a, b, c].map((i) => new THREE.Vector3().fromBufferAttribute(position, i));
				const area = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).length();
				if (area < 1e-6) return;
				const [u0, u1, u2] = [a, b, c].map((i) => [uv.getX(i), uv.getY(i)]);
				const uvArea = Math.abs((u1[0] - u0[0]) * (u2[1] - u0[1]) - (u2[0] - u0[0]) * (u1[1] - u0[1]));
				// One texture repeat covers TILE_METRES (2 m) both ways.
				assert.ok(Math.abs((uvArea * 4) / area - 1) < 0.02, `${roof} ${width}x${depth}: ${uvArea * 4} for ${area} square metres`);
			});
		}
	}
});

test('windows are cut and glazed', () => {
	const g = buildBuilding(building('townhouse'), 'r');
	assert.ok(g.windows > 4);
	assert.equal(g.glass.attributes.position.count, g.windows * 4);
});

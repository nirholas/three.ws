// Loads and queries thousands of damaged saves. A process of its own, because
// a bad one that got through could hang it.
import { bakeNavmesh, findPath, loadNavmesh } from '../../src/index.js';
import { hills, sceneOf, wallScene } from './scenes.js';

console.warn = console.error = () => {}; // three.js reports odd numbers in the debug mesh

let seed = 12345;
const random = (n) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);

const saves = [];
for (const scene of [wallScene(), sceneOf(hills(12))]) saves.push((await bakeNavmesh(scene, { cellSize: 0.2 })).bytes);

const seen = {};
for (let i = 0; i < 6000; i++) {
	const bytes = saves[i % 2].slice();
	for (let k = random(3); k >= 0; k--) bytes[random(i % 3 ? bytes.length : 200)] = random(256);
	let result = 'loaded';
	try {
		const navmesh = await loadNavmesh(bytes);
		findPath(navmesh, { x: -4, y: 0, z: 0 }, { x: 4, y: 0, z: 0 });
		findPath(navmesh, { x: 1, z: 1 }, { x: 40, z: 2 });
		void navmesh.debugGeometry;
		navmesh.dispose();
	} catch (err) {
		result = err.code || err.message;
	}
	seen[result] = (seen[result] || 0) + 1;
}
console.log(JSON.stringify(seen));

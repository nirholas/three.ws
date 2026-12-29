// A baked navmesh: the live Detour mesh, one query object over it, the
// serialized bytes (what a scene saves) and a three.js debug geometry.

import { BufferAttribute, BufferGeometry } from 'three';
import { loadRecast } from './recast.js';
import { NavmeshBakeError, normalizeBakeParams } from './bake-core.js';
import { isValidNavmesh } from './validate.js';

const MAX_NODES = 0xffff; // Detour's own limit

export class Navmesh {
	constructor({ core, navMesh, bytes, params, stats = {}, debug = null }) {
		this.core = core;
		this.navMesh = navMesh;
		this.polyCount = navMesh.getTile(0).header()?.polyCount() ?? 0;
		// One search node per polygon: with fewer, Detour gives up on a long way
		// round and reports a partial path.
		this.query = new core.NavMeshQuery(navMesh, { maxNodes: Math.min(MAX_NODES, Math.max(2048, this.polyCount)) });
		this.bytes = bytes;
		this.params = normalizeBakeParams(params);
		this.stats = stats;
		this._debug = debug;
		this._debugGeometry = null;
		this.disposed = false;
	}

	/** Triangles of the walkable surface, for an overlay or three-pathfinding. */
	get debugGeometry() {
		if (!this._debugGeometry) {
			if (this.disposed) throw new NavmeshBakeError('disposed', 'This navmesh was disposed.');
			let { positions, indices } = this._debug || {};
			if (!positions) {
				const [p, i] = this.core.getNavMeshPositionsAndIndices(this.navMesh);
				positions = Float32Array.from(p);
				indices = Uint32Array.from(i);
			}
			const g = new BufferGeometry();
			g.setAttribute('position', new BufferAttribute(positions, 3));
			g.setIndex(new BufferAttribute(indices, 1));
			g.computeVertexNormals();
			g.computeBoundingBox();
			this._debugGeometry = g;
		}
		return this._debugGeometry;
	}

	/** What a scene stores: { v, bytes (base64), params, stats }. */
	toJSON() {
		return { v: 1, bytes: bytesToBase64(this.bytes), params: { ...this.params }, stats: { ...this.stats } };
	}

	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.query.destroy();
		this.navMesh.destroy();
		this._debugGeometry?.dispose();
	}
}

/**
 * Rebuild a navmesh from the bytes a bake produced. Damaged bytes, or bytes
 * from anywhere else, are refused with 'bad_navmesh'.
 */
export async function loadNavmesh(bytes, { params = {}, stats = {} } = {}) {
	if (!(bytes instanceof Uint8Array) || !isValidNavmesh(bytes)) {
		throw new NavmeshBakeError('bad_navmesh', 'The saved navmesh is missing or damaged. Bake it again.');
	}
	const { core } = await loadRecast();
	let navMesh;
	try {
		({ navMesh } = core.importNavMesh(bytes));
	} catch (err) {
		throw new NavmeshBakeError('bad_navmesh', `The saved navmesh could not be read: ${err?.message || err}`);
	}
	if (!navMesh || navMesh.getMaxTiles() < 1) {
		throw new NavmeshBakeError('bad_navmesh', 'The saved navmesh could not be read. Bake it again.');
	}
	return new Navmesh({ core, navMesh, bytes, params, stats });
}

/** Load the { v, bytes, params, stats } object Navmesh#toJSON() wrote. */
export async function loadNavmeshJSON(json) {
	if (!json || json.v !== 1 || typeof json.bytes !== 'string') {
		throw new NavmeshBakeError('bad_navmesh', 'The saved navmesh is missing or damaged. Bake it again.');
	}
	let bytes;
	try {
		bytes = base64ToBytes(json.bytes);
	} catch {
		throw new NavmeshBakeError('bad_navmesh', 'The saved navmesh is not valid base64. Bake it again.');
	}
	return loadNavmesh(bytes, { params: json.params, stats: json.stats });
}

export function bytesToBase64(bytes) {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin);
}

export function base64ToBytes(b64) {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

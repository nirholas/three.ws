// Load an IFC file with web-ifc (unmodified, MPL-2.0) into three.js meshes so it
// can sit beside a scan, and write it back out with web-ifc's own serializer.
//
// IFC is Z-up in metres, the same frame the point cloud viewer uses, so the
// overlay group only needs the scan's origin subtracted and, for an IFC authored
// in another coordinate system, an alignment offset and rotation.

import { IfcAPI } from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { BufferGeometry, BufferAttribute, Mesh, MeshStandardMaterial, Group, Matrix4, Box3, Vector3, DoubleSide, Color } from 'three';

let api = null;
async function ifcApi() {
	if (api) return api;
	const a = new IfcAPI();
	await a.Init((path) => (path.endsWith('.wasm') ? wasmUrl : path));
	api = a;
	return a;
}

export class IfcOverlay {
	constructor(api, modelId, group, bytesLength) {
		this.api = api;
		this.modelId = modelId;
		this.group = group;
		this.size = bytesLength;
		this.align = { dx: 0, dy: 0, dz: 0, rotDeg: 0 };
		this.base = new Vector3(); // scan origin subtracted so positions match the viewer
		this.pivot = new Vector3();
	}

	/** @param {Uint8Array} bytes */
	static async load(bytes) {
		const a = await ifcApi();
		const modelId = a.OpenModel(bytes);
		const group = new Group();
		group.name = 'IFC';
		const mats = new Map();
		let meshes = 0;
		a.StreamAllMeshes(modelId, (mesh) => {
			const placed = mesh.geometries;
			for (let i = 0; i < placed.size(); i++) {
				const pg = placed.get(i);
				const g = a.GetGeometry(modelId, pg.geometryExpressID);
				const verts = a.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
				const idx = a.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
				const geo = new BufferGeometry();
				const pos = new Float32Array((verts.length / 6) * 3);
				const nor = new Float32Array(pos.length);
				for (let v = 0, p = 0; v < verts.length; v += 6, p += 3) {
					pos[p] = verts[v];
					pos[p + 1] = verts[v + 1];
					pos[p + 2] = verts[v + 2];
					nor[p] = verts[v + 3];
					nor[p + 1] = verts[v + 4];
					nor[p + 2] = verts[v + 5];
				}
				geo.setAttribute('position', new BufferAttribute(pos, 3));
				geo.setAttribute('normal', new BufferAttribute(nor, 3));
				geo.setIndex(new BufferAttribute(new Uint32Array(idx), 1));
				const c = pg.color;
				const key = `${c.x.toFixed(2)}|${c.y.toFixed(2)}|${c.z.toFixed(2)}|${c.w.toFixed(2)}`;
				let mat = mats.get(key);
				if (!mat) {
					mat = new MeshStandardMaterial({ color: new Color(c.x, c.y, c.z), transparent: c.w < 1, opacity: Math.min(c.w, 0.55), side: DoubleSide, roughness: 0.8, metalness: 0, depthWrite: c.w >= 1 });
					mats.set(key, mat);
				}
				const m = new Mesh(geo, mat);
				m.matrixAutoUpdate = false;
				m.matrix.fromArray(pg.flatTransformation);
				m.userData.expressId = mesh.expressID;
				group.add(m);
				meshes++;
				g.delete();
			}
		});
		if (!meshes) {
			a.CloseModel(modelId);
			throw new Error('This IFC file has no geometry to show.');
		}
		return new IfcOverlay(a, modelId, group, bytes.length);
	}

	bounds() {
		this.group.updateMatrixWorld(true);
		return new Box3().setFromObject(this.group);
	}

	/** Place relative to the viewer's local frame (scan origin subtracted). */
	place({ origin, dx = this.align.dx, dy = this.align.dy, dz = this.align.dz, rotDeg = this.align.rotDeg, pivot }) {
		this.align = { dx, dy, dz, rotDeg };
		if (pivot) this.pivot.copy(pivot);
		const m = new Matrix4()
			.makeTranslation(dx - origin[0], dy - origin[1], dz - origin[2])
			.multiply(new Matrix4().makeTranslation(this.pivot.x, this.pivot.y, 0))
			.multiply(new Matrix4().makeRotationZ((rotDeg * Math.PI) / 180))
			.multiply(new Matrix4().makeTranslation(-this.pivot.x, -this.pivot.y, 0));
		this.group.matrixAutoUpdate = false;
		this.group.matrix.copy(m);
		this.group.matrixWorldNeedsUpdate = true;
	}

	setOpacity(v) {
		for (const m of new Set(this.group.children.map((c) => c.material))) {
			m.transparent = v < 1 || m.userData.glass;
			m.opacity = v;
			m.depthWrite = v >= 1;
			m.needsUpdate = true;
		}
	}

	/** Write the model back through web-ifc's own serializer, as bytes. */
	save() {
		return this.api.SaveModel(this.modelId);
	}

	dispose() {
		for (const c of this.group.children) c.geometry.dispose();
		for (const m of new Set(this.group.children.map((c) => c.material))) m.dispose();
		try {
			this.api.CloseModel(this.modelId);
		} catch {
			/* already closed */
		}
	}
}

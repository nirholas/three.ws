// POST /api/print/prepare: repair a model and write the files a printer takes.
//
// This is the step between "we measured your mesh" and "a machine can run it".
// It welds and re-winds the surface, fills the holes the generator left, closes
// it into a real solid, scales it to the ordered height, optionally hollows it
// for resin economy, and writes three artifacts to object storage:
//
//   .stl   binary, millimetres, what every slicer on earth reads
//   .3mf   the modern package, carrying per-vertex colour when the source had a
//          texture, which is what makes a full-colour sandstone print possible
//   .glb   the repaired model itself, so the buyer can see exactly what will be
//          printed rather than the mesh they uploaded
//
// It returns the before and after reports side by side. A repair the buyer
// cannot inspect is a repair the buyer cannot trust, and /materialize renders
// this response as the "what changed" list next to the model.
//
// Free, but it needs an account (anonymous callers get 401 sign_in_required):
// it writes three new files to our storage from any caller's model, so each
// prepared set traces back to a person. Preparing a file costs CPU, not
// fulfillment, and a buyer who can see the repaired result is a buyer who orders.

import { createHash } from 'node:crypto';

import { Document, NodeIO } from '@gltf-transform/core';

import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { requireCreator } from '../_lib/creator-account.js';
import { loadMeshFromUrl, MeshIoError, boundsOf } from '../_lib/print/mesh-io.js';
import { analyzeMesh } from '../_lib/print/analyze.js';
import { repairMesh, hollowSolid, scaleMesh, solidToArrays } from '../_lib/print/repair.js';
import { exportStl } from '../_lib/print/export-stl.js';
import { export3mf } from '../_lib/print/export-3mf.js';
import { transferColors } from '../_lib/print/color-transfer.js';
import { findMaterial, loadCatalog } from '../_lib/print/quote.js';
import { getPublicCreation } from '../_lib/forge-store.js';
import { objectStorageConfigured, publicUrl, putObject } from '../_lib/r2.js';

const MESH_ERROR_STATUS = {
	invalid_model: 422,
	no_geometry: 422,
	too_large: 413,
	too_complex: 413,
	invalid_url: 400,
	fetch_failed: 502,
};

const MM_PER_METER = 1000;

function srgbToLinear(byte) {
	const s = byte / 255;
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * A minimal GLB carrying exactly the repaired geometry and, when the source had
 * color, the same per-vertex color the 3MF carries. Deliberately plain: no
 * textures, no node hierarchy, because its only job is to let the viewer show
 * the solid that will actually be printed, in the colors it will be printed in.
 */
async function writeGlb({ positions, indices, colors }) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const vertices = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 1) vertices[i] = positions[i];

	const position = doc.createAccessor().setType('VEC3').setArray(vertices).setBuffer(buffer);
	const index = doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(indices)).setBuffer(buffer);
	const primitive = doc.createPrimitive().setAttribute('POSITION', position).setIndices(index);
	if (colors && colors.length === positions.length) {
		// glTF vertex colors are linear; the print pipeline carries sRGB bytes.
		const linear = new Float32Array(colors.length);
		for (let i = 0; i < colors.length; i += 1) linear[i] = srgbToLinear(colors[i]);
		primitive.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(linear).setBuffer(buffer));
	}
	const mesh = doc.createMesh('prepared').addPrimitive(primitive);
	const node = doc.createNode('prepared').setMesh(mesh);
	doc.createScene('prepared').addChild(node);

	return Buffer.from(await new NodeIO().writeBinary(doc));
}

/**
 * A 422 that names the measured defect in the analyzer's own words, carries the
 * report so the page can show the numbers, and writes no files.
 */
function refuse(res, reason, report) {
	const deduction = report.deductions?.find((d) => d.id === reason);
	return error(
		res,
		422,
		'not_printable',
		deduction?.detail || 'This model cannot be printed as it is.',
		{ reason, report },
	);
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	const who = await requireCreator(req, res, { action: 'prepare a model for printing' });
	if (!who) return;
	const rate = await limits.printQuoteIp(who.user ? `user:${who.user.id}` : clientIp(req));
	if (!rate.success) return rateLimited(res, rate, 'too many prepare requests');

	const body = await readJson(req, 8_000).catch(() => null);
	if (!body || typeof body !== 'object') {
		return error(res, 400, 'validation_error', 'a JSON body is required');
	}

	let sourceUrl = typeof body.glbUrl === 'string' ? body.glbUrl.trim() : '';
	let creationId = null;
	if (typeof body.creationId === 'string' && body.creationId.trim()) {
		const creation = await getPublicCreation({ id: body.creationId.trim() });
		if (!creation?.glb_url) {
			return error(res, 404, 'creation_not_found', 'No finished public creation with that id.');
		}
		sourceUrl = creation.glb_url;
		creationId = creation.id;
	}
	if (!sourceUrl) {
		return error(res, 400, 'validation_error', 'Pass a creationId or a glbUrl to prepare.');
	}

	if (!objectStorageConfigured()) {
		return error(
			res,
			503,
			'storage_unavailable',
			'Object storage is not configured on this deployment, so prepared files cannot be written.',
		);
	}

	const material = body.materialId ? findMaterial(String(body.materialId)) : null;
	if (body.materialId && !material) {
		return error(res, 422, 'unknown_material', `No material with id "${body.materialId}".`);
	}

	let mesh;
	let before;
	try {
		// surface: the base-color texture and UVs, so the color carried onto the
		// repaired vertices is read from the texture rather than only its vertices.
		mesh = await loadMeshFromUrl(sourceUrl, { surface: true });
		before = await analyzeMesh(mesh, { sourceUrl });
	} catch (err) {
		if (err instanceof MeshIoError) {
			return error(res, MESH_ERROR_STATUS[err.code] ?? 422, err.code, err.message, err.extra || {});
		}
		throw err;
	}

	// Repair closes holes, re-winds faces and rebuilds what it cannot weld, but
	// it cannot invent thickness the design never had: a flat sheet comes back
	// as a closed "solid" enclosing nothing, or as a slab one voxel thick whose
	// thickness is the grid's, not the model's. Refusing here, with the reason
	// the analyzer measured, is the honest answer; files for it would be files
	// no printer can fill.
	if (before.zero_thickness) {
		return refuse(res, 'zero_thickness', before);
	}

	let repaired;
	try {
		repaired = await repairMesh(mesh);
	} catch (err) {
		// The voxel pass throws when the rebuilt surface is empty. That is a
		// property of this model, not an outage, so it is the buyer's 422 with
		// what to do about it rather than a 500 they cannot act on.
		console.warn('[print/prepare] repair produced no solid', { sourceUrl, message: err?.message });
		return error(
			res,
			422,
			'repair_failed',
			'This model could not be turned into a closed solid automatically, so no print files were made. Close its holes and remove stray faces in a 3D editor (Blender: Mesh > Clean Up, then 3D Print Toolbox > Make Manifold), or generate it again as one solid object.',
			{ report: before },
		);
	}

	// Scale to the ordered height before hollowing: the wall thickness a material
	// asks for is a real millimetre measurement, so the erosion has to happen on
	// the mesh at the size it will be printed, not on the source mesh.
	const targetHeightMm = Number(body.targetHeightMm);
	const nativeHeightMm = (boundsOf(repaired.positions)?.size?.[1] ?? 0) * MM_PER_METER;
	const scale = targetHeightMm > 0 && nativeHeightMm > 0 ? targetHeightMm / nativeHeightMm : 1;

	let positions = scale === 1 ? repaired.positions : scaleMesh(repaired.positions, scale);
	let indices = repaired.indices;
	let hollow = { hollowed: false, reason: 'not-requested' };

	if (body.hollow && material?.hollow?.supported) {
		const scaledSolid = scale === 1 ? repaired.solid : repaired.solid.scale([scale, scale, scale]);
		hollow = hollowSolid(repaired.wasm, scaledSolid, {
			// The catalog's wall is in millimetres; the mesh is in metres.
			wallThickness: material.hollow.wallMm / MM_PER_METER,
		});
		if (hollow.hollowed) {
			const arrays = solidToArrays(hollow.solid);
			positions = arrays.positions;
			indices = arrays.indices;
		}
	} else if (body.hollow) {
		hollow = { hollowed: false, reason: material ? 'material-does-not-hollow' : 'no-material-chosen' };
	}

	// Repair re-emits every vertex, so the source color is carried across by
	// geometry rather than by index (api/_lib/print/color-transfer.js).
	const prepared = { positions, indices, colors: transferColors(mesh, positions, { scale }) };
	const after = await analyzeMesh(prepared, { sourceUrl });
	if (after.zero_thickness) {
		return refuse(res, 'zero_thickness', after);
	}

	const stl = exportStl(prepared, { requireWatertight: true, openEdges: after.open_edges });
	const threeMf = export3mf(prepared, {
		title: creationId ? `three.ws creation ${creationId}` : 'three.ws Materialize print',
		description: `Prepared ${new Date().toISOString().slice(0, 10)} from ${sourceUrl}`,
	});
	const glb = await writeGlb(prepared);

	// One folder per (source, size, hollow) so a re-prepare of the same order
	// overwrites rather than accumulating, and two different sizes never collide.
	const digest = createHash('sha256')
		.update(`${sourceUrl}|${Math.round(targetHeightMm || 0)}|${hollow.hollowed ? 1 : 0}|${material?.id || ''}`)
		.digest('hex')
		.slice(0, 20);
	const prefix = `print/prepared/${digest}`;

	const [stlKey, mfKey, glbKey] = [`${prefix}/model.stl`, `${prefix}/model.3mf`, `${prefix}/model.glb`];
	await Promise.all([
		putObject({ key: stlKey, body: stl, contentType: 'model/stl', metadata: { source: 'materialize' } }),
		putObject({ key: mfKey, body: threeMf, contentType: 'model/3mf', metadata: { source: 'materialize' } }),
		putObject({ key: glbKey, body: glb, contentType: 'model/gltf-binary', metadata: { source: 'materialize' } }),
	]);

	return json(
		res,
		200,
		{
			sourceUrl,
			creationId,
			assets: {
				stl: publicUrl(stlKey),
				threemf: publicUrl(mfKey),
				glb: publicUrl(glbKey),
				bytes: { stl: stl.length, threemf: threeMf.length, glb: glb.length },
			},
			before,
			after,
			// Exactly what changed, in the buyer's terms. Every number here was
			// measured, not asserted.
			repair: {
				strategy: repaired.strategy,
				holesFilled: repaired.metrics.holesFilled,
				patchTriangles: repaired.metrics.patchTriangles,
				mergedVertices: repaired.metrics.mergedVertices,
				degenerateRemoved: repaired.metrics.degenerateRemoved,
				duplicateRemoved: repaired.metrics.duplicateRemoved,
				trianglesFlipped: repaired.metrics.trianglesFlipped,
				trianglesBefore: repaired.metrics.trianglesBefore,
				trianglesAfter: repaired.metrics.trianglesAfter,
				shells: repaired.metrics.shells,
				elapsedMs: repaired.metrics.elapsedMs,
			},
			hollow: {
				applied: hollow.hollowed,
				reason: hollow.reason,
				wallMm: hollow.hollowed ? material.hollow.wallMm : null,
				drainHoles: hollow.metrics?.drainHoles ?? 0,
			},
			targetHeightMm: targetHeightMm > 0 ? Math.round(targetHeightMm * 10) / 10 : null,
			catalogVersion: loadCatalog().version,
		},
		{ 'cache-control': 'no-store' },
	);
});

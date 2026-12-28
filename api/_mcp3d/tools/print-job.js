// prepare_print_job: from a model to files that go straight onto the bed.
//
// One call runs the steps a person otherwise does by hand in three programs:
// repair, size, pick the side to print on, flatten the foot, cut to fit the
// printer with dowel holes across the joints, and arrange the parts on plates.
// The geometry lives in api/_lib/print/build-steps.js; this file reads the
// request, runs the steps in order, stores an STL and a 3MF per plate and
// reports what was done. The parts are single-colour: prepare_color_print is the colour lane.

import { createHash } from 'node:crypto';
import { env } from '../../_lib/env.js';
import { limits } from '../../_lib/rate-limit.js';
import { getPublicCreation } from '../../_lib/forge-store.js';
import { getCatalogItem } from '../../_lib/asset-catalog.js';
import { loadMesh, loadMeshFromUrl, MeshIoError } from '../../_lib/print/mesh-io.js';
import { placeOnBed, resolvePrintSize } from '../../_lib/print/slicer.js';
import { repairMesh, solidToArrays, toSolid } from '../../_lib/print/repair.js';
import { exportStl } from '../../_lib/print/export-stl.js';
import { export3mf } from '../../_lib/print/export-3mf.js';
import { gateSubject, screenDeterministic } from '../../_lib/print/gate.js';
import {
	BuildStepError,
	cutToFit,
	dowelSolid,
	flattenBase,
	layoutPlates,
	orientForPrint,
} from '../../_lib/print/build-steps.js';
import {
	addLoop,
	addMagnetHole,
	addStand,
	hollowOut,
	MAGNET_DEPTH_MM,
	MAGNET_DIAMETER_MM,
	missingLetters,
	mirrorSolid,
	STAND_TEXT_MAX,
	STANDS,
	turnSolid,
	WALL_MM,
} from '../../_lib/print/design-steps.js';
import { previewUrl } from '../../_lib/print/plates.js';
import { DEFAULT_PRINTER, PRINTERS } from '../../_lib/print/printers.js';
import { objectStorageConfigured, publicUrl, putObject } from '../../_lib/r2.js';
import { getListing, mayDownload, plateUrl } from '../../_lib/model-listings.js';
import { getPrivate, putPrivate } from '../../_lib/private-store.js';
import { buildSlicerLink, creationIdFromGlbUrl } from '../../../src/slicer-handoff.js';

const MAX_TRIANGLES = 500_000;
/** Longest side, mm. Past the single-piece limit because oversized models are cut. */
export const JOB_SIZE_MM = Object.freeze([5, 1500]);
const BED_MM = Object.freeze([50, 1000]);
const MAX_BASE_MM = 10;
/** Kept clear at the plate edge for a brim and the printer's own purge line. */
const BED_MARGIN_MM = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PrintJobError extends Error {
	constructor(code, message, extra = {}) {
		super(message);
		this.code = code;
		this.extra = extra;
	}
}

const round = (n, places = 1) => Number(n.toFixed(places));

function numberIn(value, [lo, hi], name) {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'number' || !(value >= lo && value <= hi)) {
		throw new PrintJobError('validation_error', `${name} must be a number from ${lo} to ${hi}.`);
	}
	return value;
}

function readFlag(value, name, fallback = true) {
	if (value === undefined || value === null) return fallback;
	if (typeof value !== 'boolean') throw new PrintJobError('validation_error', `${name} must be true or false.`);
	return value;
}

function readBed(args) {
	if (args.bed_mm !== undefined) {
		if (args.printer !== undefined) {
			throw new PrintJobError('validation_error', 'Pass printer or bed_mm, not both.');
		}
		if (!Array.isArray(args.bed_mm) || args.bed_mm.length !== 3) {
			throw new PrintJobError('validation_error', 'bed_mm must be [width, depth, height] in millimetres.');
		}
		return { name: 'Custom printer', bed: args.bed_mm.map((n) => numberIn(n ?? NaN, BED_MM, 'Each bed_mm value')) };
	}
	const id = args.printer ?? DEFAULT_PRINTER;
	if (!Object.hasOwn(PRINTERS, id)) {
		throw new PrintJobError('validation_error', `Unknown printer. Use one of ${Object.keys(PRINTERS).join(', ')}, or pass bed_mm.`);
	}
	return PRINTERS[id];
}

/** The changes asked for, or null when there are none. */
function readDesign(args) {
	const text = typeof args.stand_text === 'string' ? args.stand_text.trim().replace(/\s+/g, ' ') : args.stand_text;
	if (text !== undefined && text !== null && (typeof text !== 'string' || text.length > STAND_TEXT_MAX)) {
		throw new PrintJobError('validation_error', `Stand text can be up to ${STAND_TEXT_MAX} letters.`);
	}
	const missing = text ? missingLetters(text) : [];
	if (missing.length) throw new PrintJobError('validation_error', `Stand text can use Latin, Greek and Cyrillic letters, not ${missing.join(' ')}.`);
	const stand = args.stand ?? (text ? 'square' : null);
	if (stand !== null && !STANDS.includes(stand)) throw new PrintJobError('validation_error', `stand must be ${STANDS.join(' or ')}.`);
	if (text && stand !== 'square') throw new PrintJobError('validation_error', 'Text needs a square stand.');
	let magnet = null;
	if (args.magnet_mm !== undefined && args.magnet_mm !== null) {
		if (!Array.isArray(args.magnet_mm) || args.magnet_mm.length !== 2) {
			throw new PrintJobError('validation_error', 'magnet_mm must be [diameter, depth] in millimetres.');
		}
		magnet = {
			diameter: numberIn(args.magnet_mm[0] ?? NaN, MAGNET_DIAMETER_MM, 'The magnet diameter'),
			depth: numberIn(args.magnet_mm[1] ?? NaN, MAGNET_DEPTH_MM, 'The magnet depth'),
		};
	}
	let turn = null;
	if (args.turn_deg !== undefined && args.turn_deg !== null) {
		if (!Array.isArray(args.turn_deg) || args.turn_deg.length !== 3) {
			throw new PrintJobError('validation_error', 'turn_deg must be [x, y, z] in degrees.');
		}
		turn = args.turn_deg.map((n) => numberIn(n ?? NaN, [-360, 360], 'Each turn_deg value'));
	}
	const design = {
		turn,
		mirror: readFlag(args.mirror, 'mirror', false),
		loop: readFlag(args.loop, 'loop', false),
		stand,
		standText: text || null,
		wallMm: numberIn(args.hollow_wall_mm, WALL_MM, 'hollow_wall_mm'),
		magnet,
	};
	return Object.values(design).some(Boolean) ? design : null;
}

/** Turn, mirror, hollow, then add the loop and the stand. The model is upright here. */
function applyDesign(wasm, solid, design, { hold, warnings }) {
	const done = { turned_deg: design.turn, mirrored: design.mirror, hollow: null, loop: null, stand: null };
	const take = (made, name) => {
		if (!made.solid) return warnings.push(made.reason);
		solid = hold(made.solid);
		done[name] = made.report;
	};
	if (design.turn) solid = hold(turnSolid(solid, design.turn));
	if (design.mirror) solid = hold(mirrorSolid(solid));
	if (design.wallMm) take(hollowOut(wasm, solid, design.wallMm), 'hollow');
	if (design.loop) take(addLoop(wasm, solid), 'loop');
	if (design.stand) {
		take(addStand(wasm, solid, { shape: design.stand, text: design.standText }), 'stand');
		if (done.hollow) warnings.push('The stand closes the drain holes. For resin, leave the stand off or print it apart.');
	}
	return { solid, done };
}

/**
 * Run every step on a loaded mesh. Pure apart from the geometry kernel: no
 * network, no storage, so the tests and any other surface can call it directly.
 */
export async function buildPrintJob(mesh, { sizeMm = null, bed, orient = null, flatBaseMm = 0, dowels = true, design = null }) {
	// A stand, a loop or a turn the caller chose already says which way is up.
	orient ??= !(design?.stand || design?.loop || design?.turn);
	const warnings = [];
	const held = new Set();
	const hold = (solid) => (held.add(solid), solid);
	try {
		// placeOnBed keeps single-piece limits, so a larger size is a plain scale.
		const placed = placeOnBed(mesh.positions);
		const targetMm = sizeMm ?? placed.longestMm;
		const k = targetMm / placed.longestMm;
		const scaled = k === 1 ? placed.positions : placed.positions.map((n) => n * k);

		let repaired;
		try {
			repaired = await repairMesh({ positions: scaled, indices: mesh.indices });
		} catch {
			throw new PrintJobError('not_printable', 'This model could not be turned into a closed solid, so it cannot be printed.');
		}
		hold(repaired.solid);
		const { wasm } = repaired;
		if (repaired.strategy === 'reconstructed') {
			warnings.push('The surface had to be rebuilt to close it, so very fine detail is softer than in the original.');
		}
		if (repaired.metrics.shells > 1) {
			warnings.push(`The model has ${repaired.metrics.shells} bodies. Any that do not touch each other print as loose pieces.`);
		}

		let { positions, indices } = repaired;
		let base = null;
		let designed = null;
		if (design) {
			let solid = repaired.solid;
			// Flat first: a stand or a drain goes under the foot that is left.
			if (flatBaseMm > 0 && !design.turn) {
				const flat = flattenBase(solid, flatBaseMm);
				solid = hold(flat.solid);
				base = { cut_mm: flat.depthMm, contact_mm2: flat.contactMm2 };
			}
			const made = applyDesign(wasm, solid, design, { hold, warnings });
			designed = made.done;
			({ positions, indices } = solidToArrays(made.solid));
		}
		let orientation = null;
		if (orient) {
			const turned = orientForPrint(positions, indices);
			positions = turned.positions;
			orientation = { turned: turned.turned, before: turned.before, after: turned.after };
		}
		let solid = toSolid(wasm, positions, indices);
		if (!solid) throw new PrintJobError('not_printable', 'This model did not stay a closed solid after it was turned.');
		hold(solid);

		if (flatBaseMm > 0 && !base) {
			const flat = flattenBase(solid, flatBaseMm);
			solid = hold(flat.solid);
			base = { cut_mm: flat.depthMm, contact_mm2: flat.contactMm2 };
		}

		if (design?.magnet) {
			const made = addMagnetHole(wasm, solid, design.magnet);
			if (made.solid) solid = hold(made.solid);
			else warnings.push(made.reason);
			designed.magnet = made.report;
		}
		const whole = solid.boundingBox();

		const area = { x: bed[0] - 2 * BED_MARGIN_MM, y: bed[1] - 2 * BED_MARGIN_MM };
		// A model that only fits the plate sideways is laid sideways, not cut.
		const box = solid.boundingBox();
		const [w, d] = [box.max[0] - box.min[0], box.max[1] - box.min[1]];
		const sideways = (w > area.x || d > area.y) && w <= area.y && d <= area.x;
		const partMm = sideways ? [area.y, area.x, bed[2]] : [area.x, area.y, bed[2]];
		const cut = cutToFit(wasm, solid, { partMm, dowels });
		cut.parts.forEach(hold);
		if (cut.plainJoints) {
			warnings.push(
				`${cut.plainJoints} joint${cut.plainJoints === 1 ? ' is' : 's are'} ${dowels ? 'too thin for a dowel' : 'without dowels'}: glue ${cut.plainJoints === 1 ? 'it' : 'them'} flat.`,
			);
		}
		if (cut.specks) warnings.push(`${cut.specks} specks too small to print were left out.`);

		// Each cut part has its own best side, usually the flat joint face.
		const pieces = cut.parts.map((part, i) => {
			const own = solidToArrays(part);
			const volumeCm3 = part.volume() / 1000;
			let soup = own.positions;
			if (cut.parts.length > 1 && orient) {
				const turned = orientForPrint(own.positions, own.indices);
				const s = extent(turned.positions);
				if (s.z <= bed[2] && ((s.x <= area.x && s.y <= area.y) || (s.x <= area.y && s.y <= area.x))) soup = turned.positions;
			}
			return { label: `part-${i + 1}`, positions: seat(soup), indices: own.indices, volumeCm3 };
		});
		cut.pins.forEach((pin, i) => {
			const rod = hold(dowelSolid(wasm, pin));
			const own = solidToArrays(rod);
			pieces.push({ label: `dowel-${i + 1}`, positions: seat(own.positions), indices: own.indices, volumeCm3: rod.volume() / 1000 });
		});

		const sizes = pieces.map((p) => extent(p.positions));
		const layout = layoutPlates(sizes, area);
		const plates = Array.from({ length: layout.plates }, () => ({ positions: [], indices: [], parts: [] }));
		const parts = pieces.map((piece, i) => {
			const spot = layout.spots[i];
			const plate = plates[spot.plate];
			appendPart(plate, piece, spot);
			plate.parts.push(piece.label);
			return {
				name: piece.label,
				plate: spot.plate + 1,
				size_mm: [sizes[i].x, sizes[i].y, sizes[i].z].map((n) => round(n)),
				volume_cm3: round(piece.volumeCm3, 2),
			};
		});
		return {
			plates: plates.map((p) => ({
				stl: exportStl({ positions: p.positions, indices: p.indices }, { scale: 1, header: 'three.ws print plate, millimeters' }),
				threeMf: export3mf({ positions: p.positions, indices: p.indices }, { scale: 1, color: false, title: 'three.ws print plate' }),
				parts: p.parts,
				triangles: p.indices.length / 3,
			})),
			parts,
			report: {
				longest_mm: round(targetMm),
				finished_mm: [0, 1, 2].map((a) => round(whole.max[a] - whole.min[a])),
				repair: repaired.strategy,
				design: designed,
				orientation,
				flat_base: base,
				cuts: cut.cuts,
				dowels: cut.pins,
				volume_cm3: round(pieces.reduce((v, p) => v + p.volumeCm3, 0), 2),
				warnings,
			},
		};
	} finally {
		for (const solid of held) solid.delete();
	}
}

function bounds(positions) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i += 1) {
		const a = i % 3;
		if (positions[i] < min[a]) min[a] = positions[i];
		if (positions[i] > max[a]) max[a] = positions[i];
	}
	return { min, max };
}

function extent(positions) {
	const { min, max } = bounds(positions);
	return { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] };
}

/** Centre in XY and rest on the bed. */
function seat(positions) {
	const { min, max } = bounds(positions);
	const shift = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
	return positions.map((n, i) => n - shift[i % 3]);
}

function appendPart(plate, piece, { x, y, turned }) {
	const first = plate.positions.length / 3;
	const p = piece.positions;
	for (let i = 0; i < p.length; i += 3) {
		plate.positions.push(x + (turned ? -p[i + 1] : p[i]), y + (turned ? p[i] : p[i + 1]), p[i + 2]);
	}
	for (const index of piece.indices) plate.indices.push(first + index);
}

async function loadPublicCreation(id) {
	const creation = await getPublicCreation({ id });
	if (!creation?.glb_url) return null;
	return { mesh: await loadMeshFromUrl(creation.glb_url, { maxTriangles: MAX_TRIANGLES }), title: creation.prompt || '' };
}

async function loadGlbUrl(url) {
	return { mesh: await loadMeshFromUrl(url, { maxTriangles: MAX_TRIANGLES }), title: '' };
}

async function loadLibraryObject(id) {
	const item = await getCatalogItem(id);
	if (item?.kind !== 'object' || !item.url) return null;
	return { mesh: await loadMeshFromUrl(item.url, { maxTriangles: MAX_TRIANGLES }), title: item.title };
}

/** A /models listing, for someone allowed its file. Plates of a paid one stay private. */
async function loadModelListing(id, userId) {
	const row = await getListing(id);
	if (!(await mayDownload(row, userId))) return null;
	const mesh = await loadMesh(await getPrivate(row.original_key), { maxTriangles: MAX_TRIANGLES });
	return { mesh, title: `${row.title}\n${row.description}`, isPrivate: row.access !== 'free' || row.status !== 'live' };
}

const contentTypeOf = (key) => (key.endsWith('.stl') ? 'model/stl' : 'model/3mf');

async function storePrivately(key, body) {
	await putPrivate(key, body, contentTypeOf(key));
	return plateUrl(key);
}

async function storeObject(key, body) {
	if (!objectStorageConfigured()) {
		throw new PrintJobError('storage_unavailable', 'File storage is not configured on this server, so the plates cannot be saved.');
	}
	await putObject({ key, body, contentType: contentTypeOf(key) });
	return publicUrl(key);
}

function describe(name, { parts, plates, report, preview }) {
	const o = report.orientation;
	const cutParts = parts.filter((p) => p.name.startsWith('part-')).length;
	return [
		`Ready for ${name}: ${cutParts} part${cutParts === 1 ? '' : 's'} on ${plates.length} plate${plates.length === 1 ? '' : 's'}, longest side ${report.longest_mm} mm.`,
		o?.turned
			? `Turned to print with less support: at most ${o.after.support_cm3_max} cm3 of it, down from ${o.before.support_cm3_max} cm3.`
			: null,
		report.dowels.length ? `${report.dowels.length} dowels are included. Push them into the matching holes with glue.` : null,
		...report.warnings,
		...plates.map((p) => `Plate ${p.plate} (${p.parts.join(', ')}): ${p.stl_url}`),
		preview ? `See it on the printer bed first: ${preview}` : null,
	]
		.filter(Boolean)
		.join('\n');
}

function failure(err) {
	const known = err instanceof PrintJobError || err instanceof MeshIoError || err instanceof BuildStepError;
	const code = known ? err.code : 'internal_error';
	const message = code === 'fetch_failed' ? 'The model file could not be downloaded. Try again in a minute.' : known ? err.message : 'The print job could not be prepared for this model. Try again.';
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { error: true, code, message, ...(known && err.extra ? err.extra : {}) },
		isError: true,
	};
}

/** Build the tool; the seams are the same ones createColorPrintTool has. */
export function createPrintJobTool({
	loadCreation = loadPublicCreation,
	loadUrl = loadGlbUrl,
	loadLibrary = loadLibraryObject,
	loadListing = loadModelListing,
	store = storeObject,
	storePrivate = storePrivately,
	limiter = limits.slicerFileIp,
	origin = () => env.APP_ORIGIN,
} = {}) {
	return {
		name: 'prepare_print_job',
		title: 'Prepare a model for a 3D printer',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
		description:
			'Use this when someone wants to print a model on their own 3D printer, or wants it larger than the printer can make in one piece. ' +
			'It repairs the model, turns it onto the side that needs the least support, cuts it into parts that fit the build volume when it is too big ' +
			'(with dowel holes across the joints and the dowels included), and arranges everything on plates. ' +
			'It can also change the model first: put it on a stand with raised text, add a loop to hang it, hollow it for resin, make a magnet hole, mirror it or turn it. ' +
			`Name a printer (default ${DEFAULT_PRINTER}) or pass bed_mm. size_mm sets the longest side, up to ${JOB_SIZE_MM[1]} mm. ` +
			'Returns one print-ready STL per plate with OrcaSlicer and Bambu Studio links, the part list, what was changed, and preview_url: a page that shows the plates on that printer, to show the person before anything is printed. ' +
			'For a file the printer takes as it is, pass a plate to slice_print_plate. ' +
			'The parts are single-colour; for a multi-filament print use prepare_color_print.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				creation_id: { type: 'string', format: 'uuid', description: 'A finished public three.ws creation.' },
				catalog_id: { type: 'string', maxLength: 200, description: 'An object id from search_catalog, such as object:brass_vase_01.' },
				listing_id: { type: 'string', format: 'uuid', description: 'A model from /models that is free, or that the caller bought or listed.' },
				glb_url: { type: 'string', format: 'uri', maxLength: 2048, description: 'A public https URL of a GLB.' },
				size_mm: {
					type: 'number',
					minimum: JOB_SIZE_MM[0],
					maximum: JOB_SIZE_MM[1],
					description: 'Longest side of the finished object in millimetres. Omit to keep true scale.',
				},
				printer: { type: 'string', enum: Object.keys(PRINTERS), description: 'The printer to fit. Pass this or bed_mm.' },
				bed_mm: {
					type: 'array',
					minItems: 3,
					maxItems: 3,
					items: { type: 'number', minimum: BED_MM[0], maximum: BED_MM[1] },
					description: 'Build volume as [width, depth, height] in millimetres, for a printer that is not listed.',
				},
				orient: { type: 'boolean', description: 'Turn the model to need less support. Default true, or false with a stand, a loop or turn_deg. False keeps it upright.' },
				turn_deg: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -360, maximum: 360 }, description: 'Turn the upright model yourself: degrees around [x, y, z], z up, y away from you. [90, 0, 0] lays it on its face.' },
				mirror: { type: 'boolean', description: 'Swap left and right (default false).' },
				stand: { type: 'string', enum: STANDS, description: 'Put the model on a 3 mm stand that prints in one piece with it.' },
				stand_text: { type: 'string', maxLength: STAND_TEXT_MAX, description: 'A name or a line in raised letters on the front of a square stand. Latin, Greek and Cyrillic.' },
				loop: { type: 'boolean', description: 'Add a ring on top, for a keychain or an ornament (default false).' },
				hollow_wall_mm: { type: 'number', minimum: WALL_MM[0], maximum: WALL_MM[1], description: 'Hollow the model, leaving walls this thick and two drain holes. For resin printers; filament printers do not need it.' },
				magnet_mm: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' }, description: 'Make a pocket in the bottom for a magnet of [diameter, depth] millimetres.' },
				flat_base_mm: {
					type: 'number',
					minimum: 0,
					maximum: MAX_BASE_MM,
					description: 'Shave this much off the bottom so a rounded model stands and sticks (default 0).',
				},
				dowels: { type: 'boolean', description: 'Add dowel holes and dowels where the model is cut (default true).' },
			},
		},
		async handler(args, auth) {
			try {
				const hasId = typeof args.creation_id === 'string' && args.creation_id !== '';
				const hasUrl = typeof args.glb_url === 'string' && args.glb_url !== '';
				const hasItem = typeof args.catalog_id === 'string' && args.catalog_id !== '';
				const hasListing = typeof args.listing_id === 'string' && args.listing_id !== '';
				if (hasId + hasUrl + hasItem + hasListing !== 1) {
					throw new PrintJobError('validation_error', 'Pass exactly one of creation_id, catalog_id, listing_id or glb_url.');
				}
				if (hasListing && !UUID_RE.test(args.listing_id)) {
					throw new PrintJobError('validation_error', 'listing_id must be a listing UUID.');
				}
				if (hasId && !UUID_RE.test(args.creation_id)) {
					throw new PrintJobError('validation_error', 'creation_id must be a creation UUID.');
				}
				const { name, bed } = readBed(args);
				const options = {
					bed,
					sizeMm: numberIn(args.size_mm, JOB_SIZE_MM, 'size_mm'),
					flatBaseMm: numberIn(args.flat_base_mm, [0, MAX_BASE_MM], 'flat_base_mm') ?? 0,
					orient: readFlag(args.orient, 'orient', null),
					dowels: readFlag(args.dowels, 'dowels'),
					design: readDesign(args),
				};

				const rl = await limiter(auth?.userId || auth?.rateKey || 'anon');
				if (!rl.success) {
					const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
					throw new PrintJobError('rate_limited', `Too many print jobs. Retry in ${retryAfter} s.`, { retry_after: retryAfter });
				}

				// A GLB on this site that names a creation is that creation, so its
				// prompt reaches the fabrication rules below.
				const sameSite = hasUrl && URL.canParse(args.glb_url) && new URL(args.glb_url).host === new URL(origin()).host;
				const id = hasId ? args.creation_id.toLowerCase() : sameSite ? creationIdFromGlbUrl(args.glb_url) : null;
				let source = id ? await loadCreation(id) : null;
				if (!source && hasId) throw new PrintJobError('creation_not_found', 'No finished public creation with that id.');
				if (hasItem) {
					source = await loadLibrary(args.catalog_id);
					if (!source) throw new PrintJobError('catalog_item_not_found', 'No object with that id in the free library.');
				}
				if (hasListing) {
					source = await loadListing(args.listing_id, auth?.userId || null);
					if (!source) throw new PrintJobError('listing_not_available', 'That model is not free to print. Buy it first, or sign in to the account that has it.');
				}
				if (!source) source = await loadUrl(args.glb_url);

				const box = bounds(source.mesh.positions);
				const longest = Math.max(...[0, 1, 2].map((a) => box.max[a] - box.min[a]));
				const longestMm = options.sizeMm ?? resolvePrintSize(longest).longestMm;
				const { decision } = screenDeterministic({
					subject: gateSubject({ modelTitle: [source.title, options.design?.standText].filter(Boolean).join('\n') }),
					analysis: { bbox_mm: { x: longestMm, y: 0, z: 0 } },
				});
				if (decision?.verdict === 'refuse') {
					throw new PrintJobError('refused', decision.message, { category: decision.category, policy_url: decision.policy_url });
				}

				const job = await buildPrintJob(source.mesh, options);
				const digest = createHash('sha256');
				job.plates.forEach((p) => digest.update(p.stl));
				const jobId = digest.digest('hex').slice(0, 32);
				const prefix = `print/job/${jobId}`;
				const save = source.isPrivate ? storePrivate : store;
				const saveAll = (ext, field) => Promise.all(job.plates.map((p, i) => save(`${prefix}/plate-${i + 1}.${ext}`, p[field])));
				const [stls, threeMfs] = await Promise.all([saveAll('stl', 'stl'), saveAll('3mf', 'threeMf')]);
				const plates = job.plates.map((p, i) => ({
					plate: i + 1,
					stl_url: stls[i],
					threemf_url: threeMfs[i],
					parts: p.parts,
					triangles: p.triangles,
					slicer_links: {
						orcaslicer: buildSlicerLink('orca', stls[i]),
						bambu_studio: buildSlicerLink('bambu', threeMfs[i]),
					},
				}));
				const preview = source.isPrivate ? null : previewUrl(origin(), { job: jobId, plates: plates.length, printer: args.bed_mm ? null : (args.printer ?? DEFAULT_PRINTER) });
				const structured = { printer: name, bed_mm: [...bed], ...(preview ? { preview_url: preview } : {}), plates, parts: job.parts, ...job.report };
				return { content: [{ type: 'text', text: describe(name, { ...job, plates, preview }) }], structuredContent: structured };
			} catch (err) {
				return failure(err);
			}
		},
	};
}

export const toolDefs = [createPrintJobTool()];

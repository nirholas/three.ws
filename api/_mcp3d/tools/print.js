// prepare_color_print: hand an agent a painted multi-filament 3MF in one call.
//
// The same split three.ws/m/<id> runs in the browser (api/_lib/print/filaments.js):
// the model's material and texture colors are clustered into 2 to 8 filaments
// (or snapped onto the caller's own spool colors), each triangle is painted
// with its slot, and the file is written as a 3MF that OrcaSlicer and Bambu
// Studio slice straight into AMS / MMU tool changes.
//
// A three.ws creation answers with its stable /api/slicer/... URL, which
// reproduces the identical split (the split is deterministic) and is what the
// slicer deep links download. Any other public GLB is converted here and the
// 3MF stored under a content-addressed key, so the same model and settings
// always land on the same URL.

import { createHash } from 'node:crypto';
import { env } from '../../_lib/env.js';
import { limits } from '../../_lib/rate-limit.js';
import { getPublicCreation } from '../../_lib/forge-store.js';
import { loadMeshFromUrl, MeshIoError } from '../../_lib/print/mesh-io.js';
import { SIZE_LIMITS_MM } from '../../_lib/print/slicer.js';
import {
	buildFilament3mf,
	FilamentSpecError,
	filamentSegment,
	MAX_FILAMENTS,
	MIN_FILAMENTS,
	parseFilamentSpec,
} from '../../_lib/print/filaments.js';
import { objectStorageConfigured, publicUrl, putObject } from '../../_lib/r2.js';
import { buildSlicerLink, creationIdFromGlbUrl, slicerModelUrl } from '../../../src/slicer-handoff.js';

// The same triangle ceiling the slicer endpoint uses: past it the split and the
// XML write would run long enough to time out an MCP call.
const MAX_PRINT_TRIANGLES = 1_500_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ColorPrintError extends Error {
	constructor(code, message, extra = {}) {
		super(message);
		this.code = code;
		this.extra = extra;
	}
}

function sameHost(url, origin) {
	try {
		return new URL(url).host === new URL(origin).host;
	} catch {
		return false;
	}
}

function rateKey(auth) {
	return auth?.userId || auth?.rateKey || 'anon';
}

function failure(err) {
	const known = err instanceof ColorPrintError || err instanceof MeshIoError || err instanceof FilamentSpecError;
	const code = known ? err.code : 'internal_error';
	const message = known ? err.message : 'The color split could not finish for this model. Try again.';
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { error: true, code, message, ...(known && err.extra ? err.extra : {}) },
		isError: true,
	};
}

function readSpec(args) {
	if (args.palette !== undefined && args.filaments !== undefined) {
		throw new ColorPrintError('validation_error', 'Pass filaments (a count) or palette (spool colors), not both.');
	}
	return parseFilamentSpec(args.palette ?? args.filaments ?? 4);
}

function readSize(value) {
	if (value === undefined || value === null) return null;
	const n = Number(value);
	if (!Number.isInteger(n) || n < SIZE_LIMITS_MM[0] || n > SIZE_LIMITS_MM[1]) {
		throw new ColorPrintError(
			'validation_error',
			`size_mm must be a whole number of millimetres from ${SIZE_LIMITS_MM[0]} to ${SIZE_LIMITS_MM[1]}.`,
		);
	}
	return n;
}

/** The production creation loader: a finished public creation's GLB, colors and surface. */
async function loadPublicCreation(id) {
	const creation = await getPublicCreation({ id });
	if (!creation?.glb_url) return null;
	const mesh = await loadMeshFromUrl(creation.glb_url, { maxTriangles: MAX_PRINT_TRIANGLES, color: true, surface: true });
	return { mesh, title: creation.prompt || '' };
}

async function loadGlbUrl(url) {
	const mesh = await loadMeshFromUrl(url, { maxTriangles: MAX_PRINT_TRIANGLES, color: true, surface: true });
	return { mesh, title: '' };
}

async function storeObject(key, body) {
	if (!objectStorageConfigured()) {
		throw new ColorPrintError(
			'storage_unavailable',
			'Object storage is not configured on this server, so a GLB URL cannot be converted. Pass the creation_id of a three.ws model instead.',
		);
	}
	await putObject({ key, body, contentType: 'model/3mf' });
	return publicUrl(key);
}

function describe({ split, requested, sizeMm, triangles, title }) {
	const lines = split.filaments.map(
		(f) => `  slot ${f.slot}: #${f.hex} (${Math.round(f.share * 100)}% of the surface)`,
	);
	const merged = split.mode === 'auto' && split.filaments.length < requested;
	return [
		`${title ? `"${title}" ` : ''}split into ${split.filaments.length} filament${split.filaments.length === 1 ? '' : 's'} (${split.mode === 'palette' ? 'snapped to your spools' : 'auto colors'}):`,
		...lines,
		merged ? 'The model has fewer distinct colors than requested, so the extra slots were not used.' : null,
		`Printed size ${sizeMm.map((n) => n.toFixed(1)).join(' x ')} mm, ${triangles.toLocaleString('en-US')} triangles.`,
	]
		.filter(Boolean)
		.join('\n');
}

/**
 * Build the tool. `loadCreation(id)` and `loadUrl(url)` resolve to
 * `{ mesh, title }` (or null for a creation that is not public); `store(key,
 * body)` saves a 3MF and resolves to its public URL. Production wires the real
 * loaders and object storage; the test suite hands in GLBs it builds itself,
 * because the production fetcher refuses loopback hosts.
 */
export function createColorPrintTool({
	loadCreation = loadPublicCreation,
	loadUrl = loadGlbUrl,
	store = storeObject,
	limiter = limits.slicerFileIp,
	origin = () => env.APP_ORIGIN,
} = {}) {
	return {
		name: 'prepare_color_print',
		title: 'Prepare a multi-color 3MF for an AMS / MMU printer',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		},
		description:
			'Use this when someone wants to 3D print a colored model on a multi-filament printer (Bambu AMS, Prusa MMU, a tool changer). ' +
			'It turns the model into a print-ready multi-filament 3MF: every triangle is painted with a filament slot, ' +
			'so OrcaSlicer and Bambu Studio slice it straight into tool changes on an AMS, MMU or tool-changer printer. ' +
			`Ask for ${MIN_FILAMENTS} to ${MAX_FILAMENTS} filaments and the model's own colors are clustered into that many, or pass ` +
			'palette with the hex colors of the spools actually loaded and every surface is snapped to the nearest one. ' +
			'size_mm sets the longest side in millimetres; omit it to keep the model at true scale when it has one. ' +
			'Pass creation_id for a three.ws model (from text_to_3d or image_to_3d), or glb_url for any public GLB. ' +
			'Returns the 3MF URL, one-click OrcaSlicer and Bambu Studio links, and the filament slots with their surface shares. ' +
			'Takes a few seconds; the model must carry color (a material color or a base-color texture).',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				creation_id: { type: 'string', format: 'uuid', description: 'A finished public three.ws creation.' },
				glb_url: { type: 'string', format: 'uri', maxLength: 2048, description: 'A public https URL of a GLB to convert.' },
				filaments: {
					type: 'integer',
					minimum: MIN_FILAMENTS,
					maximum: MAX_FILAMENTS,
					description: 'How many filaments to split into (default 4). Pass this or palette, not both.',
				},
				palette: {
					type: 'array',
					minItems: MIN_FILAMENTS,
					maxItems: MAX_FILAMENTS,
					uniqueItems: true,
					items: { type: 'string', pattern: '^#?[0-9a-fA-F]{6}$' },
					description: 'The spool colors loaded in the printer, in slot order, e.g. ["#1b2a6b", "#c0392b", "#f5f5f5"].',
				},
				size_mm: {
					type: 'integer',
					minimum: SIZE_LIMITS_MM[0],
					maximum: SIZE_LIMITS_MM[1],
					description: 'Longest side of the print in millimetres. Omit to keep true scale.',
				},
			},
		},
		async handler(args, auth) {
			try {
				const hasId = typeof args.creation_id === 'string' && args.creation_id !== '';
				const hasUrl = typeof args.glb_url === 'string' && args.glb_url !== '';
				if (hasId === hasUrl) {
					throw new ColorPrintError('validation_error', 'Pass exactly one of creation_id or glb_url.');
				}
				const spec = readSpec(args);
				const sizeMm = readSize(args.size_mm);

				if (hasId && !UUID_RE.test(args.creation_id)) {
					throw new ColorPrintError('validation_error', 'creation_id must be a creation UUID.');
				}
				// A GLB served from this site that names a creation is that creation:
				// answer with its stable slicer URL rather than a stored copy.
				const ownUrlId = hasUrl && sameHost(args.glb_url, origin()) ? creationIdFromGlbUrl(args.glb_url) : null;

				const rl = await limiter(rateKey(auth));
				if (!rl.success) {
					const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
					throw new ColorPrintError('rate_limited', `Too many color splits. Retry in ${retryAfter} s.`, {
						retry_after: retryAfter,
					});
				}

				let creationId = hasId ? args.creation_id.toLowerCase() : null;
				let source = null;
				if (creationId) {
					source = await loadCreation(creationId);
					if (!source) throw new ColorPrintError('creation_not_found', 'No finished public creation with that id.');
				} else {
					source = ownUrlId ? await loadCreation(ownUrlId) : null;
					if (source) creationId = ownUrlId;
					else source = await loadUrl(args.glb_url);
				}
				const title = String(source.title || '').slice(0, 200);
				const built = buildFilament3mf(source.mesh, { spec, sizeMm, title });

				let fileUrl;
				if (creationId) {
					fileUrl = slicerModelUrl(origin(), creationId, {
						format: '3mf',
						sizeMm,
						filaments: spec.palette ? spec.palette : spec.count,
					});
				} else {
					const digest = createHash('sha256').update(built.body).digest('hex').slice(0, 32);
					fileUrl = await store(`print/filament/${digest}/model.3mf`, built.body);
				}

				const slots = built.split.filaments.map((f) => ({
					slot: f.slot,
					hex: `#${f.hex}`,
					share: f.share,
					...(f.modelHex ? { model_hex: `#${f.modelHex}` } : {}),
				}));
				const structured = {
					file_url: fileUrl,
					format: '3mf',
					filament_spec: filamentSegment(spec),
					mode: built.split.mode,
					filaments: slots,
					size_mm: built.sizeMm.map((n) => Number(n.toFixed(1))),
					size_mode: built.sizeMode,
					triangles: built.triangles,
					slicer_links: {
						orcaslicer: buildSlicerLink('orca', fileUrl),
						bambu_studio: buildSlicerLink('bambu', fileUrl),
					},
					...(creationId ? { creation_id: creationId, model_page: `${origin()}/m/${creationId}` } : {}),
				};
				const text = [
					describe({
						split: built.split,
						requested: spec.count,
						sizeMm: built.sizeMm,
						triangles: built.triangles,
						title,
					}),
					`3MF: ${fileUrl}`,
					`Open in OrcaSlicer: ${structured.slicer_links.orcaslicer}`,
					`Open in Bambu Studio: ${structured.slicer_links.bambu_studio}`,
				].join('\n');
				return { content: [{ type: 'text', text }], structuredContent: structured };
			} catch (err) {
				return failure(err);
			}
		},
	};
}

export const toolDefs = [createColorPrintTool()];

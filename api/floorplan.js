// Floor Plan to 3D (/floor-plan-to-3d): the server half.
//
// The geometry (walls, doors, windows, rooms) is computed in the visitor's
// browser by src/floorplan/vectorize.js, so an upload never waits on a GPU and
// the drawing itself never has to be stored. This endpoint adds what pixels
// cannot give: what each room is called and how big the building is, read by
// the free-first vision chain (api/_lib/vision.js), and durable share links.
//
//   GET  /api/floorplan                     discovery doc
//   GET  /api/floorplan?id=<uuid>           a saved plan: { id, name, plan, glb_url, created_at }
//   POST /api/floorplan?action=analyze      { image: "data:image/jpeg;base64,..." }
//        -> { is_floor_plan, rooms: [{ name, point: [y, x] }], footprint, units, provider }
//        Anonymous, bounded per IP. 503 vision_unavailable when every lane is down;
//        the page then keeps working with numbered rooms.
//   POST /api/floorplan?action=save         { plan, glb: "<base64 GLB>" }
//        -> { id, url, glb_url }. Needs a three.ws account (the GLB is persisted).
//
// A saved GLB is a public https URL, which is what the OpenUSD exporter
// (POST /api/forge/export-usd { src }) and the Scene Studio hand-off need.

import { randomUUID } from 'node:crypto';
import { cors, json, error, method, wrap, readJson, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import { describeImageJson, VisionUnavailableError, VISION_TASK_LEAD } from './_lib/vision.js';
import { validateAndPersistGlb, MaterialStudioError } from './_lib/material-studio-store.js';
import { putObject, getPublicObjectBuffer } from './_lib/r2.js';
import { isUuid } from './_lib/validate.js';
import { validatePlan, PlanError } from '../src/floorplan/plan.js';

const ROUTE = '/api/floorplan';
const PLAN_PREFIX = 'floorplans/plans';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_GLB_BYTES = 24 * 1024 * 1024;
const IMAGE_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

export const ANALYZE_PROMPT =
	'This image should be an architectural floor plan. Reply ONLY with JSON of this shape: ' +
	'{"is_floor_plan":true,"rooms":[{"name":"Kitchen","point":[500,250]}],"footprint":{"width_m":12.5,"depth_m":9},"units":"metric"}. ' +
	'is_floor_plan: false for photos, 3D renders, elevations, sections and anything that is not a plan view. ' +
	'rooms: every room drawn on the plan, labelled or clearly identifiable by its fixtures, most important first. ' +
	'Write each name in Title Case and expand abbreviations (BR or BDRM is Bedroom, K or KIT is Kitchen, ' +
	'LR is Living Room, DR is Dining Room, WC is Toilet, CL is Closet), keeping any number (BR 2 is Bedroom 2). ' +
	'point is a spot well inside that room as [y, x] in whole numbers from 0 to 1000 (fractions of the image ' +
	'height and width times 1000, origin top-left). ' +
	'footprint: the overall outside width (left to right) and depth (top to bottom) of the building in metres, ' +
	'ONLY when dimension text on the drawing states them (convert feet and inches); otherwise null. ' +
	'units: "metric", "imperial" or "none", from the dimension text. Never invent rooms that are not drawn.';

function badRequest(code, message) {
	return Object.assign(new Error(message), { status: 400, code });
}

function cleanName(v) {
	return String(v ?? '')
		.replace(/[\u0000-\u001f\u007f<>]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 40);
}

/** The vision reply reduced to the fields the page uses, with every value checked. */
export function normalizeAnalysis(raw) {
	const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
	const rooms = [];
	for (const r of Array.isArray(src.rooms) ? src.rooms : []) {
		const name = cleanName(r?.name);
		const p = Array.isArray(r?.point) ? r.point.map(Number) : [];
		if (!name || p.length !== 2 || !p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000)) continue;
		rooms.push({ name, point: [Math.round(p[0]), Math.round(p[1])] });
		if (rooms.length >= 80) break;
	}
	const fw = Number(src.footprint?.width_m);
	const fd = Number(src.footprint?.depth_m);
	const footprint = fw > 1 && fw < 500 && fd > 1 && fd < 500 ? { width_m: fw, depth_m: fd } : null;
	const units = ['metric', 'imperial', 'none'].includes(src.units) ? src.units : 'none';
	// A reply that names rooms is a plan even when the flag is missing.
	const isPlan = src.is_floor_plan === false ? false : src.is_floor_plan === true || rooms.length > 0;
	return { is_floor_plan: isPlan, rooms, footprint, units };
}

/** Decode and size-check the uploaded image data URL. */
export function readImageDataUrl(value) {
	const m = typeof value === 'string' ? IMAGE_RE.exec(value) : null;
	if (!m) throw badRequest('invalid_image', 'Send the plan as a JPEG, PNG or WebP data URL in "image".');
	const base64 = m[2].replace(/\s+/g, '');
	const bytes = Math.floor((base64.length * 3) / 4);
	if (bytes > MAX_IMAGE_BYTES) throw badRequest('image_too_large', 'The image is over 4 MB. Send a smaller copy (1600 px is plenty).');
	if (bytes < 64) throw badRequest('invalid_image', 'The image is empty.');
	return { mimeType: m[1], base64 };
}

async function analyze(req, res) {
	const rl = await limits.floorplanAnalyzeIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Too many plans analysed from this network. Try again later.');
	const body = await readJson(req, 6 * 1024 * 1024);
	const { mimeType, base64 } = readImageDataUrl(body?.image);
	let result;
	try {
		result = await describeImageJson({
			prompt: ANALYZE_PROMPT,
			imageBase64: base64,
			mimeType,
			lead: VISION_TASK_LEAD.describe,
			maxTokens: 1400,
			timeoutMs: 25_000,
			deadlineMs: 50_000,
			track: { tool: 'floorplan.analyze' },
		});
	} catch (err) {
		// No lane configured, every lane failed, or none returned JSON: the page
		// keeps its geometry and numbers the rooms, so this is a soft 503.
		console.warn('[floorplan] vision unavailable:', err instanceof VisionUnavailableError ? 'no lanes' : err?.code || err?.message);
		return error(
			res,
			503,
			'vision_unavailable',
			'Room names could not be read right now. Your walls, doors and rooms are unaffected; name rooms by hand or try again in a minute.',
		);
	}
	return json(res, 200, { ...normalizeAnalysis(result.json), provider: result.provider || null }, { 'cache-control': 'no-store' });
}

async function save(req, res) {
	const who = await requireCreator(req, res, { action: 'save and share a floor plan' });
	if (!who) return;
	const key = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.floorplanSave(key);
	if (!rl.success) return rateLimited(res, rl, 'Save limit reached. Try again later.');
	const body = await readJson(req, Math.ceil(MAX_GLB_BYTES * 1.4) + 2 * 1024 * 1024);
	const plan = validatePlan(body?.plan);
	if (typeof body?.glb !== 'string' || !body.glb) throw badRequest('missing_glb', 'Send the exported model as base64 in "glb".');
	const glb = Buffer.from(body.glb, 'base64');
	if (glb.length > MAX_GLB_BYTES) throw badRequest('glb_too_large', 'The model is over 24 MB.');
	const stored = await validateAndPersistGlb(glb, { keyPrefix: 'floorplans/models' });
	const id = randomUUID();
	const record = { id, name: plan.name, plan, glb_url: stored.url, created_at: new Date().toISOString() };
	await putObject({
		key: `${PLAN_PREFIX}/${id}.json`,
		body: Buffer.from(JSON.stringify(record)),
		contentType: 'application/json',
		metadata: { source: 'floorplan' },
	});
	return json(res, 200, { id, url: `/floor-plan-to-3d?p=${id}`, glb_url: stored.url });
}

function isMissing(err) {
	const code = err?.Code || err?.name;
	return code === 'NoSuchKey' || code === 'NotFound' || err?.$metadata?.httpStatusCode === 404 || err?.status === 404;
}

async function load(req, res, id) {
	if (!isUuid(id)) return error(res, 400, 'invalid_id', 'id must be the id a saved plan returned.');
	let buf;
	try {
		buf = await getPublicObjectBuffer(`${PLAN_PREFIX}/${id}.json`);
	} catch (err) {
		if (isMissing(err)) return error(res, 404, 'not_found', 'No saved floor plan with that id. Check the link.');
		throw err;
	}
	const record = JSON.parse(buf.toString('utf8'));
	// Saved plans never change, so a share link can be cached hard.
	return json(res, 200, record, { 'cache-control': 'public, max-age=300, s-maxage=86400' });
}

function discovery(res) {
	return json(res, 200, {
		route: ROUTE,
		description:
			'Floor Plan to 3D: room names and overall dimensions read from a floor plan image by the free ' +
			'vision chain, plus durable share links for plans built on https://three.ws/floor-plan-to-3d. ' +
			'Walls, doors, windows and rooms are computed in the browser.',
		actions: {
			analyze: { method: 'POST', query: '?action=analyze', body: '{ image: data URL (JPEG, PNG or WebP, max 4 MB) }', auth: 'none' },
			save: { method: 'POST', query: '?action=save', body: '{ plan, glb: base64 GLB }', auth: 'three.ws account' },
			load: { method: 'GET', query: '?id=<uuid>' },
		},
		web: 'https://three.ws/floor-plan-to-3d',
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const url = new URL(req.url, 'http://localhost');
	try {
		if (req.method === 'GET') {
			const id = url.searchParams.get('id');
			return id ? await load(req, res, id) : discovery(res);
		}
		const action = url.searchParams.get('action');
		if (action === 'analyze') return await analyze(req, res);
		if (action === 'save') return await save(req, res);
		return error(res, 400, 'unknown_action', 'Unknown ?action: use analyze or save.');
	} catch (err) {
		if (err instanceof PlanError || err instanceof MaterialStudioError) return error(res, err.status, err.code, err.message);
		if (err?.status === 400 && err.code) return error(res, 400, err.code, err.message);
		throw err;
	}
});

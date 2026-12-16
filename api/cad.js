/**
 * CAD Forge: a sentence, or photos of an object, become an editable CAD program
 * and the real geometry it builds.
 *
 *   POST /api/cad { action:'generate', prompt?, images?, form?, parentId?, values?, stream? }
 *       A model writes a parametric build123d program, workers/cad-forge builds
 *       it on the OpenCascade kernel, and kernel errors go back to the model for
 *       repair until the part builds. With parentId the parent's program (at
 *       `values`, if given) is refined instead of starting fresh. The design is
 *       saved with its STEP, STL, GLB and SVG drawing files.
 *       images: 1 to 4 photos of one object (data URIs or https URLs), read by a
 *       vision model first; prompt is then optional. Photos are not stored.
 *       form: 'part' (one solid, the default) or 'object' (several coloured
 *       pieces, the default with images).
 *       stream:true answers text/event-stream: `stage` events (reading,
 *       read, writing, building, repairing, built, saving) then one `done`
 *       { design, reading } or `error` { error, message }. Otherwise one JSON body { design }.
 *
 *   POST /api/cad { action:'rebuild', id, values }
 *       Rebuilds a saved design's own program with new parameter values (no
 *       model involved). Each distinct value set is cached, so a shared
 *       configuration link builds once. → { ok:true, variant, cached }, or
 *       { ok:false, message, buildError } when the kernel rejects the values.
 *
 *   POST /api/cad { action:'build', code, parentId? }
 *       Builds a program edited by hand, with no model, and saves it as a new
 *       design linked to parentId. → { ok:true, design }, or
 *       { ok:false, message, buildError } with the failing line.
 *
 *   GET  /api/cad?id=<uuid>[&v=<key>]       → { design, lineage, variant? }
 *   GET  /api/cad?id=<uuid>&format=py[&v=]  → the program as a .py download
 *   GET  /api/cad?list=recent[&q=][&limit=]   → { designs }, newest first
 *
 * No mocks: when the builder or the writer is unreachable the caller gets a
 * designed 503, never a fabricated part. Every part returned has been accepted
 * by the geometry kernel.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { getSessionUser } from './_lib/auth.js';
import { CadForgeError, FORGE_BUDGET_MS, SYNC_BUDGET_MS } from './_lib/cad/forge.js';
import { bumpViews, getDesign, getLineage, getVariant, listDesigns } from './_lib/cad/store.js';
import { UUID_RE, buildEdited, cadAvailable, cleanRequest, createDesign, loadParent, publicDesign, rebuildVariant } from './_lib/cad/service.js';
import { applyParams } from '../src/cad/params.js';

const VARIANT_RE = /^[0-9a-z]{1,16}$/;
const KEEPALIVE_MS = 15_000;
// Four photos as the page sends them (1024 px JPEG) are under 2 MB. The server
// itself refuses a body over 8 MB (server/index.mjs).
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (req.method === 'GET') return handleGet(req, res);

	let body = null;
	try {
		body = await readJson(req, MAX_BODY_BYTES);
	} catch (err) {
		if (err?.status === 413) return json(res, 413, { error: 'payload_too_large', message: 'The request is over 8 MB. Send smaller photos.' });
	}
	if (!body || typeof body !== 'object') {
		return json(res, 400, { error: 'invalid_body', message: 'Send a JSON body.' });
	}
	if (body.action === 'generate') return handleGenerate(req, res, body);
	if (body.action === 'rebuild') return handleRebuild(req, res, body);
	if (body.action === 'build') return handleBuild(req, res, body);
	return json(res, 400, { error: 'unknown_action', message: 'action must be "generate", "rebuild" or "build".' });
});

async function handleGet(req, res) {
	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');
	const list = url.searchParams.get('list');

	if (id) {
		if (!UUID_RE.test(id)) return json(res, 400, { error: 'invalid_id', message: 'Malformed design id.' });
		const design = await getDesign(id);
		if (!design) return json(res, 404, { error: 'not_found', message: 'No design with that id.' });
		const key = url.searchParams.get('v');
		const variant = key && VARIANT_RE.test(key) ? await getVariant(id, key) : null;

		if (url.searchParams.get('format') === 'py') {
			const code = variant ? applyParams(design.code, variant.values).code : design.code;
			const slug = design.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'part';
			res.statusCode = 200;
			res.setHeader('content-type', 'text/x-python; charset=utf-8');
			res.setHeader('content-disposition', `attachment; filename="${slug}.py"`);
			res.setHeader('cache-control', 'public, max-age=300');
			res.end(code.endsWith('\n') ? code : `${code}\n`);
			return;
		}

		bumpViews(id);
		const lineage = await getLineage(id);
		return json(
			res,
			200,
			{ design: publicDesign(design), lineage, variant },
			{ 'cache-control': 'public, max-age=15, s-maxage=60' },
		);
	}

	if (list !== null) {
		const designs = await listDesigns({
			limit: Number(url.searchParams.get('limit')) || 24,
			q: url.searchParams.get('q') || undefined,
		});
		return json(
			res,
			200,
			{ designs, available: cadAvailable() },
			{ 'cache-control': 'public, max-age=20, s-maxage=60' },
		);
	}

	return json(res, 400, { error: 'bad_request', message: 'Pass ?id= or ?list=.' });
}

function openStream(res) {
	res.statusCode = 200;
	res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
	res.setHeader('Cache-Control', 'no-cache, no-store');
	res.setHeader('Connection', 'keep-alive');
	res.setHeader('X-Accel-Buffering', 'no');
	res.flushHeaders?.();
	const send = (event, data) => {
		if (res.writableEnded) return;
		res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	};
	// A design can spend a minute or more inside one model call; comments keep
	// proxies from timing the idle connection out.
	const keepalive = setInterval(() => {
		if (!res.writableEnded) res.write(': keepalive\n\n');
	}, KEEPALIVE_MS);
	const close = () => {
		clearInterval(keepalive);
		if (!res.writableEnded) res.end();
	};
	return { send, close };
}

function sendError(res, err, stream) {
	const known = err instanceof CadForgeError;
	if (!known) console.error('[cad] request failed:', err?.message);
	const status = known ? err.status : 500;
	const out = {
		error: known ? err.code : 'internal_error',
		message: known ? err.message : 'Something went wrong building this part. Try again.',
		...(known && err.code === 'design_failed' ? { lastError: err.detail?.lastError || null } : {}),
		...(known && err.code === 'rebuild_failed' ? { buildError: err.detail || null } : {}),
	};
	if (stream) {
		stream.send('error', { status, ...out });
		stream.close();
		return;
	}
	return json(res, status, out);
}

async function handleGenerate(req, res, body) {
	let request;
	let parent;
	try {
		request = cleanRequest(body);
		if (!cadAvailable()) throw new CadForgeError('cad_unavailable', 'CAD Forge is not configured on this deployment.', 503);
		parent = await loadParent(body.parentId);
	} catch (err) {
		return sendError(res, err, null);
	}

	const ip = clientIp(req);
	const rl = await limits.cadForgeIp(ip);
	if (!rl.success) return rateLimited(res, rl, 'Design limit reached. Try again in a few minutes.');
	const globalRl = await limits.cadForgeGlobal();
	if (!globalRl.success) return rateLimited(res, globalRl, 'CAD Forge is at capacity. Try again shortly.');

	const user = await getSessionUser(req).catch(() => null);
	const stream = body.stream === true ? openStream(res) : null;
	try {
		const payload = await createDesign({
			...request,
			parent,
			values: body.values,
			user,
			budgetMs: stream ? FORGE_BUDGET_MS : SYNC_BUDGET_MS,
			onEvent: (event) => stream?.send('stage', event),
		});
		if (stream) {
			stream.send('done', payload);
			stream.close();
			return;
		}
		return json(res, 201, payload);
	} catch (err) {
		return sendError(res, err, stream);
	}
}

async function handleRebuild(req, res, body) {
	try {
		const { variant, cached } = await rebuildVariant({
			id: body.id,
			values: body.values,
			beforeBuild: async () => {
				const rl = await limits.cadRebuildIp(clientIp(req));
				if (!rl.success) throw Object.assign(new CadForgeError('rate_limited', 'Rebuilding too fast. Give it a moment.', 429), { rl });
			},
		});
		return json(res, 200, { ok: true, variant, cached });
	} catch (err) {
		if (err?.rl) return rateLimited(res, err.rl, err.message);
		// The kernel refusing a value set is an answer, not a failed request:
		// the page shows the reason beside the sliders.
		if (err instanceof CadForgeError && err.code === 'rebuild_failed') {
			return json(res, 200, { ok: false, error: err.code, message: err.message, buildError: err.detail || null });
		}
		return sendError(res, err, null);
	}
}

async function handleBuild(req, res, body) {
	try {
		const parent = await loadParent(body.parentId);
		const rl = await limits.cadRebuildIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl, 'Building too fast. Give it a moment.');
		const user = await getSessionUser(req).catch(() => null);
		const { design } = await buildEdited({ code: body.code, parent, user });
		return json(res, 201, { ok: true, design });
	} catch (err) {
		// Like a rebuild: the kernel's refusal is the answer, shown beside the code.
		if (err instanceof CadForgeError && err.code === 'build_failed') {
			return json(res, 200, { ok: false, error: err.code, message: err.message, buildError: err.detail || null });
		}
		return sendError(res, err, null);
	}
}

/**
 * Scene Forge: a sentence, a photo or a hand-written script becomes a compiled,
 * interactive three-live 3D scene with GLB and USDZ exports.
 *
 *   POST /api/scene-forge { action:'generate', prompt, parentId?, stream? }
 *       A model writes a three-live scene script, workers/three-live compiles
 *       it in a sandbox, and the compiler's TL diagnostics go back to the model
 *       until the scene compiles and exports. With parentId the parent's script
 *       is refined instead. stream:true answers text/event-stream: `stage`
 *       events (writing, building, repairing, polishing, built, saving) then one
 *       `done` { scene, attempts } or `error` { error, message }.
 *
 *   POST /api/scene-forge { action:'compile', code, parentId?, prompt? }
 *       Compile and save a script edited by hand (no model). → { ok:true, scene },
 *       or { ok:false, stage, validation, error } when the compiler rejects it.
 *
 *   POST /api/scene-forge { action:'from_image', image, prompt?, stream? }
 *       Reconstruct a scene from a photo (three_live_from_image), then compile
 *       and save it. Same streaming contract as generate.
 *
 *   POST /api/scene-forge { action:'tool', name, arguments }
 *       Run one read-only compiler tool on a script: three_live_validate,
 *       three_live_render, three_live_sim, three_live_link. → the tool result.
 *
 *   POST /api/scene-forge { action:'gym_reset' | 'gym_step' | 'gym_close', ... }
 *       Closed-loop play: start an episode on a script or saved scene, step it
 *       with actions, end it. → { sessionId, observation, frame, steps? }
 *
 *   GET  /api/scene-forge?id=<uuid>             → { scene, lineage }
 *   GET  /api/scene-forge?id=<uuid>&format=js   → the script as a .js download
 *   GET  /api/scene-forge?list=recent[&q=][&limit=] → { scenes }, newest first
 *
 * No mocks: when the builder or the writer is unreachable the caller gets a
 * designed 503, never a fabricated scene. Every scene returned has been
 * accepted and exported by the three-live compiler.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { getSessionUser } from './_lib/auth.js';
import { bumpViews, getLineage, getScene, listScenes } from './_lib/scene-forge/store.js';
import { runTool } from './_lib/scene-forge/worker.js';
import {
	SceneForgeError,
	UUID_RE,
	cleanCode,
	cleanPrompt,
	closeGym,
	compileScene,
	createScene,
	loadParent,
	publicScene,
	sceneAvailable,
	sceneFromImage,
	startGym,
	stepGym,
} from './_lib/scene-forge/service.js';

const KEEPALIVE_MS = 15_000;
// Tools the page may run directly. Exports and the AI tools go through the
// saved-scene paths above so their output is stored once and rate limited as
// generation.
const PAGE_TOOLS = new Set(['three_live_validate', 'three_live_render', 'three_live_sim', 'three_live_link']);
const BODY_LIMIT = 16_000_000;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (req.method === 'GET') return handleGet(req, res);

	const body = await readJson(req, BODY_LIMIT).catch(() => null);
	if (!body || typeof body !== 'object') {
		return json(res, 400, { error: 'invalid_body', message: 'Send a JSON body.' });
	}
	switch (body.action) {
		case 'generate':
			return handleGenerate(req, res, body);
		case 'compile':
			return handleCompile(req, res, body);
		case 'from_image':
			return handleFromImage(req, res, body);
		case 'tool':
			return handleTool(req, res, body);
		case 'gym_reset':
		case 'gym_step':
		case 'gym_close':
			return handleGym(req, res, body);
		default:
			return json(res, 400, {
				error: 'unknown_action',
				message: 'action must be generate, compile, from_image, tool, gym_reset, gym_step or gym_close.',
			});
	}
});

async function handleGet(req, res) {
	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');
	const list = url.searchParams.get('list');

	if (id) {
		if (!UUID_RE.test(id)) return json(res, 400, { error: 'invalid_id', message: 'Malformed scene id.' });
		const scene = await getScene(id);
		if (!scene) return json(res, 404, { error: 'not_found', message: 'No scene with that id.' });

		if (url.searchParams.get('format') === 'js') {
			const slug = scene.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scene';
			res.statusCode = 200;
			res.setHeader('content-type', 'text/javascript; charset=utf-8');
			res.setHeader('content-disposition', `attachment; filename="${slug}.js"`);
			res.setHeader('cache-control', 'public, max-age=300');
			res.end(scene.code.endsWith('\n') ? scene.code : `${scene.code}\n`);
			return;
		}

		bumpViews(id);
		const lineage = await getLineage(id);
		return json(res, 200, { scene: publicScene(scene), lineage }, { 'cache-control': 'public, max-age=15, s-maxage=60' });
	}

	if (list !== null) {
		const scenes = await listScenes({
			limit: Number(url.searchParams.get('limit')) || 24,
			q: url.searchParams.get('q') || undefined,
		});
		return json(res, 200, { scenes, available: sceneAvailable() }, { 'cache-control': 'public, max-age=20, s-maxage=60' });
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
	// One model call can take a minute; comments keep proxies from timing the
	// idle connection out.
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
	const known = err instanceof SceneForgeError;
	if (!known) console.error('[scene-forge] request failed:', err?.message);
	const status = known ? err.status : 500;
	const out = {
		error: known ? err.code : 'internal_error',
		message: known ? err.message : 'Something went wrong building this scene. Try again.',
		...(known && err.code === 'scene_failed' ? { lastProblem: err.detail?.lastProblem || null } : {}),
		...(known && err.code === 'from_image_failed' && Array.isArray(err.detail) ? { diagnostics: err.detail.slice(0, 20) } : {}),
	};
	if (stream) {
		stream.send('error', { status, ...out });
		stream.close();
		return;
	}
	return json(res, status, out);
}

async function forgeLimits(req, res) {
	const rl = await limits.sceneForgeIp(clientIp(req));
	if (!rl.success) {
		rateLimited(res, rl, 'Scene limit reached. Try again in a few minutes.');
		return false;
	}
	const globalRl = await limits.sceneForgeGlobal();
	if (!globalRl.success) {
		rateLimited(res, globalRl, 'Scene Forge is at capacity. Try again shortly.');
		return false;
	}
	return true;
}

async function runStreamed(res, body, run) {
	const stream = body.stream === true ? openStream(res) : null;
	try {
		const payload = await run((event) => stream?.send('stage', event));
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

async function handleGenerate(req, res, body) {
	let prompt;
	let parent;
	try {
		prompt = cleanPrompt(body.prompt);
		if (!sceneAvailable()) throw new SceneForgeError('scene_forge_unavailable', 'Scene Forge is not configured on this deployment.', 503);
		parent = await loadParent(body.parentId);
	} catch (err) {
		return sendError(res, err, null);
	}
	if (!(await forgeLimits(req, res))) return;
	const user = await getSessionUser(req).catch(() => null);
	return runStreamed(res, body, (onEvent) => createScene({ prompt, parent, user, onEvent }));
}

async function handleFromImage(req, res, body) {
	if (!sceneAvailable()) return sendError(res, new SceneForgeError('scene_forge_unavailable', 'Scene Forge is not configured on this deployment.', 503), null);
	if (!(await forgeLimits(req, res))) return;
	const user = await getSessionUser(req).catch(() => null);
	return runStreamed(res, body, (onEvent) => sceneFromImage({ image: body.image, prompt: body.prompt, user, onEvent }));
}

async function handleCompile(req, res, body) {
	const rl = await limits.sceneCompileIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Compiling too fast. Give it a moment.');
	const user = await getSessionUser(req).catch(() => null);
	try {
		const out = await compileScene({ code: body.code, parentId: body.parentId, prompt: body.prompt, user });
		return json(res, out.ok ? 201 : 200, out);
	} catch (err) {
		return sendError(res, err, null);
	}
}

async function handleTool(req, res, body) {
	const name = String(body.name || '');
	if (!PAGE_TOOLS.has(name)) {
		return json(res, 400, { error: 'unknown_tool', message: `name must be one of ${[...PAGE_TOOLS].join(', ')}.` });
	}
	const rl = await limits.sceneToolIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Too many compiler calls. Give it a moment.');
	try {
		const args = body.arguments && typeof body.arguments === 'object' ? { ...body.arguments } : {};
		args.code = cleanCode(args.code);
		const out = await runTool(name, args);
		return json(res, 200, out, { 'cache-control': 'no-store' });
	} catch (err) {
		return sendError(res, err, null);
	}
}

async function handleGym(req, res, body) {
	const rl = await limits.sceneToolIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Too many gym steps. Give it a moment.');
	try {
		if (body.action === 'gym_reset') {
			const user = await getSessionUser(req).catch(() => null);
			return json(res, 201, await startGym({ ...body, user }));
		}
		if (body.action === 'gym_step') return json(res, 200, await stepGym(body));
		return json(res, 200, await closeGym(body));
	} catch (err) {
		return sendError(res, err, null);
	}
}

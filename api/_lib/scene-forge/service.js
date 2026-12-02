// Scene Forge service: the operations every transport shares.
//
// api/scene-forge.js (browser, REST) and the scene_forge_* / three_live_* MCP
// tools (api/_mcp3d/tools/scene-forge.js) both call these, so a scene made by an
// agent and one made on /scene-forge are the same record with the same files
// and the same permalink.

import { forgeScene, SceneForgeError } from './forge.js';
import { buildScene, gymReset, gymStep, runTool, sceneWorkerConfigured } from './worker.js';
import { MAX_PROMPT_LEN, MAX_SCRIPT_LEN, parseSceneMeta } from './prompt.js';
import {
	createGymSession,
	deleteGymSession,
	getGymSession,
	getScene,
	newSceneId,
	saveScene,
	sceneStoreEnabled,
	updateGymSession,
	uploadSceneFiles,
} from './store.js';

const SITE = process.env.PUBLIC_BASE_URL || 'https://three.ws';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

export { SceneForgeError };

export function sceneAvailable() {
	return sceneWorkerConfigured() && sceneStoreEnabled();
}

export function sceneUrl(id) {
	return `${SITE}/scene-forge/${id}`;
}

export function publicScene(scene) {
	return { ...scene, url: sceneUrl(scene.id), playUrl: scene.linkHash ? `${SITE}/scene-forge/play#${scene.linkHash}` : null };
}

function requireAvailable() {
	if (!sceneAvailable()) throw new SceneForgeError('scene_forge_unavailable', 'Scene Forge is not configured on this deployment.', 503);
}

export function cleanPrompt(raw, { required = true } = {}) {
	const prompt = String(raw ?? '').slice(0, MAX_PROMPT_LEN).trim();
	if (required && prompt.length < 3) throw new SceneForgeError('prompt_required', 'Describe the scene you want.', 400);
	return prompt;
}

export function cleanCode(raw) {
	const code = String(raw ?? '').replace(/\r\n/g, '\n').trim();
	if (!code) throw new SceneForgeError('code_required', 'Send a scene script.', 400);
	if (code.length > MAX_SCRIPT_LEN) throw new SceneForgeError('code_too_large', `A scene script is at most ${MAX_SCRIPT_LEN.toLocaleString('en-US')} characters.`, 413);
	return code;
}

export function cleanImage(raw) {
	const image = String(raw ?? '').trim();
	if (!DATA_IMAGE_RE.test(image)) throw new SceneForgeError('image_required', 'Send the image as a data:image/png, jpeg or webp base64 URI.', 400);
	if (image.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64) throw new SceneForgeError('image_too_large', 'The image is larger than 12 MB.', 413);
	return image;
}

/** Resolve a parent scene for a refinement, or null. Throws on a bad id. */
export async function loadParent(parentId) {
	if (parentId == null || parentId === '') return null;
	if (!UUID_RE.test(String(parentId))) throw new SceneForgeError('invalid_parent', 'Malformed parent scene id.', 400);
	const parent = await getScene(String(parentId));
	if (!parent) throw new SceneForgeError('parent_not_found', 'The scene you are refining no longer exists.', 404);
	return parent;
}

/** The compact scene facts kept with a saved scene (no per-vertex data). */
export function sceneStats(validation) {
	const s = validation?.summary || {};
	const nodes = Array.isArray(validation?.nodes) ? validation.nodes : [];
	return {
		meshCount: s.meshCount ?? 0,
		nodeCount: s.nodeCount ?? 0,
		vertexCount: s.vertexCount ?? 0,
		indexCount: s.indexCount ?? 0,
		materialCount: s.materialCount ?? 0,
		lightCount: s.lightCount ?? 0,
		hasInteractivity: Boolean(s.hasInteractivity),
		worldBounds: s.worldBounds || null,
		executionTimeMs: validation?.executionTimeMs ?? null,
		nodes: nodes
			.filter((n) => n?.name)
			.slice(0, 200)
			.map((n) => ({
				name: String(n.name).slice(0, 80),
				traits: Array.isArray(n.xrTraits) ? n.xrTraits.slice(0, 12) : [],
				events: Array.isArray(n.interactivityEvents) ? n.interactivityEvents.slice(0, 8) : [],
			})),
	};
}

// Surfaces and helpers a scene almost always has: naming a scene after them
// says nothing about it.
const BACKDROP_NODE = /^(floor|ground|groundplane|wall|walls|ceiling|sky|backdrop|plane|terrain|room|scene|root|world|light|lights|camera)$/;
const GENERATED_NODE = /^(node|mesh|object|group|obj)\s*\d*$/;

function humanNodeName(name) {
	return String(name || '')
		.replace(/([a-z])([A-Z])/g, '$1 $2')
		.replace(/[-_.]+/g, ' ')
		.replace(/\s*\d+$/, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

function sentenceCase(text) {
	return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/**
 * Title for a script saved without a `// title:` line: its edit chain, the
 * prompt that came with it, or its three largest named meshes on screen.
 */
export function codeSceneTitle({ meta = {}, parent = null, prompt = '', validation = null } = {}) {
	if (meta.title) return meta.title;
	if (parent?.title) return `${parent.title} (edited)`.slice(0, 80);
	const words = String(prompt || '').trim().split(/\s+/).filter(Boolean);
	if (words.join(' ').length >= 3) return sentenceCase(words.slice(0, 8).join(' ')).slice(0, 80);
	const nodes = Array.isArray(validation?.nodes) ? validation.nodes : [];
	const ranked = nodes
		.map((n, i) => ({ name: humanNodeName(n?.name), mesh: n?.meshIndex != null, cover: Number(n?.screenCoveragePct) || 0, i }))
		.filter((n) => n.mesh && n.name && !BACKDROP_NODE.test(n.name.replace(/\s+/g, '')) && !GENERATED_NODE.test(n.name))
		.sort((a, b) => b.cover - a.cover || a.i - b.i);
	const names = [...new Set(ranked.map((n) => n.name))].slice(0, 3);
	if (!names.length) return 'Hand-written scene';
	const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
	return sentenceCase(list).slice(0, 80);
}

function linkHash(build) {
	const url = build?.link?.url;
	if (typeof url !== 'string') return null;
	const i = url.indexOf('#');
	return i >= 0 ? url.slice(i + 1) : null;
}

async function persist({ build, code, title, summary, prompt, parent, source, model, user }) {
	const id = newSceneId();
	const files = await uploadSceneFiles(`scene-forge/${id}`, build, code);
	const saved = await saveScene({
		id,
		parentId: parent?.id || null,
		source,
		title,
		summary,
		prompt,
		code,
		stats: sceneStats(build.validation),
		diagnostics: build.validation?.diagnostics || [],
		files,
		linkHash: linkHash(build),
		model,
		userId: user?.id ?? null,
	});
	if (!saved) throw new SceneForgeError('save_failed', 'The scene compiled but could not be saved. Try again.', 500);
	return publicScene({ ...saved, creatorUsername: user?.username || null });
}

/**
 * Write, compile, export and save a scene (fresh, or refining `parent`).
 * Returns { scene, attempts }.
 */
export async function createScene({ prompt, parent = null, user = null, onEvent = () => {}, forgeImpl = forgeScene }) {
	requireAvailable();
	const forged = await forgeImpl({ prompt, baseCode: parent?.code || null, track: { userId: user?.id ?? null }, onEvent });
	onEvent({ stage: 'saving' });
	const scene = await persist({
		build: forged.build,
		code: forged.code,
		title: forged.title,
		summary: forged.summary,
		prompt,
		parent,
		source: parent ? 'refine' : 'ai',
		model: forged.model,
		user,
	});
	return { scene, attempts: forged.attempts.length };
}

/**
 * Compile and save a script someone wrote or edited by hand (no model). A
 * script the compiler rejects is an answer, not a failure: it comes back as
 * { ok:false, validation } so the editor can mark the lines.
 */
export async function compileScene({ code, parentId = null, prompt = '', user = null, buildImpl = buildScene }) {
	requireAvailable();
	const script = cleanCode(code);
	const parent = await loadParent(parentId);
	const build = await buildImpl(script);
	if (!build?.ok) {
		return { ok: false, stage: build?.stage || 'validate', validation: build?.validation || null, error: build?.error || null };
	}
	const meta = parseSceneMeta(script);
	const cleanedPrompt = cleanPrompt(prompt, { required: false });
	const scene = await persist({
		build,
		code: script,
		title: codeSceneTitle({ meta, parent, prompt: cleanedPrompt, validation: build.validation }),
		summary: meta.summary || parent?.summary || null,
		prompt: cleanedPrompt || null,
		parent,
		source: 'code',
		model: null,
		user,
	});
	return { ok: true, scene };
}

/**
 * Reconstruct a scene from a reference image with three_live_from_image (the
 * CLI's own vision loop, through the three.ws AI proxy), then compile, export
 * and save it.
 */
export async function sceneFromImage({ image, prompt = '', user = null, onEvent = () => {}, toolImpl = runTool, buildImpl = buildScene }) {
	requireAvailable();
	const dataUri = cleanImage(image);
	const instructions = cleanPrompt(prompt, { required: false });
	onEvent({ stage: 'reading-image' });
	const out = await toolImpl('three_live_from_image', {
		image: dataUri,
		...(instructions ? { prompt: instructions } : {}),
		maxRepairs: 3,
		visualTurns: 1,
		includeContactSheet: false,
	});
	const code = String(out?.json?.code || out?.json?.script || '').trim();
	if (out?.isError || !code) {
		const why = out?.json?.error || out?.error || out?.text || 'the image could not be turned into a scene';
		throw new SceneForgeError('from_image_failed', `Could not reconstruct a scene from this image: ${String(why).split('\n')[0].slice(0, 300)}`, 422);
	}
	onEvent({ stage: 'building', attempt: 1 });
	const build = await buildImpl(code);
	if (!build?.ok) {
		throw new SceneForgeError('from_image_failed', 'The reconstructed scene did not compile. Try a clearer photo or add instructions.', 422, build?.validation?.diagnostics || null);
	}
	onEvent({ stage: 'saving' });
	const meta = parseSceneMeta(code);
	const scene = await persist({
		build,
		code,
		title: meta.title || (instructions.length >= 3 ? instructions.split(/\s+/).slice(0, 6).join(' ').slice(0, 80) : 'Scene from a photo'),
		summary: meta.summary || null,
		prompt: instructions || null,
		parent: null,
		source: 'image',
		model: out?.json?.model || null,
		user,
	});
	return { scene, attempts: 1 };
}

// ── Gym episodes (closed-loop agent play) ───────────────────────────────────

async function gymSource({ code, sceneId }) {
	if (sceneId) {
		if (!UUID_RE.test(String(sceneId))) throw new SceneForgeError('invalid_id', 'Malformed scene id.', 400);
		const scene = await getScene(String(sceneId));
		if (!scene) throw new SceneForgeError('not_found', 'No scene with that id.', 404);
		return { code: scene.code, sceneId: scene.id };
	}
	return { code: cleanCode(code), sceneId: null };
}

function frameOptions(o = {}) {
	return {
		...(Array.isArray(o.watch) ? { watch: o.watch.slice(0, 64).map(String) } : {}),
		...(o.includeFrame ? { includeFrame: true } : {}),
		...(o.view ? { view: String(o.view) } : {}),
		...(o.width ? { width: Number(o.width) } : {}),
		...(o.height ? { height: Number(o.height) } : {}),
	};
}

/**
 * The observation as callers see it. three-live writes the rendered frame to a
 * temp file inside the worker and names that path in observation.frame; the
 * image itself comes back separately as `frame`, so the path is dropped.
 */
export function publicObservation(observation) {
	if (!observation || typeof observation !== 'object') return observation ?? null;
	const { frame: _path, ...rest } = observation;
	return rest;
}

/** Start an episode on a script or a saved scene. Returns { sessionId, observation, frame }. */
export async function startGym({ code, sceneId, user = null, ...opts }) {
	if (!sceneWorkerConfigured()) throw new SceneForgeError('scene_forge_unavailable', 'Scene Forge is not configured on this deployment.', 503);
	const src = await gymSource({ code, sceneId });
	const out = await gymReset({ code: src.code, ...frameOptions(opts) });
	const sessionId = await createGymSession({ session: out.session, sceneId: src.sceneId, userId: user?.id ?? null });
	if (!sessionId) throw new SceneForgeError('gym_store_unavailable', 'Gym episodes need the database, which is not configured here.', 503);
	return { sessionId, observation: publicObservation(out.observation), frame: out.frame || null };
}

/** Advance an episode. Returns { sessionId, observation, frame, steps }. */
export async function stepGym({ sessionId, actions = [], ticks, ...opts }) {
	if (!UUID_RE.test(String(sessionId ?? ''))) throw new SceneForgeError('invalid_session', 'sessionId must be the id three_live_gym_reset returned.', 400);
	const held = await getGymSession(String(sessionId));
	if (!held) throw new SceneForgeError('session_not_found', 'That gym episode ended or expired. Start a new one with three_live_gym_reset.', 404);
	const out = await gymStep({ session: held.session, actions: Array.isArray(actions) ? actions : [], ...(ticks ? { ticks: Number(ticks) } : {}), ...frameOptions(opts) });
	await updateGymSession(held.id, out.session);
	return { sessionId: held.id, observation: publicObservation(out.observation), frame: out.frame || null, steps: held.steps + 1 };
}

export async function closeGym({ sessionId }) {
	if (!UUID_RE.test(String(sessionId ?? ''))) throw new SceneForgeError('invalid_session', 'sessionId must be the id three_live_gym_reset returned.', 400);
	return { sessionId, closed: await deleteGymSession(String(sessionId)) };
}

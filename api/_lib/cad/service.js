// CAD Forge service: the three operations every transport shares: design from
// words or photos, rebuild at new values, and build an edited program.
//
// api/cad.js (browser, REST) and the cad_* MCP tools (api/_mcp3d/tools/cad.js)
// both call these, so a design made by an agent and one made on /cad are the
// same record with the same files and the same permalink.

import { CadForgeError, FORGE_BUDGET_MS, buildProgram, cadWorkerConfigured, forgeDesign } from './forge.js';
import { briefText, cleanPhotos, readPhotos } from './photos.js';
import { HAND_EDITED, cadStoreEnabled, getDesign, getVariant, newDesignId, saveDesign, saveVariant, uploadArtifacts } from './store.js';
import { FORMS, MAX_CODE_LEN, MAX_PROMPT_LEN, applyParams, paramsKey, parseDesign } from '../../../src/cad/params.js';

const SITE = process.env.PUBLIC_BASE_URL || 'https://three.ws';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cadAvailable() {
	return cadWorkerConfigured() && cadStoreEnabled();
}

export function designUrl(id, key) {
	return `${SITE}/cad/${id}${key ? `?v=${key}` : ''}`;
}

export function publicDesign(design) {
	return { ...design, form: parseDesign(design.code).form, url: designUrl(design.id) };
}

function requireAvailable() {
	if (!cadAvailable()) throw new CadForgeError('cad_unavailable', 'CAD Forge is not configured on this deployment.', 503);
}

export function cleanPrompt(raw) {
	const prompt = String(raw ?? '').slice(0, MAX_PROMPT_LEN).trim();
	if (prompt.length < 3) throw new CadForgeError('prompt_required', 'Describe the part you need.', 400);
	return prompt;
}

/**
 * Check a generate request: words, 1 to 4 photos, or both. A fresh design from
 * photos is an object unless the caller says it is a part; words alone make a
 * part. Returns { prompt, photos, form } with form null when it was not given.
 */
export function cleanRequest({ prompt, images, form }) {
	const photos = cleanPhotos(images);
	const words = String(prompt ?? '').slice(0, MAX_PROMPT_LEN).trim();
	if (form != null && form !== '' && !FORMS.includes(form)) {
		throw new CadForgeError('invalid_form', 'form must be "part" or "object".', 400);
	}
	return { prompt: photos.length ? words : cleanPrompt(words), photos, form: form || null };
}

function cleanCode(raw) {
	const code = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
	if (!code) throw new CadForgeError('code_required', 'Send the build123d program to build.', 400);
	if (code.length > MAX_CODE_LEN) throw new CadForgeError('code_too_long', `The program is longer than ${MAX_CODE_LEN} characters.`, 400);
	return code;
}

/** Resolve a parent design for a refinement, or null. Throws on a bad id. */
export async function loadParent(parentId) {
	if (parentId == null || parentId === '') return null;
	if (!UUID_RE.test(String(parentId))) throw new CadForgeError('invalid_parent', 'Malformed parent design id.', 400);
	const parent = await getDesign(String(parentId));
	if (!parent) throw new CadForgeError('parent_not_found', 'The design you are refining no longer exists.', 404);
	return parent;
}

/**
 * Read (photos), write, build, export and save a design (fresh, or refining
 * `parent` at `values`). Returns { design, attempts, reading }, where `reading`
 * is what the vision model saw in the photos, or null.
 */
export async function createDesign({ prompt, photos = [], form = null, parent = null, values = {}, user = null, budgetMs = FORGE_BUDGET_MS, onEvent = () => {} }) {
	requireAvailable();
	const started = Date.now();
	const track = { userId: user?.id ?? null };
	const baseCode = parent ? applyParams(parent.code, values || {}).code : null;
	const chosenForm = form || (parent ? parseDesign(parent.code).form : photos.length ? 'object' : 'part');
	let reading = null;
	let reference = null;
	let request = prompt;
	if (photos.length) {
		onEvent({ stage: 'reading', photos: photos.length });
		({ reading, reference } = await readPhotos({ photos, note: prompt, track }));
		onEvent({ stage: 'read', subject: reading.subject, parts: reading.parts.map((p) => p.name) });
		request = briefText(reading, prompt);
	}
	const forged = await forgeDesign({ prompt: request, form: chosenForm, reference, baseCode, track, onEvent, budgetMs: budgetMs - (Date.now() - started) });
	onEvent({ stage: 'saving' });
	const id = newDesignId();
	const files = await uploadArtifacts(`cad/${id}`, forged.build.artifacts);
	const saved = await saveDesign({
		id,
		parentId: parent?.id || null,
		title: forged.title,
		summary: forged.summary,
		prompt: reading ? `From ${photos.length} photo${photos.length === 1 ? '' : 's'}: ${prompt || reading.subject}` : prompt,
		code: forged.code,
		params: forged.params,
		metrics: forged.build.metrics,
		files,
		adjustments: forged.build.adjustments || [],
		model: forged.model,
		userId: user?.id ?? null,
	});
	if (!saved) throw new CadForgeError('save_failed', 'The part built but could not be saved. Try again.', 500);
	return {
		design: publicDesign({ ...saved, creatorUsername: user?.username || null }),
		attempts: forged.attempts.length,
		reading,
	};
}

/**
 * Build a program someone edited by hand, with no model involved, and save it
 * as a new design linked to the one it came from. A program the kernel rejects
 * throws `build_failed` with the kernel's error and line; nothing is saved.
 */
export async function buildEdited({ code: raw, parent = null, user = null }) {
	requireAvailable();
	const code = cleanCode(raw);
	const build = await buildProgram(code);
	if (!build?.ok) {
		throw new CadForgeError('build_failed', 'The program did not build.', 422, build?.error || null);
	}
	const meta = parseDesign(code);
	const id = newDesignId();
	const files = await uploadArtifacts(`cad/${id}`, build.artifacts);
	const saved = await saveDesign({
		id,
		parentId: parent?.id || null,
		title: meta.title || parent?.title || 'Untitled design',
		summary: meta.summary,
		prompt: parent ? `Edited by hand from ${parent.title}` : 'Written by hand',
		code,
		params: meta.params,
		metrics: build.metrics,
		files,
		adjustments: build.adjustments || [],
		model: HAND_EDITED,
		userId: user?.id ?? null,
	});
	if (!saved) throw new CadForgeError('save_failed', 'The program built but could not be saved. Try again.', 500);
	return { design: publicDesign({ ...saved, creatorUsername: user?.username || null }) };
}

/**
 * Rebuild a saved design's own program at new values. Cached per value set.
 * Returns { variant, cached }. `beforeBuild` runs only on a cache miss (the
 * HTTP route rate-limits there).
 */
export async function rebuildVariant({ id, values, beforeBuild = async () => {} }) {
	if (!UUID_RE.test(String(id ?? ''))) throw new CadForgeError('invalid_id', 'Malformed design id.', 400);
	requireAvailable();
	const design = await getDesign(String(id));
	if (!design) throw new CadForgeError('not_found', 'No design with that id.', 404);

	const { code, applied } = applyParams(design.code, values || {});
	const key = paramsKey(applied);
	const cached = await getVariant(design.id, key);
	if (cached) return { variant: { ...cached, url: designUrl(design.id, key) }, cached: true, design };

	await beforeBuild();
	const build = await buildProgram(code);
	if (!build?.ok) {
		throw new CadForgeError('rebuild_failed', 'These values do not make a valid part. Try values closer to the original.', 422, build?.error || null);
	}
	const files = await uploadArtifacts(`cad/${design.id}/v/${key}`, build.artifacts);
	const variant = await saveVariant({ designId: design.id, key, values: applied, metrics: build.metrics, files, adjustments: build.adjustments || [] });
	if (!variant) throw new CadForgeError('save_failed', 'The part rebuilt but could not be saved. Try again.', 500);
	return { variant: { ...variant, url: designUrl(design.id, key) }, cached: false, design };
}

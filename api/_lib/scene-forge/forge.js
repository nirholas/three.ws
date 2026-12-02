// Scene Forge: sentence → three-live scene script → compiled, rendered,
// exported 3D scene.
//
// The same agentic loop as CAD Forge (api/_lib/cad/forge.js), run server-side:
// a model writes the script, workers/three-live compiles it in a sandbox, and
// the compiler's real TL diagnostics go back to the model for repair until the
// scene compiles and exports. A scene only reaches the user once the compiler
// has accepted it and produced its GLB, so nothing shown is a guess.
//
// A script that compiles but draws a flagged scene (meshes off-screen,
// floating, unlit, duplicated) gets one polish round; the compiled build is
// kept as the answer if the polish does not improve it or cannot run.
//
// The writer is the CAD model ladder (api/_lib/cad/writer.js) under the
// spend-ledger tool name 'scene-forge'. The builder is the worker at
// GCP_THREE_LIVE_URL (api/_lib/scene-forge/worker.js).

import { writeCad } from '../cad/writer.js';
import { SceneForgeError, buildScene } from './worker.js';
import { SCENE_SYSTEM, extractScript, generateMessage, parseSceneMeta, refineMessage, repairMessage } from './prompt.js';

export { SceneForgeError };

export const MAX_REPAIRS = 3;
// The whole scene (every write and build) must finish inside one request.
export const FORGE_BUDGET_MS = 270_000;
const WRITER_MAX_TOKENS = 6_000;
// A repair needs a write and a build; without this much left it cannot land.
const REPAIR_MIN_MS = 40_000;
const POLISH_MIN_MS = 70_000;

// Compiled-but-flawed: schema and spatial warnings the model can act on.
// Accessibility contrast hints (TL6xx) and info-level notes are shown on the
// page but never cost the user a repair round.
const POLISH_CODES = /^TL(2\d\d|30[1-6])$/;

export function polishDiagnostics(validation) {
	return (validation?.diagnostics || []).filter((d) => d?.severity === 'warning' && POLISH_CODES.test(String(d.code)));
}

/** What went wrong with a build, in the shape repairMessage takes. */
export function buildProblem(build) {
	if (build?.stage === 'convert') {
		return { kind: 'export', message: build.error || 'GLB export failed.', diagnostics: build.validation?.diagnostics || [] };
	}
	const diagnostics = build?.validation?.diagnostics || [];
	const firstError = diagnostics.find((d) => d?.severity === 'error');
	return { kind: 'compile', message: firstError?.message || build?.error || 'The script did not compile.', diagnostics };
}

async function writeScript({ user, track, deadline }) {
	let completion;
	try {
		completion = await writeCad({ system: SCENE_SYSTEM, user, deadline, track, tool: 'scene-forge', maxTokens: WRITER_MAX_TOKENS });
	} catch (err) {
		if (err?.status === 429) throw new SceneForgeError('rate_limited', err.message, 429);
		throw new SceneForgeError('writer_unavailable', 'The scene writer is busy. Try again in a moment.', 503, err?.message);
	}
	return { code: extractScript(completion?.text), model: completion?.model || null, provider: completion?.provider || null };
}

function titleFromPrompt(prompt) {
	const words = String(prompt).trim().split(/\s+/).slice(0, 6).join(' ');
	return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 80) || 'Untitled scene';
}

/**
 * Write, build and repair until the compiler accepts and exports the scene.
 *
 * @param {object} opts
 * @param {string} opts.prompt              what the user asked for
 * @param {string} [opts.baseCode]          an existing script to refine
 * @param {(event: object) => void} [opts.onEvent]  progress: writing, building, repairing, polishing, built
 * @param {object} [opts.track]             spend-ledger attribution
 * @returns {Promise<{ code, title, summary, build, attempts, model, provider }>}
 */
export async function forgeScene({ prompt, baseCode = null, onEvent = () => {}, track = {}, buildImpl = buildScene, writeImpl = writeScript, budgetMs = FORGE_BUDGET_MS }) {
	const deadline = Date.now() + budgetMs;
	const firstMessage = () => (baseCode ? refineMessage(prompt, baseCode) : generateMessage(prompt));
	onEvent({ stage: 'writing', attempt: 1 });
	let written = await writeImpl({ user: firstMessage(), track, deadline });
	const attempts = [];
	let fallback = null;

	const finished = (w, build, tries) => {
		const meta = parseSceneMeta(w.code);
		return {
			code: w.code,
			title: meta.title || titleFromPrompt(prompt),
			summary: meta.summary,
			build,
			attempts: tries,
			model: w.model,
			provider: w.provider,
		};
	};

	for (let attempt = 1; attempt <= MAX_REPAIRS + 1; attempt++) {
		if (!written.code) {
			attempts.push({ attempt, problem: { kind: 'writer', message: 'The writer returned no script.', diagnostics: [] } });
		} else {
			onEvent({ stage: 'building', attempt });
			const build = await buildImpl(written.code);
			if (build?.ok) {
				const scene = finished(written, build, [...attempts, { attempt, ok: true }]);
				const flaws = polishDiagnostics(build.validation);
				// A polish round only when it can still land and only once: the
				// compiled build stays the answer if the rewrite is no better.
				if (flaws.length && !fallback && attempt <= MAX_REPAIRS && deadline - Date.now() > POLISH_MIN_MS) {
					fallback = scene;
					const problem = { kind: 'quality', message: flaws[0].message, diagnostics: flaws };
					attempts.push({ attempt, problem });
					onEvent({ stage: 'polishing', attempt: attempt + 1, diagnostics: flaws.slice(0, 6) });
					try {
						written = await writeImpl({ user: repairMessage({ request: prompt, code: written.code, problem }), track, deadline });
					} catch {
						onEvent({ stage: 'built', attempt });
						return scene;
					}
					continue;
				}
				// The polished rewrite must not come back with more flaws than the
				// build it replaces.
				if (fallback && flaws.length > polishDiagnostics(fallback.build.validation).length) {
					onEvent({ stage: 'built', attempt: fallback.attempts.length });
					return { ...fallback, attempts: [...attempts, { attempt, ok: true, kept: 'earlier' }] };
				}
				onEvent({ stage: 'built', attempt });
				return scene;
			}
			attempts.push({ attempt, problem: buildProblem(build) });
		}
		// A polish rewrite that broke the script is dropped, not repaired: the
		// compiled scene it was polishing is already a good answer.
		if (fallback) break;
		if (attempt > MAX_REPAIRS || deadline - Date.now() < REPAIR_MIN_MS) break;
		const last = attempts[attempts.length - 1].problem;
		onEvent({ stage: 'repairing', attempt: attempt + 1, problem: { kind: last.kind, message: String(last.message).split('\n')[0].slice(0, 300) } });
		try {
			written = written.code
				? await writeImpl({ user: repairMessage({ request: prompt, code: written.code, problem: last }), track, deadline })
				: await writeImpl({ user: firstMessage(), track, deadline });
		} catch (err) {
			if (err instanceof SceneForgeError) throw err;
			throw new SceneForgeError('writer_unavailable', 'The scene writer is busy. Try again in a moment.', 503, err?.message);
		}
	}

	if (fallback) {
		onEvent({ stage: 'built', attempt: fallback.attempts.length });
		return { ...fallback, attempts };
	}
	const last = attempts[attempts.length - 1]?.problem;
	throw new SceneForgeError(
		'scene_failed',
		'The scene could not be compiled after several attempts. Try describing it more concretely (subject, parts, setting).',
		422,
		{ attempts, lastProblem: last ? { kind: last.kind, message: String(last.message).split('\n')[0] } : null },
	);
}

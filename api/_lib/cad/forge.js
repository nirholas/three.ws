// CAD Forge: sentence or photos → build123d program → real B-rep design.
//
// The agentic CAD loop, run server-side: a model writes the program,
// workers/cad-forge builds it in a sandbox, and when the kernel rejects it
// the real error (kind, message, failing line) goes back to the
// model for a repair round. A design only ever reaches the user once the
// geometry kernel has accepted it, so nothing shown is a guess.
//
// The program writer is the CAD model ladder (api/_lib/cad/writer.js), which
// ends in the platform LLM chain. Two builders run the program and answer
// alike: the worker at GCP_CAD_FORGE_URL (`cloudrun`) and an E2B microVM per
// build (`e2b`, api/_lib/cad/e2b-builder.js). buildProgram tries them in
// CAD_FORGE_BUILDERS order (default cloudrun, then e2b) and moves on only when
// a builder could not run the build at all.

import { writeCad } from './writer.js';
import { parseDesign, withForm } from '../../../src/cad/params.js';
import { cadSystem, extractProgram, generateMessage, refineMessage, repairMessage, reviewMessage } from './prompt.js';
import { CadForgeError } from './errors.js';
import { PASS_SCORE, reviewObject } from './review.js';
import { buildOnE2B, cadE2bConfigured } from './e2b-builder.js';

export { CadForgeError };

export const MAX_REPAIRS = 3;
// An object is several pieces, so its program runs longer than a part's.
const OBJECT_MAX_TOKENS = 7_000;
// How many times an object is looked at and, if it is wrong, rewritten.
const MAX_REVIEWS = 3;
const BUILD_TIMEOUT_MS = 95_000;
// The whole design (every write and build) must finish inside one request.
export const FORGE_BUDGET_MS = 270_000;
// A caller that gets no bytes until the answer (plain JSON, MCP) is cut off by
// Cloudflare after about 100 s, so its design has to finish sooner: fewer
// review rounds, and the best version so far when the time is up.
export const SYNC_BUDGET_MS = 90_000;
// A rewrite of something that already built is worth starting with this much left.
const REWORK_MIN_MS = 45_000;

export const CAD_BUILDERS = Object.freeze(['cloudrun', 'e2b']);

function cloudRunConfigured() {
	return Boolean(process.env.GCP_CAD_FORGE_URL && workerKey());
}

/** The builders this deployment can use, in the order buildProgram tries them. */
export function cadBuilderOrder() {
	const configured = { cloudrun: cloudRunConfigured(), e2b: cadE2bConfigured() };
	const asked = String(process.env.CAD_FORGE_BUILDERS || CAD_BUILDERS.join(','))
		.split(',')
		.map((b) => b.trim().toLowerCase())
		.filter((b) => CAD_BUILDERS.includes(b));
	return [...new Set(asked)].filter((b) => configured[b]);
}

export function cadWorkerConfigured() {
	return cadBuilderOrder().length > 0;
}

function workerKey() {
	return process.env.CAD_FORGE_KEY || process.env.GCP_RECONSTRUCTION_KEY || '';
}

/**
 * Build a program. Resolves to the builder's verdict, either
 * { ok:true, metrics, artifacts } or { ok:false, error }, plus `builder`
 * (which one ran it) and `builder_ms`. A verdict is never retried: a program
 * the kernel rejects is the program's failure. Only a builder that could not
 * run the build hands it to the next one; when none can, the last builder's
 * CadForgeError is thrown.
 */
export async function buildProgram(code, { fetchImpl = fetch, e2bImpl = buildOnE2B } = {}) {
	const order = cadBuilderOrder();
	if (!order.length) {
		throw new CadForgeError('unconfigured', 'The CAD builder is not configured on this deployment.', 503);
	}
	let lastErr = null;
	for (const builder of order) {
		try {
			return builder === 'e2b' ? await e2bImpl(code) : await buildOnCloudRun(code, fetchImpl);
		} catch (err) {
			if (!(err instanceof CadForgeError)) throw err;
			lastErr = err;
		}
	}
	throw lastErr;
}

async function buildOnCloudRun(code, fetchImpl) {
	const base = process.env.GCP_CAD_FORGE_URL.replace(/\/+$/, '');
	const started = Date.now();
	let res;
	try {
		res = await fetchImpl(`${base}/build`, {
			method: 'POST',
			headers: { authorization: `Bearer ${workerKey()}`, 'content-type': 'application/json' },
			body: JSON.stringify({ code }),
			signal: AbortSignal.timeout(BUILD_TIMEOUT_MS),
		});
	} catch (err) {
		throw new CadForgeError('builder_unreachable', 'The CAD builder did not respond. Try again in a moment.', 503, err?.message);
	}
	if (!res.ok) {
		const text = await res.text().catch(() => '');
		throw new CadForgeError('builder_failed', 'The CAD builder could not run this build. Try again in a moment.', 503, `${res.status} ${text.slice(0, 200)}`);
	}
	return { ...(await res.json()), builder: 'cloudrun', builder_ms: Date.now() - started };
}

async function writeProgram({ user, form, track, deadline }) {
	let completion;
	try {
		completion = await writeCad({ system: cadSystem(form), user, deadline, track, ...(form === 'object' ? { maxTokens: OBJECT_MAX_TOKENS } : {}) });
	} catch (err) {
		if (err?.status === 429) throw new CadForgeError('rate_limited', err.message, 429);
		throw new CadForgeError('writer_unavailable', 'The CAD program writer is busy. Try again in a moment.', 503, err?.message);
	}
	const code = extractProgram(completion?.text);
	return { code, model: completion?.model || null, provider: completion?.provider || null };
}

/**
 * What is disconnected in a build the kernel accepted, as an error the writer
 * can act on, or null. A part should be one solid. An object is meant to be
 * several, so there only the pieces that touch nothing are a fault; the worker
 * names them.
 */
export function disconnectedError(metrics, form) {
	if (form === 'object') {
		const floating = Array.isArray(metrics?.floating) ? metrics.floating : [];
		if (!floating.length) return null;
		const names = floating.slice(0, 8).map((n) => `"${n}"`).join(', ');
		return { kind: 'result', message: `${names} ${floating.length === 1 ? 'floats' : 'float'} free: nothing touches ${floating.length === 1 ? 'it' : 'them'}. Recompute the position from the constants that size its neighbour and sink the joint 1 to 2 mm into it. Leave the other pieces as they are.`, line: null };
	}
	const solids = metrics?.solids || 1;
	if (solids < 2) return null;
	return { kind: 'result', message: `The part built as ${solids} separate solids that do not touch. Unless the request asked for separate pieces, every feature must overlap or touch the main body so it is one connected solid.`, line: null };
}

/**
 * Write, build and repair until the kernel accepts the design.
 *
 * @param {object} opts
 * @param {string} opts.prompt           what the user asked for (or the brief read from their photos)
 * @param {'part'|'object'} [opts.form]  one solid, or several coloured pieces
 * @param {{imageBase64:string, mimeType:string}|null} [opts.reference]  a photo of the real object, for the review
 * @param {string} [opts.baseCode]       an existing program to refine
 * @param {(event: object) => void} [opts.onEvent]  progress: writing, building, reviewing, repairing, built
 * @param {object} [opts.track]          spend-ledger attribution
 * @returns {Promise<{ code, title, summary, params, build, attempts, model, provider }>}
 */
export async function forgeDesign({ prompt, form = 'part', reference = null, baseCode = null, onEvent = () => {}, track = {}, buildImpl = buildProgram, writeImpl = writeProgram, reviewImpl = reviewObject, budgetMs = FORGE_BUDGET_MS }) {
	const deadline = Date.now() + budgetMs;
	// The form line is part of the program, so it is set here whatever the model wrote.
	const write = async (user) => {
		const out = await writeImpl({ user, form, track, deadline });
		return out.code ? { ...out, code: withForm(out.code, form) } : out;
	};
	onEvent({ stage: 'writing', attempt: 1 });
	let written = await write(baseCode ? refineMessage(prompt, baseCode) : generateMessage(prompt));
	const attempts = [];
	let fallback = null;
	// Objects only: the best-looking build so far, and how often we have looked.
	let best = null;
	let reviews = 0;
	const finished = (w, build, tries) => {
		const meta = parseDesign(w.code);
		return {
			code: w.code,
			title: meta.title || titleFromPrompt(prompt),
			summary: meta.summary,
			params: meta.params,
			build,
			attempts: tries,
			model: w.model,
			provider: w.provider,
		};
	};

	for (let attempt = 1; attempt <= MAX_REPAIRS + 1; attempt++) {
		if (!written.code) {
			attempts.push({ attempt, error: { kind: 'writer', message: 'The writer returned no program.' } });
		} else {
			onEvent({ stage: 'building', attempt });
			const build = await buildImpl(written.code);
			if (build?.ok) {
				const design = finished(written, build, [...attempts, { attempt, ok: true }]);
				if (form === 'object') {
					onEvent({ stage: 'reviewing', attempt });
					reviews++;
					const look = await reviewImpl({ glb: build.artifacts?.glb, request: prompt, pieces: build.metrics?.pieces, reference, track, deadlineMs: deadline - Date.now() });
					const loose = disconnectedError(build.metrics, form);
					const problems = [loose?.message, ...(look && look.score < PASS_SCORE ? look.problems : [])].filter(Boolean);
					// A loose piece costs as much as a clear flaw; an unjudged build
					// ranks as a pass, because nothing is known against it.
					const score = (look?.score ?? PASS_SCORE) - (loose ? 3 : 0);
					if (!best || score > best.score) best = { design, score, build };
					const more = problems.length && reviews < MAX_REVIEWS && attempt <= MAX_REPAIRS && deadline - Date.now() > REWORK_MIN_MS;
					if (!more) break;
					const error = { kind: 'review', message: problems.join(' '), line: null };
					attempts.push({ attempt, error });
					onEvent({ stage: 'repairing', attempt: attempt + 1, error });
					try {
						written = await write(reviewMessage({ request: prompt, code: written.code, problems, pieces: build.metrics?.pieces }));
					} catch {
						break;
					}
					continue;
				}
				// Solids that never touch are almost always a feature left floating
				// (a lip modeled beside the plate instead of on it). Ask once for a
				// connected design, keeping this build as the answer if the request
				// really meant several bodies or the repair fails.
				const error = disconnectedError(build.metrics, form);
				if (error && !fallback && attempt <= MAX_REPAIRS && deadline - Date.now() > 60_000) {
					fallback = design;
					attempts.push({ attempt, error });
					onEvent({ stage: 'repairing', attempt: attempt + 1, error });
					try {
						written = await write(repairMessage({ request: prompt, code: written.code, error }));
					} catch {
						onEvent({ stage: 'built', attempt, builder: build.builder || null, builder_ms: build.builder_ms ?? null });
						return design;
					}
					continue;
				}
				onEvent({ stage: 'built', attempt, builder: build.builder || null, builder_ms: build.builder_ms ?? null });
				return design;
			}
			attempts.push({ attempt, error: build?.error || { kind: 'unknown', message: 'Build failed.' } });
		}
		// A repair needs a write and a build; without ~40 s left it cannot land.
		if (attempt > MAX_REPAIRS || deadline - Date.now() < 40_000) break;
		const last = attempts[attempts.length - 1].error;
		onEvent({ stage: 'repairing', attempt: attempt + 1, error: last });
		try {
			written = written.code
				? await write(repairMessage({ request: prompt, code: written.code, error: last }))
				: await write(baseCode ? refineMessage(prompt, baseCode) : generateMessage(prompt));
		} catch (err) {
			// A part the kernel already accepted is never thrown away because a
			// later repair round could not reach a writer.
			if (fallback || best) break;
			throw err;
		}
	}

	if (best) {
		onEvent({ stage: 'built', attempt: best.design.attempts.length, builder: best.build.builder || null, builder_ms: best.build.builder_ms ?? null });
		return { ...best.design, attempts: attempts.length >= best.design.attempts.length ? attempts : best.design.attempts };
	}
	if (fallback) {
		onEvent({ stage: 'built', attempt: fallback.attempts.length, builder: fallback.build.builder || null, builder_ms: fallback.build.builder_ms ?? null });
		return { ...fallback, attempts };
	}
	const last = attempts[attempts.length - 1]?.error;
	throw new CadForgeError(
		'design_failed',
		'The part could not be built after several attempts. Try describing it more concretely (shape, key dimensions, features).',
		422,
		{ attempts, lastError: last },
	);
}

function titleFromPrompt(prompt) {
	const words = String(prompt).trim().split(/\s+/).slice(0, 5).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

// CAD Forge: sentence → build123d program → real B-rep part.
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
import { parseDesign } from '../../../src/cad/params.js';
import { CAD_SYSTEM, extractProgram, generateMessage, refineMessage, repairMessage } from './prompt.js';
import { CadForgeError } from './errors.js';
import { buildOnE2B, cadE2bConfigured } from './e2b-builder.js';

export { CadForgeError };

export const MAX_REPAIRS = 3;
const BUILD_TIMEOUT_MS = 95_000;
// The whole design (every write and build) must finish inside one request.
export const FORGE_BUDGET_MS = 270_000;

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

async function writeProgram({ user, track, deadline }) {
	let completion;
	try {
		completion = await writeCad({ system: CAD_SYSTEM, user, deadline, track });
	} catch (err) {
		if (err?.status === 429) throw new CadForgeError('rate_limited', err.message, 429);
		throw new CadForgeError('writer_unavailable', 'The CAD program writer is busy. Try again in a moment.', 503, err?.message);
	}
	const code = extractProgram(completion?.text);
	return { code, model: completion?.model || null, provider: completion?.provider || null };
}

/**
 * Write, build and repair until the kernel accepts the design.
 *
 * @param {object} opts
 * @param {string} opts.prompt           what the user asked for
 * @param {string} [opts.baseCode]       an existing program to refine
 * @param {(event: object) => void} [opts.onEvent]  progress: writing, building, repairing
 * @param {object} [opts.track]          spend-ledger attribution
 * @returns {Promise<{ code, title, summary, params, build, attempts, model, provider }>}
 */
export async function forgeDesign({ prompt, baseCode = null, onEvent = () => {}, track = {}, buildImpl = buildProgram, writeImpl = writeProgram, budgetMs = FORGE_BUDGET_MS }) {
	const deadline = Date.now() + budgetMs;
	onEvent({ stage: 'writing', attempt: 1 });
	let written = await writeImpl({ user: baseCode ? refineMessage(prompt, baseCode) : generateMessage(prompt), track, deadline });
	const attempts = [];
	let fallback = null;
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
				// Several solids that never touch are almost always a feature left
				// floating (a lip modeled beside the plate instead of on it). Ask
				// once for a connected part, keeping this build as the answer if
				// the request really meant several bodies or the repair fails.
				const solids = build.metrics?.solids || 1;
				if (solids > 1 && !fallback && attempt <= MAX_REPAIRS && deadline - Date.now() > 60_000) {
					fallback = design;
					const error = { kind: 'result', message: `The part built as ${solids} separate solids that do not touch. Unless the request asked for separate pieces, every feature must overlap or touch the main body so it is one connected solid.`, line: null };
					attempts.push({ attempt, error });
					onEvent({ stage: 'repairing', attempt: attempt + 1, error });
					try {
						written = await writeImpl({ user: repairMessage({ request: prompt, code: written.code, error }), track, deadline });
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
				? await writeImpl({ user: repairMessage({ request: prompt, code: written.code, error: last }), track, deadline })
				: await writeImpl({ user: baseCode ? refineMessage(prompt, baseCode) : generateMessage(prompt), track, deadline });
		} catch (err) {
			// A part the kernel already accepted is never thrown away because a
			// later repair round could not reach a writer.
			if (fallback) break;
			throw err;
		}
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

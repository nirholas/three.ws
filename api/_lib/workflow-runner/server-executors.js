// Forge Workflows on the server: what each node does when a saved workflow
// runs headless (POST /api/workflows/<id>/run, the run_workflow MCP tool).
//
// Same node names, same input and output shapes as the page's executors
// (src/forge-workflows/executors.js), so a graph behaves the same in both
// places. The differences are the ones a server forces:
//
//   - Submit, then return. A step that starts a GPU job (Generate, Auto-rig,
//     Remesh, Segment, Stylize, Game-ready) submits it, keeps the job id in the
//     step's scratch, and throws PendingStep. The next advance polls the job
//     once and finishes the step when it is done. No request outlives the
//     server's timeout and nothing needs a cron (api/forge-batch.js is the
//     precedent).
//   - Every call goes to this deployment's own public endpoint with the run
//     owner's credential forwarded, so each step passes the same gates, spends
//     the same allowance and lands in the same "My creations" list as it would
//     from the page. A submit carries an idempotency key kept in scratch before
//     the request leaves, so a resend after a crash collects the job the first
//     send started instead of starting (and charging) a second one.
//   - A wait the server states (a place in line, a busy provider) becomes a
//     pending step with a retry time, tried again on a later advance, never a
//     sleep inside a request.
//   - The Image nodes (image-steps.js) answer within one request; a stated
//     provider wait becomes a pending step like any other.
//   - Preview passes its model to the run's outputs. Export returns the GLB
//     link, the FBX the Game-ready step made, or a server conversion through
//     the remesh worker for STL, OBJ and PLY. Video renders through Grok
//     cinematic only; the on-device engine and "Your GPU (Modly)" run only in
//     a browser and are refused.

import { randomUUID } from 'node:crypto';
import { StepError } from '../../../src/forge-workflows/runner.js';
import { classifySubmit } from '../../forge-batch.js';
import { videoPlan, heroClipRequest, grokUnavailable, videoFilename, HERO_CLIP_ENDPOINT } from '../../../src/forge-workflows/video.js';
import { createServerImageExecutors } from './image-steps.js';

const SUBMIT_TIMEOUT_MS = 90_000;
const POLL_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 30_000;
// Same ceiling as the page (src/forge-workflows/executors.js JOB_TIMEOUT_MS).
export const JOB_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_WAIT_S = 15;
const MAX_WAIT_S = 30 * 60;
const MAX_REFUSALS = 5;
const POLL_EVERY_S = 5;

/**
 * A step whose work continues on a later advance: a job is running, or the
 * server stated a wait. Not a failure; the run stays running.
 */
export class PendingStep extends StepError {
	constructor(label, { retryAt = 0, progress = null } = {}) {
		super(label, { code: 'pending' });
		this.name = 'PendingStep';
		this.pending = true;
		this.retryAt = retryAt;
		this.progressInfo = progress;
	}
}

export const VIDEO_DEVICE_MESSAGE =
	'Rendering a video on your device runs only in a browser, on /forge/workflows. Set this step\'s Engine to Grok cinematic to render it by API or MCP.';
export const VIDEO_GROK_UNAVAILABLE_MESSAGE =
	'Grok video is not available on three.ws right now, and the on-device fallback needs a browser. Run this workflow on /forge/workflows to render the clip on your device.';

export const MODLY_SERVER_MESSAGE =
	'Your GPU (Modly) runs only in a browser, on /forge/workflows. Pick a cloud engine for this step to run the workflow by API or MCP.';

// ── Plumbing ────────────────────────────────────────────────────────────────

function withTimeout(signal, ms) {
	const timeout = AbortSignal.timeout(ms);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * The HTTP client every executor uses: this deployment's origin plus the run
 * owner's forwarded credential headers. Built per advance, never stored.
 * @param {{ origin: string, headers?: object, fetchImpl?: typeof fetch }} o
 */
export function createApiClient({ origin, headers = {}, fetchImpl = globalThis.fetch }) {
	const base = String(origin || '').replace(/\/$/, '');
	return {
		origin: base,
		absolute(url) {
			if (typeof url !== 'string' || !url) return url;
			return url.startsWith('/') ? `${base}${url}` : url;
		},
		async request(path, { method = 'GET', body, signal, timeoutMs = POLL_TIMEOUT_MS, extraHeaders = {} } = {}) {
			let res;
			try {
				res = await fetchImpl(`${base}${path}`, {
					method,
					headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
					body: body !== undefined ? JSON.stringify(body) : undefined,
					signal: withTimeout(signal, timeoutMs),
				});
			} catch (err) {
				if (signal?.aborted) throw err;
				const e = new StepError('Could not reach three.ws for this step. It is tried again on the next check.', { code: 'network' });
				e.transport = true;
				throw e;
			}
			const data = await res.json().catch(() => ({}));
			return { res, data };
		},
	};
}

function safeText(v) {
	if (typeof v !== 'string') return '';
	const t = v.trim();
	if (!t || t.length > 300 || /https?:\/\/|\bat\s+\S+\s*\(|Error:|stack/i.test(t)) return '';
	return t;
}

/** A non-2xx answer as the error the step card shows. */
export function errorFromResponse(res, data, what) {
	const status = Number(res?.status) || 0;
	const code = typeof data?.error === 'string' ? data.error : '';
	const server = safeText(data?.message) || safeText(data?.error_description);
	if (status === 401) {
		return new StepError(server || `Sign in to use ${what}: the run's credential was not accepted. Send a valid three.ws API key as the bearer token.`, {
			code: 'auth',
			action: { label: 'API keys', href: '/dashboard/api-keys' },
		});
	}
	if (status === 402 && code === 'three_hold_required') {
		return new StepError(server || `${what} at this quality is a $THREE holder perk. Hold $THREE, or set the step to Draft or Standard.`, {
			code: 'hold_required',
			actions: [{ label: 'Holder perks', href: '/three' }],
		});
	}
	if (status === 403 && code === 'insufficient_scope') {
		return new StepError(`${what} needs a key with the avatars:write scope.`, { code });
	}
	return new StepError(server || `${what} was refused (HTTP ${status}${code ? `, ${code}` : ''}).`, { code: code || `http_${status}` });
}

/** The sentence for a job whose poll came back failed. Worker text is screened. */
export function jobFailedMessage(what, text) {
	const safe = safeText(text);
	if (safe) return `${what} failed: ${safe}`;
	return `${what} failed. The engine stopped before it finished. Run the workflow again, or pick another engine for this step.`;
}

function waitSeconds(data, res) {
	const stated = Number(data?.retry_after ?? data?.check_again_seconds ?? res?.headers?.get?.('retry-after'));
	return Math.min(MAX_WAIT_S, Number.isFinite(stated) && stated > 0 ? Math.ceil(stated) : DEFAULT_WAIT_S);
}

function allowanceMessage(data) {
	const when = data?.reset_at
		? ` It resets at ${new Date(data.reset_at).toUTCString()}.`
		: data?.retry_after
			? ` It frees up in about ${Math.max(1, Math.round(Number(data.retry_after) / 60))} min.`
			: '';
	return `Your generation allowance is used up, so this step was not started.${when} Run the workflow again then.`;
}

function meshFrom(prev, url, extra = {}) {
	return { url, filename: prev?.filename || 'forge-model.glb', prompt: prev?.prompt || null, creationId: null, ...extra };
}

function requireMesh(mesh, api) {
	if (!mesh?.url && !mesh?.publicUrl) throw new StepError('No model arrived from the previous step.', { code: 'no_input' });
	return api.absolute(mesh.publicUrl || mesh.url);
}

// ── The job lifecycle every GPU step shares ─────────────────────────────────

/**
 * Submit once, then poll on later advances.
 * @param {object} ctx      executor context (scratch, saveScratch, api, signal, now)
 * @param {object} job
 * @param {string} job.what           the step's name for sentences
 * @param {string} job.submitPath     POST target
 * @param {object} job.body           POST body
 * @param {(id:string)=>string} job.pollPath
 * @param {(d:object)=>string|null} job.pick   the finished model URL in an answer
 * @param {boolean} [job.generation]  /api/forge semantics (lines, allowance)
 * @param {(d:object)=>object} [job.unwrap]  read an envelope ({ data: {...} }) as the job answer
 * @param {(res:Response, d:object)=>Error|null} [job.refused]  a step-specific reading of a refusal
 * @returns {Promise<object>} the finished job answer
 */
export async function runJob(ctx, { what, submitPath, body, pollPath, pick, generation = false, unwrap = (d) => d, refused = () => null }) {
	const { api, signal, scratch, saveScratch } = ctx;
	const now = ctx.now();

	if (!scratch.job_id) {
		if (scratch.retry_at && now < scratch.retry_at) {
			throw new PendingStep(scratch.wait_label || 'Waiting for its turn', { retryAt: scratch.retry_at });
		}
		if (!scratch.submit_key) {
			scratch.submit_key = `workflow-step.${randomUUID()}`;
			await saveScratch(scratch);
		}
		const { res, data: raw } = await api.request(submitPath, {
			method: 'POST',
			body,
			signal,
			timeoutMs: SUBMIT_TIMEOUT_MS,
			extraHeaders: { 'idempotency-key': scratch.submit_key },
		});
		const data = res.ok ? unwrap(raw) || {} : raw;
		const kind = generation ? classifySubmit(res.status, data) : res.ok ? 'accepted' : res.status === 409 && data?.error === 'idempotency_in_progress' ? 'collect' : 'failed';
		if (kind === 'accepted') {
			const url = pick(data);
			if (data.status === 'done' && url) return data;
			if (!data.job_id) throw new StepError(safeText(data.message) || `${what} did not return a job.`, { code: 'no_job' });
			Object.assign(scratch, { job_id: data.job_id, submitted_at: now, eta_seconds: Number(data.eta_seconds) || null, submit_answer: { creation_id: data.creation_id || null, backend: data.backend || null, preview_image_url: data.preview_image_url || null } });
			delete scratch.retry_at;
			delete scratch.wait_label;
			await saveScratch(scratch);
			throw new PendingStep('Queued for a GPU', { progress: { label: 'Queued for a GPU', pct: 0, eta: scratch.eta_seconds } });
		}
		if (kind === 'collect') {
			scratch.retry_at = now + Math.max(1, Math.ceil(Number(data.retry_after) || 2)) * 1000;
			scratch.wait_label = `${what} is still being started. Collecting it in a moment.`;
			await saveScratch(scratch);
			throw new PendingStep(scratch.wait_label, { retryAt: scratch.retry_at });
		}
		const own = refused(res, data);
		if (own) throw own;
		if (kind === 'allowance') throw new StepError(allowanceMessage(data), { code: 'allowance_reached' });
		if (kind === 'line' || kind === 'refused') {
			scratch.refusals = (scratch.refusals || 0) + (kind === 'refused' ? 1 : 0);
			if (scratch.refusals >= MAX_REFUSALS) {
				throw new StepError(`${what} was turned away ${MAX_REFUSALS} times because three.ws is busy. Run the workflow again in a few minutes.`, { code: 'busy' });
			}
			const wait = waitSeconds(data, res);
			scratch.retry_at = now + wait * 1000;
			scratch.wait_label =
				kind === 'line'
					? `Holding a place in line${data.position ? ` (number ${data.position})` : ''}. Tried again in about ${wait}s.`
					: `three.ws is busy. Tried again in about ${wait}s.`;
			await saveScratch(scratch);
			throw new PendingStep(scratch.wait_label, { retryAt: scratch.retry_at });
		}
		throw errorFromResponse(res, data, what);
	}

	if (now - (scratch.submitted_at || now) > JOB_TIMEOUT_MS) {
		throw new StepError(`${what} did not finish within ${Math.round(JOB_TIMEOUT_MS / 60000)} minutes. Run the workflow again.`, { code: 'timeout' });
	}
	let res, data;
	try {
		({ res, data } = await api.request(pollPath(scratch.job_id), { signal }));
		if (res.ok) data = unwrap(data) || {};
	} catch (err) {
		if (err?.transport) throw new PendingStep('Connection unstable, still waiting', { retryAt: now + POLL_EVERY_S * 1000 });
		throw err;
	}
	if (res.status === 429) throw new PendingStep('Working', { retryAt: now + waitSeconds(data, res) * 1000 });
	// A 5xx without a status is the worker blinking; keep waiting.
	if (res.status >= 500 && !data?.status) throw new PendingStep('Working', { retryAt: now + POLL_EVERY_S * 1000 });
	if (!res.ok) throw errorFromResponse(res, data, what);
	if (data.status === 'failed') throw new StepError(jobFailedMessage(what, data.error || data.message), { code: 'job_failed' });
	const url = data.status === 'done' ? pick(data) : null;
	if (url) return data;
	const elapsed = Number.isFinite(data.elapsed_seconds) ? data.elapsed_seconds : Math.round((now - scratch.submitted_at) / 1000);
	const eta = Number(data.eta_seconds) || scratch.eta_seconds || 0;
	const pct = eta > 0 && elapsed <= eta ? Math.min(95, Math.round((elapsed / eta) * 100)) : null;
	const label = data.status === 'queued' ? 'Queued for a GPU' : 'Working';
	throw new PendingStep(label, { progress: { label, pct, estimate: pct != null, elapsed, eta: eta || null } });
}

// ── Executors ───────────────────────────────────────────────────────────────

export const SERVER_EXECUTORS = {
	...createServerImageExecutors({ PendingStep, errorFromResponse }),

	async prompt({ params }) {
		return { outputs: { text: String(params.text || '').trim() } };
	},

	async image({ params }) {
		const image = (params.images || [])[0];
		if (!image?.url) throw new StepError('Add a photo link first.', { code: 'no_input' });
		return { outputs: { image: { url: image.url, name: image.name } }, result: { image } };
	},

	async loadMesh({ params }) {
		const url = String(params.url || '').trim();
		if (!/^https:\/\//i.test(url)) throw new StepError('Add an https link to a .glb.', { code: 'no_input' });
		const mesh = { url, filename: (params.name || url.split('/').pop() || 'model.glb').replace(/[?#].*$/, ''), creationId: null };
		return { outputs: { mesh }, result: { mesh } };
	},

	async generate(ctx) {
		const { params, inputs } = ctx;
		if (params.engine === 'modly') throw new StepError(MODLY_SERVER_MESSAGE, { code: 'modly_browser_only' });
		const text = typeof inputs.prompt === 'string' ? inputs.prompt.trim() : '';
		const body = { tier: params.tier || 'draft', path: 'image' };
		if (params.engine && params.engine !== 'auto') body.backend = params.engine;
		if (params.mode === 'image') {
			if (!inputs.image?.url) throw new StepError('No photo arrived from the previous step.', { code: 'no_input' });
			body.image_urls = [inputs.image.url];
			if (text) body.prompt = text.slice(0, 1000);
		} else {
			if (!text) throw new StepError('The prompt is empty.', { code: 'no_input' });
			body.prompt = text.slice(0, 1000);
			body.director = true;
		}
		const done = await runJob(ctx, {
			what: 'Generation',
			submitPath: '/api/forge',
			body,
			pollPath: (id) => `/api/forge?job=${encodeURIComponent(id)}`,
			pick: (d) => d.glb_url || null,
			generation: true,
		});
		const first = ctx.scratch.submit_answer || {};
		const mesh = {
			url: done.glb_url,
			filename: 'forge-model.glb',
			creationId: done.creation_id || first.creation_id || null,
			jobId: ctx.scratch.job_id || done.job_id || null,
			backend: done.backend || first.backend || null,
			previewImageUrl: done.preview_image_url || first.preview_image_url || null,
			prompt: body.prompt || null,
		};
		return {
			outputs: { mesh },
			result: {
				mesh,
				note: mesh.creationId ? 'Saved to My creations automatically.' : '',
				links: mesh.creationId ? [{ label: 'Open model page', href: `/m/${encodeURIComponent(mesh.creationId)}` }] : [],
			},
		};
	},

	async rig(ctx) {
		const glbUrl = requireMesh(ctx.inputs.mesh, ctx.api);
		const done = await runJob(ctx, {
			what: 'Auto-rig',
			submitPath: '/api/forge?action=rig',
			body: { glb_url: glbUrl },
			pollPath: (id) => `/api/forge?job=${encodeURIComponent(id)}`,
			pick: (d) => d.glb_url || null,
		});
		const mesh = meshFrom(ctx.inputs.mesh, done.glb_url, { creationId: done.creation_id || null, rigged: true });
		return { outputs: { mesh }, result: { mesh, links: mesh.creationId ? [{ label: 'Open model page', href: `/m/${encodeURIComponent(mesh.creationId)}` }] : [] } };
	},

	async remesh(ctx) {
		const { params, inputs } = ctx;
		const body = { mesh_url: requireMesh(inputs.mesh, ctx.api), remesh_mode: params.mode, target_faces: Number(params.targetFaces), texture_size: Number(params.textureSize), output_format: 'glb' };
		if (params.mode === 'triangle') body.operation = params.operation;
		const done = await runJob(ctx, { what: 'Remesh', submitPath: '/api/forge-remesh', body, pollPath: (id) => `/api/forge-remesh?job=${encodeURIComponent(id)}`, pick: (d) => d.result_url || null });
		const mesh = meshFrom(inputs.mesh, done.result_url, { faceCount: done.face_count ?? null });
		return { outputs: { mesh }, result: { mesh, stats: done.face_count ? `${done.face_count.toLocaleString('en-US')} faces` : '' } };
	},

	async segment(ctx) {
		const { params, inputs } = ctx;
		const body = { mesh_url: requireMesh(inputs.mesh, ctx.api), method: params.method, max_parts: Number(params.maxParts) };
		const done = await runJob(ctx, { what: 'Segment', submitPath: '/api/forge-segment', body, pollPath: (id) => `/api/forge-segment?job=${encodeURIComponent(id)}`, pick: (d) => d.result_url || null });
		const mesh = meshFrom(inputs.mesh, done.result_url, { parts: done.parts || null });
		const count = done.part_count ?? done.parts?.length;
		return { outputs: { mesh }, result: { mesh, stats: count ? `${count} parts` : '' } };
	},

	async stylize(ctx) {
		const { params, inputs } = ctx;
		const body = { mesh_url: requireMesh(inputs.mesh, ctx.api), style: params.style, output_format: 'glb' };
		const done = await runJob(ctx, { what: 'Stylize', submitPath: '/api/forge-stylize', body, pollPath: (id) => `/api/forge-stylize?job=${encodeURIComponent(id)}`, pick: (d) => d.result_url || null });
		const mesh = meshFrom(inputs.mesh, done.result_url, { faceCount: done.face_count ?? null });
		return { outputs: { mesh }, result: { mesh, stats: done.face_count ? `${done.face_count.toLocaleString('en-US')} faces` : '' } };
	},

	async gameready(ctx) {
		const { params, inputs } = ctx;
		const body = { mesh_url: requireMesh(inputs.mesh, ctx.api), engine: params.engine || 'unity', topology: params.topology, poly_budget: Number(params.polyBudget), texture_size: Number(params.textureSize) };
		const done = await runJob(ctx, { what: 'Game-ready', submitPath: '/api/forge-gameready', body, pollPath: (id) => `/api/forge-gameready?job=${encodeURIComponent(id)}`, pick: (d) => d.outputs?.glb?.url || null });
		const mesh = meshFrom(inputs.mesh, done.outputs.glb.url, { fbxUrl: done.outputs?.fbx?.url || null, faceCount: done.face_count ?? null });
		const zip = done.outputs?.zip;
		const links = [
			...(zip?.url ? [{ label: 'Download package', href: zip.url }] : []),
			...(mesh.fbxUrl ? [{ label: 'Download FBX', href: mesh.fbxUrl }] : []),
		];
		return { outputs: { mesh }, result: { mesh, links, stats: done.face_count ? `${done.face_count.toLocaleString('en-US')} faces` : '' } };
	},

	async preview({ inputs }) {
		if (!inputs.mesh) throw new StepError('No model arrived to preview.', { code: 'no_input' });
		return { result: { mesh: inputs.mesh } };
	},

	async export(ctx) {
		const { params, inputs, iter } = ctx;
		const mesh = inputs.mesh;
		if (!mesh) throw new StepError('No model arrived to export.', { code: 'no_input' });
		const base = String(params.filename || 'forge-model').trim() + (iter != null ? `-${iter + 1}` : '');
		const format = params.format || 'glb';
		const filename = `${base}.${format}`;
		let href;
		if (format === 'glb') href = requireMesh(mesh, ctx.api);
		else if (format === 'fbx' && mesh.fbxUrl) href = mesh.fbxUrl;
		else {
			const done = await runJob(ctx, {
				what: `${format.toUpperCase()} conversion`,
				submitPath: '/api/forge-remesh',
				body: { mesh_url: requireMesh(mesh, ctx.api), operation: 'convert', remesh_mode: 'triangle', output_format: format },
				pollPath: (id) => `/api/forge-remesh?job=${encodeURIComponent(id)}`,
				pick: (d) => d.result_url || null,
			});
			href = done.result_url;
		}
		return { result: { download: { href, filename, format } } };
	},

	async video(ctx) {
		const { params, inputs, iter } = ctx;
		const mesh = inputs.mesh;
		if (!mesh) throw new StepError('No model arrived to film.', { code: 'no_input' });
		const plan = videoPlan(params);
		if (plan.engine !== 'grok') throw new StepError(VIDEO_DEVICE_MESSAGE, { code: 'video_browser_only' });
		const body = heroClipRequest({ glbUrl: requireMesh(mesh, ctx.api), plan, title: mesh.prompt || params.filename });
		const done = await runJob(ctx, {
			what: 'Grok video',
			submitPath: HERO_CLIP_ENDPOINT,
			body,
			pollPath: (id) => `${HERO_CLIP_ENDPOINT}?job=${encodeURIComponent(id)}`,
			pick: (d) => d.clip_url || null,
			unwrap: (d) => (d?.data ? { ...d.data, job_id: d.data.job || null } : d),
			refused: (res, data) => (grokUnavailable(res, data) ? new StepError(VIDEO_GROK_UNAVAILABLE_MESSAGE, { code: 'grok_video_unavailable' }) : null),
		});
		const filename = videoFilename(params.filename, plan.move, 'mp4', iter ?? null);
		return {
			result: {
				video: { url: done.clip_url, poster: done.poster || null, engine: 'grok' },
				download: { href: done.clip_url, filename, format: 'mp4' },
				stats: `Grok Imagine Video · ${done.duration ?? plan.seconds} s`,
				note: plan.grokNote,
				links: done.page_url ? [{ label: 'Open clip page', href: done.page_url }] : [],
			},
		};
	},

	async save(ctx) {
		const { params, inputs, api, signal } = ctx;
		const mesh = inputs.mesh;
		const glbUrl = requireMesh(mesh, api);
		const name = String(params.name || 'Forge workflow model').trim().slice(0, 80);
		if (params.destination === 'gallery') {
			const { res, data } = await api.request('/api/creations', {
				method: 'POST',
				body: { op: 'publish', prompt: (mesh.prompt || name).slice(0, 1000), glbUrl, title: name, previewImageUrl: mesh.previewImageUrl || undefined, backend: mesh.backend || undefined },
				signal,
				timeoutMs: WRITE_TIMEOUT_MS,
			});
			if (res.status === 400 && data.error === 'invalid_glb_url') {
				throw new StepError('The gallery only accepts models stored on three.ws. Add a Remesh or Save to library step instead.', { code: 'invalid_glb_url' });
			}
			if (!res.ok) throw errorFromResponse(res, data, 'Publishing');
			return { result: { saved: true, links: [{ label: 'View in gallery', href: '/creations' }] } };
		}
		const { res, data } = await api.request('/api/avatars/from-forge', {
			method: 'POST',
			body: { glb_url: glbUrl, name, visibility: params.visibility || 'unlisted', source_prompt: mesh.prompt || undefined, rigged: Boolean(mesh.rigged), tags: ['forge-workflow'] },
			signal,
			timeoutMs: WRITE_TIMEOUT_MS,
		});
		if (!res.ok) throw errorFromResponse(res, data, 'Saving');
		const href = data.view_url || (data.avatar?.id ? `/avatars/${data.avatar.id}` : '/dashboard');
		return { result: { saved: true, links: [{ label: 'Open in library', href }] } };
	},
};

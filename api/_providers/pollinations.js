// Pollinations image-to-3D: the hosted Sandflow models, free with a rate limit
// (one generation a minute per model, two a minute in total, per key).
// Because of that limit it is only ever a last resort behind our own lanes.
//
// Async: submit() asks for a job (`Prefer: respond-async`), status() polls it and,
// when it is finished, copies the GLB into our storage. Their result address needs
// our key, so it can never be handed to a browser.
//
// Licence: Dust's weights are CC BY-NC 4.0 and Pollinations' terms say to verify a
// model's licence before commercial use. Do not set the key in production until
// Sandflow has confirmed commercial use in writing.
//
// Env: POLLINATIONS_API_KEY, a secret key (sk_...) from enter.pollinations.ai/keys.
// Docs: https://github.com/pollinations/pollinations/blob/main/APIDOCS.md

import { isValidGlbHeader } from '../_lib/glb-inspect.js';

const API = 'https://gen.pollinations.ai';
// Best quality first. The limit is per model, so the second is worth asking when
// the first is busy. Only models that cost nothing belong here.
const FREE_MODELS = ['sandflow/dust-v1-9b', 'sandflow/sand3d-instant-v1'];
const SUBMIT_TIMEOUT_MS = 30_000;
const POLL_TIMEOUT_MS = 15_000;
// Their limit check runs after the job is accepted; a refused job fails within a second.
const SETTLE_MS = 1500;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_GLB_BYTES = 64 * 1024 * 1024;
const JOB_ID = /^[0-9a-f]{64}$/;
const CACHED_ID = /^cached-[0-9a-f-]{36}$/;

function fail(message, code, extra) {
	return Object.assign(new Error(message), { code, status: 502, provider: 'pollinations', ...extra });
}

function refused(status, detail) {
	return fail(`pollinations refused the job (${status}): ${String(detail || '').slice(0, 200)}`, status === 429 ? 'rate_limited' : 'provider_error', {
		providerStatus: status,
	});
}

async function storeGlb(res, name) {
	if (Number(res.headers.get('content-length')) > MAX_GLB_BYTES) throw fail('the finished model is too large', 'bad_artifact');
	const body = Buffer.from(await res.arrayBuffer());
	if (body.length > MAX_GLB_BYTES) throw fail('the finished model is too large', 'bad_artifact');
	if (!isValidGlbHeader(body)) throw fail('the finished file is not a 3D model', 'bad_artifact');
	const { putObject, cdnUrl } = await import('../_lib/r2.js');
	const key = `forge/pollinations/${name}.glb`;
	await putObject({ key, body, contentType: 'model/gltf-binary', metadata: { source: 'pollinations' } });
	return cdnUrl(key);
}

export function createRegenProvider({ apiKey = process.env.POLLINATIONS_API_KEY, settleMs = SETTLE_MS } = {}) {
	if (!apiKey) {
		throw Object.assign(new Error('POLLINATIONS_API_KEY is required for the pollinations provider'), {
			code: 'provider_unconfigured',
			status: 501,
		});
	}
	const auth = { authorization: `Bearer ${apiKey}` };

	const readJob = (id) => fetch(`${API}/v1/jobs/${id}`, { headers: auth, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });

	async function submitModel(model, { sourceUrl, params }) {
		const prompt = String(params?.prompt || '').trim().slice(0, 500) || 'the object in the image';
		let res;
		try {
			res = await fetch(`${API}/3d/${encodeURIComponent(prompt)}`, {
				method: 'POST',
				headers: { ...auth, 'content-type': 'application/json', prefer: 'respond-async' },
				body: JSON.stringify({ model, image: sourceUrl, ...(Number.isInteger(params?.seed) ? { seed: params.seed } : {}) }),
				signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
			});
		} catch (err) {
			throw fail(`pollinations is unreachable: ${err?.message}`, 'provider_unreachable');
		}
		if (res.status === 202) {
			const id = (await res.json().catch(() => null))?.id;
			if (!JOB_ID.test(id || '')) throw fail('pollinations accepted the job without an id', 'provider_error');
			await new Promise((resolve) => setTimeout(resolve, settleMs));
			const job = await readJob(id).then((r) => (r.ok ? r.json() : null)).catch(() => null);
			if (job?.status === 'failed') throw refused(job.error?.httpStatus, job.error?.message);
			return { extJobId: id };
		}
		// An answer they had cached comes back as the file itself. Asking again
		// through the job API is not possible, so it is stored and carried as done.
		if (res.ok) {
			const name = `cached-${globalThis.crypto.randomUUID()}`;
			await storeGlb(res, name);
			return { extJobId: name };
		}
		const detail = (await res.text().catch(() => '')).slice(0, 200);
		throw refused(res.status, detail);
	}

	return {
		async submit(request) {
			let last;
			for (const model of FREE_MODELS) {
				try {
					return await submitModel(model, request);
				} catch (err) {
					last = err;
					// Only a busy or briefly broken model is worth a second ask.
					if (err.providerStatus !== 429 && !(err.providerStatus >= 500)) break;
				}
			}
			throw last;
		},

		async status(jobId) {
			if (CACHED_ID.test(jobId || '')) {
				const { cdnUrl } = await import('../_lib/r2.js');
				return { status: 'done', resultGlbUrl: cdnUrl(`forge/pollinations/${jobId}.glb`) };
			}
			if (!JOB_ID.test(jobId || '')) return { status: 'failed', error: 'malformed pollinations job id' };
			// A network error throws: every caller reads that as still running.
			const res = await readJob(jobId);
			if (res.status === 404) return { status: 'failed', error: 'pollinations no longer has this job' };
			if (res.status === 401 || res.status === 403) return { status: 'failed', error: 'pollinations rejected the API key' };
			if (!res.ok) return { status: 'running' };
			const job = await res.json();
			if (job?.status === 'failed') {
				console.warn('[pollinations] job failed: %s', String(job.error?.message || 'no detail').slice(0, 200));
				return { status: 'failed', error: 'pollinations could not build this model' };
			}
			if (job?.status !== 'succeeded') return { status: 'running' };

			const file = await fetch(`${API}/v1/jobs/${jobId}/result`, { headers: auth, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
			if (!file.ok) return file.status === 404 ? { status: 'failed', error: 'the finished model expired' } : { status: 'running' };
			try {
				return { status: 'done', resultGlbUrl: await storeGlb(file, jobId) };
			} catch (err) {
				if (err.code === 'bad_artifact') return { status: 'failed', error: err.message };
				throw err;
			}
		},
	};
}

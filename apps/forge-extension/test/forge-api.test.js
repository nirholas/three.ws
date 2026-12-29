// The REST client, run with a stand-in fetch.

import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import {
	ForgeError,
	IMAGE_URL_MAX,
	PROMPT_MAX,
	READ_TIMEOUT_MS,
	SUBMIT_TIMEOUT_MS,
	buildSubmitBody,
	failureFor,
	getJob,
	imageUrlProblem,
	looksLikeApiKey,
	submitForge,
	verifyApiKey,
	viewerUrl,
} from '../src/forge-api.js';

const KEY = 'sk_live_synthetic0000test';

function reply(status, body) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fetchSequence(...answers) {
	const calls = [];
	const fn = mock.fn(async (url, init) => {
		calls.push({ url, init });
		const next = answers.shift();
		if (next instanceof Error) throw next;
		return next;
	});
	fn.calls = calls;
	return fn;
}

describe('imageUrlProblem', () => {
	it('accepts a public https image', () => {
		assert.equal(imageUrlProblem('https://three.ws/cdn/forge/refs/a.jpg'), null);
	});

	for (const [url, reason] of [
		['data:image/png;base64,AAAA', /embedded in the page/],
		['blob:https://example.com/1234', /only exists inside this tab/],
		['ftp://example.com/a.png', /public http\(s\) links/],
		['not a url', /no usable link/],
		['http://localhost:3000/a.png', /private network/],
		['http://192.168.1.4/a.png', /private network/],
		['http://10.0.0.2/a.png', /private network/],
		['http://172.20.1.1/a.png', /private network/],
		['http://printer.local/a.png', /private network/],
		['http://nas/a.png', /private network/],
		['http://app.localhost./a.png', /private network/],
		['http://127.1/a.png', /private network/],
		['http://169.254.1.1/a.png', /private network/],
		['http://100.64.0.1/a.png', /private network/],
		['http://[::1]/a.png', /private network/],
		['http://[fe80::1]/a.png', /private network/],
		['http://[fd12:3456::1]/a.png', /private network/],
		['http://[::ffff:192.168.0.1]/a.png', /private network/],
		['http://[::127.0.0.1]/a.png', /private network/],
		['http://[64:ff9b::7f00:1]/a.png', /private network/],
		['http://[ff02::1]/a.png', /private network/],
		['http://198.18.0.1/a.png', /private network/],
		['http://224.0.0.1/a.png', /private network/],
		['http://255.255.255.255/a.png', /private network/],
		['https://user:pass@example.com/a.png', /contains a login/],
	]) {
		it(`refuses ${url} with a readable reason`, () => {
			assert.match(imageUrlProblem(url), reason);
		});
	}

	it('refuses a link over the length limit', () => {
		const link = 'https://example.com/'.padEnd(IMAGE_URL_MAX, 'a');
		assert.equal(imageUrlProblem(link), null);
		assert.match(imageUrlProblem(`${link}a`), /too long/);
	});

	it('does not treat a public 172.x address outside the private range as private', () => {
		assert.equal(imageUrlProblem('http://172.32.0.1/a.png'), null);
	});

	it('accepts public IPv6 addresses and names that only look private', () => {
		for (const host of ['[2606:4700::1111]', '[fc::1]', '[::ffff:8.8.8.8]', '[64:ff9b::808:808]', '198.20.0.1', '223.255.255.1', 'local.example.com', '10.example.com']) {
			assert.equal(imageUrlProblem(`https://${host}/a.png`), null, host);
		}
	});
});

describe('buildSubmitBody', () => {
	it('builds the text body', () => {
		assert.deepEqual(buildSubmitBody({ prompt: '  a brass telescope  ', tier: 'high' }), {
			prompt: 'a brass telescope',
			path: 'image',
			tier: 'high',
			aspect_ratio: '1:1',
		});
	});

	it('falls back to draft for an unknown tier', () => {
		assert.equal(buildSubmitBody({ prompt: 'a chair', tier: 'ultra' }).tier, 'draft');
	});

	it('builds an image body and never sends a prompt with it', () => {
		const body = buildSubmitBody({ prompt: 'ignored', imageUrl: 'https://three.ws/a.jpg', tier: 'draft' });
		assert.deepEqual(body, { image_urls: ['https://three.ws/a.jpg'], tier: 'draft', aspect_ratio: '1:1' });
	});

	it('rejects prompts that are too short or too long', () => {
		assert.throws(() => buildSubmitBody({ prompt: 'ab' }), ForgeError);
		assert.throws(() => buildSubmitBody({ prompt: 'x'.repeat(PROMPT_MAX + 1) }), /under 1000/);
	});

	it('rejects an inline image with the invalid_image_url code', () => {
		try {
			buildSubmitBody({ imageUrl: 'data:image/png;base64,AAAA' });
			throw new Error('expected a ForgeError');
		} catch (err) {
			assert.equal(err.code, 'invalid_image_url');
		}
	});
});

describe('failureFor', () => {
	it('maps 401 to sign_in_required with a fix', () => {
		const err = failureFor(401, {});
		assert.equal(err.code, 'sign_in_required');
		assert.match(err.message, /dashboard\/api-keys/);
	});

	it('gives the reason for a 403, and blames the key only when there is none', () => {
		const refused = failureFor(403, { error: 'content_blocked', message: 'This prompt is not allowed.' });
		assert.equal(refused.message, 'This prompt is not allowed.');
		assert.equal(refused.code, 'content_blocked');
		assert.equal(failureFor(403, {}).code, 'sign_in_required');
	});

	it('adds a wait hint and retryAfterSeconds to a 429', () => {
		const err = failureFor(429, { error: 'rate_limited', retry_after: 42.2 });
		assert.equal(err.code, 'rate_limited');
		assert.equal(err.retryAfterSeconds, 42.2);
		assert.match(err.message, /about 43s/);
	});

	it('keeps a server message and says to try again on a 5xx', () => {
		const err = failureFor(500, { error: 'boom', message: 'The server is restarting.' });
		assert.equal(err.message, 'The server is restarting. Try again in a moment.');
	});

	it('names the status when the server gives no message', () => {
		assert.match(failureFor(400, {}).message, /HTTP 400/);
	});
});

describe('submitForge', () => {
	it('refuses to send without a key', async () => {
		const fetchImpl = fetchSequence();
		await assert.rejects(submitForge({ apiKey: '', prompt: 'a chair', fetchImpl }), { code: 'sign_in_required' });
		assert.equal(fetchImpl.mock.callCount(), 0);
	});

	it('posts with the bearer key and client id and returns the queued job', async () => {
		const fetchImpl = fetchSequence(
			reply(202, {
				job_id: 'job_1',
				creation_id: 'cr_1',
				status: 'queued',
				preview_image_url: 'https://three.ws/cdn/forge/p.png',
				eta_seconds: 70,
				backend: 'example',
			}),
		);
		const job = await submitForge({ apiKey: KEY, clientId: 'ext-forge-1', prompt: 'a chair', tier: 'draft', fetchImpl });
		assert.deepEqual(job, {
			jobId: 'job_1',
			glbUrl: null,
			creationId: 'cr_1',
			previewImageUrl: 'https://three.ws/cdn/forge/p.png',
			etaSeconds: 70,
			backend: 'example',
			mode: null,
		});
		const { url, init } = fetchImpl.calls[0];
		assert.equal(url, 'https://three.ws/api/forge');
		assert.equal(init.method, 'POST');
		assert.equal(init.headers.authorization, `Bearer ${KEY}`);
		assert.equal(init.headers['x-forge-client'], 'ext-forge-1');
		assert.deepEqual(JSON.parse(init.body), { prompt: 'a chair', path: 'image', tier: 'draft', aspect_ratio: '1:1' });
	});

	it('returns a cached result that is already done', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/forge/m.glb' }));
		const job = await submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl });
		assert.equal(job.glbUrl, 'https://three.ws/cdn/forge/m.glb');
		assert.equal(job.jobId, null);
	});

	it('waits out a short busy queue and then succeeds', async () => {
		const sleep = mock.fn(async () => {});
		const fetchImpl = fetchSequence(
			reply(429, { error: 'busy', retry_after: 5 }),
			reply(429, { error: 'busy', retry_after: 0.2 }),
			reply(202, { job_id: 'job_2', status: 'queued' }),
		);
		const job = await submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep });
		assert.equal(job.jobId, 'job_2');
		assert.deepEqual(sleep.mock.calls.map((c) => c.arguments[0]), [5000, 1000]);
	});

	it('reports a long rate limit at once instead of waiting', async () => {
		const sleep = mock.fn(async () => {});
		const fetchImpl = fetchSequence(reply(429, { error: 'rate_limited', retry_after: 600 }));
		await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep }), {
			code: 'rate_limited',
			retryAfterSeconds: 600,
		});
		assert.equal(sleep.mock.callCount(), 0);
	});

	it('stops retrying a busy queue after the retry budget', async () => {
		const sleep = mock.fn(async () => {});
		const busy = () => reply(429, { error: 'busy', retry_after: 1 });
		const fetchImpl = fetchSequence(busy(), busy(), busy(), busy());
		await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep }), { code: 'busy' });
		assert.equal(fetchImpl.mock.callCount(), 4);
	});

	it('turns a network failure into a readable error', async () => {
		const fetchImpl = fetchSequence(new TypeError('Failed to fetch'));
		await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl }), { code: 'network' });
	});

	it('refuses a success answer that carries no job', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'queued' }));
		await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl }), { code: 'no_job' });
	});
});

describe('getJob', () => {
	it('reads a queued job with its progress fields', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'queued', eta_remaining_seconds: 30, elapsed_seconds: 40 }));
		const job = await getJob({ jobId: 'job/1', fetchImpl });
		assert.equal(fetchImpl.calls[0].url, 'https://three.ws/api/forge?job=job%2F1');
		assert.partialDeepStrictEqual(job, { status: 'pending', etaRemainingSeconds: 30, elapsedSeconds: 40, serverStatus: 'queued' });
	});

	it('reads a finished job', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/forge/m.glb' }));
		assert.partialDeepStrictEqual(await getJob({ jobId: 'j', fetchImpl }), { status: 'done', glbUrl: 'https://three.ws/cdn/forge/m.glb', progress: 1 });
	});

	it('keeps a done answer without a GLB as pending', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done' }));
		assert.equal((await getJob({ jobId: 'j', fetchImpl })).status, 'pending');
	});

	it('carries the reason a job failed', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'failed', error: 'The image had no clear subject.' }));
		assert.partialDeepStrictEqual(await getJob({ jobId: 'j', fetchImpl }), {
			status: 'failed',
			error: 'The image had no clear subject.',
			code: 'generation_failed',
		});
	});

	it('prefers the readable message to the error code', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'failed', error: 'generation_failed', message: 'No clear subject.' }));
		assert.equal((await getJob({ jobId: 'j', fetchImpl })).error, 'No clear subject.');
	});

	for (const status of [408, 429, 500, 501, 502, 503, 504, 520, 524]) {
		it(`treats HTTP ${status} as still pending`, async () => {
			const fetchImpl = fetchSequence(reply(status, {}));
			assert.deepEqual(await getJob({ jobId: 'j', fetchImpl }), { status: 'pending', transient: true });
		});
	}

	it('treats a network failure as still pending', async () => {
		const fetchImpl = fetchSequence(new TypeError('Failed to fetch'));
		assert.deepEqual(await getJob({ jobId: 'j', fetchImpl }), { status: 'pending', transient: true });
	});

	it('fails a job three.ws no longer knows', async () => {
		const fetchImpl = fetchSequence(reply(404, { error: 'not_found', message: 'No such job.' }));
		assert.deepEqual(await getJob({ jobId: 'j', fetchImpl }), { status: 'failed', error: 'No such job.', code: 'not_found' });
	});
});

describe('verifyApiKey', () => {
	it('refuses something that is not a key without a request', async () => {
		const fetchImpl = fetchSequence();
		await assert.rejects(verifyApiKey({ apiKey: 'hello', fetchImpl }), { code: 'invalid_key' });
		assert.equal(fetchImpl.mock.callCount(), 0);
	});

	it('returns the account name for a live key', async () => {
		const fetchImpl = fetchSequence(reply(200, { user: { id: 'u1', display_name: 'Ada', handle: 'ada' } }));
		assert.deepEqual(await verifyApiKey({ apiKey: KEY, fetchImpl }), { id: 'u1', name: 'Ada' });
		assert.equal(fetchImpl.calls[0].url, 'https://three.ws/api/me');
		assert.equal(fetchImpl.calls[0].init.headers.authorization, `Bearer ${KEY}`);
	});

	it('falls back to the handle when there is no display name', async () => {
		const fetchImpl = fetchSequence(reply(200, { user: { id: 'u1', handle: 'ada' } }));
		assert.equal((await verifyApiKey({ apiKey: KEY, fetchImpl })).name, 'ada');
	});

	it('refuses a revoked key', async () => {
		const fetchImpl = fetchSequence(reply(401, { error: 'unauthorized' }));
		await assert.rejects(verifyApiKey({ apiKey: KEY, fetchImpl }), { code: 'invalid_key' });
	});
});

describe('an answer that breaks off', () => {
	const broken = (status, error) => ({
		...reply(status),
		json: async () => {
			throw error;
		},
	});
	const timeout = new DOMException('timed out', 'TimeoutError');
	const dropped = new TypeError('network error');

	it('says after a submit that the model may still be building', async () => {
		for (const [error, code] of [[timeout, 'timeout'], [dropped, 'interrupted']]) {
			await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl: fetchSequence(broken(200, error)) }), {
				code,
				message: /may still be building/,
			});
		}
	});

	it('does not blame the key', async () => {
		await assert.rejects(verifyApiKey({ apiKey: KEY, fetchImpl: fetchSequence(broken(200, dropped)) }), { code: 'network' });
	});

	it('leaves a job pending', async () => {
		assert.deepEqual(await getJob({ jobId: 'j', fetchImpl: fetchSequence(broken(200, timeout)) }), { status: 'pending', transient: true });
	});

	it('still reports the status of an error answer', async () => {
		const fetchImpl = fetchSequence(broken(400, new SyntaxError('not JSON')), broken(400, dropped));
		for (let i = 0; i < 2; i++) await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl }), { code: 'http_400' });
	});
});

describe('time limits', () => {
	// Records the limit a request asks for, then lets it run out at once.
	function withInstantTimeout(t) {
		const limits = [];
		t.mock.method(AbortSignal, 'timeout', (ms) => {
			limits.push(ms);
			return AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
		});
		return limits;
	}
	const hangingFetch = async (url, { signal } = {}) => {
		if (!signal) throw new Error('this request would hang forever');
		signal.throwIfAborted();
	};

	it('stops waiting for a submit and says the model may still be building', async (t) => {
		const limits = withInstantTimeout(t);
		await assert.rejects(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl: hangingFetch }), {
			code: 'timeout',
			message: /may still be building/,
		});
		assert.deepEqual(limits, [SUBMIT_TIMEOUT_MS]);
	});

	it('stops waiting for a poll or a key check', async (t) => {
		const limits = withInstantTimeout(t);
		assert.deepEqual(await getJob({ jobId: 'j', fetchImpl: hangingFetch }), { status: 'pending', transient: true });
		await assert.rejects(verifyApiKey({ apiKey: KEY, fetchImpl: hangingFetch }), { code: 'network' });
		assert.deepEqual(limits, [READ_TIMEOUT_MS, READ_TIMEOUT_MS]);
	});
});

describe('helpers', () => {
	it('builds an encoded viewer link', () => {
		assert.equal(viewerUrl('https://three.ws/cdn/forge/a b.glb'), 
			'https://three.ws/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fforge%2Fa%20b.glb',
		);
	});

	it('recognises key shapes', () => {
		assert.equal(looksLikeApiKey(KEY), true);
		assert.equal(looksLikeApiKey(' sk_test_abcdefgh12 '), true);
		assert.equal(looksLikeApiKey('sk_live_short'), false);
		assert.equal(looksLikeApiKey('pk_live_abcdefgh12'), false);
	});
});

// The three.ws Forge browser extension (extensions/forge): its REST client and
// its manifest. The client is exercised with an injected fetch that answers the
// way production /api/forge and /api/me answer (shapes captured from live runs
// of scripts/forge-extension-check.mjs).

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
	ForgeError,
	PROMPT_MAX,
	buildSubmitBody,
	failureFor,
	getJob,
	imageUrlProblem,
	looksLikeApiKey,
	submitForge,
	verifyApiKey,
	viewerUrl,
} from '../extensions/forge/forge-api.js';

const EXT = join(import.meta.dirname, '..', 'extensions', 'forge');
const KEY = 'sk_live_synthetic0000test';

function reply(status, body) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fetchSequence(...answers) {
	const calls = [];
	const fn = vi.fn(async (url, init) => {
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
		expect(imageUrlProblem('https://three.ws/cdn/forge/refs/a.jpg')).toBeNull();
	});

	it.each([
		['data:image/png;base64,AAAA', /embedded in the page/],
		['blob:https://example.com/1234', /only exists inside this tab/],
		['ftp://example.com/a.png', /public http\(s\) links/],
		['not a url', /no usable link/],
		['http://localhost:3000/a.png', /private network/],
		['http://192.168.1.4/a.png', /private network/],
		['http://10.0.0.2/a.png', /private network/],
		['http://172.20.1.1/a.png', /private network/],
		['http://printer.local/a.png', /private network/],
	])('refuses %s with a readable reason', (url, reason) => {
		expect(imageUrlProblem(url)).toMatch(reason);
	});

	it('does not treat a public 172.x address outside the private range as private', () => {
		expect(imageUrlProblem('http://172.32.0.1/a.png')).toBeNull();
	});
});

describe('buildSubmitBody', () => {
	it('builds the text body the free lane expects', () => {
		expect(buildSubmitBody({ prompt: '  a brass telescope  ', tier: 'high' })).toEqual({
			prompt: 'a brass telescope',
			path: 'image',
			tier: 'high',
			aspect_ratio: '1:1',
		});
	});

	it('falls back to draft for an unknown tier', () => {
		expect(buildSubmitBody({ prompt: 'a chair', tier: 'ultra' }).tier).toBe('draft');
	});

	it('builds an image body and never sends a prompt with it', () => {
		const body = buildSubmitBody({ prompt: 'ignored', imageUrl: 'https://three.ws/a.jpg', tier: 'draft' });
		expect(body).toEqual({ image_urls: ['https://three.ws/a.jpg'], tier: 'draft', aspect_ratio: '1:1' });
	});

	it('rejects prompts that are too short or too long', () => {
		expect(() => buildSubmitBody({ prompt: 'ab' })).toThrow(ForgeError);
		expect(() => buildSubmitBody({ prompt: 'x'.repeat(PROMPT_MAX + 1) })).toThrow(/under 1000/);
	});

	it('rejects an inline image with the invalid_image_url code', () => {
		try {
			buildSubmitBody({ imageUrl: 'data:image/png;base64,AAAA' });
			throw new Error('expected a ForgeError');
		} catch (err) {
			expect(err.code).toBe('invalid_image_url');
		}
	});
});

describe('failureFor', () => {
	it('maps 401 to sign_in_required with a fix', () => {
		const err = failureFor(401, {});
		expect(err.code).toBe('sign_in_required');
		expect(err.message).toMatch(/dashboard\/api-keys/);
	});

	it('adds a wait hint and retryAfterSeconds to a 429', () => {
		const err = failureFor(429, { error: 'rate_limited', retry_after: 42.2 });
		expect(err.code).toBe('rate_limited');
		expect(err.retryAfterSeconds).toBe(42.2);
		expect(err.message).toMatch(/about 43s/);
	});

	it('keeps a server message and says to try again on a 5xx', () => {
		const err = failureFor(500, { error: 'boom', message: 'The lane is restarting.' });
		expect(err.message).toBe('The lane is restarting. Try again in a moment.');
	});

	it('names the status when the server gives no message', () => {
		expect(failureFor(400, {}).message).toMatch(/HTTP 400/);
	});
});

describe('submitForge', () => {
	it('refuses to send without a key', async () => {
		const fetchImpl = fetchSequence();
		await expect(submitForge({ apiKey: '', prompt: 'a chair', fetchImpl })).rejects.toMatchObject({ code: 'sign_in_required' });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('posts with the bearer key and client id and returns the queued job', async () => {
		const fetchImpl = fetchSequence(
			reply(202, {
				job_id: 'job_1',
				creation_id: 'cr_1',
				status: 'queued',
				preview_image_url: 'https://three.ws/cdn/forge/p.png',
				eta_seconds: 70,
				backend: 'trellis_selfhost',
			}),
		);
		const job = await submitForge({ apiKey: KEY, clientId: 'ext-forge-1', prompt: 'a chair', tier: 'draft', fetchImpl });
		expect(job).toEqual({
			jobId: 'job_1',
			glbUrl: null,
			creationId: 'cr_1',
			previewImageUrl: 'https://three.ws/cdn/forge/p.png',
			etaSeconds: 70,
			backend: 'trellis_selfhost',
			mode: null,
		});
		const { url, init } = fetchImpl.calls[0];
		expect(url).toBe('https://three.ws/api/forge');
		expect(init.method).toBe('POST');
		expect(init.headers.authorization).toBe(`Bearer ${KEY}`);
		expect(init.headers['x-forge-client']).toBe('ext-forge-1');
		expect(JSON.parse(init.body)).toEqual({ prompt: 'a chair', path: 'image', tier: 'draft', aspect_ratio: '1:1' });
	});

	it('returns a cached result that is already done', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/forge/m.glb' }));
		const job = await submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl });
		expect(job.glbUrl).toBe('https://three.ws/cdn/forge/m.glb');
		expect(job.jobId).toBeNull();
	});

	it('waits out a short busy queue and then succeeds', async () => {
		const sleep = vi.fn(async () => {});
		const fetchImpl = fetchSequence(
			reply(429, { error: 'busy', retry_after: 5 }),
			reply(429, { error: 'busy', retry_after: 0.2 }),
			reply(202, { job_id: 'job_2', status: 'queued' }),
		);
		const job = await submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep });
		expect(job.jobId).toBe('job_2');
		expect(sleep.mock.calls.map((c) => c[0])).toEqual([5000, 1000]);
	});

	it('reports a long rate limit at once instead of waiting', async () => {
		const sleep = vi.fn(async () => {});
		const fetchImpl = fetchSequence(reply(429, { error: 'rate_limited', retry_after: 600 }));
		await expect(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep })).rejects.toMatchObject({
			code: 'rate_limited',
			retryAfterSeconds: 600,
		});
		expect(sleep).not.toHaveBeenCalled();
	});

	it('stops retrying a busy queue after the retry budget', async () => {
		const sleep = vi.fn(async () => {});
		const busy = () => reply(429, { error: 'busy', retry_after: 1 });
		const fetchImpl = fetchSequence(busy(), busy(), busy(), busy());
		await expect(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl, sleep })).rejects.toMatchObject({ code: 'busy' });
		expect(fetchImpl).toHaveBeenCalledTimes(4);
	});

	it('turns a network failure into a readable error', async () => {
		const fetchImpl = fetchSequence(new TypeError('Failed to fetch'));
		await expect(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl })).rejects.toMatchObject({ code: 'network' });
	});

	it('refuses a success answer that carries no job', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'queued' }));
		await expect(submitForge({ apiKey: KEY, prompt: 'a chair', fetchImpl })).rejects.toMatchObject({ code: 'no_job' });
	});
});

describe('getJob', () => {
	it('reads a queued job with its progress fields', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'queued', eta_remaining_seconds: 30, elapsed_seconds: 40 }));
		const job = await getJob({ jobId: 'job/1', fetchImpl });
		expect(fetchImpl.calls[0].url).toBe('https://three.ws/api/forge?job=job%2F1');
		expect(job).toMatchObject({ status: 'pending', etaRemainingSeconds: 30, elapsedSeconds: 40, serverStatus: 'queued' });
	});

	it('reads a finished job', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/forge/m.glb' }));
		expect(await getJob({ jobId: 'j', fetchImpl })).toMatchObject({ status: 'done', glbUrl: 'https://three.ws/cdn/forge/m.glb', progress: 1 });
	});

	it('keeps a done answer without a GLB as pending', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'done' }));
		expect((await getJob({ jobId: 'j', fetchImpl })).status).toBe('pending');
	});

	it('carries the reason a job failed', async () => {
		const fetchImpl = fetchSequence(reply(200, { status: 'failed', error: 'The image had no clear subject.' }));
		expect(await getJob({ jobId: 'j', fetchImpl })).toMatchObject({
			status: 'failed',
			error: 'The image had no clear subject.',
			code: 'generation_failed',
		});
	});

	it.each([429, 502, 503, 504])('treats HTTP %i as still pending', async (status) => {
		const fetchImpl = fetchSequence(reply(status, {}));
		expect(await getJob({ jobId: 'j', fetchImpl })).toEqual({ status: 'pending', transient: true });
	});

	it('treats a network failure as still pending', async () => {
		const fetchImpl = fetchSequence(new TypeError('Failed to fetch'));
		expect(await getJob({ jobId: 'j', fetchImpl })).toEqual({ status: 'pending', transient: true });
	});

	it('fails a job three.ws no longer knows', async () => {
		const fetchImpl = fetchSequence(reply(404, { error: 'not_found', message: 'No such job.' }));
		expect(await getJob({ jobId: 'j', fetchImpl })).toEqual({ status: 'failed', error: 'No such job.', code: 'not_found' });
	});
});

describe('verifyApiKey', () => {
	it('refuses something that is not a key without a request', async () => {
		const fetchImpl = fetchSequence();
		await expect(verifyApiKey({ apiKey: 'hello', fetchImpl })).rejects.toMatchObject({ code: 'invalid_key' });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('returns the account name for a live key', async () => {
		const fetchImpl = fetchSequence(reply(200, { user: { id: 'u1', display_name: 'Ada', handle: 'ada' } }));
		expect(await verifyApiKey({ apiKey: KEY, fetchImpl })).toEqual({ id: 'u1', name: 'Ada' });
		expect(fetchImpl.calls[0].url).toBe('https://three.ws/api/me');
		expect(fetchImpl.calls[0].init.headers.authorization).toBe(`Bearer ${KEY}`);
	});

	it('falls back to the handle when there is no display name', async () => {
		const fetchImpl = fetchSequence(reply(200, { user: { id: 'u1', handle: 'ada' } }));
		expect((await verifyApiKey({ apiKey: KEY, fetchImpl })).name).toBe('ada');
	});

	it('refuses a revoked key', async () => {
		const fetchImpl = fetchSequence(reply(401, { error: 'unauthorized' }));
		await expect(verifyApiKey({ apiKey: KEY, fetchImpl })).rejects.toMatchObject({ code: 'invalid_key' });
	});
});

describe('helpers', () => {
	it('builds an encoded viewer link', () => {
		expect(viewerUrl('https://three.ws/cdn/forge/a b.glb')).toBe(
			'https://three.ws/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fforge%2Fa%20b.glb',
		);
	});

	it('recognises key shapes', () => {
		expect(looksLikeApiKey(KEY)).toBe(true);
		expect(looksLikeApiKey(' sk_test_abcdefgh12 ')).toBe(true);
		expect(looksLikeApiKey('sk_live_short')).toBe(false);
		expect(looksLikeApiKey('pk_live_abcdefgh12')).toBe(false);
	});
});

describe('manifest', () => {
	const manifest = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8'));

	it('asks only for the permissions the store listing justifies', () => {
		expect([...manifest.permissions].sort()).toEqual(['alarms', 'contextMenus', 'notifications', 'storage']);
		expect(manifest.host_permissions).toEqual(['https://three.ws/*']);
		expect(manifest.content_scripts).toBeUndefined();
	});

	it('loads no remote code and allows only the wasm the meshopt decoder needs', () => {
		const csp = manifest.content_security_policy.extension_pages;
		expect(csp).toBe("script-src 'self' 'wasm-unsafe-eval'; object-src 'self'");
	});

	it('fits the Chrome Web Store field limits', () => {
		expect(manifest.manifest_version).toBe(3);
		expect(manifest.name.length).toBeLessThanOrEqual(75);
		expect(manifest.short_name.length).toBeLessThanOrEqual(12);
		expect(manifest.description.length).toBeLessThanOrEqual(132);
	});

	it('references only files that exist', () => {
		const files = [
			manifest.background.service_worker,
			manifest.action.default_popup,
			manifest.options_page,
			...Object.values(manifest.icons),
			...Object.values(manifest.action.default_icon || {}),
		];
		for (const file of files) expect(existsSync(join(EXT, file)), file).toBe(true);
	});
});

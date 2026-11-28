import { describe, expect, it } from 'vitest';
import { ThreeWsApi } from '../credentials/ThreeWsApi.credentials';
import {
	embedCode,
	getAsset,
	inspectModel,
	renderView,
	searchAssets,
	simplifyAsset,
} from '../nodes/ThreeWs/catalog';
import {
	failureFor,
	ForgeFailure,
	generateAvatar,
	getJob,
	normalizeBaseUrl,
	refineModel,
	sendWithBusyRetry,
	settle,
	SIGN_IN_MESSAGE,
	submitForge,
	submitRig,
	viewerUrl,
	type HttpOptions,
	type HttpRequest,
	type HttpResponse,
} from '../nodes/ThreeWs/forge';
import cachedFixture from './fixtures/forge-draft-cached.json';
import textFixture from './fixtures/forge-draft-text.json';
import rest from './fixtures/rest-recorded.json';

// Every body below is a real production response: forge-draft-* were recorded
// on 2026-11-04 (integrations/raycast/test/record-fixture.mjs), rest-recorded on
// 2026-11-28 against three.ws with a signed-in account.

const BASE = 'https://three.ws';
const ok = (body: unknown): HttpResponse => ({ statusCode: 200, body });

/** Replays responses in order and records every request the client sent. */
function replay(responses: HttpResponse[]) {
	const sent: HttpOptions[] = [];
	let i = 0;
	const http: HttpRequest = async (options) => {
		sent.push(options);
		return responses[Math.min(i++, responses.length - 1)];
	};
	return { http, sent };
}

function fakeClock() {
	let t = 0;
	const sleeps: number[] = [];
	return {
		sleeps,
		sleep: async (ms: number) => {
			sleeps.push(ms);
			t += ms;
		},
		now: () => t,
	};
}

const noSleep = async () => undefined;

describe('base URL and links', () => {
	it('defaults to three.ws and trims trailing slashes', () => {
		expect(normalizeBaseUrl(undefined)).toBe(BASE);
		expect(normalizeBaseUrl('  ')).toBe(BASE);
		expect(normalizeBaseUrl('http://localhost:3000///')).toBe('http://localhost:3000');
	});

	it('builds a viewer link with the GLB encoded', () => {
		expect(viewerUrl(BASE, 'https://x.test/a b.glb')).toBe(
			`${BASE}/viewer?src=${encodeURIComponent('https://x.test/a b.glb')}`,
		);
	});
});

describe('failureFor', () => {
	it('turns 401 and 403 into the sign-in explanation', () => {
		for (const status of [401, 403]) {
			const failure = failureFor(status, { error: 'unauthorized' });
			expect(failure.code).toBe('sign_in_required');
			expect(failure.message).toBe(SIGN_IN_MESSAGE);
		}
	});

	it('keeps the recorded busy message and its retry hint', () => {
		const failure = failureFor(429, rest.iterateBusy.body);
		expect(failure.code).toBe('busy');
		expect(failure.retryAfterSeconds).toBe(15);
		expect(failure.message).toContain("You're next");
		expect(failure.message).toContain('Wait about 15s');
	});

	it('tells the user to run again on a server error', () => {
		const failure = failureFor(502, Buffer.from('{"message":"Upstream timed out."}'));
		expect(failure.code).toBe('http_502');
		expect(failure.message).toBe('Upstream timed out. Run the node again in a moment.');
	});

	it('passes a 4xx explanation through unchanged', () => {
		const failure = failureFor(400, { error: 'invalid_prompt', message: 'Prompt is too long.' });
		expect(failure.code).toBe('invalid_prompt');
		expect(failure.message).toBe('Prompt is too long.');
	});
});

describe('busy retry', () => {
	it('waits out a short queue and then succeeds', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([
			{ statusCode: 429, body: rest.iterateBusy.body },
			ok(rest.rigSubmit.body),
		]);
		const response = await sendWithBusyRetry(
			http,
			{ method: 'POST', url: `${BASE}/api/forge` },
			clock.sleep,
		);
		expect(response.statusCode).toBe(200);
		expect(sent).toHaveLength(2);
		expect(clock.sleeps).toEqual([15000]);
	});

	it('reports a long wait at once instead of sleeping on a quota', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([{ statusCode: 429, body: { error: 'rate', retry_after: 600 } }]);
		const response = await sendWithBusyRetry(http, { method: 'POST', url: BASE }, clock.sleep);
		expect(response.statusCode).toBe(429);
		expect(sent).toHaveLength(1);
		expect(clock.sleeps).toEqual([]);
	});

	it('gives up after three retries', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([{ statusCode: 429, body: rest.iterateBusy.body }]);
		const response = await sendWithBusyRetry(http, { method: 'POST', url: BASE }, clock.sleep);
		expect(response.statusCode).toBe(429);
		expect(sent).toHaveLength(4);
	});
});

describe('Model > Generate', () => {
	it('sends the prompt on the image path with the workflow handle and idempotency key', async () => {
		const runTag = 'n8n-7-0-model-generate';
		const { http, sent } = replay([ok(textFixture.submit)]);
		const job = await submitForge(
			http,
			BASE,
			'n8n-wf1',
			{ prompt: ' a small wooden chair ', tier: 'draft' },
			noSleep,
			runTag,
		);
		expect(job.jobId).toBe(textFixture.submit.job_id);
		expect(sent[0].url).toBe(`${BASE}/api/forge`);
		expect(sent[0].body).toEqual({
			prompt: 'a small wooden chair',
			tier: 'draft',
			path: 'image',
			aspect_ratio: '1:1',
		});
		expect(sent[0].headers).toEqual({
			'x-forge-client': 'n8n-wf1',
			'idempotency-key': runTag,
		});
	});

	it('refuses a prompt shorter than 3 characters before calling three.ws', async () => {
		const { http, sent } = replay([ok({})]);
		await expect(
			submitForge(http, BASE, 'h', { prompt: 'a', tier: 'draft' }, noSleep),
		).rejects.toMatchObject({ code: 'invalid_prompt' });
		expect(sent).toHaveLength(0);
	});

	it('polls the recorded job until it is done', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([ok(textFixture.submit), ...textFixture.polls.map(ok)]);
		const job = await submitForge(http, BASE, 'h', { prompt: 'a chair', tier: 'draft' }, noSleep);
		const out = await settle(
			http,
			BASE,
			'h',
			job,
			{ wait: true, timeoutMs: 600000, ...clock },
			{ prompt: 'a chair' },
		);
		const last = textFixture.polls[textFixture.polls.length - 1];
		expect(out.status).toBe('done');
		expect(out.glbUrl).toBe(last.glb_url);
		expect(out.viewerUrl).toBe(viewerUrl(BASE, last.glb_url as string));
		expect(out.prompt).toBe('a chair');
		expect(out.jobId).toBe(textFixture.submit.job_id);
		expect(sent).toHaveLength(1 + textFixture.polls.length);
		expect(sent[1].url).toBe(
			`${BASE}/api/forge?job=${encodeURIComponent(textFixture.submit.job_id)}`,
		);
	});

	it('returns a cached model at once without polling', async () => {
		const { http, sent } = replay([ok(cachedFixture.submit)]);
		const job = await submitForge(http, BASE, 'h', { prompt: 'a chair', tier: 'draft' }, noSleep);
		const out = await settle(http, BASE, 'h', job, { wait: true, timeoutMs: 1000, sleep: noSleep });
		expect(out.status).toBe('done');
		expect(out.glbUrl).toBe(cachedFixture.submit.glb_url);
		expect(sent).toHaveLength(1);
	});

	it('hands back the job ID without waiting when Wait for Completion is off', async () => {
		const { http, sent } = replay([ok(textFixture.submit)]);
		const job = await submitForge(http, BASE, 'h', { prompt: 'a chair', tier: 'draft' }, noSleep);
		const out = await settle(http, BASE, 'h', job, { wait: false, timeoutMs: 0, sleep: noSleep });
		expect(out.status).toBe('pending');
		expect(out.jobId).toBe(textFixture.submit.job_id);
		expect(out.glbUrl).toBeNull();
		expect(sent).toHaveLength(1);
	});

	it('stops at the timeout and names the job to collect later', async () => {
		const clock = fakeClock();
		const { http } = replay([ok(textFixture.submit), ok(textFixture.polls[0])]);
		const job = await submitForge(http, BASE, 'h', { prompt: 'a chair', tier: 'draft' }, noSleep);
		const run = settle(http, BASE, 'h', job, { wait: true, timeoutMs: 20000, ...clock });
		await expect(run).rejects.toMatchObject({ code: 'timeout' });
		await expect(run).rejects.toThrow(textFixture.submit.job_id);
	});
});

describe('Model > Generate From Image', () => {
	it('sends the picture as image_urls and reads the recorded job', async () => {
		const { http, sent } = replay([ok(rest.imageSubmit.body)]);
		const job = await submitForge(
			http,
			BASE,
			'h',
			{ imageUrl: 'https://x.test/chair.png', tier: 'standard' },
			noSleep,
		);
		expect(job.jobId).toBe(rest.imageSubmit.body.job_id);
		expect(job.backend).toBe(rest.imageSubmit.body.backend);
		expect(sent[0].body).toEqual({
			image_urls: ['https://x.test/chair.png'],
			tier: 'standard',
			aspect_ratio: '1:1',
		});
	});

	it('collects the recorded image-to-3D model', async () => {
		const clock = fakeClock();
		const { http } = replay([ok(rest.imageSubmit.body), ok(rest.imageDone.body)]);
		const job = await submitForge(
			http,
			BASE,
			'h',
			{ imageUrl: 'https://x.test/chair.png', tier: 'standard' },
			noSleep,
		);
		const out = await settle(http, BASE, 'h', job, { wait: true, timeoutMs: 600000, ...clock });
		expect(out.status).toBe('done');
		expect(out.glbUrl).toBe(rest.imageDone.body.glb_url);
		expect(out.backend).toBe('trellis_selfhost');
	});

	it('rejects a non-http image', async () => {
		const { http } = replay([ok({})]);
		await expect(
			submitForge(http, BASE, 'h', { imageUrl: 'file:///etc/x.png', tier: 'standard' }, noSleep),
		).rejects.toMatchObject({ code: 'invalid_image_url' });
	});
});

describe('Model > Rig and Job > Get', () => {
	it('submits the recorded rig and collects the rigged GLB', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([ok(rest.rigSubmit.body), ok(rest.rigDone.body)]);
		const job = await submitRig(http, BASE, 'h', rest.rigSubmit.body.source_glb_url, noSleep);
		expect(job.etaSeconds).toBe(45);
		expect(sent[0].url).toBe(`${BASE}/api/forge?action=rig`);
		expect(sent[0].body).toEqual({ glb_url: rest.rigSubmit.body.source_glb_url });
		const out = await settle(http, BASE, 'h', job, { wait: true, timeoutMs: 600000, ...clock });
		expect(out.glbUrl).toBe(rest.rigDone.body.glb_url);
		expect(out.previewImageUrl).toBe(rest.rigDone.body.preview_image_url ?? null);
	});

	it('reads a busy gateway as still pending', async () => {
		const { http } = replay([{ statusCode: 503, body: 'Service Unavailable' }]);
		const state = await getJob(http, BASE, 'h', 'job-1');
		expect(state.status).toBe('pending');
	});

	it('explains a failed job', async () => {
		const { http } = replay([ok({ status: 'failed', error: 'The mesh came out empty.' })]);
		await expect(getJob(http, BASE, 'h', 'job-1')).rejects.toMatchObject({
			code: 'generation_failed',
			message: 'The mesh came out empty. Start a new one.',
		});
	});

	it('asks for the job ID when it is empty', async () => {
		const { http, sent } = replay([ok({})]);
		await expect(getJob(http, BASE, 'h', '')).rejects.toMatchObject({ code: 'missing_job' });
		expect(sent).toHaveLength(0);
	});
});

describe('Avatar > Generate', () => {
	it('forges a T-pose character on the high tier, then rigs it', async () => {
		const clock = fakeClock();
		const { http, sent } = replay([
			ok(cachedFixture.submit),
			ok(rest.rigSubmit.body),
			ok(rest.rigDone.body),
		]);
		const out = await generateAvatar(
			http,
			BASE,
			'h',
			{ prompt: 'a knight' },
			{ timeoutMs: 900000, idempotencyKey: 'k', ...clock },
		);
		expect(sent[0].body).toMatchObject({ prompt: 'a knight', tier: 'high', pose: 't' });
		expect(sent[1].body).toEqual({ glb_url: cachedFixture.submit.glb_url });
		expect(sent[1].headers?.['idempotency-key']).toBe('k-rig');
		expect(out.rigged).toBe(true);
		expect(out.glbUrl).toBe(rest.rigDone.body.glb_url);
		expect(out.meshUrl).toBe(cachedFixture.submit.glb_url);
		expect(out.prompt).toBe('a knight');
	});

	it('returns the static mesh with the reason when the rigger turns it down', async () => {
		const { http } = replay([
			ok(cachedFixture.submit),
			{
				statusCode: 422,
				body: { error: 'not_humanoid', message: 'This mesh has no arms and legs to rig.' },
			},
		]);
		const out = await generateAvatar(
			http,
			BASE,
			'h',
			{ prompt: 'a teapot' },
			{ timeoutMs: 900000, ...fakeClock() },
		);
		expect(out.rigged).toBe(false);
		expect(out.glbUrl).toBe(cachedFixture.submit.glb_url);
		expect(out.rigNote).toContain('This mesh has no arms and legs to rig.');
	});

	it('stops when the rig step finds no signed-in account', async () => {
		const { http } = replay([ok(cachedFixture.submit), { statusCode: 401, body: {} }]);
		await expect(
			generateAvatar(http, BASE, 'h', { prompt: 'a knight' }, { timeoutMs: 1000, ...fakeClock() }),
		).rejects.toMatchObject({ code: 'sign_in_required' });
	});
});

describe('Model > Refine', () => {
	const glbUrl = 'https://three.ws/cdn/forge/anon/c44df89a-661d-4cf2-be00-84af5307c99f.glb';

	it('returns the new version with its lineage', async () => {
		const { http, sent } = replay([
			ok({
				ok: true,
				kind: 'look',
				glbUrl: 'https://three.ws/cdn/forge/a/new.glb',
				viewerUrl: 'https://three.ws/viewer?src=new',
				prompt: 'a metallic wooden barrel',
				instruction: 'make it metallic',
				seed: 42,
				creationId: 'c1',
				lineage: [{ glbUrl }, { glbUrl: 'https://three.ws/cdn/forge/a/new.glb' }],
			}),
		]);
		const out = await refineModel(
			http,
			BASE,
			'h',
			{ glbUrl, instruction: 'make it metallic', parentPrompt: 'a wooden barrel', mode: 'auto' },
			noSleep,
		);
		expect(sent[0].url).toBe(`${BASE}/api/forge-iterate`);
		expect(sent[0].body).toEqual({
			glb_url: glbUrl,
			instruction: 'make it metallic',
			mode: 'auto',
			parent_prompt: 'a wooden barrel',
		});
		expect(out).toMatchObject({
			status: 'done',
			changeType: 'look',
			seed: 42,
			creationId: 'c1',
		});
		expect(out.versions).toHaveLength(2);
	});

	it('hands back the job when the server stops waiting', async () => {
		const { http } = replay([
			{ statusCode: 504, body: { error: 'timeout', job_id: 'job-9', creation_id: 'c9' } },
		]);
		const out = await refineModel(
			http,
			BASE,
			'h',
			{ glbUrl, instruction: 'make it taller', mode: 'shape' },
			noSleep,
		);
		expect(out.status).toBe('pending');
		expect(out.jobId).toBe('job-9');
	});

	it('reports the recorded busy answer once the queue does not clear', async () => {
		const { http, sent } = replay([{ statusCode: 429, body: rest.iterateBusy.body }]);
		await expect(
			refineModel(
				http,
				BASE,
				'h',
				{ glbUrl, instruction: 'make it taller', mode: 'shape' },
				noSleep,
			),
		).rejects.toMatchObject({ code: 'busy', retryAfterSeconds: 15 });
		expect(sent).toHaveLength(4);
	});

	it('needs an instruction unless asking for a variation', async () => {
		const { http } = replay([ok({})]);
		await expect(
			refineModel(http, BASE, 'h', { glbUrl, instruction: ' ', mode: 'auto' }, noSleep),
		).rejects.toMatchObject({ code: 'invalid_instruction' });
	});
});

describe('Asset operations against the recorded catalog', () => {
	it('searches with the filters as query parameters', async () => {
		const { http, sent } = replay([ok(rest.catalogSearch.body)]);
		const items = await searchAssets(http, BASE, {
			query: 'chair',
			kind: 'object',
			returnAll: false,
			limit: 3,
		});
		expect(items).toHaveLength(3);
		const url = new URL(sent[0].url);
		expect(url.pathname).toBe('/api/catalog');
		expect(url.searchParams.get('q')).toBe('chair');
		expect(url.searchParams.get('kind')).toBe('object');
		expect(url.searchParams.get('limit')).toBe('3');
	});

	it('follows next_offset when Return All is on', async () => {
		const page = rest.catalogSearch.body;
		const { http, sent } = replay([
			ok(page),
			ok({ ...page, offset: 3, next_offset: null, items: page.items.slice(0, 2) }),
		]);
		const items = await searchAssets(http, BASE, { query: 'chair', returnAll: true, limit: 0 });
		expect(items).toHaveLength(5);
		expect(new URL(sent[1].url).searchParams.get('offset')).toBe(String(page.next_offset));
	});

	it('simplifies an item to the fields a workflow uses', () => {
		const item = rest.catalogItem.body.item;
		expect(simplifyAsset(BASE, item, rest.catalogItem.body.links)).toEqual({
			id: 'object:ArmChair_01',
			title: 'Arm Chair 01',
			kind: 'object',
			license: 'CC0',
			categories: item.categories,
			tags: item.tags,
			glbUrl: item.url,
			viewerUrl: viewerUrl(BASE, item.url),
			thumbnailUrl: item.thumb,
			sizeBytes: item.bytes,
			arUrl: rest.catalogItem.body.links.ar,
		});
	});

	it('returns embed code for one framework or all of them', async () => {
		const { http } = replay([ok(rest.catalogItem.body)]);
		const detail = await getAsset(http, BASE, 'object:ArmChair_01');
		const one = embedCode(detail, 'model-viewer');
		expect(one).toHaveLength(1);
		expect(one[0].code).toBe(rest.catalogItem.body.snippets['model-viewer'].code);
		expect(embedCode(detail, 'all').map((s) => s.framework)).toEqual(
			rest.catalogItem.body.frameworks,
		);
		expect(() => embedCode(detail, 'unity')).toThrow(ForgeFailure);
	});

	it('asks for an asset ID when it is empty', async () => {
		const { http } = replay([ok({})]);
		await expect(getAsset(http, BASE, '')).rejects.toMatchObject({ code: 'missing_id' });
	});
});

describe('Model > Inspect', () => {
	it('reads the recorded report', async () => {
		const { http, sent } = replay([ok(rest.inspect.body)]);
		const report = await inspectModel(http, BASE, rest.inspect.body.url);
		expect(report.valid).toBe(true);
		expect(sent[0].url).toBe(
			`${BASE}/api/3d/inspect?url=${encodeURIComponent(rest.inspect.body.url)}`,
		);
	});

	it('renders a named view as PNG bytes with that camera', async () => {
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
		const { http, sent } = replay([{ statusCode: 200, body: new Uint8Array(png).buffer }]);
		const out = await renderView(http, BASE, 'https://x.test/a.glb', 'side', 256);
		expect(out.equals(png)).toBe(true);
		expect(sent[0]).toMatchObject({
			method: 'POST',
			url: `${BASE}/api/render/glb`,
			binary: true,
			body: { glbUrl: 'https://x.test/a.glb', width: 256, height: 256, azimuth: 90, elevation: 10 },
		});
	});

	it('reads a JSON error that arrived as bytes', async () => {
		const { http } = replay([
			{ statusCode: 429, body: Buffer.from('{"error":"rate_limited","retry_after":120}') },
		]);
		await expect(
			renderView(http, BASE, 'https://x.test/a.glb', 'front', 256),
		).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 120 });
	});
});

describe('credential', () => {
	it('sends the key as a bearer token and tests it against the usage summary', () => {
		const credential = new ThreeWsApi();
		expect(credential.authenticate).toEqual({
			type: 'generic',
			properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
		});
		expect(credential.test.request).toMatchObject({
			baseURL: 'https://three.ws',
			url: '/api/usage/summary',
			method: 'GET',
		});
	});
});

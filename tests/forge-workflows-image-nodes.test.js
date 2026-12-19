// @vitest-environment jsdom
//
// Forge Workflows' Image nodes: the request each one sends to
// POST /api/forge-image, the output it passes on (the same shape an uploaded
// photo gives, so Generate 3D asks for exactly the same thing), what the card
// shows, the mask painter's pixel rules, and the same nodes in the headless
// runner. fetch is the only boundary replaced.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ access: { eligible: false } })),
	getTierPass: vi.fn(async () => null),
	attachTierPass: vi.fn((h = {}) => h),
}));

const { imageStepBody, imageStepOutput, imageStepRefusal, maskBytes, IMAGE_NODE_IDS, catalogForCaller } = await import('../src/forge-workflows/image-nodes.js');
const { NODE_TYPES, PALETTE, nodeUnavailable, unavailableNote } = await import('../src/forge-workflows/node-types.js');
const { EXECUTORS } = await import('../src/forge-workflows/executors.js');
const { createResults } = await import('../src/forge-workflows/results.js');
const { maskCanvasSize, paintToMask, maskToPaint } = await import('../src/forge-workflows/mask-painter.js');
const { createServerImageExecutors } = await import('../api/_lib/workflow-runner/image-steps.js');
const { PendingStep, SERVER_EXECUTORS, errorFromResponse: serverErrorFromResponse } = await import('../api/_lib/workflow-runner/server-executors.js');

const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers(headers) });
const IMG = 'https://three.ws/cdn/forge/refs/aa11.png';
const UP = 'https://three.ws/cdn/forge/uploads/photo.png';
const MASK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const params = (type, over = {}) => ({ ...Object.fromEntries((NODE_TYPES[type].params || []).map((p) => [p.id, p.default])), ...over });
const STEP_OK = { image_url: IMG, engine: 'ladder', engine_label: 'Free image engines', model: 'pollinations/flux', width: 1024, height: 1024 };

describe('the registry', () => {
	it('puts the five Image nodes in their own palette group, after Inputs', () => {
		expect(IMAGE_NODE_IDS).toEqual(['textToImage', 'editImage', 'inpaint', 'upscale', 'guidedImage']);
		expect(PALETTE[1]).toMatchObject({ id: 'image', label: 'Image', types: IMAGE_NODE_IDS });
		for (const id of IMAGE_NODE_IDS) expect(NODE_TYPES[id].category).toBe('image');
	});

	it('marks the Grok nodes with the grok_image catalog tool and leaves the others always available', () => {
		expect(['editImage', 'inpaint', 'guidedImage'].map((t) => NODE_TYPES[t].tool)).toEqual(['grok_image', 'grok_image', 'grok_image']);
		expect(NODE_TYPES.textToImage.tool).toBeUndefined();
		expect(NODE_TYPES.upscale.tool).toBeUndefined();
	});

	it("judges the Grok nodes by the caller's own access, not the deployment's key", () => {
		const publicCatalog = { backends: [{ id: 'trellis_selfhost' }], tools: { grok_image: { label: 'Grok image editing', available: false }, remesh: { available: true } } };
		// A user with their own saved key: offered, although three.ws has no key.
		const byok = catalogForCaller(publicCatalog, true);
		expect(nodeUnavailable(NODE_TYPES.editImage, { catalog: byok })).toBe(false);
		expect(byok.backends).toBe(publicCatalog.backends);
		expect(byok.tools.remesh).toEqual({ available: true });
		// three.ws has a key but it does not serve this account: Offline, with where to save one.
		const notServed = catalogForCaller({ tools: { grok_image: { label: 'Grok image editing', available: true } } }, false);
		expect(nodeUnavailable(NODE_TYPES.inpaint, { catalog: notServed })).toBe(true);
		expect(NODE_TYPES.inpaint.unavailableReason).toMatch(/your own xAI key.*Provider keys at \/dashboard\/account/);
		expect(unavailableNote(NODE_TYPES.inpaint)).toBe(
			'This step runs on Grok with your own xAI key. Save one under Provider keys at /dashboard/account, or remove this step and link the next step to the image before it.',
		);
		// Unknown access or no catalog leaves things as they were.
		expect(catalogForCaller(publicCatalog, undefined)).toBe(publicCatalog);
		expect(catalogForCaller(null, true)).toBeNull();
	});

	it('says Upscale is a resize, not an AI upscaler, on the node itself', () => {
		expect(NODE_TYPES.upscale.blurb).toMatch(/not an AI upscaler/);
		expect(NODE_TYPES.upscale.summary({ scale: 4 })).toBe('Resize (not AI) · 4x');
	});
});

describe('request bodies', () => {
	it('Text to image sends the prompt, shape and engine, and a seed only when one is fixed', () => {
		expect(imageStepBody('textToImage', params('textToImage'), { prompt: '  a lantern ' })).toEqual({ op: 'generate', prompt: 'a lantern', aspect_ratio: '1:1', provider: 'auto' });
		expect(imageStepBody('textToImage', params('textToImage', { aspect: '16:9', provider: 'grok', seed: 42 }), { prompt: 'a lantern' })).toEqual({
			op: 'generate',
			prompt: 'a lantern',
			aspect_ratio: '16:9',
			provider: 'grok',
			seed: 42,
		});
	});

	it('Edit, Inpaint, Upscale and Guided send their images by role', () => {
		expect(imageStepBody('editImage', {}, { image: { url: IMG }, prompt: 'red cap' })).toEqual({ op: 'edit', prompt: 'red cap', image_url: IMG });
		expect(imageStepBody('inpaint', { mask: MASK }, { image: { url: IMG }, prompt: 'red cap' }, { maskUrl: UP })).toEqual({ op: 'inpaint', prompt: 'red cap', image_url: IMG, mask_url: UP });
		expect(imageStepBody('upscale', { scale: 4 }, { image: { url: IMG } })).toEqual({ op: 'upscale', image_url: IMG, scale: 4 });
		expect(imageStepBody('guidedImage', { aspect: '3:4' }, { guide: { url: UP }, image: { url: IMG }, prompt: 'knight' })).toEqual({
			op: 'guided',
			prompt: 'knight',
			guide_url: UP,
			image_url: IMG,
			aspect_ratio: '3:4',
		});
		expect(imageStepBody('guidedImage', { aspect: '1:1' }, { guide: { url: UP }, prompt: 'knight' })).not.toHaveProperty('image_url');
	});

	it('refuses a missing prompt, image or mask with a sentence the card can show', () => {
		expect(() => imageStepBody('textToImage', params('textToImage'), { prompt: ' ' })).toThrow(/prompt is empty/);
		expect(() => imageStepBody('editImage', {}, { prompt: 'x' })).toThrow(/No image arrived to edit/);
		expect(() => imageStepBody('inpaint', {}, { image: { url: IMG }, prompt: 'x' })).toThrow(/Paint the area/);
		expect(() => imageStepBody('upscale', { scale: 2 }, { image: { url: 'blob:abc' } })).toThrow(/No image arrived/);
	});

	it('reads a stored mask back to PNG bytes, and refuses anything else', () => {
		const bytes = maskBytes(MASK);
		expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
		expect(() => maskBytes('data:image/svg+xml;base64,PHN2Zz4=')).toThrow(/could not be read/);
	});
});

describe('page executors', () => {
	let calls;
	beforeEach(() => {
		vi.useFakeTimers();
		calls = [];
		global.fetch = vi.fn(async (url, init) => {
			const u = String(url);
			const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : null;
			calls.push({ url: u, method: init?.method || 'GET', body });
			if (u === '/api/forge-image') return reply(200, STEP_OK);
			if (u === '/api/forge-upload') return reply(200, { upload_url: 'https://storage.example/put', public_url: UP, method: 'PUT', headers: { 'content-type': 'image/png' } });
			if (u === 'https://storage.example/put') return reply(200, {});
			if (u === '/api/forge' && init?.method === 'POST') return reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/forge/out.glb', job_id: 'j1' });
			return reply(200, {});
		});
	});
	afterEach(() => vi.useRealTimers());

	const ctx = (over) => ({ params: {}, inputs: {}, signal: new AbortController().signal, progress: () => {}, iter: null, ...over });

	it('Text to image posts once and passes on the image in the uploaded-photo shape', async () => {
		const out = await EXECUTORS.textToImage(ctx({ params: params('textToImage'), inputs: { prompt: 'a lantern' } }));
		expect(calls.filter((c) => c.url === '/api/forge-image')).toEqual([{ url: '/api/forge-image', method: 'POST', body: { op: 'generate', prompt: 'a lantern', aspect_ratio: '1:1', provider: 'auto' } }]);
		expect(out.outputs.image).toEqual({ url: IMG, name: 'text-to-image.png' });
		expect(out.result).toMatchObject({ stats: '1024 × 1024 · Free image engines', links: [{ label: 'Download image', href: IMG, download: 'text-to-image.png' }] });
	});

	it('a Text to image output wired into Generate 3D makes the same request an uploaded photo does', async () => {
		const made = (await EXECUTORS.textToImage(ctx({ params: params('textToImage'), inputs: { prompt: 'a lantern' } }))).outputs.image;
		const uploaded = { url: IMG, name: 'photo.png' };
		const forgeBody = async (image) => {
			const before = calls.length;
			const p = EXECUTORS.generate(ctx({ params: { mode: 'image', engine: 'auto', tier: 'draft' }, inputs: { image, prompt: 'a lantern' } }));
			await vi.advanceTimersByTimeAsync(5000);
			await p;
			const { progress_id: _id, ...body } = calls.slice(before).find((c) => c.url === '/api/forge' && c.method === 'POST').body;
			return body;
		};
		const a = await forgeBody(made);
		const b = await forgeBody(uploaded);
		expect(a).toEqual(b);
		expect(a).toEqual({ tier: 'draft', path: 'image', image_urls: [IMG], prompt: 'a lantern' });
	});

	it('Inpaint uploads its painted mask once, then reuses the link', async () => {
		const run = () => EXECUTORS.inpaint(ctx({ params: { mask: MASK }, inputs: { image: { url: IMG }, prompt: 'red cap' } }));
		await run();
		await run();
		expect(calls.filter((c) => c.url === '/api/forge-upload')).toHaveLength(1);
		expect(calls.filter((c) => c.url === '/api/forge-image').map((c) => c.body.mask_url)).toEqual([UP, UP]);
	});

	it('tells the user xAI refused their saved key instead of calling Grok unavailable', () => {
		const err = imageStepRefusal({ status: 422 }, { error: 'xai_key_refused', retry: false, message: 'xAI refused your saved xAI key. Check or replace it under Provider keys at /dashboard/account.' });
		expect(err.message).toMatch(/refused your saved xAI key/);
		expect(err.code).toBe('xai_key_refused');
	});

	it('a node that needs Grok says so and offers no automatic retry', async () => {
		global.fetch = vi.fn(async () => reply(503, { error: 'image_unavailable', retry: false, message: 'Edit image needs Grok, which is not available on three.ws right now. Text to image and Upscale still work.' }));
		const err = await EXECUTORS.editImage(ctx({ inputs: { image: { url: IMG }, prompt: 'red cap' } })).catch((e) => e);
		expect(err.message).toMatch(/needs Grok/);
		expect(err.autoRetry).toBe(false);
		expect(err.retryAfter).toBe(0);
	});

	it('a paced image engine counts down and retries once on its own, as Generate 3D does', async () => {
		global.fetch = vi.fn(async () => reply(429, { error: 'rate_limited', queued: true, retry_after: 41 }, { 'retry-after': '41' }));
		const err = await EXECUTORS.textToImage(ctx({ params: params('textToImage'), inputs: { prompt: 'a lantern' } })).catch((e) => e);
		expect(err.retryAfter).toBe(41);
		expect(err.autoRetry).toBe(true);
	});

	it('the account\u2019s own allowance never retries on its own', async () => {
		global.fetch = vi.fn(async () => reply(429, { error: 'rate_limited', retry_after: 600 }, { 'ratelimit-limit': '60', 'retry-after': '600' }));
		const err = await EXECUTORS.upscale(ctx({ params: { scale: 2 }, inputs: { image: { url: IMG } } })).catch((e) => e);
		expect(err.autoRetry).toBe(false);
		expect(err.retryAfter).toBe(600);
	});

	it('shows the honest fallback note when Grok was asked for and the free engines drew it', async () => {
		global.fetch = vi.fn(async () => reply(200, { ...STEP_OK, notice: 'Grok is not available on three.ws right now, so the free image engines drew this.' }));
		const out = await EXECUTORS.textToImage(ctx({ params: params('textToImage', { provider: 'grok' }), inputs: { prompt: 'a lantern' } }));
		expect(out.result.note).toMatch(/free image engines drew this/);
	});
});

describe('the card', () => {
	function card(step, type = 'textToImage') {
		const node = { id: 'n1', type, params: {} };
		const results = createResults({ types: NODE_TYPES, getNode: () => node, stepsFor: () => [step], onRetry: () => {} });
		results.paint('n1');
		return results.hostFor('n1');
	}

	it('shows the picture, its size and engine, and a download for a finished image step', () => {
		const out = imageStepOutput('upscale', { ...STEP_OK, image_url: 'https://three.ws/cdn/forge/refs/b.jpg', width: 2048, height: 2048, engine_label: 'Resize (not AI)' });
		const host = card({ status: 'done', result: out.result }, 'upscale');
		const img = host.querySelector('img.fw-thumb');
		expect(img.getAttribute('src')).toBe('https://three.ws/cdn/forge/refs/b.jpg');
		expect(img.getAttribute('alt')).toBe('Image made by Upscale');
		expect(host.textContent).toContain('2048 × 2048 · Resize (not AI)');
		const dl = [...host.querySelectorAll('a')].find((a) => a.textContent.includes('Download image'));
		expect(dl.getAttribute('download')).toBe('upscaled-image.jpg');
	});

	it('shows a failed step\u2019s sentence with a Retry button', () => {
		const err = imageStepRefusal({ status: 422 }, { error: 'content_refused' });
		const host = card({ status: 'failed', error: { message: err.message } });
		expect(host.querySelector('[role="alert"]').textContent).toMatch(/declined this prompt/);
		expect(host.querySelector('button').textContent).toBe('Retry');
	});

	it('names each item of a For Each run in its own download', () => {
		expect(imageStepOutput('textToImage', STEP_OK, { iter: 2 }).outputs.image.name).toBe('text-to-image-3.png');
	});
});

describe('mask painter pixel rules', () => {
	it('fits the mask to the image, at most 512 px on the long edge', () => {
		expect(maskCanvasSize(1024, 1024)).toEqual({ width: 512, height: 512 });
		expect(maskCanvasSize(2048, 1024)).toEqual({ width: 512, height: 256 });
		expect(maskCanvasSize(300, 600)).toEqual({ width: 256, height: 512 });
		expect(maskCanvasSize(200, 400)).toEqual({ width: 200, height: 400 });
	});

	it('stores paint as opaque white on black, and reads it back as paint', () => {
		const paint = new Uint8ClampedArray([167, 139, 250, 255, 0, 0, 0, 0, 167, 139, 250, 40]);
		const mask = new Uint8ClampedArray(12);
		expect(paintToMask(paint, mask)).toBe(2);
		expect([...mask]).toEqual([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
		const back = new Uint8ClampedArray(12);
		maskToPaint(mask, back);
		expect([back[3], back[7], back[11]]).toEqual([255, 0, 255]);
	});
});

describe('headless runner', () => {
	const api = (answer) => {
		const sent = [];
		return {
			sent,
			origin: 'https://three.ws',
			absolute: (u) => u,
			async request(path, opts) {
				sent.push({ path, body: opts.body });
				return answer(path, opts);
			},
		};
	};
	const ctx = (client, over = {}) => {
		const scratch = {};
		return { params: {}, inputs: {}, signal: new AbortController().signal, api: client, scratch, saveScratch: vi.fn(async () => {}), now: () => 1_000_000, iter: null, ...over };
	};

	it('registers every Image node with the server runner', () => {
		for (const id of IMAGE_NODE_IDS) expect(typeof SERVER_EXECUTORS[id]).toBe('function');
	});

	it('runs Text to image in one request with the page\u2019s body and output', async () => {
		const client = api(() => ({ res: reply(200, STEP_OK), data: STEP_OK }));
		const out = await SERVER_EXECUTORS.textToImage(ctx(client, { params: params('textToImage'), inputs: { prompt: 'a lantern' } }));
		expect(client.sent).toEqual([{ path: '/api/forge-image', body: { op: 'generate', prompt: 'a lantern', aspect_ratio: '1:1', provider: 'auto' } }]);
		expect(out.outputs.image).toEqual({ url: IMG, name: 'text-to-image.png' });
	});

	it('stops waiting after five busy answers in a row and says so, instead of pending forever', async () => {
		const data = { error: 'provider_busy', retry_after: 30, message: 'The free image engines could not draw this right now. Try again shortly.' };
		const client = api(() => ({ res: reply(503, data), data }));
		let t = 1_000_000;
		const c = ctx(client, { params: params('textToImage'), inputs: { prompt: 'a lantern' }, now: () => t });
		const answers = [];
		for (let i = 0; i < 5; i++) {
			answers.push(await SERVER_EXECUTORS.textToImage(c).catch((e) => e));
			t += 31_000;
		}
		expect(answers.slice(0, 4).every((e) => e instanceof PendingStep)).toBe(true);
		expect(answers[4]).not.toBeInstanceOf(PendingStep);
		expect(answers[4].code).toBe('busy');
		expect(answers[4].message).toMatch(/Text to image was turned away 5 times/);
		expect(client.sent).toHaveLength(5);
	});

	it('turns a provider wait into a pending step with a retry time, never a sleep', async () => {
		const data = { error: 'rate_limited', queued: true, retry_after: 41 };
		const client = api(() => ({ res: reply(429, data), data }));
		const c = ctx(client, { params: params('textToImage'), inputs: { prompt: 'a lantern' } });
		const err = await SERVER_EXECUTORS.textToImage(c).catch((e) => e);
		expect(err).toBeInstanceOf(PendingStep);
		expect(err.retryAt).toBe(1_000_000 + 41_000);
		// The next advance before that time sends nothing.
		await SERVER_EXECUTORS.textToImage(c).catch((e) => e);
		expect(client.sent).toHaveLength(1);
	});

	it('fails a Grok node plainly when Grok is not available', async () => {
		const data = { error: 'image_unavailable', retry: false, message: 'Inpaint needs Grok, which is not available on three.ws right now. Text to image and Upscale still work.' };
		const client = api((path) => (path === '/api/forge-upload' ? { res: reply(200, {}), data: { upload_url: 'https://storage.example/put', public_url: UP } } : { res: reply(503, data), data }));
		const fetchImpl = vi.fn(async () => reply(200, {}));
		const executors = createServerImageExecutors({ PendingStep, errorFromResponse: serverErrorFromResponse, fetchImpl });
		const c = ctx(client, { params: { mask: MASK }, inputs: { image: { url: IMG }, prompt: 'red cap' } });
		const err = await executors.inpaint(c).catch((e) => e);
		expect(err.pending).toBeUndefined();
		expect(err.message).toMatch(/needs Grok/);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(c.scratch.mask_url).toBe(UP);
	});

	it('says when the account\u2019s own image allowance is used up', async () => {
		const data = { error: 'rate_limited', retry_after: 600 };
		const client = api(() => ({ res: reply(429, data), data }));
		const err = await SERVER_EXECUTORS.upscale(ctx(client, { params: { scale: 2 }, inputs: { image: { url: IMG } } })).catch((e) => e);
		expect(err.code).toBe('allowance_reached');
		expect(err.message).toMatch(/about 10 min/);
	});
});

describe('Inspector checks follow an edited setting', () => {
	// A setting saved without a full redraw (a typed prompt, a painted mask)
	// must still clear its own problem and enable Re-run from here; the mask
	// painter never redraws, so this is the only way a painted mask unblocks.
	it('clears the step\u2019s problem and enables Re-run from here as the setting is fixed', async () => {
		const { createInspector } = await import('../src/forge-workflows/inspector.js');
		const { preflight, blockingIssues } = await import('../src/forge-workflows/graph.js');
		let workflow = { kind: 'three.ws/forge-workflow', version: 1, name: 't', nodes: [{ id: 'p1', type: 'prompt', x: 0, y: 0, params: params('prompt') }], edges: [] };
		let issues = preflight(workflow, NODE_TYPES, {});
		const app = {
			types: NODE_TYPES,
			selection: () => ({ nodes: ['p1'] }),
			getWorkflow: () => workflow,
			getContext: () => ({}),
			isRunning: () => false,
			issues: () => issues,
			hasBlocking: () => blockingIssues(issues).length > 0,
			stepsFor: () => [],
			runState: () => null,
			modly: () => null,
			canLink: () => true,
			updateParam: (id, pid, value) => {
				workflow = { ...workflow, nodes: workflow.nodes.map((n) => (n.id === id ? { ...n, params: { ...n.params, [pid]: value } } : n)) };
				issues = preflight(workflow, NODE_TYPES, {});
			},
		};
		const root = document.createElement('aside');
		document.body.append(root);
		const insp = createInspector(root, app);
		insp.render();
		const rerun = () => [...root.querySelectorAll('button')].find((b) => b.textContent.includes('Re-run from here'));
		expect(rerun().disabled).toBe(true);
		expect(root.querySelectorAll('.fw-issues-inline li').length).toBeGreaterThan(0);

		const area = root.querySelector('textarea[data-param="text"]');
		area.focus();
		area.value = 'a brass lantern';
		area.dispatchEvent(new Event('input', { bubbles: true }));

		expect(root.querySelector('textarea[data-param="text"]')).toBe(area);
		expect(document.activeElement).toBe(area);
		expect(root.querySelectorAll('.fw-issues-inline li').length).toBe(0);
		expect(rerun().disabled).toBe(false);
		root.remove();
	});
});

describe('Image steps when the page knows the visitor is signed out', () => {
	it('shows the sign-in action without uploading the mask or calling the endpoint', async () => {
		const { createImageExecutors } = await import('../src/forge-workflows/image-executors.js');
		const { errorFromResponse } = await import('../src/forge-workflows/executors.js');
		const request = vi.fn();
		const uploadImage = vi.fn();
		const executors = createImageExecutors({ request, errorFromResponse, uploadImage, isSignedOut: () => true });
		const ctx = { params: params('inpaint', { mask: MASK }), inputs: { image: { url: IMG }, prompt: 'red cap' }, signal: undefined, progress: () => {}, iter: null };
		const err = await executors.inpaint(ctx).catch((e) => e);
		expect(err.code).toBe('auth');
		expect(err.message).toBe('Sign in to use Inpaint. Your workflow is saved in this browser.');
		expect(err.actions.map((a) => a.label)).toEqual(['Sign in']);
		expect(request).not.toHaveBeenCalled();
		expect(uploadImage).not.toHaveBeenCalled();
	});

	it('still calls the endpoint while sign-in is unknown, and the server decides', async () => {
		const { createImageExecutors } = await import('../src/forge-workflows/image-executors.js');
		const { errorFromResponse } = await import('../src/forge-workflows/executors.js');
		const request = vi.fn(async () => ({ res: reply(200, STEP_OK), data: STEP_OK }));
		const executors = createImageExecutors({ request, errorFromResponse, uploadImage: vi.fn(), isSignedOut: () => false });
		const out = await executors.upscale({ params: params('upscale'), inputs: { image: { url: IMG } }, progress: () => {}, iter: null });
		expect(request).toHaveBeenCalledTimes(1);
		expect(out.outputs.image.url).toBe(IMG);
	});
});

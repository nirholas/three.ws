// POST /api/forge-image: the 2D image steps behind Forge Workflows' Image nodes.
//
// Only network boundaries are replaced: the session lookup, the rate-limit
// store, object storage (an in-memory bucket), DNS for the SSRF guard, the
// pinned image fetch, fetch to xAI, and the reference ladder itself (a spy, so
// the test can prove the node calls it exactly as Forge does). Every pixel
// operation runs on real sharp, and xAI answers with the verbatim docs.x.ai
// response example plus the live keyless 401 recorded in
// tests/fixtures/xai/images-generations.js.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { REST_RESPONSE_EXAMPLE, LIVE_NO_CREDENTIALS } from '../fixtures/xai/images-generations.js';

const requestUser = vi.fn();
const stepLimit = vi.fn();
const textToImage = vi.fn();
const bucket = new Map();
const served = new Map();

vi.mock('../../api/_lib/auth.js', () => ({ getRequestUser: (req) => requestUser(req) }));
vi.mock('../../api/_lib/usage.js', () => ({ recordEvent: () => {} }));
// Who may spend which xAI key: the real rule in api/_lib/xai-access.js, over a
// stand-in users table and saved-key store.
const access = vi.hoisted(() => ({ admin: true, ownKey: null }));
vi.mock('../../api/_lib/agent-grok-key.js', () => ({ loadOwnerGrokKey: async () => access.ownKey }));
vi.mock('../../api/_lib/db.js', () => ({ sql: async () => [{ id: 'user-1', wallet_address: null, is_admin: access.admin }] }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { forgeImageStep: (key) => stepLimit(key) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../../api/_mcp3d/text-to-image.js', () => ({ textToImage: (...args) => textToImage(...args) }));
vi.mock('../../api/_lib/r2.js', () => ({
	putObject: async ({ key, body, contentType }) => {
		bucket.set(`https://three.ws/cdn/${key}`, { body: Buffer.from(body), contentType });
	},
	cdnUrl: (key) => `https://three.ws/cdn/${key}`,
	isStorageInfrastructureError: () => false,
}));
vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		assertPublicHttpsUrl: async (raw) => {
			const url = real.validatePublicUrl(raw, { allowHttp: false });
			if (url.hostname === '169.254.169.254') throw new real.SsrfError('private address', 'private_address');
			return url.href;
		},
	};
});
// The pinned fetch the image importer uses: serves what the test put in
// `served`, then anything the bucket holds (an image an earlier step stored).
vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		fetchSafePublicUrlPinned: async (url) => {
			const hit = served.get(String(url)) || bucket.get(String(url))?.body;
			if (!hit) return new Response('not found', { status: 404 });
			return new Response(hit, { status: 200, headers: { 'content-type': 'image/png' } });
		},
	};
});

const { hasAiMark, markAiImage } = await import('../../api/_lib/ai-image-mark.js');
const { XAI_IMAGE_EDITS_URL, XAI_IMAGE_GENERATIONS_URL } = await import('../../api/_lib/chat-models.js');
const { featherSigma, inpaintComposite, resizeUpscale } = await import('../../api/_lib/forge-image-steps.js');
const { default: handler } = await import('../../api/forge-image.js');

function call(body, { method = 'POST', url = '/api/forge-image' } = {}) {
	return new Promise((resolve) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) {
				sent[k.toLowerCase()] = v;
			},
			getHeader(k) {
				return sent[k.toLowerCase()];
			},
			removeHeader(k) {
				delete sent[k.toLowerCase()];
			},
			writeHead(code, h) {
				this.statusCode = code;
				Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v));
				return this;
			},
			write() {
				return true;
			},
			end(out) {
				this.headersSent = true;
				const raw = out == null ? '' : Buffer.from(out).toString('utf8');
				resolve({ status: this.statusCode, headers: sent, body: raw ? JSON.parse(raw) : null });
			},
		};
		handler(
			{
				method,
				url,
				headers: { host: 'three.ws', 'content-type': 'application/json' },
				rawBody: method === 'POST' ? Buffer.from(JSON.stringify(body)) : undefined,
				socket: { remoteAddress: '127.0.0.1' },
			},
			res,
		);
	});
}

// A real photo-like source: a gradient with detail, so a changed pixel shows.
async function gradientPng(width, height) {
	const raw = Buffer.alloc(width * height * 3);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const o = (y * width + x) * 3;
			raw[o] = (x * 255) / (width - 1);
			raw[o + 1] = (y * 255) / (height - 1);
			raw[o + 2] = (x * y) % 256;
		}
	}
	return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

// White where the image may change: a filled rectangle on black.
async function rectMask(width, height, rect) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000"/><rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" fill="#fff"/></svg>`;
	return sharp(Buffer.from(svg)).png().toBuffer();
}

const rawRgba = (bytes) => sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

const SRC = 'https://three.ws/cdn/forge/uploads/source.png';
const MASK = 'https://three.ws/cdn/forge/uploads/mask.png';
const GUIDE = 'https://three.ws/cdn/forge/uploads/guide.png';
const savedKey = process.env.GROK_API_KEY;
let source;
let solidRed;
let xai;

function stubXai(answer) {
	xai = [];
	globalThis.fetch = vi.fn(async (url, init) => {
		if (url === XAI_IMAGE_EDITS_URL || url === XAI_IMAGE_GENERATIONS_URL) {
			xai.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
			return answer(url);
		}
		// The docs example's `url` is "...": the download that follows it.
		if (url === '...') return new Response(solidRed, { status: 200, headers: { 'content-type': 'image/png' } });
		throw new Error(`unexpected fetch ${url}`);
	});
}
const docsAnswer = () => new Response(REST_RESPONSE_EXAMPLE, { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
	requestUser.mockReset().mockResolvedValue({ id: 'user-1' });
	access.admin = true;
	access.ownKey = null;
	stepLimit.mockReset().mockResolvedValue({ success: true });
	textToImage.mockReset();
	bucket.clear();
	served.clear();
	process.env.GROK_API_KEY = 'xai-test-key';
	source ||= await gradientPng(96, 64);
	solidRed ||= await sharp({ create: { width: 96, height: 64, channels: 3, background: '#ff0000' } }).png().toBuffer();
	served.set(SRC, source);
	served.set(GUIDE, solidRed);
	stubXai(docsAnswer);
});

afterEach(() => {
	if (savedKey === undefined) delete process.env.GROK_API_KEY;
	else process.env.GROK_API_KEY = savedKey;
});

describe('POST /api/forge-image: access and validation', () => {
	it('needs an account, and spends nothing anonymously', async () => {
		requestUser.mockResolvedValue(null);
		const got = await call({ op: 'generate', prompt: 'a brass lantern' });
		expect(got.status).toBe(401);
		expect(textToImage).not.toHaveBeenCalled();
		expect(stepLimit).not.toHaveBeenCalled();
	});

	it.each([
		[{}, 'op'],
		[{ op: 'paint' }, 'op'],
		[{ op: 'generate' }, 'prompt'],
		[{ op: 'generate', prompt: 'x'.repeat(1001) }, 'prompt'],
		[{ op: 'generate', prompt: 'lamp', provider: 'midjourney' }, 'provider'],
		[{ op: 'generate', prompt: 'lamp', aspect_ratio: '7:3' }, 'aspect_ratio'],
		[{ op: 'generate', prompt: 'lamp', seed: -1 }, 'seed'],
		[{ op: 'generate', prompt: 'lamp', seed: 1.5 }, 'seed'],
		[{ op: 'edit', prompt: 'make it red' }, 'image_url'],
		[{ op: 'edit', prompt: 'make it red', image_url: 'http://three.ws/a.png' }, 'image_url'],
		[{ op: 'edit', prompt: 'make it red', image_url: 'https://169.254.169.254/latest' }, 'image_url'],
		[{ op: 'edit', image_url: SRC }, 'prompt'],
		[{ op: 'inpaint', prompt: 'a red cap', image_url: SRC }, 'mask_url'],
		[{ op: 'guided', prompt: 'same pose' }, 'guide_url'],
		[{ op: 'upscale' }, 'image_url'],
		[{ op: 'upscale', image_url: SRC, scale: 3 }, 'scale'],
	])('refuses %j with invalid_input naming %s', async (body, field) => {
		const got = await call(body);
		expect(got.status).toBe(400);
		expect(got.body.error).toBe('invalid_input');
		expect(got.body.message).toContain(field);
		expect(stepLimit).not.toHaveBeenCalled();
	});

	it('answers its own allowance with rate_limited and retry_after, and is not a provider wait', async () => {
		stepLimit.mockResolvedValue({ success: false, limit: 60, remaining: 0, reset: Date.now() + 90_000 });
		const got = await call({ op: 'generate', prompt: 'a brass lantern' });
		expect(got.status).toBe(429);
		expect(got.body.error).toBe('rate_limited');
		expect(got.body.retry_after).toBeGreaterThan(0);
		expect(got.body.queued).toBeUndefined();
		expect(textToImage).not.toHaveBeenCalled();
	});
});

describe('op: generate', () => {
	it('calls the reference ladder with the arguments Forge uses, and reports the real size', async () => {
		const ladderUrl = 'https://three.ws/cdn/forge/refs/ladder.png';
		served.set(ladderUrl, markAiImage(source));
		textToImage.mockResolvedValue({ imageUrl: ladderUrl, model: 'pollinations/flux' });
		const got = await call({ op: 'generate', prompt: 'a brass lantern', aspect_ratio: '4:3', seed: 7 });
		expect(got.status).toBe(200);
		expect(textToImage).toHaveBeenCalledTimes(1);
		expect(textToImage).toHaveBeenCalledWith('a brass lantern', { aspectRatio: '4:3', seed: 7 });
		expect(got.body).toMatchObject({ image_url: ladderUrl, engine: 'ladder', model: 'pollinations/flux', width: 96, height: 64 });
		expect(xai).toHaveLength(0);
		expect(bucket.size).toBe(0);
	});

	it('copies an unmarked provider image into our storage with the AI mark', async () => {
		const providerUrl = 'https://replicate.delivery/out/lantern.png';
		served.set(providerUrl, source);
		textToImage.mockResolvedValue({ imageUrl: providerUrl, model: 'black-forest-labs/flux-schnell', predictionId: 'p1' });
		const got = await call({ op: 'generate', prompt: 'a brass lantern' });
		expect(got.status).toBe(200);
		expect(got.body.image_url).toMatch(/^https:\/\/three\.ws\/cdn\/forge\/refs\//);
		expect(hasAiMark(bucket.get(got.body.image_url).body)).toBe(true);
	});

	it('passes a stated ladder wait on as a provider wait the node counts down', async () => {
		textToImage.mockRejectedValue(Object.assign(new Error('busy'), { code: 'rate_limited', retryAfter: 41 }));
		const got = await call({ op: 'generate', prompt: 'a brass lantern' });
		expect(got.status).toBe(429);
		expect(got.body).toMatchObject({ error: 'rate_limited', queued: true, retry_after: 41 });
		expect(got.headers['retry-after']).toBe('41');
	});

	it('answers a safety refusal as content_refused', async () => {
		textToImage.mockRejectedValue(Object.assign(new Error('blocked'), { code: 'safety_blocked' }));
		const got = await call({ op: 'generate', prompt: 'something' });
		expect(got.status).toBe(422);
		expect(got.body.error).toBe('content_refused');
	});

	it('provider grok calls Grok Imagine on the documented answer shape and marks the result', async () => {
		const got = await call({ op: 'generate', prompt: 'a brass lantern', provider: 'grok', aspect_ratio: '16:9' });
		expect(got.status).toBe(200);
		expect(textToImage).not.toHaveBeenCalled();
		expect(xai[0].url).toBe(XAI_IMAGE_GENERATIONS_URL);
		expect(xai[0].body).toMatchObject({ prompt: 'a brass lantern', aspect_ratio: '16:9', response_format: 'b64_json' });
		expect(got.body).toMatchObject({ engine: 'grok', width: 96, height: 64 });
		expect(got.body.notice).toBeUndefined();
		expect(hasAiMark(bucket.get(got.body.image_url).body)).toBe(true);
	});

	it('provider grok without a configured key falls back to the ladder and says so', async () => {
		delete process.env.GROK_API_KEY;
		const ladderUrl = 'https://three.ws/cdn/forge/refs/ladder.png';
		served.set(ladderUrl, markAiImage(source));
		textToImage.mockResolvedValue({ imageUrl: ladderUrl, model: 'pollinations/flux' });
		const got = await call({ op: 'generate', prompt: 'a brass lantern', provider: 'grok' });
		expect(got.status).toBe(200);
		expect(xai).toHaveLength(0);
		expect(got.body.engine).toBe('ladder');
		expect(got.body.notice).toMatch(/your own xAI key/);
	});

	it('provider grok for an account that is not internal draws on the ladder, never the platform key', async () => {
		access.admin = false;
		const ladderUrl = 'https://three.ws/cdn/forge/refs/ladder.png';
		served.set(ladderUrl, markAiImage(source));
		textToImage.mockResolvedValue({ imageUrl: ladderUrl, model: 'pollinations/flux' });
		const got = await call({ op: 'generate', prompt: 'a brass lantern', provider: 'grok' });
		expect(got.status).toBe(200);
		expect(xai).toHaveLength(0);
		expect(got.body.engine).toBe('ladder');
	});
});

describe('ops that need Grok: edit, guided, inpaint', () => {
	it.each(['edit', 'guided', 'inpaint'])('%s answers image_unavailable without a key, before the allowance', async (op) => {
		delete process.env.GROK_API_KEY;
		const got = await call({ op, prompt: 'make it red', image_url: SRC, mask_url: MASK, guide_url: GUIDE });
		expect(got.status).toBe(503);
		expect(got.body).toMatchObject({ error: 'image_unavailable', retry: false, needs: 'grok' });
		expect(stepLimit).not.toHaveBeenCalled();
		expect(xai).toHaveLength(0);
	});

	it.each(['edit', 'guided', 'inpaint'])('%s refuses an account that is not internal and has no key of its own', async (op) => {
		access.admin = false;
		const got = await call({ op, prompt: 'make it red', image_url: SRC, mask_url: MASK, guide_url: GUIDE });
		expect(got.status).toBe(503);
		expect(got.body).toMatchObject({ error: 'image_unavailable', needs: 'grok' });
		expect(got.body.message).toMatch(/your own xAI key/);
		expect(stepLimit).not.toHaveBeenCalled();
		expect(xai).toHaveLength(0);
	});

	it("edit runs on the caller's own saved key, with no platform key at all", async () => {
		access.admin = false;
		access.ownKey = 'xai-user-own-key';
		delete process.env.GROK_API_KEY;
		const got = await call({ op: 'edit', prompt: 'make the cap red', image_url: SRC });
		expect(got.status).toBe(200);
		expect(xai[0].auth).toBe('Bearer xai-user-own-key');
	});

	it("tells a caller xAI refused their own saved key, instead of calling Grok unavailable", async () => {
		access.admin = false;
		access.ownKey = 'xai-revoked-key';
		stubXai(() => new Response(LIVE_NO_CREDENTIALS.body, { status: LIVE_NO_CREDENTIALS.status }));
		const got = await call({ op: 'edit', prompt: 'make the cap red', image_url: SRC });
		expect(got.status).toBe(422);
		expect(got.body).toMatchObject({ error: 'xai_key_refused', retry: false });
		expect(got.body.message).toMatch(/\/dashboard\/account/);
	});

	it('edit sends the instruction and the one image, and returns a marked image', async () => {
		const got = await call({ op: 'edit', prompt: 'make the cap red', image_url: SRC });
		expect(got.status).toBe(200);
		expect(xai[0].url).toBe(XAI_IMAGE_EDITS_URL);
		expect(xai[0].body).toMatchObject({ prompt: 'make the cap red', image: { url: SRC, type: 'image_url' } });
		expect(hasAiMark(bucket.get(got.body.image_url).body)).toBe(true);
	});

	it('guided sends subject then guide, named in that order', async () => {
		const got = await call({ op: 'guided', prompt: 'a knight', image_url: SRC, guide_url: GUIDE, aspect_ratio: '3:4' });
		expect(got.status).toBe(200);
		expect(xai[0].body.images).toEqual([
			{ url: SRC, type: 'image_url' },
			{ url: GUIDE, type: 'image_url' },
		]);
		expect(xai[0].body.prompt).toMatch(/<IMAGE_0>.*<IMAGE_1>.*a knight/);
		expect(xai[0].body.aspect_ratio).toBe('3:4');
	});

	it('guided with only a guide image sends just the guide', async () => {
		const got = await call({ op: 'guided', prompt: 'a knight', guide_url: GUIDE });
		expect(got.status).toBe(200);
		expect(xai[0].body.image).toEqual({ url: GUIDE, type: 'image_url' });
	});

	it('reads the live keyless 401 as image_unavailable, never as the caller\u2019s fault', async () => {
		stubXai(() => new Response(LIVE_NO_CREDENTIALS.body, { status: LIVE_NO_CREDENTIALS.status }));
		const got = await call({ op: 'edit', prompt: 'make it red', image_url: SRC });
		expect(got.status).toBe(503);
		expect(got.body.error).toBe('image_unavailable');
	});

	it('passes Grok pacing on as a short provider wait', async () => {
		stubXai(() => new Response('{"code":"resource-exhausted","error":"Too many requests"}', { status: 429 }));
		const got = await call({ op: 'edit', prompt: 'make it red', image_url: SRC });
		expect(got.status).toBe(429);
		expect(got.body).toMatchObject({ error: 'rate_limited', queued: false, retry_after: 10 });
	});

	it('inpaint changes only the painted region: every unmasked pixel is identical to the original', async () => {
		const rect = { x: 30, y: 16, w: 36, h: 28 };
		served.set(MASK, await rectMask(96, 64, rect));
		const got = await call({ op: 'inpaint', prompt: 'a red patch', image_url: SRC, mask_url: MASK });
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({ engine: 'grok', width: 96, height: 64 });
		const outBytes = bucket.get(got.body.image_url).body;
		expect(hasAiMark(outBytes)).toBe(true);

		const before = await rawRgba(source);
		const after = await rawRgba(outBytes);
		expect(after.info).toMatchObject({ width: 96, height: 64, channels: 4 });
		let outside = 0;
		let changedInside = 0;
		for (let y = 0; y < 64; y++) {
			for (let x = 0; x < 96; x++) {
				const o = (y * 96 + x) * 4;
				const inRect = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
				const same = before.data.subarray(o, o + 4).equals(after.data.subarray(o, o + 4));
				if (!inRect) {
					outside++;
					expect(same, `pixel ${x},${y} outside the mask changed`).toBe(true);
				} else if (!same) changedInside++;
			}
		}
		expect(outside).toBe(96 * 64 - rect.w * rect.h);
		// The centre of the region is fully Grok's red.
		const c = ((rect.y + 14) * 96 + rect.x + 18) * 4;
		expect([...after.data.subarray(c, c + 3)]).toEqual([255, 0, 0]);
		expect(changedInside).toBeGreaterThan(rect.w * rect.h * 0.5);
	});

	it('inpaint refuses an empty mask before spending an edit', async () => {
		served.set(MASK, await sharp({ create: { width: 96, height: 64, channels: 3, background: '#000' } }).png().toBuffer());
		const got = await call({ op: 'inpaint', prompt: 'a red patch', image_url: SRC, mask_url: MASK });
		expect(got.status).toBe(400);
		expect(got.body.message).toMatch(/mask is empty/);
		expect(xai).toHaveLength(0);
	});

	it('inpaint scales a mask painted at another size onto the image', async () => {
		const original = await gradientPng(200, 100);
		const mask = await rectMask(100, 50, { x: 50, y: 0, w: 50, h: 50 });
		const out = await inpaintComposite(original, solidRed, mask);
		const before = await rawRgba(original);
		const after = await rawRgba(out.png);
		// The left half is outside the mask at the image's own size.
		for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
			const o = (y * 200 + x) * 4;
			expect(after.data.subarray(o, o + 4).equals(before.data.subarray(o, o + 4))).toBe(true);
		}
		expect(out.maskedPixels).toBe(100 * 100);
	});

	it('the feather scales with the image and never reaches outside the mask', () => {
		expect(featherSigma(96, 64)).toBe(2);
		expect(featherSigma(1024, 1024)).toBe(4);
		expect(featherSigma(4096, 2048)).toBe(8);
	});
});

describe('op: upscale (Resize, not AI)', () => {
	it('2x resizes on the server and labels the engine honestly', async () => {
		const got = await call({ op: 'upscale', image_url: SRC, scale: 2 });
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({ engine: 'resize', engine_label: 'Resize (not AI)', width: 192, height: 128, scale: 2 });
		const meta = await sharp(bucket.get(got.body.image_url).body).metadata();
		expect([meta.width, meta.height]).toEqual([192, 128]);
		expect(xai).toHaveLength(0);
	});

	it('4x makes four times each edge', async () => {
		const out = await resizeUpscale(source, 4);
		const meta = await sharp(out.bytes).metadata();
		expect([out.width, out.height, meta.width, meta.height]).toEqual([384, 256, 384, 256]);
	});

	it('keeps the AI mark on a generated image and adds none to a person\u2019s own photo', async () => {
		const generatedUrl = 'https://three.ws/cdn/forge/refs/generated.png';
		served.set(generatedUrl, markAiImage(source));
		const a = await call({ op: 'upscale', image_url: generatedUrl, scale: 2 });
		expect(hasAiMark(bucket.get(a.body.image_url).body)).toBe(true);
		const b = await call({ op: 'upscale', image_url: SRC, scale: 2 });
		expect(hasAiMark(bucket.get(b.body.image_url).body)).toBe(false);
	});

	it('keeps transparency as PNG and writes opaque images as JPEG', async () => {
		const clear = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
		expect((await sharp((await resizeUpscale(clear, 2)).bytes).metadata()).format).toBe('png');
		expect((await sharp((await resizeUpscale(source, 2)).bytes).metadata()).format).toBe('jpeg');
	});

	it('refuses a result past 4096 px on the long edge before doing the work', async () => {
		const big = await sharp({ create: { width: 1100, height: 600, channels: 3, background: '#888' } }).png().toBuffer();
		served.set('https://three.ws/cdn/forge/uploads/big.png', big);
		const got = await call({ op: 'upscale', image_url: 'https://three.ws/cdn/forge/uploads/big.png', scale: 4 });
		expect(got.status).toBe(400);
		expect(got.body.message).toMatch(/4096/);
		expect(bucket.size).toBe(0);
	});

	it('names an unreadable link instead of failing blind', async () => {
		const got = await call({ op: 'upscale', image_url: 'https://three.ws/cdn/forge/uploads/missing.png', scale: 2 });
		expect(got.status).toBe(422);
		expect(got.body.error).toBe('image_unreadable');
	});

	it('answers a picture past the 40 megapixel decode guard as unreadable, not a server error', async () => {
		const huge = await sharp({ create: { width: 8000, height: 5100, channels: 3, background: '#888' } }).png().toBuffer();
		served.set('https://three.ws/cdn/forge/uploads/huge.png', huge);
		const got = await call({ op: 'upscale', image_url: 'https://three.ws/cdn/forge/uploads/huge.png', scale: 2 });
		expect(got.status).toBe(422);
		expect(got.body.error).toBe('image_unreadable');
		expect(got.body.message).toMatch(/too large|could not be decoded/i);
		expect(bucket.size).toBe(0);
	});

	it('answers a cut-off PNG as unreadable, not a server error', async () => {
		const whole = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#468' } }).png().toBuffer();
		served.set('https://three.ws/cdn/forge/uploads/cut.png', whole.subarray(0, 60));
		const got = await call({ op: 'upscale', image_url: 'https://three.ws/cdn/forge/uploads/cut.png', scale: 2 });
		expect(got.status).toBe(422);
		expect(got.body.error).toBe('image_unreadable');
		expect(bucket.size).toBe(0);
	});
});

describe('GET /api/forge-image?access=1: which image steps run for this caller', () => {
	const access_ = () => call(null, { method: 'GET', url: '/api/forge-image?access=1' });

	it('says Grok runs on the platform key for an internal account', async () => {
		const got = await access_();
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({ grok: true, key: 'platform' });
		expect(got.headers['cache-control']).toBe('private, no-store');
	});

	it("says Grok runs on a user's own saved key, even with no platform key", async () => {
		access.admin = false;
		access.ownKey = 'xai-user-own-key';
		delete process.env.GROK_API_KEY;
		const got = await access_();
		expect(got.body).toMatchObject({ grok: true, key: 'byok' });
		expect(JSON.stringify(got.body)).not.toContain('xai-user-own-key');
	});

	it('says where to save a key for an account the platform key does not serve', async () => {
		access.admin = false;
		const got = await access_();
		expect(got.body).toMatchObject({ grok: false, key: null });
		expect(got.body.message).toMatch(/Provider keys at \/dashboard\/account/);
	});

	it('answers a signed-out visitor without a lookup', async () => {
		requestUser.mockResolvedValue(null);
		expect((await access_()).body).toMatchObject({ grok: false, key: null });
	});

	it('asks for ?access=1 on any other GET', async () => {
		const got = await call(null, { method: 'GET', url: '/api/forge-image' });
		expect(got.status).toBe(400);
		expect(got.body.error).toBe('invalid_input');
	});
});

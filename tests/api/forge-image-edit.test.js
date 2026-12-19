// POST /api/forge-image-edit: one Grok image edit for a signed-in caller.
//
// Only the network boundaries are replaced: the session lookup, the rate-limit
// store, object storage, DNS for the SSRF guard, and fetch (xAI and its image
// download). xAI answers with the verbatim docs.x.ai response example
// (tests/fixtures/xai/images-generations.js), whose `url` is then downloaded,
// so the real parse, persist and AI-mark path runs on real PNG bytes.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { REST_RESPONSE_EXAMPLE, LIVE_NO_CREDENTIALS } from '../fixtures/xai/images-generations.js';

const requestUser = vi.fn();
const editLimit = vi.fn();
const stored = [];

vi.mock('../../api/_lib/auth.js', () => ({ getRequestUser: (req) => requestUser(req) }));
vi.mock('../../api/_lib/usage.js', () => ({ recordEvent: () => {} }));
// Who may spend which key: the real rule in api/_lib/xai-access.js, over a
// stand-in users table and saved-key store.
const access = vi.hoisted(() => ({ admin: true, ownKey: null }));
vi.mock('../../api/_lib/agent-grok-key.js', () => ({ loadOwnerGrokKey: async () => access.ownKey }));
vi.mock('../../api/_lib/db.js', () => ({ sql: async () => [{ id: 'user-1', wallet_address: null, is_admin: access.admin }] }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { forgeImageEdit: (key) => editLimit(key) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../../api/_lib/r2.js', () => ({
	putObject: async (obj) => {
		stored.push(obj);
	},
	cdnUrl: (key) => `https://three.ws/cdn/${key}`,
	isStorageInfrastructureError: () => false,
}));
// DNS is the boundary for the SSRF guard: public names resolve to a public
// address, the metadata host to a link-local one the guard must refuse.
vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		assertPublicHttpsUrl: async (raw) => {
			const url = real.validatePublicUrl(raw, { allowHttp: false });
			if (url.hostname === 'metadata.google.internal' || url.hostname === '169.254.169.254') {
				throw new real.SsrfError('private address', 'private_address');
			}
			return url.href;
		},
	};
});

const { hasAiMark } = await import('../../api/_lib/ai-image-mark.js');
const { XAI_IMAGE_EDITS_URL } = await import('../../api/_lib/chat-models.js');
const { default: handler } = await import('../../api/forge-image-edit.js');

function call(body) {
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
				method: 'POST',
				url: '/api/forge-image-edit',
				headers: { host: 'three.ws', 'content-type': 'application/json' },
				rawBody: Buffer.from(JSON.stringify(body)),
				socket: { remoteAddress: '127.0.0.1' },
			},
			res,
		);
	});
}

const SRC = 'https://three.ws/cdn/forge/refs/source.png';
const savedKey = process.env.GROK_API_KEY;
let png;
let xaiCalls;

function stubXai(answer) {
	xaiCalls = [];
	globalThis.fetch = vi.fn(async (url, init) => {
		if (url === XAI_IMAGE_EDITS_URL) {
			xaiCalls.push(JSON.parse(init.body));
			return answer();
		}
		// The docs example's `url` is "...": the image download that follows it.
		if (url === '...') return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
		throw new Error(`unexpected fetch ${url}`);
	});
}

beforeEach(async () => {
	requestUser.mockReset().mockResolvedValue({ id: 'user-1' });
	access.admin = true;
	access.ownKey = null;
	editLimit.mockReset().mockResolvedValue({ success: true });
	stored.length = 0;
	process.env.GROK_API_KEY = 'xai-test-key';
	png ||= await sharp({ create: { width: 64, height: 48, channels: 3, background: '#3a6' } }).png().toBuffer();
});

afterEach(() => {
	if (savedKey === undefined) delete process.env.GROK_API_KEY;
	else process.env.GROK_API_KEY = savedKey;
});

describe('POST /api/forge-image-edit', () => {
	it('needs an account and asks xAI nothing anonymously', async () => {
		requestUser.mockResolvedValue(null);
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(401);
		expect(xaiCalls).toHaveLength(0);
	});

	it('answers 503 image_edit_unavailable, not retryable, when Grok is not configured', async () => {
		delete process.env.GROK_API_KEY;
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(503);
		expect(got.body).toMatchObject({ error: 'image_edit_unavailable', retry: false });
		expect(xaiCalls).toHaveLength(0);
	});

	it.each([
		[{ image_urls: [SRC] }, 'instruction'],
		[{ instruction: 'x'.repeat(1001), image_urls: [SRC] }, 'instruction'],
		[{ instruction: 'make it red', image_urls: [] }, 'image_urls'],
		[{ instruction: 'make it red', image_urls: Array(6).fill(SRC) }, 'image_urls'],
		[{ instruction: 'make it red', image_urls: ['http://three.ws/a.png'] }, 'image_urls'],
		[{ instruction: 'make it red', image_urls: ['https://169.254.169.254/latest/meta-data'] }, 'image_urls'],
		[{ instruction: 'make it red', image_urls: [SRC], aspect_ratio: '7:3' }, 'aspect_ratio'],
	])('refuses %j with invalid_input naming %s', async (body, field) => {
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const got = await call(body);
		expect(got.status).toBe(400);
		expect(got.body.error).toBe('invalid_input');
		expect(got.body.message).toContain(field);
		expect(xaiCalls).toHaveLength(0);
	});

	it('never spends the platform key for an account that is not internal, and says how to bring a key', async () => {
		access.admin = false;
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(503);
		expect(got.body).toMatchObject({ error: 'image_edit_unavailable', retry: false });
		expect(got.body.message).toMatch(/your own xAI key/);
		expect(xaiCalls).toHaveLength(0);
	});

	it("edits on the caller's own saved key, with no platform key at all", async () => {
		access.admin = false;
		access.ownKey = 'xai-user-own-key';
		delete process.env.GROK_API_KEY;
		let auth = null;
		xaiCalls = [];
		globalThis.fetch = vi.fn(async (url, init) => {
			if (url === XAI_IMAGE_EDITS_URL) {
				auth = init.headers.authorization;
				xaiCalls.push(JSON.parse(init.body));
				return new Response(REST_RESPONSE_EXAMPLE, { status: 200 });
			}
			if (url === '...') return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
			throw new Error(`unexpected fetch ${url}`);
		});
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(200);
		expect(auth).toBe('Bearer xai-user-own-key');
	});

	it('edits through xAI on the documented answer shape and returns a marked, persisted image', async () => {
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200, headers: { 'content-type': 'application/json' } }));
		const got = await call({ instruction: 'Show <IMAGE_0> in brushed steel', image_urls: [SRC], aspect_ratio: '1:1' });
		expect(got.status).toBe(200);
		expect(got.body.image_url).toMatch(/^https:\/\/three\.ws\/cdn\/forge\/refs\/[0-9a-f-]+\.png$/);
		expect(typeof got.body.model).toBe('string');
		expect(xaiCalls[0]).toMatchObject({ prompt: 'Show <IMAGE_0> in brushed steel', image: { url: SRC, type: 'image_url' }, aspect_ratio: '1:1' });
		expect(stored).toHaveLength(1);
		expect(hasAiMark(stored[0].body)).toBe(true);
	});

	it('sends several sources as the images list', async () => {
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const other = 'https://three.ws/cdn/forge/refs/guide.png';
		const got = await call({ instruction: '<IMAGE_0> in the style of <IMAGE_1>', image_urls: [SRC, other] });
		expect(got.status).toBe(200);
		expect(xaiCalls[0].images).toEqual([
			{ url: SRC, type: 'image_url' },
			{ url: other, type: 'image_url' },
		]);
	});

	it('transcodes a WebP answer to PNG before persisting, so the mark and the 3D lanes can read it', async () => {
		const webp = await sharp(png).webp().toBuffer();
		stubXai(() => new Response(JSON.stringify({ data: [{ b64_json: webp.toString('base64') }] }), { status: 200 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(200);
		expect(stored[0].contentType).toBe('image/png');
		expect(hasAiMark(stored[0].body)).toBe(true);
	});

	it('reads the live keyless 401 as "not available", never as the caller\u2019s fault', async () => {
		stubXai(() => new Response(LIVE_NO_CREDENTIALS.body, { status: LIVE_NO_CREDENTIALS.status }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(503);
		expect(got.body).toMatchObject({ error: 'image_edit_unavailable', retry: false });
	});

	it('passes xAI pacing on as a short provider wait', async () => {
		stubXai(() => new Response('{"code":"resource-exhausted","error":"Too many requests"}', { status: 429 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(429);
		expect(got.body).toMatchObject({ error: 'rate_limited', queued: false, retry_after: 10 });
		expect(got.headers['retry-after']).toBe('10');
	});

	it('answers its own allowance with rate_limited and a retry_after, before calling xAI', async () => {
		editLimit.mockResolvedValue({ success: false, limit: 40, remaining: 0, reset: Date.now() + 120_000 });
		stubXai(() => new Response(REST_RESPONSE_EXAMPLE, { status: 200 }));
		const got = await call({ instruction: 'make it red', image_urls: [SRC] });
		expect(got.status).toBe(429);
		expect(got.body.error).toBe('rate_limited');
		expect(got.body.retry_after).toBeGreaterThan(0);
		expect(xaiCalls).toHaveLength(0);
	});
});

// GET /api/forge-og?id= (/api/forge/:id/og): the 1200x630 card a chat app
// unfurls for a shared Forge model.
//
// Order 143 (forge-hardening-43) measured production on 2026-12-07:
//   - a model with a reference image answered a 302 to that raw image, which is
//     square (1:1) and often WebP, so X, LinkedIn and Facebook cropped it or
//     dropped it while the share page declared 1200x630;
//   - a model with no reference image, and every missing or private id, got an
//     SVG card, which none of X, Facebook, LinkedIn or Discord render, so the
//     unfurl showed no image at all;
//   - the SVG card painted the prompt with UTF-16 slicing and glyphs (◳, →) the
//     production container has no font for.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';

const sqlMock = vi.fn(async () => []);
const fetchMock = vi.fn();

vi.mock('../../api/_lib/db.js', () => ({
	sql: (...a) => sqlMock(...a),
	isDbUnavailableError: () => false,
}));
vi.mock('../../api/_lib/env.js', () => ({
	env: { APP_ORIGIN: 'https://three.ws', S3_PUBLIC_DOMAIN: 'https://pub-0123456789abcdef0123456789abcdef.r2.dev' },
}));
// The network boundary: the preview image is fetched from storage. Everything
// after the bytes arrive (decode, letterbox, encode) is the real sharp path.
vi.mock('../../api/_lib/upstream-fetch.js', async (importOriginal) => ({
	...(await importOriginal()),
	fetchUpstreamPublic: (...a) => fetchMock(...a),
}));

const { default: handler, renderTextCardSvg } = await import('../../api/forge-og.js');

const ID = 'fce196ec-aaa1-417e-bb9c-e8a5b4d9f945';
const MISSING = '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60718';
const LEGACY = 'https://pub-0123456789abcdef0123456789abcdef.r2.dev/forge/thumb/abc.webp';

function mkRes() {
	return {
		statusCode: 200,
		_h: {},
		body: undefined,
		writableEnded: false,
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(b) { this.body = b === undefined ? Buffer.alloc(0) : Buffer.isBuffer(b) ? b : Buffer.from(String(b)); this.writableEnded = true; },
	};
}

async function get(id) {
	const res = mkRes();
	await handler({ method: 'GET', url: `/api/forge-og?id=${encodeURIComponent(id)}`, headers: { host: 'three.ws' } }, res);
	return res;
}

// A real square WebP, the shape the reference images are stored in.
async function squareWebp() {
	return sharp({ create: { width: 768, height: 768, channels: 3, background: { r: 200, g: 120, b: 40 } } })
		.webp()
		.toBuffer();
}

function imageResponse(bytes, type = 'image/webp') {
	return new Response(bytes, { status: 200, headers: { 'content-type': type, 'content-length': String(bytes.length) } });
}

async function dims(buf) {
	const m = await sharp(buf).metadata();
	return { format: m.format, width: m.width, height: m.height };
}

beforeEach(() => {
	sqlMock.mockReset();
	sqlMock.mockResolvedValue([]);
	fetchMock.mockReset();
});

describe('a model with a reference image', () => {
	it('letterboxes it into a true 1200x630 JPEG instead of redirecting to the square original', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: LEGACY }]);
		fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('location')).toBeUndefined();
		expect(res.getHeader('content-type')).toBe('image/jpeg');
		expect(await dims(res.body)).toEqual({ format: 'jpeg', width: 1200, height: 630 });
		// Inside every chat app's limit (WhatsApp, the strictest, wants well under 600 KB).
		expect(res.body.length).toBeLessThan(300 * 1024);
		expect(res.getHeader('cache-control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
	});

	it('fetches the stored URL through the CDN, never the raw r2.dev host', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: LEGACY }]);
		fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
		await get(ID);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(String(fetchMock.mock.calls[0][0])).toBe('https://three.ws/cdn/forge/thumb/abc.webp');
	});

	it('paints the text card, briefly cached, when the image cannot be fetched', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: LEGACY }]);
		fetchMock.mockRejectedValueOnce(Object.assign(new Error('upstream 503'), { status: 503 }));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
		// The image may be back in a minute; do not pin the fallback for a day.
		expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});

	it('paints the text card when storage answers with something that is not an image', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: LEGACY }]);
		fetchMock.mockResolvedValueOnce(new Response('<html>denied</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
		const res = await get(ID);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
	});

	it('paints the text card when the bytes claim to be an image but do not decode', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: LEGACY }]);
		fetchMock.mockResolvedValueOnce(imageResponse(Buffer.from('not really a webp at all'), 'image/webp'));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
	});
});

describe('a model with no reference image', () => {
	it('answers a 1200x630 PNG card, never an SVG a chat app will not render', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: 'a brass lantern', preview_image_url: null }]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
		expect(res.getHeader('cache-control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('a link that leads nowhere', () => {
	it('answers a missing model with a generic 404 PNG card, not an SVG', async () => {
		const res = await get(MISSING);
		expect(res.statusCode).toBe(404);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
		expect(res.getHeader('cache-control')).toBe('public, max-age=60, s-maxage=60');
	});

	it('answers a private model byte for byte like a missing one', async () => {
		const priv = await get(ID);
		const missing = await get(MISSING);
		expect(priv.statusCode).toBe(404);
		expect(Buffer.compare(priv.body, missing.body)).toBe(0);
	});

	it('answers a malformed id without touching the database', async () => {
		const res = await get('not-a-uuid');
		expect(res.statusCode).toBe(404);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(sqlMock).not.toHaveBeenCalled();
	});

	it('answers a database fault with the generic card, uncached at the edge, rather than a broken image', async () => {
		sqlMock.mockRejectedValueOnce(new Error('connection refused'));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(res.getHeader('cache-control')).toBe('no-store');
	});
});

describe('hostile prompt text on the card', () => {
	const HOSTILE = `"q' 🦊 <script>alert(1)</script> & <img src=x onerror=alert(2)> ${'long words '.repeat(30)}`;

	it('escapes markup, drops emoji the server has no font for, and draws no font-less glyphs', () => {
		const svg = renderTextCardSvg({ prompt: HOSTILE });
		expect(svg).not.toContain('<script');
		expect(svg).not.toContain('<img');
		expect(svg).toContain('&lt;script&gt;');
		expect(svg).toContain('&amp;');
		expect(svg).not.toMatch(/\p{Extended_Pictographic}/u);
		expect(svg).not.toMatch(/[◳→]/);
		// No lone surrogate from cutting a long prompt.
		expect(svg).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
	});

	it('wraps a long prompt onto at most three lines and ends a cut one with an ellipsis', () => {
		const svg = renderTextCardSvg({ prompt: HOSTILE });
		const lines = [...svg.matchAll(/<tspan [^>]*class="p"[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
		expect(lines.length).toBeGreaterThan(1);
		expect(lines.length).toBeLessThanOrEqual(3);
		expect(lines.at(-1).endsWith('…')).toBe(true);
	});

	it('still rasterizes the hostile prompt into a valid 1200x630 PNG', async () => {
		sqlMock.mockResolvedValueOnce([{ id: ID, prompt: HOSTILE, preview_image_url: null }]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
	});
});

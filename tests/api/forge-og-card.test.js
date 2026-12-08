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
//
// Order 143, second pass, measured production on 2026-12-08: the share page
// pointed og:image straight at /api/render/glb for every finished model. That
// answered a 1200x630 PNG of 129 to 330 KB (over WhatsApp's 300 KB unfurl
// limit for the barrel) in 2.0 to 5.4 s cold, and when the render failed (a
// GLB gone from storage, the renderer down, the per-IP render budget spent)
// it answered a JSON 400/502, so the chat app showed no image at all. The
// render is now this endpoint's first rung, re-encoded as a JPEG of 18 to 41
// KB, with the reference image and the text card behind it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';

const sqlMock = vi.fn(async () => []);
const fetchMock = vi.fn();
const renderMock = vi.fn();
const renderLimit = vi.fn(async () => ({ success: true, limit: 60, remaining: 59, reset: 0 }));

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

// The chromium boundary: rendering a GLB runs a headless browser. What comes
// back is a real PNG made with sharp, so the re-encode below is the real path.
vi.mock('../../api/_lib/render-glb.js', () => ({ renderGlbToPng: (...a) => renderMock(...a) }));
vi.mock('../../api/_lib/rate-limit.js', async (importOriginal) => {
	const real = await importOriginal();
	return { ...real, limits: { ...real.limits, renderIp: (...a) => renderLimit(...a) } };
});

const { default: handler, renderTextCardSvg } = await import('../../api/forge-og.js');
const { RENDER_DEADLINE_MS } = await import('../../api/_lib/forge-og-render.js');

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

// A 1200x630 render the shape the renderer returns: a lit object on the dark
// stage, with enough grain that the PNG is as heavy as a real one (300+ KB).
async function renderPng() {
	const w = 1200;
	const h = 630;
	const px = Buffer.alloc(w * h * 3);
	let seed = 7;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			const d = Math.hypot(x - w / 2, y - h / 2);
			const lit = d < 230 ? 150 - d / 3 : 10;
			const n = (seed >> 16) % 24;
			const i = (y * w + x) * 3;
			px[i] = lit + n;
			px[i + 1] = lit * 0.8 + n;
			px[i + 2] = lit * 0.6 + n;
		}
	}
	return sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

function finishedRow(over = {}) {
	return {
		id: ID,
		prompt: 'a brass lantern',
		preview_image_url: LEGACY,
		status: 'done',
		glb_url: 'https://three.ws/cdn/forge/anon/abc.glb',
		web_glb_url: 'https://three.ws/cdn/forge/anon/abc.web.glb',
		web_size_bytes: 900_000,
		size_bytes: 4_000_000,
		...over,
	};
}

beforeEach(() => {
	sqlMock.mockReset();
	sqlMock.mockResolvedValue([]);
	fetchMock.mockReset();
	renderMock.mockReset();
	renderLimit.mockClear();
	renderLimit.mockResolvedValue({ success: true, limit: 60, remaining: 59, reset: 0 });
});

describe('a finished model', () => {
	it('is a render of the model itself, as a 1200x630 JPEG under every chat app\'s size limit', async () => {
		const png = await renderPng();
		expect(png.length).toBeGreaterThan(300 * 1024);
		sqlMock.mockResolvedValueOnce([finishedRow()]);
		renderMock.mockResolvedValueOnce(png);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/jpeg');
		expect(await dims(res.body)).toEqual({ format: 'jpeg', width: 1200, height: 630 });
		expect(res.body.length).toBeLessThan(200 * 1024);
		expect(res.getHeader('cache-control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
		// The light web GLB, at the card's size; no reference image is fetched.
		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(renderMock.mock.calls[0][0]).toMatchObject({ glbUrl: 'https://three.ws/cdn/forge/anon/abc.web.glb', width: 1200, height: 630 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('skips a web GLB the renderer would refuse and renders the original', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow({ web_size_bytes: 30 * 1024 * 1024, size_bytes: 20 * 1024 * 1024 })]);
		renderMock.mockResolvedValueOnce(await renderPng());
		await get(ID);
		expect(renderMock.mock.calls[0][0].glbUrl).toBe('https://three.ws/cdn/forge/anon/abc.glb');
	});

	it('falls back to the letterboxed reference image, briefly cached, when the render fails', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow()]);
		renderMock.mockRejectedValueOnce(Object.assign(new Error('glb fetch failed: upstream returned 404'), { status: 400 }));
		fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/jpeg');
		expect(await dims(res.body)).toEqual({ format: 'jpeg', width: 1200, height: 630 });
		// The render may work on the next try; the fallback is not pinned for a day.
		expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});

	it('falls back to the text card when neither the render nor the reference image is there', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow({ preview_image_url: null })]);
		renderMock.mockRejectedValueOnce(new Error('render timed out at screenshot'));
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
		expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});

	it('does not keep a crawler waiting past the deadline for a slow render', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			sqlMock.mockResolvedValueOnce([finishedRow()]);
			renderMock.mockReturnValueOnce(new Promise(() => {}));
			fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
			const pending = get(ID);
			await vi.advanceTimersByTimeAsync(RENDER_DEADLINE_MS + 10);
			const res = await pending;
			expect(res.statusCode).toBe(200);
			expect(res.getHeader('content-type')).toBe('image/jpeg');
			expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
		} finally {
			vi.useRealTimers();
		}
	});

	it('does not start a render once the shared render budget for the caller is spent', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow()]);
		renderLimit.mockResolvedValueOnce({ success: false, limit: 60, remaining: 0, reset: Date.now() + 60_000 });
		fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
		const res = await get(ID);
		expect(renderMock).not.toHaveBeenCalled();
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/jpeg');
		expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});

	it('does not render a model that is still being forged, and keeps its card short-lived', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow({ status: 'generating', glb_url: null, web_glb_url: null })]);
		fetchMock.mockResolvedValueOnce(imageResponse(await squareWebp()));
		const res = await get(ID);
		expect(renderMock).not.toHaveBeenCalled();
		expect(res.getHeader('content-type')).toBe('image/jpeg');
		// Once it finishes, the card should become the render, not stay the reference for a day.
		expect(res.getHeader('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});
});

describe('a model with a reference image', () => {
	// A finished model whose GLB the renderer refuses for its size: the
	// letterbox is its final card.
	const TOO_BIG = { web_glb_url: null, web_size_bytes: null, size_bytes: 40 * 1024 * 1024 };

	it('letterboxes it into a true 1200x630 JPEG instead of redirecting to the square original', async () => {
		sqlMock.mockResolvedValueOnce([finishedRow(TOO_BIG)]);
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
		sqlMock.mockResolvedValueOnce([finishedRow({ preview_image_url: null, web_glb_url: null, size_bytes: 40 * 1024 * 1024 })]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('content-type')).toBe('image/png');
		expect(await dims(res.body)).toEqual({ format: 'png', width: 1200, height: 630 });
		expect(res.getHeader('cache-control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(renderMock).not.toHaveBeenCalled();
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

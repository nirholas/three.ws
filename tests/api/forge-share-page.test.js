// GET /api/forge-share (/forge/share/:id): the page a shared Forge link opens,
// for a link-preview robot and for a person.
//
// Order 143 (forge-hardening-43) measured production on 2026-12-07:
//   - a missing, private or malformed id answered a bare 302 to /forge, so a
//     dead link silently became the Forge homepage with no explanation and a
//     crawler cached the homepage card against the dead URL;
//   - a person was JS-redirected into the full Forge app, which took 13.6 s on
//     a phone to show any image and 15.6 s to load the model, under a panel
//     meant for the model's creator;
//   - truncating the prompt to 80 UTF-16 units could cut an emoji in half and
//     ship a lone surrogate into the title and every preview tag;
//   - a model with no renderable GLB used its square reference image as
//     og:image while declaring it 1200x630, so cards cropped it.
//
// Second pass, 2026-12-08: a finished model's og:image, poster and JSON-LD
// thumbnail pointed straight at /api/render/glb, a 129 to 330 KB PNG that took
// 2 to 5.4 s cold and answered JSON (no image at all) whenever the render
// failed. They now point at /api/forge-og, which serves that render as a small
// JPEG and falls back to the reference image or a text card, never an error.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const sqlMock = vi.fn(async () => []);

vi.mock('../../api/_lib/db.js', () => ({
	sql: (...a) => sqlMock(...a),
	isDbUnavailableError: () => false,
}));
vi.mock('../../api/_lib/env.js', () => ({
	env: { APP_ORIGIN: 'https://three.ws' },
}));

const { default: handler } = await import('../../api/forge-share.js');

const ID = 'fce196ec-aaa1-417e-bb9c-e8a5b4d9f945';
const MISSING = '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60718';
const GLB = 'https://three.ws/cdn/forge/abc/model.glb';
const WEB_GLB = 'https://three.ws/cdn/forge/abc/model.web.glb';
const PREVIEW = 'https://three.ws/cdn/forge/abc/model.jpg';

function row(over = {}) {
	return {
		id: ID,
		prompt: 'a brass lantern with a glass chimney',
		preview_image_url: PREVIEW,
		status: 'done',
		glb_url: GLB,
		web_glb_url: WEB_GLB,
		web_size_bytes: 900_000,
		size_bytes: 4_000_000,
		model_category: 'item',
		created_at: '2026-12-01T10:00:00.000Z',
		creator_username: null,
		creator_display_name: null,
		...over,
	};
}

function mkRes() {
	return {
		statusCode: 200,
		_h: {},
		body: undefined,
		writableEnded: false,
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(b) { this.body = b === undefined ? '' : String(b); this.writableEnded = true; },
	};
}

async function get(id) {
	const res = mkRes();
	await handler({ method: 'GET', url: `/api/forge-share?id=${encodeURIComponent(id)}`, headers: { host: 'three.ws' } }, res);
	return res;
}

function head(html) {
	return html.slice(0, html.indexOf('</head>'));
}

function meta(html, attr, key) {
	const m = new RegExp(`<meta ${attr}="${key}" content="([^"]*)">`).exec(html);
	return m ? m[1] : null;
}

beforeEach(() => {
	sqlMock.mockReset();
	sqlMock.mockResolvedValue([]);
});

describe('a link that leads nowhere gets a designed page with the right status', () => {
	it('answers a missing model with a 404 page, not a redirect', async () => {
		const res = await get(MISSING);
		expect(res.statusCode).toBe(404);
		expect(res.getHeader('location')).toBeUndefined();
		expect(res.getHeader('content-type')).toContain('text/html');
		expect(res.body).toContain('<meta name="robots" content="noindex">');
		expect(res.body).toMatch(/<h1[^>]*>This model isn.t available<\/h1>/);
		// The way forward: make one, or browse what others made.
		expect(res.body).toContain('href="https://three.ws/forge"');
		expect(res.body).toContain('href="https://three.ws/gallery#forge-section"');
	});

	it('answers a private model exactly like a missing one, so the link leaks nothing', async () => {
		// The visibility filter lives in the query; a private row returns no row.
		const priv = await get(ID);
		const missing = await get(MISSING);
		expect(priv.statusCode).toBe(404);
		expect(priv.body).toBe(missing.body);
		expect(priv.getHeader('cache-control')).toBe(missing.getHeader('cache-control'));
	});

	it('answers a malformed id with the same 404 page without touching the database', async () => {
		const res = await get('not-a-uuid');
		expect(res.statusCode).toBe(404);
		expect(sqlMock).not.toHaveBeenCalled();
		expect(res.body).toMatch(/This model isn.t available/);
	});

	it('answers a model that failed to generate as unavailable', async () => {
		sqlMock.mockResolvedValueOnce([row({ status: 'failed', glb_url: null, web_glb_url: null })]);
		const res = await get(ID);
		expect(res.statusCode).toBe(404);
	});

	it('answers a database outage with a 503 the CDN never caches, and a retry', async () => {
		sqlMock.mockRejectedValueOnce(new Error('connection refused'));
		const res = await get(ID);
		expect(res.statusCode).toBe(503);
		expect(res.getHeader('cache-control')).toBe('no-store');
		expect(res.getHeader('retry-after')).toBe('30');
		expect(res.body).toContain(`href="https://three.ws/forge/share/${ID}"`);
		expect(res.body).not.toContain('connection refused');
	});
});

describe('a shared model opens as its own fast page', () => {
	it('shows the poster first and loads the light GLB over it, with no redirect into the app', async () => {
		sqlMock.mockResolvedValueOnce([row()]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.body).not.toContain('location.replace');
		const poster = `https://three.ws/api/forge-og?id=${ID}`;
		// The poster is a plain <img> in the HTML, so it paints before any script.
		expect(res.body).toMatch(new RegExp(`<img class="share-poster"[^>]*src="${poster.replace(/[.?*+^$()|[\]\\]/g, '\\$&')}"`));
		expect(res.body).toContain(`<model-viewer`);
		expect(res.body).toContain(`src="${WEB_GLB}"`);
		expect(res.body).toContain(`poster="${poster}"`);
	});

	it('offers a clear way to make your own, remixing this prompt, and to open it in Forge', async () => {
		sqlMock.mockResolvedValueOnce([row()]);
		const res = await get(ID);
		expect(res.body).toContain(
			`href="https://three.ws/forge?prompt=${encodeURIComponent('a brass lantern with a glass chimney')}"`,
		);
		expect(res.body).toMatch(/>Make your own</);
		expect(res.body).toContain(`href="https://three.ws/forge?share=${ID}"`);
		expect(res.body).toContain(`href="${GLB}" download`);
	});

	it('says a model still being forged is on its way, without a viewer that cannot load', async () => {
		sqlMock.mockResolvedValueOnce([row({ status: 'generating', glb_url: null, web_glb_url: null, created_at: new Date().toISOString() })]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.body).not.toContain('<model-viewer');
		expect(res.body).toMatch(/Still being forged/);
		expect(res.body).toContain(`src="${PREVIEW}"`);
		// Its state will change soon, so the CDN must not hold it for long.
		expect(res.getHeader('cache-control')).toBe('public, max-age=30, s-maxage=30');
	});

	it('treats a generation abandoned for over 30 minutes as unavailable, not forever on its way', async () => {
		// The owner library calls a generating row this old stalled
		// (OWN_GENERATION_STALL_MS in api/_lib/forge-store.js): it never finishes by itself.
		const old = new Date(Date.now() - 31 * 60 * 1000).toISOString();
		sqlMock.mockResolvedValueOnce([row({ status: 'generating', glb_url: null, web_glb_url: null, created_at: old })]);
		const res = await get(ID);
		expect(res.statusCode).toBe(404);
		expect(res.body).not.toMatch(/Still being forged/);
	});

	it('does not invent in-progress states the store never writes', async () => {
		sqlMock.mockResolvedValueOnce([row({ status: 'queued', glb_url: null, web_glb_url: null, created_at: new Date().toISOString() })]);
		expect((await get(ID)).statusCode).toBe(404);
	});

	it('names the creator when the model has one', async () => {
		sqlMock.mockResolvedValueOnce([row({ creator_username: 'ada', creator_display_name: 'Ada <L>' })]);
		const res = await get(ID);
		expect(res.body).toContain('href="https://three.ws/u/ada"');
		expect(res.body).toContain('Ada &lt;L&gt;');
	});
});

describe('the preview a chat app unfurls', () => {
	it('uses a 1200x630 card for a model the renderer cannot take, never the square reference image', async () => {
		sqlMock.mockResolvedValueOnce([row({ status: 'generating', glb_url: null, web_glb_url: null, created_at: new Date().toISOString() })]);
		const res = await get(ID);
		const h = head(res.body);
		expect(meta(h, 'property', 'og:image')).toBe(`https://three.ws/api/forge-og?id=${ID}`);
		expect(meta(h, 'property', 'og:image:width')).toBe('1200');
		expect(meta(h, 'property', 'og:image:height')).toBe('630');
		expect(meta(h, 'name', 'twitter:image')).toBe(`https://three.ws/api/forge-og?id=${ID}`);
	});

	it('points a finished model at the card endpoint, which never answers an error, not at the raw renderer', async () => {
		sqlMock.mockResolvedValueOnce([row()]);
		const res = await get(ID);
		const h = head(res.body);
		const card = `https://three.ws/api/forge-og?id=${ID}`;
		expect(meta(h, 'property', 'og:image')).toBe(card);
		expect(meta(h, 'name', 'twitter:image')).toBe(card);
		expect(meta(h, 'property', 'fc:frame:image')).toBe(card);
		expect(res.body).not.toContain('/api/render/glb');
		const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(res.body)[1]);
		const node = Array.isArray(ld['@graph']) ? ld['@graph'].find((n) => n['@type'] === '3DModel') : ld;
		expect(node.thumbnailUrl).toBe(card);
		expect(node.image).toBe(card);
	});

	it('is specific to the model: title, description, canonical and card type', async () => {
		sqlMock.mockResolvedValueOnce([row()]);
		const h = head((await get(ID)).body);
		expect(meta(h, 'property', 'og:title')).toBe('a brass lantern with a glass chimney · Forge · three.ws');
		expect(meta(h, 'property', 'og:description')).toBe('3D model forged on three.ws: &quot;a brass lantern with a glass chimney&quot;');
		expect(meta(h, 'property', 'og:url')).toBe(`https://three.ws/forge/share/${ID}`);
		expect(h).toContain(`<link rel="canonical" href="https://three.ws/forge/share/${ID}">`);
		expect(meta(h, 'name', 'twitter:card')).toBe('summary_large_image');
	});

	it('gives the 404 page a working generic card rather than one that 404s', async () => {
		const h = head((await get(MISSING)).body);
		const img = meta(h, 'property', 'og:image');
		expect(img).toMatch(/^https:\/\/three\.ws\/api\/page-og\?/);
		expect(img).not.toContain(MISSING);
	});
});

describe('hostile prompt text is escaped everywhere on the page', () => {
	// 76 safe characters put the emoji across the 80-unit cut.
	const HOSTILE = `${'x'.repeat(76)}"q' 🦊 <script>alert(1)</script> & <img src=x onerror=alert(2)>`;

	it('never lets markup from the prompt into the head or body', async () => {
		sqlMock.mockResolvedValueOnce([row({ prompt: HOSTILE })]);
		const res = await get(ID);
		expect(res.statusCode).toBe(200);
		expect(res.body).not.toContain('<script>alert(1)');
		expect(res.body).not.toContain('<img src=x');
		expect(res.body).not.toMatch(/onerror=alert\(2\)>/);
		// Every attribute value the prompt reaches stays inside its quotes.
		for (const m of res.body.matchAll(/<meta [a-z]+="[^"]+" content="([^"]*)">/g)) {
			expect(m[1]).not.toMatch(/[<>]/);
		}
	});

	it('cuts a long prompt on a whole character, never half an emoji', async () => {
		sqlMock.mockResolvedValueOnce([row({ prompt: `${'x'.repeat(78)}🦊🦊 tail` })]);
		const res = await get(ID);
		// No lone surrogate and no replacement character anywhere in the page.
		expect(res.body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
		expect(res.body).not.toContain('�');
		expect(meta(head(res.body), 'property', 'og:title')).toBe(`${'x'.repeat(78)}… · Forge · three.ws`);
	});

	it('keeps the prompt intact inside the inline data the page script reads', async () => {
		sqlMock.mockResolvedValueOnce([row({ prompt: HOSTILE })]);
		const res = await get(ID);
		// Only the page's own inline scripts appear; the prompt's </script> cannot close one early.
		const closings = res.body.match(/<\/script>/g) || [];
		const openings = res.body.match(/<script[\s>]/g) || [];
		expect(closings.length).toBe(openings.length);
	});
});

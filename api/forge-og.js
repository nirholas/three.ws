/**
 * Forge creation OG image
 * -----------------------
 * GET /api/forge-og?id=<creation_id>      (also /api/forge/:id/og)
 *
 * The 1200x630 card a chat app unfurls for a shared Forge model: the share
 * page (api/forge-share.js) points og:image, twitter:image, its poster and its
 * JSON-LD thumbnail here, so one cached image serves the crawler and the
 * person.
 *
 * Always a raster image at exactly 1200x630, because X, Facebook, LinkedIn and
 * Discord do not render SVG and crop anything that is not 1.91:1. A ladder,
 * each rung taken only when the one above it cannot answer:
 *   - a finished model: a render of the model itself (the same frame
 *     /api/render/glb paints), as a JPEG of tens of KB rather than the
 *     renderer's PNG of hundreds (api/_lib/forge-og-render.js);
 *   - with a reference image: that image letterboxed over a blurred, darkened
 *     cover of itself, as a JPEG (a square WebP would be cropped or dropped);
 *   - without one, or when it cannot be fetched or decoded: a PNG text card
 *     with the prompt;
 *   - a missing, private or malformed id: one generic PNG card, 404, identical
 *     in every case so a private model's id leaks nothing.
 * If rasterizing itself fails, the request is redirected to the static Forge
 * card (/og/forge-og.png), so a crawler is never handed an error image. Only
 * the render of a finished model is cached for a day: anything painted while
 * the model is unfinished, or because a better rung failed, lives 5 minutes.
 *
 * No client-key auth: if a creator has the ID they've chosen to share it.
 * UUIDs are unguessable by construction. A private model (which is what a
 * content-safety block forces) answers the generic card, the same visibility
 * rule as the share page and the public read.
 */

import { sql } from './_lib/db.js';
import { cors, method, wrap } from './_lib/http.js';
import { env } from './_lib/env.js';
import { isUuid } from './_lib/validate.js';
import { normalizeStoredUrl } from './_lib/r2.js';
import { fetchUpstreamPublic } from './_lib/upstream-fetch.js';
import { stripLoneSurrogates } from './_lib/safe-text.js';
import { clientIp } from './_lib/rate-limit.js';
import { renderableGlb } from './_lib/creation-jsonld.js';
import { renderModelCard } from './_lib/forge-og-render.js';

const W = 1200;
const H = 630;

// A finished model's card does not change.
const CACHE_CARD = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
// A fallback painted because a better rung failed, or for a model still being
// forged, may be replaced by the real card in a minute; never pin it for a day.
const CACHE_TRANSIENT = 'public, max-age=300, s-maxage=300';
// A dead id may come alive (a model made public again).
const CACHE_MISSING = 'public, max-age=60, s-maxage=60';

const PREVIEW_TIMEOUT_MS = 4_000;
const PREVIEW_MAX_BYTES = 8 * 1024 * 1024;
const PREVIEW_MAX_PIXELS = 40_000_000;
const JPEG_QUALITY = 84;

const GENERIC = {
	prompt: 'Turn a sentence, a photo or a sketch into a 3D model',
	kicker: 'Forge on three.ws',
};

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');
	const origin = env.APP_ORIGIN || 'https://three.ws';

	if (!id || !isUuid(id)) return sendTextCard(res, origin, 404, CACHE_MISSING, GENERIC);

	let row;
	try {
		[row] = await sql`
			SELECT id, prompt, preview_image_url, status,
			       glb_url, web_glb_url, web_size_bytes, size_bytes
			FROM forge_creations
			WHERE id = ${id}
			  AND (visibility IS NULL OR visibility IN ('public', 'unlisted'))
			LIMIT 1
		`;
	} catch (err) {
		console.error('[forge-og] creation read failed:', err?.message);
		// Nothing is known to be missing, so no 404; and nothing is cached, so
		// the real card replaces this one as soon as the database answers.
		return sendTextCard(res, origin, 200, 'no-store', GENERIC);
	}

	if (!row) return sendTextCard(res, origin, 404, CACHE_MISSING, GENERIC);

	const card = { prompt: row.prompt || 'Forged creation', kicker: '3D model forged on three.ws' };

	// The same choice as the share page's viewer: the light web GLB, else the
	// original, skipping one the renderer would refuse for its size.
	const glbUrl = row.status === 'done' && row.glb_url
		? renderableGlb([
				{ url: normalizeStoredUrl(row.web_glb_url) || null, sizeBytes: row.web_size_bytes },
				{ url: normalizeStoredUrl(row.glb_url) || null, sizeBytes: row.size_bytes },
			])
		: null;
	if (glbUrl) {
		const jpeg = await renderModelCard({ glbUrl, ip: clientIp(req) });
		if (jpeg) return sendImage(res, 'image/jpeg', CACHE_CARD, jpeg);
	}
	// Below the render, nothing is final for a model that has one coming or one
	// that just failed to paint.
	const settled = row.status === 'done' && !glbUrl ? CACHE_CARD : CACHE_TRANSIENT;

	const previewUrl = normalizeStoredUrl(row.preview_image_url) || null;
	if (!previewUrl) return sendTextCard(res, origin, 200, settled, card);

	const bytes = await fetchPreview(previewUrl);
	if (bytes) {
		try {
			return sendImage(res, 'image/jpeg', settled, await letterbox(bytes));
		} catch (err) {
			console.warn('[forge-og] reference image did not decode:', String(err?.message || err).slice(0, 160));
		}
	}
	return sendTextCard(res, origin, 200, CACHE_TRANSIENT, card);
});

function sendImage(res, type, cacheControl, bytes) {
	res.statusCode = 200;
	res.setHeader('content-type', type);
	res.setHeader('content-length', String(bytes.length));
	res.setHeader('cache-control', cacheControl);
	res.end(bytes);
}

/** The reference image's bytes, or null when it is unreachable, not an image, or too large. */
async function fetchPreview(url) {
	let r;
	try {
		r = await fetchUpstreamPublic(
			url,
			// One deadline for the whole exchange, body included: the per-attempt
			// timeout alone stops waiting for headers, not for a slow body.
			{ headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' }, signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS) },
			{ name: 'forge-og-preview', timeoutMs: PREVIEW_TIMEOUT_MS, attempts: 1, label: 'forge-og preview' },
		);
	} catch (err) {
		console.warn('[forge-og] reference image fetch failed:', String(err?.message || err).slice(0, 160));
		return null;
	}
	const type = (r.headers.get('content-type') || '').toLowerCase();
	// SVG is a document, not a photo: never hand one to the rasterizer.
	if (!type.startsWith('image/') || type.startsWith('image/svg')) {
		await r.body?.cancel().catch(() => {});
		return null;
	}
	if (Number(r.headers.get('content-length')) > PREVIEW_MAX_BYTES) {
		await r.body?.cancel().catch(() => {});
		return null;
	}
	return readCapped(r, PREVIEW_MAX_BYTES);
}

async function readCapped(r, max) {
	if (!r.body) return null;
	const reader = r.body.getReader();
	const chunks = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > max) {
				await reader.cancel().catch(() => {});
				return null;
			}
			chunks.push(value);
		}
	} catch {
		return null;
	}
	return total ? Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))) : null;
}

/**
 * Fit the whole image into 1200x630 over a blurred, darkened cover of itself,
 * so nothing of the model is cropped and there are no flat bars. The backdrop
 * is blurred at 1/20 scale and enlarged, which looks the same as a full-size
 * blur at well under half the CPU.
 */
async function letterbox(bytes) {
	const { default: sharp } = await import('sharp');
	const input = () => sharp(bytes, { animated: false, limitInputPixels: PREVIEW_MAX_PIXELS, failOn: 'error' }).rotate();
	const [backdrop, subject] = await Promise.all([
		input()
			.flatten({ background: '#0b0d10' })
			.resize(W / 20, Math.round(H / 20), { fit: 'cover' })
			.blur(2)
			.resize(W, H, { kernel: 'cubic' })
			.modulate({ brightness: 0.42, saturation: 0.9 })
			.toBuffer(),
		input().resize(W, H, { fit: 'inside' }).png().toBuffer(),
	]);
	return sharp(backdrop)
		.composite([{ input: subject, gravity: 'center' }])
		.jpeg({ quality: JPEG_QUALITY, progressive: true })
		.toBuffer();
}

async function sendTextCard(res, origin, status, cacheControl, card) {
	let png;
	try {
		const { default: sharp } = await import('sharp');
		png = await sharp(Buffer.from(renderTextCardSvg(card)), { density: 72 })
			.resize(W, H)
			.png({ compressionLevel: 9 })
			.toBuffer();
	} catch (err) {
		console.error('[forge-og] card rasterize failed:', String(err?.message || err).slice(0, 160));
		res.statusCode = 302;
		res.setHeader('location', `${origin}/og/forge-og.png`);
		res.setHeader('cache-control', 'no-store');
		res.end();
		return;
	}
	res.statusCode = status;
	res.setHeader('content-type', 'image/png');
	res.setHeader('cache-control', cacheControl);
	res.end(png);
}

// The production container ships Liberation fonts only, and no emoji font, so
// emoji would paint as empty boxes. Drop them (and their joiners and
// modifiers) from the card text.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0e|\ufe0f|\u20e3/gu;

const PROMPT_FONT = 62;
const PROMPT_LINE = 76;
// Liberation Sans Bold averages a little over half an em per character, so 30
// characters at 62px stay inside the 1040px text column.
const CHARS_PER_LINE = 30;
const MAX_LINES = 3;

function cardText(s) {
	return stripLoneSurrogates(String(s ?? ''))
		.replace(EMOJI, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Word-wrap onto at most MAX_LINES lines, ending a cut final line with an ellipsis. */
function wrapLines(text) {
	const words = text.split(' ').flatMap((w) => {
		const chars = Array.from(w);
		if (chars.length <= CHARS_PER_LINE) return [w];
		const parts = [];
		for (let i = 0; i < chars.length; i += CHARS_PER_LINE) parts.push(chars.slice(i, i + CHARS_PER_LINE).join(''));
		return parts;
	});
	const lines = [];
	let line = '';
	let i = 0;
	for (; i < words.length; i++) {
		const next = line ? `${line} ${words[i]}` : words[i];
		if (Array.from(next).length <= CHARS_PER_LINE) {
			line = next;
			continue;
		}
		lines.push(line);
		line = words[i];
		if (lines.length === MAX_LINES) break;
	}
	if (lines.length < MAX_LINES && line) {
		lines.push(line);
		i = words.length;
	}
	if (i < words.length) {
		const last = Array.from(lines[MAX_LINES - 1]);
		lines[MAX_LINES - 1] = `${last.slice(0, CHARS_PER_LINE - 1).join('').trimEnd()}…`;
	}
	return lines;
}

/** The text card as SVG, pure, so its escaping and layout are testable without sharp. */
export function renderTextCardSvg({ prompt, kicker = '3D model forged on three.ws' }) {
	const text = cardText(prompt) || 'Forged creation';
	const lines = wrapLines(text);
	const font = "'Liberation Sans', Inter, Arial, Helvetica, sans-serif";
	const top = 300 - ((lines.length - 1) * PROMPT_LINE) / 2;
	const tspans = lines
		.map((l, n) => `<tspan class="p" x="80" y="${top + n * PROMPT_LINE}">${escapeXml(l)}</tspan>`)
		.join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
	<defs>
		<radialGradient id="glow" cx="88%" cy="8%" r="75%">
			<stop offset="0" stop-color="#6ee7b7" stop-opacity="0.22"/>
			<stop offset="1" stop-color="#6ee7b7" stop-opacity="0"/>
		</radialGradient>
	</defs>
	<rect width="${W}" height="${H}" fill="#0b0d10"/>
	<rect width="${W}" height="${H}" fill="url(#glow)"/>
	<g transform="translate(80 70)" fill="none" stroke="#6ee7b7" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
		<path d="M24 2 4 13v22l20 11 20-11V13L24 2Z"/>
		<path d="m4 13 20 11 20-11"/>
		<path d="M24 24v22"/>
	</g>
	<text x="146" y="104" font-family="${font}" font-size="30" font-weight="700" fill="#ececf1">three.ws<tspan fill="#9a9aa3" font-weight="400" dx="10">Forge</tspan></text>
	<text font-family="${font}" font-size="${PROMPT_FONT}" font-weight="700" fill="#ececf1">${tspans}</text>
	<rect x="80" y="520" width="1040" height="1" fill="#ffffff" fill-opacity="0.12"/>
	<text x="80" y="570" font-family="${font}" font-size="26" fill="#9a9aa3">${escapeXml(kicker)}</text>
	<text x="1120" y="570" text-anchor="end" font-family="${font}" font-size="26" font-weight="700" fill="#6ee7b7">Make your own at three.ws/forge</text>
</svg>`;
}

function escapeXml(s) {
	return String(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

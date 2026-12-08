/**
 * The first rung of a shared Forge model's link-preview card (api/forge-og.js):
 * a 1200x630 render of the finished model itself, re-encoded as a JPEG.
 *
 * The renderer answers a PNG of 130 to 330 KB for a typical model, which is
 * over the roughly 300 KB WhatsApp accepts for an unfurl image; the same frame
 * as a progressive mozjpeg JPEG is 18 to 41 KB (measured on public models,
 * 2026-12-08). Every way this rung can fail (the per-caller render budget is
 * spent, the GLB is gone or refused, the renderer errors or is slower than a
 * crawler will wait) answers null, so the card falls through to the next rung
 * instead of to an error.
 */

import { limits } from './rate-limit.js';
import { RENDER_MAX_GLB_BYTES } from './creation-jsonld.js';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
// Chat-app crawlers give up on an image after a few seconds; a render that has
// not answered by then is abandoned for this request (it keeps its render slot
// until it ends) and the card falls back to something it can paint at once.
export const RENDER_DEADLINE_MS = 7_000;
const JPEG_QUALITY = 84;
// The stage color /api/render/glb paints behind every share-card render.
const STAGE = '#0a0a0a';

/**
 * @param {{ glbUrl: string, ip?: string|null }} o
 * @returns {Promise<Buffer|null>} a 1200x630 JPEG, or null when the card must fall back
 */
export async function renderModelCard({ glbUrl, ip }) {
	// One budget with /api/render/glb and /api/render/avatar-clip: they share
	// the browser, and a cache-busting query string must not buy free renders.
	const rl = await limits.renderIp(ip || 'anon');
	if (!rl.success) return null;

	const png = await renderWithin(glbUrl, RENDER_DEADLINE_MS);
	if (!png) return null;
	try {
		const { default: sharp } = await import('sharp');
		return await sharp(png, { failOn: 'error' })
			.flatten({ background: STAGE })
			.resize(CARD_WIDTH, CARD_HEIGHT, { fit: 'cover' })
			.jpeg({ quality: JPEG_QUALITY, progressive: true, mozjpeg: true })
			.toBuffer();
	} catch (err) {
		console.warn('[forge-og] render did not re-encode:', String(err?.message || err).slice(0, 160));
		return null;
	}
}

async function renderWithin(glbUrl, ms) {
	let timer;
	const deadline = new Promise((resolve) => {
		timer = setTimeout(() => {
			console.warn(`[forge-og] render passed its ${ms} ms deadline; falling back`);
			resolve(null);
		}, ms);
	});
	const render = (async () => {
		// Loaded on demand so a card that never renders does not pull in the
		// renderer and its browser lane.
		const { renderGlbToPng } = await import('./render-glb.js');
		return renderGlbToPng({
			glbUrl,
			width: CARD_WIDTH,
			height: CARD_HEIGHT,
			background: STAGE,
			maxBytes: RENDER_MAX_GLB_BYTES,
		});
	})().catch((err) => {
		console.warn('[forge-og] render failed:', String(err?.message || err).slice(0, 160));
		return null;
	});
	try {
		const png = await Promise.race([render, deadline]);
		return png?.length ? png : null;
	} finally {
		clearTimeout(timer);
	}
}

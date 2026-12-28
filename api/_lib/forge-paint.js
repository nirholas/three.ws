// Colour for a finished Forge model whose engine returned a bare shape.
//
// The free Hugging Face lane runs Hunyuan3D's shape_generation, because the
// Space's textured endpoint crashes (api/_providers/huggingface.js), so most free
// models arrive with no colour at all. The row still names the picture the model
// was built from; this fetches it and hands both to the painter
// (glb-photo-paint.js). forge-store.js calls it once per finished model.
//
// Best effort by design: every failure answers the model unchanged, so a painter
// fault costs the colour and never the model.

import { Buffer } from 'node:buffer';
import { inspectGlb } from './glb-inspect.js';
import { fetchUpstreamPublic } from './upstream-fetch.js';
import { paintGlbInWorker } from './glb-photo-paint.js';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 10_000;
/**
 * Below the painter's own default: a status check runs this inline, and the
 * assistant clients stop waiting on one after 30 s (gpt-forge-client.js pollOnce).
 * A 200,000 triangle car took about 5 s.
 */
const PAINT_BUDGET_MS = 20_000;

/** True for a static shape with no texture. Reads the JSON chunk only. */
export function looksBare(glb) {
	const info = inspectGlb(glb);
	return Boolean(info && info.triangleCount > 0 && !info.textureCount && !info.isRigged && !info.animationCount);
}

async function readPicture(url) {
	const inline = /^data:image\/[\w.+-]+;base64,(.+)$/s.exec(url);
	let buf;
	if (inline) buf = Buffer.from(inline[1], 'base64');
	else {
		// The picture can be a URL the caller named, so every redirect hop is checked.
		const resp = await fetchUpstreamPublic(url, {}, { timeoutMs: IMAGE_TIMEOUT_MS, attempts: 2, label: 'forge paint picture' });
		buf = Buffer.from(await resp.arrayBuffer());
	}
	if (!buf.length || buf.length > MAX_IMAGE_BYTES) throw new Error(`picture is ${buf.length} bytes`);
	return buf;
}

// An open tab's poll and the finalizer cron can finish one job at the same time.
// They share the paint instead of running several seconds of CPU twice.
const inFlight = new Map();

/**
 * @param {Buffer} glb
 * @param {{ pictureUrl?: string|null, creationId?: string|null }} source
 * @returns {Promise<{ buffer: Buffer, painted: boolean, reason: string|null, stats?: object }>}
 */
export async function paintFromPicture(glb, { pictureUrl, creationId = null }) {
	const bare = { buffer: glb, painted: false };
	if (!pictureUrl) return { ...bare, reason: 'no_picture' };
	if (!looksBare(glb)) return { ...bare, reason: 'has_color' };
	const running = creationId && inFlight.get(creationId);
	if (running) return running;
	const job = (async () => {
		const started = Date.now();
		try {
			const result = await paintGlbInWorker(glb, await readPicture(pictureUrl), { timeoutMs: PAINT_BUDGET_MS });
			console.log(
				`[forge-paint] ${creationId || 'model'} ${result.painted ? 'painted' : `left bare (${result.reason})`} in ${Date.now() - started} ms`,
			);
			return { buffer: result.buffer, painted: result.painted, reason: result.reason ?? null, stats: result.stats };
		} catch (err) {
			console.warn(`[forge-paint] ${creationId || 'model'} left bare (error):`, err?.message);
			return { ...bare, reason: 'error' };
		}
	})();
	if (!creationId) return job;
	inFlight.set(creationId, job);
	try {
		return await job;
	} finally {
		inFlight.delete(creationId);
	}
}

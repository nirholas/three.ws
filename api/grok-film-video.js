// GET /api/grok-film-video?url=<https://vidgen.x.ai/...mp4>
//
// Passes a finished Grok Imagine clip through to /video-to-motion. The visitor
// made the clip on their own xAI key from their own browser (src/grok-film.js),
// but xAI's video host sends no CORS headers, so the page cannot read the
// pixels the pose capture needs. This route fetches that one public file and
// streams it back from our origin.
//
// It never sees a key and holds nothing: one host, one path shape, https only,
// no redirects followed, a video content type and a size cap, streamed without
// buffering. The clip URL is xAI's own short-lived public link.

import { Readable, Transform } from 'node:stream';
import { cors, error, method, rateLimited, wrap } from './_lib/http.js';
import { clientIp, ipRateKey, limits } from './_lib/rate-limit.js';
import { pipeToClient } from './_lib/storage-fallback.js';

export const MAX_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 90_000;
const PATH_RE = /^\/xai-vidgen-bucket\/xai-video-[A-Za-z0-9-]{8,80}\.mp4$/;

/** The upstream URL when `raw` is a Grok Imagine clip link, else null. */
export function grokVideoUrl(raw) {
	if (typeof raw !== 'string' || raw.length > 400) return null;
	let url;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || url.hostname !== 'vidgen.x.ai' || url.port || url.username || url.password) return null;
	if (url.search || url.hash || !PATH_RE.test(url.pathname)) return null;
	return url;
}

function capBytes(max) {
	let seen = 0;
	return new Transform({
		transform(chunk, _enc, cb) {
			seen += chunk.length;
			if (seen > max) cb(new Error('clip larger than the cap'));
			else cb(null, chunk);
		},
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	const target = grokVideoUrl(new URL(req.url, 'http://x').searchParams.get('url'));
	if (!target) return error(res, 400, 'bad_url', 'Only Grok Imagine video links (https://vidgen.x.ai/...mp4) can be passed through.');

	const rl = await limits.grokFilmVideoIp(ipRateKey(clientIp(req)));
	if (!rl.success) return rateLimited(res, rl, 'Too many videos from this connection. Wait a few minutes and try again.');

	let upstream;
	try {
		upstream = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
	} catch {
		return error(res, 502, 'upstream_unreachable', 'xAI did not hand over the video. Try again in a moment.');
	}
	if (upstream.status === 403 || upstream.status === 404) {
		return error(res, 410, 'expired', 'That video link has expired. Film the move again.');
	}
	if (!upstream.ok || !upstream.body) {
		return error(res, 502, 'upstream_failed', `xAI answered the video download with ${upstream.status}. Try again.`);
	}
	const type = String(upstream.headers.get('content-type') || '');
	if (!/^video\/mp4\b/i.test(type)) return error(res, 502, 'not_video', 'xAI sent something that is not an MP4 video.');
	const declared = Number(upstream.headers.get('content-length') || 0);
	if (declared > MAX_BYTES) return error(res, 413, 'too_large', 'That video is larger than this page accepts.');

	res.statusCode = 200;
	res.setHeader('content-type', 'video/mp4');
	if (declared > 0) res.setHeader('content-length', String(declared));
	// The visitor's own clip: never stored by a shared cache.
	res.setHeader('cache-control', 'private, no-store');
	res.setHeader('x-content-type-options', 'nosniff');
	await pipeToClient(res, Readable.fromWeb(upstream.body), capBytes(MAX_BYTES));
});

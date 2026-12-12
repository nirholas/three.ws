// RateLimit-* headers on every API response that checked a limiter.
// ---------------------------------------------------------------------------
// Handlers advertise their budget on a 429 (rateLimited in api/_lib/http.js),
// but an agent paces itself best from the answers that succeed: a client that
// sees `ratelimit-remaining: 2` slows down before it is refused. Every limiter
// result is noted on the request context (noteRateLimit in
// api/_lib/request-context.js, called from api/_lib/rate-limit.js), and this
// stamps the tightest one onto the response just before its headers go out.
//
// A handler that set the headers itself keeps its own values: it knows which
// bucket the client should watch better than "the tightest" does.

/** A fresh holder for one request's limiter results. */
export function createRateLimitHolder() {
	return { result: null };
}

/**
 * Write the holder's result as RateLimit-* headers when the response's head is
 * about to be sent. Same shape as setRateLimitHeaders in api/_lib/http.js:
 * ratelimit-limit, ratelimit-remaining, and ratelimit-reset in seconds.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {{ result: { limit: number, remaining: number, reset?: number } | null }} holder
 */
export function advertiseRateLimit(res, holder) {
	const writeHead = res.writeHead;
	res.writeHead = function writeHeadWithRateLimit(...args) {
		const r = holder.result;
		if (r && !res.headersSent && !res.hasHeader('ratelimit-limit')) {
			const now = Date.now();
			res.setHeader('ratelimit-limit', String(r.limit));
			res.setHeader('ratelimit-remaining', String(Math.max(0, r.remaining)));
			res.setHeader('ratelimit-reset', String(Math.max(0, Math.ceil(((r.reset ?? now) - now) / 1000))));
		}
		return writeHead.apply(this, args);
	};
}

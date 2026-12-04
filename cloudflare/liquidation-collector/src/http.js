// HTTP surface of the Cloudflare collector. It mirrors the Node service's
// handler in services/liquidation-collector/src/index.js status for status
// and byte-compatible in body shape, so api/coin/liquidations.js only needs
// LIQUIDATION_COLLECTOR_URL swapped.
//
// Kept free of Durable Object / Workers globals beyond `Response` so it can be
// tested under plain Node (see test/http.test.js).

/**
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [extraHeaders]
 */
export function jsonResponse(status, body, extraHeaders = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'access-control-allow-origin': '*',
			'x-content-type-options': 'nosniff',
			...extraHeaders,
		},
	});
}

/**
 * Call the Durable Object and serve its answer. An RPC that throws (the object
 * resetting on a deploy, an overloaded or exceeded-memory instance) would
 * otherwise escape the Worker as Cloudflare's 1101 HTML page with no CORS
 * header. Callers get a JSON 503 they can retry; the reason goes to the log.
 *
 * @param {string} path
 * @param {() => Promise<unknown>|unknown} read
 */
async function serve(path, read) {
	try {
		return jsonResponse(200, await read());
	} catch (err) {
		console.error(JSON.stringify({ message: 'collector call failed', path, error: err instanceof Error ? err.message : String(err) }));
		return jsonResponse(503, { error: 'collector_unavailable' }, { 'retry-after': '5' });
	}
}

/**
 * Same routing as the Node service:
 *   OPTIONS *          -> 204 + CORS preflight headers
 *   non-GET            -> 405 { error: 'method_not_allowed' }
 *   GET /health        -> 200 health body
 *   GET /liquidations  -> 200 snapshot body
 *   collector throws   -> 503 { error: 'collector_unavailable' } (Worker only)
 *   anything else      -> 404 { error: 'not_found' }
 *
 * @param {Request} request
 * @param {{ health: () => Promise<unknown>|unknown, snapshot: () => Promise<unknown>|unknown }} collector
 */
export async function route(request, collector) {
	const url = new URL(request.url);

	if (request.method === 'OPTIONS') {
		return new Response(null, {
			status: 204,
			headers: {
				'access-control-allow-origin': '*',
				'access-control-allow-methods': 'GET, OPTIONS',
			},
		});
	}

	if (request.method !== 'GET') {
		return jsonResponse(405, { error: 'method_not_allowed' });
	}

	if (url.pathname === '/health') {
		return serve(url.pathname, () => collector.health());
	}

	if (url.pathname === '/liquidations') {
		return serve(url.pathname, () => collector.snapshot());
	}

	return jsonResponse(404, { error: 'not_found' });
}

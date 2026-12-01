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
 */
export function jsonResponse(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'access-control-allow-origin': '*',
		},
	});
}

/**
 * Same routing as the Node service:
 *   OPTIONS *          -> 204 + CORS preflight headers
 *   non-GET            -> 405 { error: 'method_not_allowed' }
 *   GET /health        -> 200 health body
 *   GET /liquidations  -> 200 snapshot body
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
		return jsonResponse(200, await collector.health());
	}

	if (url.pathname === '/liquidations') {
		return jsonResponse(200, await collector.snapshot());
	}

	return jsonResponse(404, { error: 'not_found' });
}

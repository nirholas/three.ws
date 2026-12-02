// GET /api/compliance/closed-products: the public list of money products
// three.ws no longer offers, with why each closed and what still works. Backs
// the page at /legal/closed-products and the closed notice every client shows.
// The list itself is code (api/_lib/closed-products.js), so this is read-only.

import { cors, json, method, wrap, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { CLOSED_ON, listClosedProducts } from '../_lib/closed-products.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	return json(
		res,
		200,
		{ closed_on: CLOSED_ON, products: listClosedProducts() },
		{ 'cache-control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' },
	);
});

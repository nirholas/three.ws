// /api/x402-prepaid/deposit: CLOSED.
//
// Prepaid x402 balances held buyer money so the platform could pay other sellers
// from it, which is holding money for someone else. The product is closed to new
// money (api/_lib/closed-products.js, key x402_prepaid): every request here, GET
// or POST, answers 451 product_closed and records nothing. A balance that already
// exists can be spent on calls until it is gone, or taken back in full through
// /api/x402-prepaid/withdraw.

import { cors, method, rateLimited, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	return refuseClosedProduct(res, 'x402_prepaid');
});

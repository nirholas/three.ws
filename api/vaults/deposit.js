// POST /api/vaults/deposit
//
// Closed. Vaults pooled many people's money behind one trader, which is an
// investment fund, so no vault takes new money (api/_lib/closed-products.js, key
// vaults). Every deposit answers 451 product_closed before anything is read or
// moved. Backers keep every way out: POST /api/vaults/redeem returns their share
// at live NAV, and owners can sell positions back to cash for them.

import { cors, method, wrap } from '../_lib/http.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	return refuseClosedProduct(res, 'vaults');
});

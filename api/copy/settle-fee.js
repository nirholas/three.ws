/**
 * Copy-trading performance fees: closed.
 *
 *   POST /api/copy/settle-fee  → 451 product_closed (copy_fees)
 *
 * This endpoint used to charge a copier a $THREE share of their realized profit
 * above a high-water mark and pay it to the leader. Taking a cut of someone's
 * trading profit for following another trader's calls is paid trading advice,
 * so the fee is gone (api/_lib/closed-products.js). Copy subscriptions keep
 * running with no fee; nothing was ever held by the platform, so there is
 * nothing to withdraw. Both the old charge and settle bodies get the same
 * refusal, before any quote is minted or any payment is verified.
 */

import { cors, method, wrap } from '../_lib/http.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	return refuseClosedProduct(res, 'copy_fees');
});

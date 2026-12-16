/**
 * /api/legal/early-start: the "start my service now" request that EU and UK
 * consumers make before they pay.
 *
 *   GET                    → { applies }      true for a visitor in the EEA or the UK
 *   POST { item, path? }   → { ok, recorded }  writes the audit row
 *
 * A consumer there may withdraw from an online purchase for 14 days (Directive
 * 2011/83/EU; UK Consumer Contracts Regulations 2013). Starting a service inside
 * those days needs their express request, and they must be told the right ends
 * only when the service has been fully delivered. Buyers elsewhere see nothing.
 *
 * Nothing at checkout depends on this: if it is down, the purchase goes through
 * and the buyer simply keeps the stronger right. Browser side:
 * src/shared/early-start.js. Guide: docs/withdrawals.md.
 */

import { getSessionUser } from '../_lib/auth.js';
import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { clientCountry } from '../_lib/client-geo.js';
import { logAuditNow } from '../_lib/audit.js';

// EU 27, Iceland, Liechtenstein, Norway, and the UK.
export const WITHDRAWAL_COUNTRIES = new Set(
	'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB'.split(' '),
);

const ITEM = /^[a-z0-9][a-z0-9:_-]{0,59}$/;
const PATH = /^\/[\x20-\x7e]{0,199}$/;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const country = clientCountry(req);

	if (req.method === 'GET') {
		return json(res, 200, { applies: WITHDRAWAL_COUNTRIES.has(country) }, { 'cache-control': 'private, no-store' });
	}
	const body = await readJson(req, 4_000).catch(() => null);
	if (!body || typeof body.item !== 'string' || !ITEM.test(body.item)) {
		return error(res, 400, 'validation_error', 'item must name what is being bought');
	}
	const user = await getSessionUser(req).catch(() => null);
	const recorded = await logAuditNow({
		userId: user?.id ?? null,
		action: 'early-start-request',
		resourceId: body.item,
		meta: { country, path: typeof body.path === 'string' && PATH.test(body.path) ? body.path : null },
		req,
	});
	return json(res, 200, { ok: true, recorded });
});

// POST /api/webhooks/coinbase: checkout status changes from Coinbase Business.
//
// Covers checkout.payment.{success,failed,expired} and checkout.refund.{success,
// failed}. The signed body is used only to learn which checkout changed; the
// state is then read back from Coinbase, so every event is handled the same way
// and a late or repeated delivery can do no harm.
//
// Setup and the subscription command: docs/coinbase-business.md

import { json, method, error, readBody, wrap } from '../_lib/http.js';
import { coinbaseBusinessConfig, isCheckoutId, verifyCoinbaseWebhook } from '../_lib/coinbase-business.js';
import { syncTopupByCheckoutId } from '../_lib/credit-coinbase.js';

export default wrap(async (req, res) => {
	if (!method(req, res, ['POST'])) return;
	const secret = (process.env.COINBASE_BUSINESS_WEBHOOK_SECRET || '').trim();
	if (!secret || !coinbaseBusinessConfig()) return error(res, 503, 'not_configured', 'Coinbase webhooks are not configured');

	let rawBody;
	try {
		rawBody = await readBody(req, 262_144);
	} catch (err) {
		return error(res, err?.status || 400, 'bad_request', err?.message || 'invalid body');
	}
	// Coinbase is retiring the second name; both carry the same value today.
	const signature = req.headers['x-webhook-signature'] || req.headers['x-hook0-signature'];
	if (!verifyCoinbaseWebhook({ rawBody, signature, secret, headers: req.headers })) {
		return error(res, 401, 'unauthorized', 'invalid or stale webhook signature');
	}

	let event;
	try {
		event = JSON.parse(Buffer.from(rawBody).toString('utf8'));
	} catch {
		return error(res, 400, 'bad_request', 'body is not JSON');
	}
	// The account can hold checkouts made elsewhere (its dashboard, our demos).
	// Those are acknowledged so Coinbase does not keep retrying them.
	if (!isCheckoutId(event?.id)) return json(res, 200, { ok: true, outcome: 'ignored' });
	try {
		const known = await syncTopupByCheckoutId(event.id);
		return json(res, 200, { ok: true, outcome: known ? 'synced' : 'ignored' });
	} catch (err) {
		console.error('[webhooks/coinbase] sync failed for checkout', event.id, err?.message);
		// A non-2xx answer asks Coinbase to deliver this again.
		return error(res, 503, 'sync_failed', 'could not read this checkout back; deliver it again');
	}
});

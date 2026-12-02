/**
 * Signal subscriptions: the follower's control surface.
 *
 *   GET    /api/signals/subscribe                       list the caller's subscriptions
 *   POST   /api/signals/subscribe                       create / update a subscription
 *   POST   /api/signals/subscribe { id, status }        pause / resume / stop
 *   POST   /api/signals/subscribe { id, killed:true }   INSTANT kill (no further pay/trade)
 *   POST   /api/signals/subscribe { id, action:'sync' } deliver pending now (owner-triggered)
 *   DELETE /api/signals/subscribe?id=                   stop (soft, keeps delivery history)
 *
 * Paid live signals are a closed product (../_lib/closed-products.js): paying a
 * trader per signal and executing it automatically is paid trading advice. A
 * live subscription can no longer be created, resumed, un-killed or synced; each
 * of those answers 451 product_closed. Stop, delete and kill stay open for an
 * existing live subscription. `mode:'simulate'` tracks a feed on paper, paying
 * and trading nothing, and stays open. A subscription is owner-authenticated and
 * scoped to an agent the caller owns.
 */

import { cors, json, error, method, wrap, readJson, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';
import { sql } from '../_lib/db.js';
import { deliverSubscription } from '../_lib/signal-engine.js';
import {
	SignalSubscriptionError, listSignalSubscriptions, loadSignalSubscription as loadSub,
	loadSubscribableFeed, subscriptionKnobs, upsertSignalSubscription,
	setSignalSubscriptionStatus, setSignalSubscriptionKilled,
} from '../_lib/signal-subscription-control.js';
import { requireUser, loadOwnedAgent, parseRowId } from './_common.js';
import { assertBearerMaySpend } from '../_lib/spend-scope.js';

// The store itself (api/_lib/signal-subscription-control.js) is shared with the
// threews-agent MCP tool sniper_subscribe.

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST', 'DELETE'])) return;

	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const auth = await requireUser(req, res);
	if (!auth) return;
	const { userId } = auth;
	// Unsubscribing stops everything, so any owning bearer may do it.
	if (req.method === 'POST') assertBearerMaySpend(auth.bearer, req);

	if (req.method === 'GET') {
		return json(res, 200, { subscriptions: await listSignalSubscriptions(userId) });
	}

	if (auth.viaSession && !(await requireCsrf(req, res, userId))) return;

	if (req.method === 'DELETE') {
		const id = parseRowId(new URL(req.url, 'http://x').searchParams.get('id'));
		if (!id) return error(res, 400, 'invalid_id', 'numeric subscription id required');
		const [row] = await sql`
			update signal_subscriptions set status = 'stopped', updated_at = now()
			where id = ${id} and owner_user_id = ${userId} returning id
		`;
		if (!row) return error(res, 404, 'not_found', 'subscription not found');
		return json(res, 200, { ok: true, id: Number(row.id), status: 'stopped' });
	}

	const body = await readJson(req).catch(() => null);
	if (!body) return error(res, 400, 'bad_request', 'JSON body required');

	// ── Mutations on an existing subscription (status / kill / sync) ────────────
	if (body.id && !body.feed_id) {
		const subId = parseRowId(body.id);
		if (!subId) return error(res, 400, 'invalid_id', 'numeric subscription id required');
		// Instant kill: the halt path, takes precedence.
		if (body.killed != null) {
			const killed = body.killed === true || body.killed === 'true';
			if (!killed) {
				const cur = await loadSub(subId, userId);
				if (cur?.mode === 'live') return refuseClosedProduct(res, 'signals_live');
			}
			const row = await setSignalSubscriptionKilled({ userId, subId, killed });
			if (!row) return error(res, 404, 'not_found', 'subscription not found');
			return json(res, 200, { subscription: row });
		}
		if (body.action === 'sync') {
			const row = await loadSub(subId, userId);
			if (!row) return error(res, 404, 'not_found', 'subscription not found');
			if (row.mode === 'live') return refuseClosedProduct(res, 'signals_live');
			const result = await deliverSubscription(row, { maxEvents: 10 });
			return json(res, 200, { ok: true, ...result });
		}
		if (body.status) {
			const status = ['active', 'paused', 'stopped'].includes(body.status) ? body.status : 'paused';
			if (status === 'active') {
				const cur = await loadSub(subId, userId);
				if (cur?.mode === 'live') return refuseClosedProduct(res, 'signals_live');
			}
			// Resuming clears any kill; pausing/stopping leaves the kill flag untouched.
			const row = await setSignalSubscriptionStatus({ userId, subId, status });
			if (!row) return error(res, 404, 'not_found', 'subscription not found');
			return json(res, 200, { subscription: row });
		}
		return error(res, 400, 'no_op', 'nothing to update');
	}

	// ── Create / update a subscription ──────────────────────────────────────────
	if (body.mode === 'live') return refuseClosedProduct(res, 'signals_live');
	if (!body.feed_id) return error(res, 400, 'invalid_feed', 'feed_id required');
	const feedId = parseRowId(body.feed_id);
	if (!feedId) return error(res, 400, 'invalid_feed', 'numeric feed_id required');
	const owned = await loadOwnedAgent(req, res, userId, body.agent_id);
	if (owned.error) return;

	let feed;
	try {
		feed = await loadSubscribableFeed(feedId, body.agent_id);
	} catch (err) {
		if (err instanceof SignalSubscriptionError) return error(res, err.status, err.code, err.message);
		throw err;
	}

	const knobs = subscriptionKnobs(body);

	const subscription = await upsertSignalSubscription({ userId, agentId: body.agent_id, feed, knobs });
	return json(res, 200, { subscription });
});

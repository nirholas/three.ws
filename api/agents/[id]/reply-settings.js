/**
 * Pay per reply settings for an agent's embeds. Owner-only.
 *
 *   GET    /api/agents/:id/reply-settings
 *          → { settings: { enabled, price_usd }, effective_price_usd, floor_usd,
 *              site_share_max_bps, sites: [...], accrued: [...] }
 *   PUT    { enabled, price_usd }            turn it on or off, set the price
 *   POST   { host, share_bps, payout_kind, payout_target }
 *          register (or change) a site that shares reply revenue
 *   DELETE ?host=<host>                       stop sharing with a site
 *
 * Browsers use the session cookie (writes carry CSRF); API keys and OAuth
 * tokens need agents:read / agents:write. The paid route is
 * /api/agents/:id/reply; the guide is docs/x402-batch-settlement.md.
 */

import { getRequestUser, hasScope } from '../../_lib/auth.js';
import { cors, json, wrap, error, readJson, rateLimited } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { requireCsrf } from '../../_lib/csrf.js';
import { isUuid } from '../../_lib/validate.js';
import { sql } from '../../_lib/db.js';
import { CustomSkillError, requireOwnedAgent } from '../../_lib/agent-custom-skills.js';
import {
	atomicsToUsd,
	deleteReplySite,
	listReplySites,
	readReplySettings,
	replyFloorUsd,
	replyPriceAtomics,
	replySettingsSchema,
	siteSchema,
	siteShareCapBps,
	upsertReplySite,
} from '../../_lib/embed-reply.js';
import { embedPayoutsConfig } from '../../_lib/embed-payouts.js';

function firstIssue(parsed) {
	const issue = parsed.error.issues[0];
	return `${issue.path.join('.') || 'body'}: ${issue.message}`;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,PUT,POST,DELETE,OPTIONS', credentials: true })) return;

	const url = new URL(req.url, 'http://x');
	const parts = url.pathname.split('/').filter(Boolean);
	const agentId = url.searchParams.get('id') || parts[2] || null;
	if (!agentId || !isUuid(agentId)) return error(res, 400, 'validation_error', 'valid agent id required');
	if (!['GET', 'PUT', 'POST', 'DELETE'].includes(req.method)) return error(res, 405, 'method_not_allowed', 'method not allowed');

	const write = req.method !== 'GET';
	const user = await getRequestUser(req, res);
	if (!user) return error(res, 401, 'unauthorized', 'sign in or send a bearer token');
	if (user.source === 'bearer' && !hasScope(user.scope, write ? 'agents:write' : 'agents:read')) {
		return error(res, 403, 'insufficient_scope', `this token needs ${write ? 'agents:write' : 'agents:read'}`);
	}
	if (write) {
		const rl = await limits.authIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		if (!(await requireCsrf(req, res, user.id))) return;
	}

	try {
		await requireOwnedAgent(agentId, user.id);
	} catch (err) {
		if (err instanceof CustomSkillError) return error(res, err.status, err.code, err.message);
		throw err;
	}

	if (req.method === 'PUT') {
		const parsed = replySettingsSchema.safeParse(await readJson(req));
		if (!parsed.success) return error(res, 400, 'validation_error', firstIssue(parsed));
		await sql`
			update agent_identities
			set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{pay_per_reply}', ${JSON.stringify(parsed.data)}::jsonb, true),
			    updated_at = now()
			where id = ${agentId} and user_id = ${user.id} and deleted_at is null
		`;
	} else if (req.method === 'POST') {
		const parsed = siteSchema.safeParse(await readJson(req));
		if (!parsed.success) return error(res, 400, 'validation_error', firstIssue(parsed));
		await upsertReplySite(agentId, parsed.data, user.id);
	} else if (req.method === 'DELETE') {
		const host = String(url.searchParams.get('host') || '').trim().toLowerCase();
		if (!host) return error(res, 400, 'validation_error', 'host query param required');
		if (!(await deleteReplySite(agentId, host))) return error(res, 404, 'not_found', 'no site registered with that host');
	}

	const [row] = await sql`select meta from agent_identities where id = ${agentId}`;
	const settings = readReplySettings(row?.meta);
	const sites = await listReplySites(agentId);
	const accrued = await sql`
		select s.host,
		       count(c.id)::int as replies,
		       coalesce(sum(c.site_share_atomics) filter (where c.payout_id is null), 0)::text as unpaid_atomics,
		       coalesce(sum(c.site_share_atomics) filter (where c.payout_id is not null), 0)::text as paid_atomics
		from embed_reply_sites s
		left join embed_reply_charges c on c.site_id = s.id
		where s.agent_id = ${agentId}
		group by s.host
		order by s.host
	`;
	return json(res, 200, {
		settings,
		effective_price_usd: atomicsToUsd(replyPriceAtomics(settings)),
		floor_usd: replyFloorUsd(),
		site_share_max_bps: siteShareCapBps(),
		payouts: embedPayoutsConfig() ? 'on' : 'disbursements_not_configured',
		sites,
		accrued: accrued.map((a) => ({
			host: a.host,
			replies: a.replies,
			unpaid_usd: atomicsToUsd(a.unpaid_atomics),
			paid_usd: atomicsToUsd(a.paid_atomics),
		})),
	}, { 'cache-control': 'no-store' });
});

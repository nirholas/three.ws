// /api/agents/:id/mirror — the custodial copy-trade (mirror) social graph.
//
// Automatic copy trading is a closed product (../_lib/closed-products.js): the
// platform placed trades in a follower's wallet on someone else's signals. Both
// ways in, saving a follow and "sync now", answer 451 product_closed. The exits
// stay open: unfollow and the agent-wide kill switch. The reads stay open so an
// owner can see what was mirrored before the closure.
//
//   GET    /api/agents/:id/mirror                following list + recent fills + counts (owner)
//   POST   /api/agents/:id/mirror                closed: 451 product_closed
//   POST   /api/agents/:id/mirror/unfollow       remove a follow edge (owner)
//   POST   /api/agents/:id/mirror/kill           toggle the agent-wide mirror kill switch (owner)
//   POST   /api/agents/:id/mirror/sync           closed: 451 product_closed
//   GET    /api/agents/:id/mirror/followers      who mirrors this agent (public)
//   GET    /api/agents/:id/mirror/track-record   this leader's real stats (public)
//   GET    /api/agents/:id/mirror/fills          recent mirror fills feed (owner)

import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { assertBearerMaySpend } from '../_lib/spend-scope.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';
import { sql } from '../_lib/db.js';
import { cors, json, method, error, readJson, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { isUuid } from '../_lib/validate.js';
import { logAudit } from '../_lib/audit.js';
import { SKIP_LABELS } from '../_lib/mirror-engine.js';
import { leaderTrackRecord } from '../_lib/mirror-stats.js';
import { saveAgentMeta } from '../_lib/agent-meta.js';

const NETWORKS = new Set(['mainnet', 'devnet']);
const netOf = (v) => (NETWORKS.has(v) ? v : 'mainnet');

async function resolveAuth(req) {
	const session = await getSessionUser(req);
	if (session) return { userId: session.id };
	const bearer = assertBearerMaySpend(await authenticateBearer(extractBearer(req)), req, { kind: 'trade' });
	if (bearer) return { userId: bearer.userId };
	return null;
}

// Owner gate → returns { auth, row } or sends the response and returns null.
async function loadOwned(req, res, id) {
	const auth = await resolveAuth(req);
	if (!auth) { error(res, 401, 'unauthorized', 'sign in to manage mirroring'); return null; }
	const [row] = await sql`SELECT id, user_id, name, meta FROM agent_identities WHERE id = ${id} AND deleted_at IS NULL`;
	if (!row) { error(res, 404, 'not_found', 'agent not found'); return null; }
	if (row.user_id !== auth.userId) { error(res, 403, 'forbidden', 'only the owner can manage this agent’s mirroring'); return null; }
	return { auth, row };
}

// Hydrate follow rows with leader name/avatar for the management UI.
async function hydrateFollows(rows) {
	if (!rows.length) return [];
	const leaderIds = [...new Set(rows.map((r) => r.leader_agent_id))];
	const leaders = await sql`SELECT id, name, avatar_url, profile_image_url FROM agent_identities WHERE id = ANY(${leaderIds})`.catch(() => []);
	const byId = new Map(leaders.map((l) => [l.id, l]));
	return rows.map((r) => {
		const l = byId.get(r.leader_agent_id) || {};
		return {
			id: Number(r.id),
			leader_agent_id: r.leader_agent_id,
			leader_name: l.name || null,
			leader_avatar: l.avatar_url || l.profile_image_url || null,
			network: r.network,
			enabled: r.enabled,
			sizing_mode: r.sizing_mode,
			fixed_sol: r.fixed_sol,
			proportion_pct: r.proportion_pct,
			pct_balance: r.pct_balance,
			max_per_trade_sol: r.max_per_trade_sol,
			daily_budget_sol: r.daily_budget_sol,
			min_leader_sol: r.min_leader_sol,
			copy_sells: r.copy_sells,
			mint_allowlist: r.mint_allowlist || [],
			mint_denylist: r.mint_denylist || [],
			created_at: r.created_at,
			updated_at: r.updated_at,
		};
	});
}

// ── GET /mirror — owner management view ───────────────────────────────────────
async function handleList(req, res, id) {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const owned = await loadOwned(req, res, id);
	if (!owned) return;

	const rl = await limits.walletRead(owned.auth.userId);
	if (!rl.success) return rateLimited(res, rl);

	const [follows, fills, followerCount] = await Promise.all([
		sql`SELECT * FROM agent_mirror_follows WHERE follower_agent_id = ${id} ORDER BY created_at DESC`.catch(() => []),
		sql`
			SELECT f.*, a.name AS leader_name, a.avatar_url AS leader_avatar
			FROM agent_mirror_fills f
			LEFT JOIN agent_identities a ON a.id = f.leader_agent_id
			WHERE f.follower_agent_id = ${id}
			ORDER BY f.created_at DESC LIMIT 30
		`.catch(() => []),
		sql`SELECT count(*)::int AS c, count(*) FILTER (WHERE enabled)::int AS active FROM agent_mirror_follows WHERE leader_agent_id = ${id}`.catch(() => [{ c: 0, active: 0 }]),
	]);

	return json(res, 200, {
		data: {
			is_owner: true,
			killed: owned.row.meta?.mirror_killed === true,
			following: await hydrateFollows(follows),
			following_count: follows.length,
			followers_count: Number(followerCount[0]?.c || 0),
			active_followers: Number(followerCount[0]?.active || 0),
			recent: fills.map(serializeFill),
		},
	});
}

function serializeFill(f) {
	return {
		id: Number(f.id),
		leader_agent_id: f.leader_agent_id,
		leader_name: f.leader_name || null,
		leader_avatar: f.leader_avatar || null,
		side: f.side,
		mint: f.mint,
		leader_sol: f.leader_sol,
		planned_sol: f.planned_sol,
		status: f.status,
		skip_reason: f.skip_reason,
		skip_label: f.skip_reason ? (SKIP_LABELS[f.skip_reason] || f.skip_reason) : null,
		signature: f.signature,
		usd: f.usd,
		price_impact_pct: f.price_impact_pct,
		at: f.created_at,
	};
}

// -- POST /mirror: closed --
function handleUpsert(req, res) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	return refuseClosedProduct(res, 'agent_mirror');
}

// ── POST /mirror/unfollow ─────────────────────────────────────────────────────
async function handleUnfollow(req, res, id) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	const owned = await loadOwned(req, res, id);
	if (!owned) return;
	if (!(await requireCsrf(req, res, owned.auth.userId))) return;

	let body;
	try { body = await readJson(req); } catch { body = {}; }
	const leaderId = typeof body.leader_agent_id === 'string' ? body.leader_agent_id.trim() : '';
	if (!isUuid(leaderId)) return error(res, 400, 'validation_error', 'leader_agent_id must be a UUID');

	const del = await sql`DELETE FROM agent_mirror_follows WHERE follower_agent_id = ${id} AND leader_agent_id = ${leaderId} RETURNING id`;
	logAudit({ userId: owned.auth.userId, action: 'mirror.unfollow', resourceId: id, meta: { leader_agent_id: leaderId }, req });
	return json(res, 200, { data: { removed: del.length > 0 } });
}

// ── POST /mirror/kill — agent-wide kill switch ────────────────────────────────
async function handleKill(req, res, id) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	const owned = await loadOwned(req, res, id);
	if (!owned) return;
	if (!(await requireCsrf(req, res, owned.auth.userId))) return;

	let body;
	try { body = await readJson(req); } catch { body = {}; }
	const killed = body.killed === true;

	const meta = { ...(owned.row.meta || {}), mirror_killed: killed };
	await saveAgentMeta(id, owned.row.meta, meta);
	logAudit({ userId: owned.auth.userId, action: killed ? 'mirror.kill_on' : 'mirror.kill_off', resourceId: id, meta: {}, req });
	return json(res, 200, { data: { killed } });
}

// -- POST /mirror/sync: closed --
function handleSync(req, res) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	return refuseClosedProduct(res, 'agent_mirror');
}

// ── GET /mirror/followers — public ────────────────────────────────────────────
async function handleFollowers(req, res, id) {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const rows = await sql`
		SELECT f.follower_agent_id, f.enabled, f.created_at, a.name, a.avatar_url, a.profile_image_url
		FROM agent_mirror_follows f
		JOIN agent_identities a ON a.id = f.follower_agent_id AND a.deleted_at IS NULL
		WHERE f.leader_agent_id = ${id}
		ORDER BY f.created_at DESC LIMIT 60
	`.catch(() => []);
	return json(res, 200, {
		data: {
			count: rows.length,
			active: rows.filter((r) => r.enabled).length,
			followers: rows.map((r) => ({
				agent_id: r.follower_agent_id,
				name: r.name,
				avatar: r.avatar_url || r.profile_image_url || null,
				enabled: r.enabled,
				since: r.created_at,
			})),
		},
	});
}

// ── GET /mirror/track-record — public, real stats ─────────────────────────────
async function handleTrackRecord(req, res, id) {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const network = netOf(new URL(req.url, 'http://x').searchParams.get('network'));
	const [agent] = await sql`SELECT name, avatar_url, profile_image_url FROM agent_identities WHERE id = ${id} AND deleted_at IS NULL`.catch(() => []);
	if (!agent) return error(res, 404, 'not_found', 'agent not found');
	const record = await leaderTrackRecord(id, network);
	return json(res, 200, { data: { agent: { id, name: agent.name, avatar: agent.avatar_url || agent.profile_image_url || null }, record } });
}

// ── GET /mirror/fills — owner feed (paginated) ────────────────────────────────
async function handleFills(req, res, id) {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const owned = await loadOwned(req, res, id);
	if (!owned) return;

	const url = new URL(req.url, 'http://x');
	const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '40', 10) || 40));
	const beforeId = parseInt(url.searchParams.get('before') || '0', 10) || null;

	const rows = await sql`
		SELECT f.*, a.name AS leader_name, a.avatar_url AS leader_avatar
		FROM agent_mirror_fills f
		LEFT JOIN agent_identities a ON a.id = f.leader_agent_id
		WHERE f.follower_agent_id = ${id}
		  ${beforeId ? sql`AND f.id < ${beforeId}` : sql``}
		ORDER BY f.id DESC LIMIT ${limit}
	`.catch(() => []);
	return json(res, 200, { data: { items: rows.map(serializeFill), next: rows.length === limit ? Number(rows[rows.length - 1].id) : null } });
}

export default async function handler(req, res, id, action) {
	if (!isUuid(id)) { if (cors(req, res)) return; return error(res, 404, 'not_found', 'agent not found'); }
	switch (action) {
		case undefined:
		case '':
			return req.method === 'POST' ? handleUpsert(req, res) : handleList(req, res, id);
		case 'unfollow': return handleUnfollow(req, res, id);
		case 'kill': return handleKill(req, res, id);
		case 'sync': return handleSync(req, res);
		case 'followers': return handleFollowers(req, res, id);
		case 'track-record': return handleTrackRecord(req, res, id);
		case 'fills': return handleFills(req, res, id);
		default:
			if (cors(req, res)) return;
			return error(res, 404, 'not_found', 'unknown mirror action');
	}
}

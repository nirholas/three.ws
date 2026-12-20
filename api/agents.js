/**
 * Agent Identity API
 * ------------------
 * GET  /api/agents           — list caller's agents
 * GET  /api/agents/me        — get or auto-create the caller's default agent
 * POST /api/agents           — create a new agent identity
 * GET  /api/agents/:id       — get one agent (public fields if not owner)
 * PUT  /api/agents/:id       — update agent (owner only)
 * PATCH /api/agents/:id      : partial update; also { inferenceBudget: { daily, monthly } | null }
 * DELETE /api/agents/:id     — soft-delete agent (owner only)
 * POST /api/agents/:id/wallet — link / update wallet
 * DELETE /api/agents/:id/wallet — unlink wallet
 */

import { recordConversion } from './_lib/campaign-ledger.js';
import { getSessionUser, authenticateBearer, extractBearer, hasScope } from './_lib/auth.js';
import { assertBearerMaySpend } from './_lib/spend-scope.js';
import { sql } from './_lib/db.js';
import { cors, isAllowedOrigin, json, method, readJson, wrap, error, serverError, rateLimited } from './_lib/http.js';
import { requireCsrf } from './_lib/csrf.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { createAgentIdentity, mintAgentWalletMeta } from './_lib/agent-create.js';
import { isProductClosedError, refuseClosedProduct } from './_lib/closed-products.js';
import { publicUrl, thumbnailUrl } from './_lib/r2.js';
import { pedigreeScore } from './_lib/genome.js';
import { getSkillPrices, skillPriceMap } from './_lib/skill-price-cache.js';
import { cacheWrap } from './_lib/cache.js';
import { trackAgentOwnerVisit } from './_lib/retention.js';
import { env } from './_lib/env.js';
import { z } from 'zod';
import { isUuid } from './_lib/validate.js';
import { refuseIfRestricted } from './_lib/vroid/license-gate.js';
import {
	normalizeInferenceBudget,
	applyInferenceBudget,
	resumeAfterBudgetChange,
} from './_lib/inference-billing.js';
import { trackConnectorCall } from './_lib/microsoft-surface-events.js';
import { announceIndexNow } from './_lib/indexnow-queue.js';
import { isIndexableAgent } from './_lib/indexable-entity.js';
import { raiseAgentEvent } from './_lib/agent-webhook-events.js';
import { normalizeTabSettings } from './_lib/agent-tab/owner-settings.js';

const animationEntrySchema = z.object({
	name: z.string().trim().min(1).max(60),
	url: z
		.string()
		.trim()
		.min(1)
		.max(2048)
		.refine(
			(u) => /^(https?|ipfs|ar):\/\//.test(u) || u.startsWith('/'),
			'url must be http, https, ipfs, ar, or a root-relative path',
		),
	loop: z.boolean().default(true),
	clipName: z.string().trim().max(120).optional(),
	source: z.enum(['mixamo', 'preset', 'custom']),
	addedAt: z.string().optional(),
});

const animationsSchema = z.array(animationEntrySchema).max(30);

// ── Agent Studio meta contract (P0 foundation) ───────────────────────────────
// PUT /api/agents/:id persists Agent Studio state under meta.studio. This is the
// stable contract the Studio sub-surfaces (P1-P5) bind to — keep it in sync with
// the column comment in 20260619010000_agent_studio.sql.
//
//   meta.studio = {
//     studio_version : number   // schema version of this bag (currently 1)
//     brain   : object          // P1 — { model, provider, graph, ... }
//     memory  : object          // P2 — memory config / retention policy
//     body    : object          // P3 — { outfit, animation, animationRefs, ... }
//     money   : object          // P4 — payout / pricing knobs
//     trading : object          // P5 — { rules, ... } trade automation
//     skills  : object          // skills surface config
//   }
//
// Only these top-level keys are accepted inside meta.studio; any other is
// rejected (400) so a typo or rogue client can't pollute the shared bag. The
// serialized-size limit is enforced separately in handleUpdate. Secrets must
// never be written here — custodial keys live at meta.encrypted_* (stripped on read).
const STUDIO_ALLOWED_KEYS = new Set([
	'studio_version',
	'brain',
	'memory',
	'body',
	'money',
	'trading',
	'skills',
]);

// The agent's home link is rendered as an `href` on other people's screens
// (featured agent, agent picker, galaxy, IRL card), so it may only ever be an
// http(s) URL or a same-origin path. Anything else (`javascript:`, `data:`, a
// protocol-relative `//host`) is refused at the write boundary.
// Returns { value } with the cleaned URL (null when absent) or { error }.
export function normalizeHomeUrl(input) {
	if (input == null || input === '') return { value: null };
	if (typeof input !== 'string') return { error: 'home_url must be a string' };
	const v = input.trim();
	if (!v) return { value: null };
	if (v.length > 2048) return { error: 'home_url is too long' };
	if (v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\')) return { value: v };
	let u;
	try {
		u = new URL(v);
	} catch {
		return { error: 'home_url must be an http(s) URL or a path starting with /' };
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') {
		return { error: 'home_url must be an http(s) URL or a path starting with /' };
	}
	return { value: u.href };
}

// Returns an error message when the client-supplied meta.studio bag is malformed,
// or null when it's absent (nothing to validate) / null (explicit clear) / valid.
// Validates the CLIENT INPUT only — never re-validates already-stored data, so a
// legacy row is never rejected by a later, stricter key set.
function validateStudioMeta(meta) {
	if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
	if (!('studio' in meta)) return null;
	const studio = meta.studio;
	if (studio === null) return null;
	if (typeof studio !== 'object' || Array.isArray(studio)) {
		return 'meta.studio must be an object';
	}
	for (const key of Object.keys(studio)) {
		if (!STUDIO_ALLOWED_KEYS.has(key)) {
			return `meta.studio: unknown key "${key}" (allowed: ${[...STUDIO_ALLOWED_KEYS].join(', ')})`;
		}
	}
	if (
		studio.studio_version !== undefined &&
		(typeof studio.studio_version !== 'number' || !Number.isFinite(studio.studio_version))
	) {
		return 'meta.studio.studio_version must be a number';
	}
	return null;
}

export default wrap(async (req, res) => {
	trackConnectorCall(req, res);
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') return handleList(req, res);
	return handleCreate(req, res);
});

// ── List ───────────────────────────────────────────────────────────────────

async function handleList(req, res) {
	const url = new URL(req.url, 'http://x');
	const isMe = url.pathname.endsWith('/me');
	const onchainOnly = url.searchParams.get('onchain') === 'true';

	// Public lookup: agents backing a given avatar, by avatar_id. Anonymous-safe
	// so any surface that only knows an avatar id (e.g. the agent profile page)
	// can resolve its agent's public on-chain status without owning it. Mirrors
	// the public projection of GET /api/agents/:id — decorate() strips secrets.
	const avatarIdParam = url.searchParams.get('avatar_id');
	if (avatarIdParam && !isMe) {
		if (!isUuid(avatarIdParam)) {
			return error(res, 400, 'validation_error', 'avatar_id must be a UUID');
		}
		let viewer = null;
		try {
			viewer = await resolveAuth(req);
		} catch {
			/* anonymous viewers still get the public projection */
		}
		const rows = await sql`
			SELECT i.*,
			       a.storage_key  AS avatar_storage_key,
			       a.thumbnail_key AS avatar_thumbnail_key,
			       a.visibility   AS avatar_visibility
			  FROM agent_identities i
			  LEFT JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL
			 WHERE i.avatar_id = ${avatarIdParam}
			   AND i.deleted_at IS NULL
			 ORDER BY i.created_at ASC
			 LIMIT 10
		`;
		return json(res, 200, {
			agents: rows.map((row) => decorate(row, !!(viewer && viewer.userId === row.user_id))),
		});
	}

	// /me is the identity bootstrap endpoint hit on every page load, including
	// by anonymous visitors. Treat any auth-resolution failure (DB hiccup,
	// missing sessions table, JWT secret unset) the same as "no auth" so the
	// client falls back to local-only identity instead of seeing a 500.
	let auth;
	try {
		auth = await resolveAuth(req);
	} catch (err) {
		if (isMe) {
			console.error('[agents/me] auth_resolve_failed', err);
			return json(res, 200, { agent: null, warning: 'auth_resolve_failed' });
		}
		throw err;
	}

	if (!auth) {
		if (isMe) return json(res, 200, { agent: null });
		return error(res, 401, 'unauthorized', 'sign in or provide a bearer token');
	}

	if (isMe) return handleGetOrCreateMe(req, res, auth);

	const text = `
		SELECT i.*,
		       a.storage_key  AS avatar_storage_key,
		       a.thumbnail_key AS avatar_thumbnail_key,
		       a.visibility   AS avatar_visibility
		  FROM agent_identities i
		  LEFT JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL
		 WHERE i.user_id = $1
		   AND i.deleted_at IS NULL
		   ${onchainOnly ? `AND (i.erc8004_agent_id IS NOT NULL OR i.meta->>'onchain' IS NOT NULL)` : ''}
		 ORDER BY i.created_at ASC
	`;
	const rows = await sql(text, [auth.userId]);
	return json(res, 200, { agents: rows.map((row) => decorate(row)) });
}


// ── Get-or-create default agent ───────────────────────────────────────────

async function handleGetOrCreateMe(req, res, auth) {
	try {
		let [agent] = await sql`
			SELECT i.*,
			       a.storage_key  AS avatar_storage_key,
			       a.thumbnail_key AS avatar_thumbnail_key,
			       a.visibility   AS avatar_visibility
			  FROM agent_identities i
			  LEFT JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL
			 WHERE i.user_id  = ${auth.userId}
			   AND i.deleted_at IS NULL
			 ORDER BY i.created_at ASC
			 LIMIT 1
		`;

		if (!agent) {
			const { walletAddress, meta } = await mintAgentWalletMeta({ userId: auth.userId });
			await sql`
				INSERT INTO agent_identities (user_id, name, skills, wallet_address, meta)
				SELECT
					${auth.userId},
					${'Agent'},
					${['greet', 'present-model', 'validate-model', 'remember', 'think']},
					${walletAddress},
					${JSON.stringify(meta)}::jsonb
				WHERE NOT EXISTS (
					SELECT 1 FROM agent_identities
					WHERE user_id = ${auth.userId} AND deleted_at IS NULL
				)
			`;
			// Re-select returns the oldest agent: if a concurrent request beat
			// us, that one wins; if both inserted (rare race during first visit),
			// the oldest is canonical and the extra row is harmless.
			[agent] = await sql`
				SELECT i.*,
				       a.storage_key  AS avatar_storage_key,
				       a.thumbnail_key AS avatar_thumbnail_key,
				       a.visibility   AS avatar_visibility
				  FROM agent_identities i
				  LEFT JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL
				 WHERE i.user_id = ${auth.userId} AND i.deleted_at IS NULL
				 ORDER BY i.created_at ASC LIMIT 1
			`;
		}

		await healStaleAvatarId(agent);
		return json(res, 200, { agent: decorate(agent) });
	} catch (err) {
		// Any failure here (missing table, wallet generation error, missing env var)
		// should not brick the client — surface null and let the UI fall back to
		// local-only identity.
		const code = err?.code || '';
		const msg = String(err?.message || '');
		const missing = code === '42P01' || /relation.*does not exist/i.test(msg);
		const warning = missing ? 'agents_table_missing' : 'agent_init_failed';
		console.error(`[agents/me] ${warning}`, err);
		return json(res, 200, { agent: null, warning });
	}
}

// ── Create ────────────────────────────────────────────────────────────────

async function handleCreate(req, res) {
	const auth = await resolveAuth(req);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in or provide a bearer token');
	// Creation mints real wallets — same CSRF gate as PUT/PATCH/DELETE (bearer
	// callers are exempt inside requireCsrf) plus a dedicated per-IP rate limit
	// (NOT the shared auth:ip bucket, which page-load reads used to drain).
	if (!(await requireCsrf(req, res, auth.userId))) return;
	const rl = await limits.agentCreateIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const scopeErr = requireScopeForMutation(auth, res, 'avatars:write');
	if (scopeErr) return scopeErr;

	const body = await readJson(req);
	const name = String(body.name || 'Agent')
		.trim()
		.slice(0, 100);

	if (!name) return error(res, 400, 'validation_error', 'name is required');

	let avatarId = null;
	if (body.avatar_id) {
		const raw = String(body.avatar_id);
		if (!isUuid(raw))
			return error(res, 400, 'validation_error', 'avatar_id must be a UUID');
		const [av] = await sql`
			SELECT id, source_meta FROM avatars
			 WHERE id = ${raw} AND owner_id = ${auth.userId} AND deleted_at IS NULL
			 LIMIT 1
		`;
		if (!av) return error(res, 404, 'not_found', 'avatar not found');
		if (refuseIfRestricted(res, av.source_meta, 'public_agent')) return;
		avatarId = av.id;
	}

	const created = await createAgentIdentity({
		userId: auth.userId,
		name,
		description: body.description,
		personaToneTags: body.persona_tone_tags,
		avatarId,
		skills: body.skills,
		meta: body.meta,
	});
	if (created.blocked) {
		return error(res, 409, 'identity_conflict', created.blocked.message, {
			integrity: created.blocked.integrity,
		});
	}
	const { agent } = created;

	queueMicrotask(() => recordConversion(req, 'agent_created', auth.userId));
	return json(res, 201, { agent: decorate(agent) });
}

// ── Get One ───────────────────────────────────────────────────────────────

export async function handleGetOne(req, res, id) {
	// Writes and credentialed reads stay first-party. A site that is not three.ws
	// (an <agent-3d> embed on a SharePoint page, say) may still read the public
	// record without credentials, so it gets a wildcard origin for reads only.
	const origin = req.headers.origin;
	const thirdParty = Boolean(origin) && !isAllowedOrigin(origin, null);
	if (
		thirdParty
			? cors(req, res, { origins: '*', methods: 'GET,OPTIONS' })
			: cors(req, res, { methods: 'GET,PUT,PATCH,DELETE,OPTIONS', credentials: true })
	) {
		return;
	}
	if (!method(req, res, ['GET', 'PUT', 'PATCH', 'DELETE'])) return;

	if (!isUuid(String(id || ''))) return error(res, 404, 'not_found', 'agent not found');

	if (req.method === 'GET') {
		const rl = await limits.publicIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);

		const [row] = await sql`
			SELECT i.*,
			       u.display_name as author_name,
			       u.avatar_url   as author_avatar,
			       a.storage_key  AS avatar_storage_key,
			       a.thumbnail_key AS avatar_thumbnail_key,
			       a.visibility   AS avatar_visibility,
			       EXISTS (
			         SELECT 1 FROM seeker_genesis_verifications sgv
			         WHERE sgv.user_id = i.user_id
			       ) AS owner_seeker_verified
			FROM agent_identities i
			LEFT JOIN users u   ON i.user_id = u.id
			LEFT JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL
			WHERE i.id = ${id} AND i.deleted_at IS NULL
		`;
		if (!row) return error(res, 404, 'not_found', 'agent not found');

		// Skill prices come from the cache (1h TTL, invalidated on price edits)
		// rather than an inline subquery, so the dominant repeat read on this hot
		// path never touches agent_skill_prices once the agent is warm. Pricing is
		// decoration: a cache-backend hiccup or agent_skill_prices read failure must
		// never 500 the whole profile (the frontend renders that as "Couldn't load
		// this agent"). Degrade to an empty price map and keep serving the agent.
		try {
			row.skill_prices = skillPriceMap(await getSkillPrices(id));
		} catch (err) {
			console.warn('[agents] skill_prices lookup failed, defaulting to {}:', err?.message);
			row.skill_prices = {};
		}

		// Self-heal of a dangling avatar_id is opportunistic maintenance, not part
		// of the read contract. If the avatars probe throws, leave avatar_id as-is
		// and let the frontend fall back to its placeholder — never fail the fetch.
		try {
			await healStaleAvatarId(row);
		} catch (err) {
			console.warn('[agents] healStaleAvatarId failed, leaving avatar_id intact:', err?.message);
		}

		// chat_count is supplementary decoration on the agent record — never let
		// a usage-stats query failure (e.g. usage_events not yet migrated, code
		// 42P01) take down the whole agent fetch. Degrade to 0.
		try {
			// COUNT(*) over the append-only usage_events table per agent GET — cache
			// it per agent for 60s so a popular profile doesn't re-scan the partition
			// on every view. chat_count is decorative, so slight staleness is fine.
			row.chat_count = await cacheWrap(`agent:chat_count:${id}`, 60, async () => {
				const [chatRow] = await sql`
					SELECT COUNT(*)::int AS total
					FROM usage_events
					WHERE agent_id = ${id} AND kind = 'llm'
				`;
				return chatRow?.total ?? 0;
			});
		} catch (err) {
			console.warn(
				'[agents] chat_count usage_events query failed, defaulting to 0:',
				err?.message,
			);
			row.chat_count = 0;
		}

		// Public fields if not owner; full record if owner. Auth on a public GET
		// is best-effort — anonymous viewers still get the public projection.
		const auth = await resolveAuth(req).catch(() => null);
		const isOwner = auth?.userId === row.user_id;
		// Week-2 retention signal (README roadmap, phase 2). An owner opening
		// their own agent is a return visit; one coarse row per owner/agent/UTC
		// day, written detached so it can never slow or fail this read. Visitors
		// are not tracked here at all.
		if (isOwner) trackAgentOwnerVisit({ userId: auth.userId, agentId: row.id });
		return json(res, 200, { agent: decorate(row, isOwner) });
	}

	if (req.method === 'PUT') {
		const auth = await resolveAuth(req);
		if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
		if (!(await requireCsrf(req, res, auth.userId))) return;
		return handleUpdate(req, res, id, auth);
	}

	if (req.method === 'PATCH') {
		const auth = await resolveAuth(req);
		if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
		if (!(await requireCsrf(req, res, auth.userId))) return;
		return handlePatchEdits(req, res, id, auth);
	}

	if (req.method === 'DELETE') {
		const auth = await resolveAuth(req);
		if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
		if (!(await requireCsrf(req, res, auth.userId))) return;
		return handleDelete(req, res, id, auth);
	}
}

// ── Update ────────────────────────────────────────────────────────────────

export async function handleUpdate(req, res, id, auth) {
	const scopeErr = requireScopeForMutation(auth, res, 'avatars:write');
	if (scopeErr) return scopeErr;
	const [existing] = await sql`
		SELECT id, user_id, meta FROM agent_identities WHERE id = ${id} AND deleted_at IS NULL
	`;
	if (!existing) return error(res, 404, 'not_found', 'agent not found');
	if (existing.user_id !== auth.userId) return error(res, 403, 'forbidden', 'not your agent');

	const body = await readJson(req);

	// Reject a malformed Agent Studio bag up front (unknown top-level keys, bad
	// studio_version) so the shared meta.studio contract stays clean for P1-P5.
	const studioErr = validateStudioMeta(body.meta);
	if (studioErr) return error(res, 400, 'validation_error', studioErr);
	const homeUrl = normalizeHomeUrl(body.home_url);
	if (homeUrl.error) return error(res, 400, 'validation_error', homeUrl.error);

	// An agent may only point at an avatar its owner owns; the public manifest
	// resolves the linked avatar's storage key without re-checking ownership.
	let avatarId = null;
	if (body.avatar_id) {
		const raw = String(body.avatar_id);
		if (!isUuid(raw)) return error(res, 400, 'validation_error', 'avatar_id must be a UUID');
		const [av] = await sql`
			SELECT id, source_meta FROM avatars
			 WHERE id = ${raw} AND owner_id = ${auth.userId} AND deleted_at IS NULL
			 LIMIT 1
		`;
		if (!av) return error(res, 404, 'not_found', 'avatar not found');
		if (refuseIfRestricted(res, av.source_meta, 'public_agent')) return;
		avatarId = av.id;
	}

	// Server-side meta merge. GET strips encrypted_wallet_key /
	// encrypted_solana_secret before returning meta, so a client read-modify-write
	// must never be able to wipe (or set) them: merge the client's meta over the
	// stored row and always carry the stored encrypted_* keys through unchanged.
	let mergedMeta = null;
	if (body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)) {
		const existingMeta = existing.meta || {};
		const clientMeta = { ...body.meta };
		delete clientMeta.encrypted_wallet_key;
		delete clientMeta.encrypted_solana_secret;
		// The money keys arm autonomous spending, raise its limits, or say where
		// the agent is paid. A bearer may send them back unchanged (a client's
		// read-modify-write does), but changing one needs the spend scope.
		if (auth.source === 'bearer' && changesMoneyMeta(existingMeta, clientMeta)) {
			assertBearerMaySpend({ scope: auth.scope }, req);
		}
		mergedMeta = { ...existingMeta, ...clientMeta };
		if ('encrypted_wallet_key' in existingMeta) {
			mergedMeta.encrypted_wallet_key = existingMeta.encrypted_wallet_key;
		}
		if ('encrypted_solana_secret' in existingMeta) {
			mergedMeta.encrypted_solana_secret = existingMeta.encrypted_solana_secret;
		}
		// Size-guard the Agent Studio bag (meta.studio) so a malformed/oversized
		// brain graph can't bloat the row or the jsonb GIN index. 256KB is far
		// above any realistic node graph; reject rather than silently truncate.
		if (mergedMeta.studio) {
			const studioBytes = Buffer.byteLength(JSON.stringify(mergedMeta.studio), 'utf8');
			if (studioBytes > 256 * 1024) {
				return error(res, 413, 'studio_too_large',
					`meta.studio exceeds 256KB (${studioBytes} bytes)`);
			}
		}
		// The inference budget (and its exhaustion stamp) is written only through
		// the validated `inferenceBudget` field below, never by a raw meta merge.
		delete mergedMeta.inference_budget;
		if (existingMeta.inference_budget) mergedMeta.inference_budget = existingMeta.inference_budget;
		// Same for the Agent Tab markup and payout (the `tabMarkup` field below).
		delete mergedMeta.tab;
		if (existingMeta.tab) mergedMeta.tab = existingMeta.tab;
	}

	// PATCH { tabMarkup: { markup_bps, payout_address? } | null }: what a
	// visitor paying with an Agent Tab adds for the owner, and where it is paid
	// (api/_lib/agent-tab/owner-settings.js, docs/agent-tab.md). It says where
	// money goes, so a bearer needs the spend scope to change it.
	const tabInput = body.tabMarkup !== undefined ? body.tabMarkup : body.tab_markup;
	if (tabInput !== undefined) {
		let tabSettings;
		try {
			tabSettings = normalizeTabSettings(tabInput);
		} catch (err) {
			return error(res, err.status || 400, err.code || 'validation_error', err.message);
		}
		const base = mergedMeta || { ...(existing.meta || {}) };
		if (auth.source === 'bearer' && stableJson(tabSettings) !== stableJson(base.tab ?? null)) {
			assertBearerMaySpend({ scope: auth.scope }, req);
		}
		if (tabSettings) base.tab = tabSettings;
		else delete base.tab;
		mergedMeta = base;
	}

	// PATCH { inferenceBudget: { daily, monthly } | null }: cap the credits this
	// agent's model calls may burn (api/_lib/inference-billing.js). Changing it
	// clears a recorded exhaustion and restarts an agent the budget had stopped.
	const budgetInput = body.inferenceBudget !== undefined ? body.inferenceBudget : body.inference_budget;
	let budgetChanged = false;
	if (budgetInput !== undefined) {
		let budget;
		try {
			budget = normalizeInferenceBudget(budgetInput);
		} catch (err) {
			return error(res, err.status || 400, err.code || 'validation_error', err.message);
		}
		mergedMeta = applyInferenceBudget(mergedMeta || existing.meta || {}, budget);
		budgetChanged = true;
	}

	// Brain Studio compiles its visual graph (meta.studio.brain) down to the real
	// persona_prompt column that api/chat.js consumes, so existing chat surfaces
	// keep working. Accept it here as part of brain-config handling. A string ""
	// is non-null, so COALESCE persists it (clears the persona); `undefined`
	// becomes null below, so COALESCE leaves the stored value untouched.
	const personaPrompt = typeof body.persona_prompt === 'string'
		? body.persona_prompt.slice(0, 8000)
		: null;

	const [updated] = await sql`
		UPDATE agent_identities SET
			name           = COALESCE(${body.name || null}, name),
			description    = COALESCE(${body.description || null}, description),
			avatar_id      = COALESCE(${avatarId}, avatar_id),
			skills         = COALESCE(${body.skills || null}, skills),
			meta           = COALESCE(${mergedMeta ? JSON.stringify(mergedMeta) : null}::jsonb, meta),
			persona_prompt = COALESCE(${personaPrompt}, persona_prompt),
			home_url       = COALESCE(${homeUrl.value}, home_url),
			updated_at     = now()
		WHERE id = ${id}
		RETURNING *
	`;
	if (budgetChanged) await resumeAfterBudgetChange(id, existing.meta);
	if (updated) {
		announceIndexNow('agent', id, {
			indexable: updated.is_public !== false && isIndexableAgent(updated),
			source: 'agent',
		});
		await raiseAgentEvent('agent.updated', updated);
	}
	return json(res, 200, { agent: decorate(updated) });
}

// ── Patch (partial update) ────────────────────────────────────────────────

async function handlePatchEdits(req, res, id, auth) {
	return handleUpdate(req, res, id, auth);
}

// ── Delete ────────────────────────────────────────────────────────────────

async function handleDelete(req, res, id, auth) {
	const scopeErr = requireScopeForMutation(auth, res, 'avatars:delete');
	if (scopeErr) return scopeErr;
	const [existing] = await sql`
		SELECT id, user_id, name, description, is_public, avatar_id, created_at, updated_at
		FROM agent_identities WHERE id = ${id} AND deleted_at IS NULL
	`;
	if (!existing) return error(res, 404, 'not_found', 'agent not found');
	if (existing.user_id !== auth.userId) return error(res, 403, 'forbidden', 'not your agent');

	// Soft-delete the agent and purge dependent records in a single transaction.
	// agent_actions / agent_memories have ON DELETE CASCADE FKs but the soft-delete
	// leaves the row in place, so we delete dependents explicitly.
	await sql.transaction([
		sql`UPDATE agent_identities SET deleted_at = now() WHERE id = ${id}`,
		sql`DELETE FROM agent_actions  WHERE agent_id = ${id}`,
		sql`DELETE FROM agent_memories WHERE agent_id = ${id}`,
	]);
	announceIndexNow('agent', id, { indexable: false, wasPublic: existing.is_public !== false, reason: 'delete', source: 'agent' });
	await raiseAgentEvent('agent.deleted', existing);
	return json(res, 200, { ok: true });
}

// ── Wallet ────────────────────────────────────────────────────────────────

export async function handleWallet(req, res, id, action = null) {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;

	const auth = await resolveAuth(req);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
	// Provisioning, setting or clearing the wallet decides where the agent's
	// payouts land (api/_lib/payout.js falls back to wallet_address).
	if (auth.source === 'bearer') assertBearerMaySpend({ scope: auth.scope }, req);

	// CSRF check before any DB lookups for state-mutating methods.
	if (req.method !== 'GET') {
		if (!(await requireCsrf(req, res, auth.userId))) return;
	}

	const [existing] = await sql`
		SELECT id, user_id, wallet_address, chain_id, meta FROM agent_identities WHERE id = ${id} AND deleted_at IS NULL
	`;
	if (!existing) return error(res, 404, 'not_found', 'agent not found');
	if (existing.user_id !== auth.userId) return error(res, 403, 'forbidden', 'not your agent');

	// GET /api/agents/:id/wallet — owner-only wallet status: addresses + live
	// balances. Balances are best-effort (RPC hiccups return null, never a 500)
	// so the panel can render addresses immediately and fill balances in after.
	if (req.method === 'GET') {
		const evmAddr = existing.wallet_address || null;
		const solAddr = existing.meta?.solana_address || null;
		const chainId = existing.chain_id || 8453;
		let evmBalanceEth = null;
		let sol = null;
		let usdc = null;
		if (evmAddr || solAddr) {
			const { getAgentBalance, getSolanaAddressBalances } = await import('./_lib/agent-wallet.js');
			const [evmRes, solRes] = await Promise.allSettled([
				evmAddr ? getAgentBalance(id) : Promise.resolve(null),
				solAddr ? getSolanaAddressBalances(solAddr, 'mainnet') : Promise.resolve(null),
			]);
			if (evmRes.status === 'fulfilled' && evmRes.value) evmBalanceEth = evmRes.value.balance_eth;
			if (solRes.status === 'fulfilled' && solRes.value) {
				sol = solRes.value.sol;
				usdc = solRes.value.usdc;
			}
		}
		return json(res, 200, {
			wallet_address: evmAddr,
			chain_id: chainId,
			solana_address: solAddr,
			balance_eth: evmBalanceEth,
			solana_balance: sol,
			usdc_balance: usdc,
		});
	}

	// POST /api/agents/:id/wallet/provision — idempotently generate the agent's
	// custodial EVM + Solana wallets. This is the "Create wallet" action surfaced
	// on every avatar surface; safe to call repeatedly (returns existing addresses).
	if (action === 'provision') {
		if (!method(req, res, ['POST'])) return;
		const { provisionAgentWallets } = await import('./_lib/agent-wallet.js');
		try {
			const wallets = await provisionAgentWallets(id);
			return json(res, 200, {
				ok: true,
				created: wallets.created,
				wallet_address: wallets.evm,
				solana_address: wallets.solana,
			});
		} catch (e) {
			// A new account never gets a platform-held wallet (custody cutoff).
			if (isProductClosedError(e)) return refuseClosedProduct(res, e.product);
			// EVM/Solana wallet provisioning hits keyed RPC providers (Alchemy URL
				// embeds the API key); never echo the raw provider error to the client.
				return serverError(res, 500, 'provision_failed', e);
		}
	}

	if (req.method === 'DELETE') {
		await sql`
			UPDATE agent_identities
			SET wallet_address = null, chain_id = null, erc8004_agent_id = null
			WHERE id = ${id}
		`;
		return json(res, 200, { ok: true });
	}

	if (!method(req, res, ['POST'])) return;
	const body = await readJson(req);
	const address = String(body.wallet_address || '').trim();
	const chainId = Number(body.chain_id) || null;
	// Optional: post-mint, the client can patch in the minted ERC-8004 agent id.
	// Validate before BigInt() — a malformed value would otherwise throw a 500.
	let erc8004 = null;
	if (body.erc8004_agent_id != null) {
		const rawId = String(body.erc8004_agent_id).trim();
		if (!/^\d+$/.test(rawId)) {
			return error(
				res,
				400,
				'validation_error',
				'erc8004_agent_id must be a non-negative integer',
			);
		}
		erc8004 = BigInt(rawId).toString();
	}
	if (!address) return error(res, 400, 'validation_error', 'wallet_address required');

	const [updated] = await sql`
		UPDATE agent_identities
		SET wallet_address   = ${address},
		    chain_id         = ${chainId},
		    erc8004_agent_id = COALESCE(${erc8004}::bigint, erc8004_agent_id)
		WHERE id = ${id}
		RETURNING *
	`;
	return json(res, 200, { agent: decorate(updated) });
}

// ── Helpers ────────────────────────────────────────────────────────────────

// If the agent row's avatar_id references a deleted/missing avatar, null it out
// in-place on the row and fire-and-forget a DB update so future reads are clean.
async function healStaleAvatarId(row) {
	if (!row?.avatar_id) return;
	const [av] = await sql`
		SELECT id FROM avatars WHERE id = ${row.avatar_id} AND deleted_at IS NULL LIMIT 1
	`;
	if (!av) {
		const staleId = row.avatar_id;
		row.avatar_id = null;
		sql`UPDATE agent_identities SET avatar_id = NULL WHERE id = ${row.id} AND avatar_id = ${staleId}`.catch(
			(e) => console.error('[agents] healStaleAvatarId failed', e),
		);
	}
}

async function resolveAuth(req) {
	const session = await getSessionUser(req);
	if (session) return { userId: session.id, source: 'session', scope: null };
	const bearer = await authenticateBearer(extractBearer(req));
	if (bearer) return { userId: bearer.userId, source: 'bearer', scope: bearer.scope || '' };
	return null;
}

// meta keys that move or route money: the treasury autopilot (the cron arms on
// meta.autopilot.armed), spend and trade limits, policy rules, and the deposit
// and payTo fallbacks, plus the caps the reserve, burner-tier and prediction guards
// read directly (spend_policy, burner_policy, prediction_limits) and the recovery address.
const MONEY_META_KEYS = [
	'autopilot', 'spend_limits', 'trade_limits', 'policy_rules', 'solana_address', 'payments',
	'spend_policy', 'burner_policy', 'prediction_limits', 'recovery',
];

function stableJson(v) {
	if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
	if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
	return JSON.stringify(v ?? null);
}

export function changesMoneyMeta(existingMeta, clientMeta) {
	return MONEY_META_KEYS.some((k) => k in clientMeta && stableJson(clientMeta[k]) !== stableJson(existingMeta?.[k]));
}

// Bearer-token callers must hold the matching avatars:* scope before they can
// mutate an agent. Session callers (browser cookies) are not constrained by
// scope. Returns null when authorized, or an error response otherwise.
function requireScopeForMutation(auth, res, requiredScope) {
	if (!auth || auth.source !== 'bearer') return null;
	if (!hasScope(auth.scope, requiredScope)) {
		return error(res, 403, 'insufficient_scope', `${requiredScope} required`);
	}
	return null;
}

// A base58 string in the 32–44 char range is a syntactically valid Solana
// pubkey. Cheap structural check (no @solana/web3.js import on the hot GET path)
// — the canonical strict parse lives in ensureAgentWallet().
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function decorate(row, isOwner = true) {
	// Strip encrypted secrets from meta — never expose to the client.
	const meta = { ...(row.meta || {}) };
	// `walletReady` is computed from the secret BEFORE it is stripped: an agent
	// is wallet-ready only when it has both a valid public address and a
	// recoverable (encrypted) signing key. The UI gates "preparing wallet…" vs
	// the live hub on this; the secret itself is never emitted.
	const solanaAddress =
		typeof meta.solana_address === 'string' && SOLANA_ADDRESS_RE.test(meta.solana_address)
			? meta.solana_address
			: null;
	const walletReady = Boolean(
		solanaAddress &&
			typeof meta.encrypted_solana_secret === 'string' &&
			meta.encrypted_solana_secret.length > 0,
	);
	delete meta.encrypted_wallet_key;
	delete meta.encrypted_solana_secret;

	// Surface canonical blocks at the top level so the frontend doesn't need to
	// know they live under `meta`. Treat `meta.*` as the source of truth for
	// new code; legacy fields (chain_id, erc8004_agent_id) are still emitted
	// for backwards compat below.
	const onchain = meta.onchain || null;
	const token = meta.token || null;
	const payments = meta.payments
		? {
				// Public-safe view: the receiver address is intended to be public,
				// but anything secret (bot keys, configured webhook secrets, etc.)
				// must never leave the server. Whitelist explicitly.
				receiver: meta.payments.receiver,
				accepted_tokens: meta.payments.accepted_tokens || [],
				configured_at: meta.payments.configured_at,
			}
		: null;

	const avatarVisibility = row.avatar_visibility || null;
	const avatarPubliclyReadable = avatarVisibility === 'public' || avatarVisibility === 'unlisted';
	const avatarModelUrl =
		row.avatar_storage_key && avatarPubliclyReadable ? publicUrl(row.avatar_storage_key) : null;
	// Thumbnails get the same public/unlisted gate as model URLs (mirrors
	// characters.js / galaxy.js) — private avatars must not leak via thumbnails.
	const avatarThumbnailUrl =
		row.avatar_thumbnail_key && avatarPubliclyReadable
			? thumbnailUrl(row.avatar_thumbnail_key)
			: null;

	const base = {
		id: row.id,
		name: row.name,
		description: row.description,
		author_name: row.author_name || null,
		// True when the owner has proven Seeker ownership (a Seeker Genesis Token
		// in a linked wallet, see /api/seeker). Public: it is a badge, not a secret.
		owner_seeker_verified: Boolean(row.owner_seeker_verified),
		author_avatar: row.author_avatar || null,
		chat_count: row.chat_count ?? 0,
		avatar_id: row.avatar_id,
		avatar_visibility: avatarVisibility,
		avatar_model_url: avatarModelUrl,
		avatar_thumbnail_url: avatarThumbnailUrl,
		home_url: row.home_url || `/agents/${row.id}`,
		skills: row.skills || [],
		skill_prices: row.skill_prices || {},
		meta,
		onchain,
		token,
		payments,
		// Public on-chain identity: the agent's Solana receive address (the same
		// value GET /api/agents/:id/solana serves anonymously) plus whether a
		// signing wallet is fully provisioned. Lets any surface render the wallet
		// hub (deposit is read-only-safe) without a second round-trip. The secret
		// is never exposed — only this public address + the readiness boolean.
		solana_address: solanaAddress,
		wallet_ready: walletReady,
		walletReady,
		is_registered: Boolean(row.erc8004_agent_id) || !!onchain,
		// Public on-chain ERC-8004 identity (the registry ids are public, mirroring
		// /api/agents/by-wallet and the public registry index) so agent-to-agent
		// commerce can read this agent's reputation by id without a second lookup.
		erc8004_agent_id: row.erc8004_agent_id != null ? String(row.erc8004_agent_id) : null,
		chain_id: row.chain_id ?? null,
		// Whether the requesting session owns this agent. Owner-only write paths
		// (action log, memory sync) gate on this so public viewers don't fire
		// requests the backend will reject with 403.
		is_owner: !!isOwner,
		created_at: row.created_at,
		// updated_at lets the Agent Studio store reconcile concurrent edits: when a
		// PUT returns a newer timestamp than the client's optimistic copy, the store
		// takes the server record as truth instead of clobbering it.
		updated_at: row.updated_at,
	};
	// Voice fields are public (the runtime reads them to configure TTS).
	base.voice_provider = row.voice_provider || 'browser';
	base.voice_id = row.voice_id || null;
	base.voice_model = row.voice_model || null;
	base.voice_settings = row.voice_settings || null;

	// Agent Genome (public-safe): pedigree + breedability so the marketplace,
	// profiles, and galaxy can render rare-pedigree badges and lineage without a
	// second round-trip. The genome carries no secret.
	if (meta.genome && meta.genome.version) {
		try {
			const ped = pedigreeScore(meta.genome);
			base.genome = {
				generation: ped.generation,
				pedigree_tier: ped.tier,
				pedigree_score: ped.score,
				emergent: ped.emergent,
				bred: !!meta.bred_from,
			};
		} catch {
			/* a malformed genome never breaks the agent payload */
		}
	}
	base.breedable = meta.genome_breeding?.breedable !== false;
	base.is_stud = meta.genome_breeding?.stud === true;
	// The stud fee and the public flag complete the breeding policy at the top
	// level, so the genome studio can render an owner's listings (and explain why
	// a private agent cannot be listed) without reaching into `meta`. Both are
	// public-safe: the fee is quoted to every breeder by /api/genome/stud, and
	// visibility is already implied by whether the agent appears in listings.
	base.stud_fee_three = Math.max(0, Number(meta.genome_breeding?.stud_fee_three) || 0);
	base.is_public = row.is_public !== false;
	// Whether the agent is listed on the marketplace. Public-safe: the
	// marketplace and alpha reads already answer 404 for an unlisted agent, and
	// carrying it here lets the profile skip those reads instead of failing them.
	// Omitted when the row did not select the column, so it is never misread.
	if (typeof row.is_published === 'boolean') base.is_listed = row.is_published;

	if (isOwner) {
		base.wallet_address = row.wallet_address;
		base.chain_id = row.chain_id;
		base.user_id = row.user_id;
		base.erc8004_agent_id = row.erc8004_agent_id;
		base.erc8004_registry = row.erc8004_registry;
		base.registration_cid = row.registration_cid;
		// Publish-time fields needed by the agent editor. Owner-only because the
		// system prompt is private IP.
		base.system_prompt = row.system_prompt || null;
		// Compiled Brain Studio persona — owner-only, same rationale as system_prompt.
		base.persona_prompt = row.persona_prompt || null;
		base.greeting = row.greeting || null;
		base.category = row.category || null;
		base.tags = row.tags || [];
		base.capabilities = row.capabilities || {};
		base.is_published = !!row.is_published;
	}
	return base;
}

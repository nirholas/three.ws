// /api/threews/subdomain
//
// GET  ?label=<label>            → availability check on `<label>.threews.sol`.
//                                  Returns { available, owner, claim, full,
//                                  rarity, holder_window }. holder_window is
//                                  set while a rare label sits inside the
//                                  Genesis-only window (names.first_dibs).
// POST { label, owner_wallet? }  → mint `<label>.threews.sol`, set its URL
//                                  record to https://three.ws/u/<label>, and
//                                  transfer ownership to `owner_wallet` (or
//                                  to the caller's default agent wallet, else
//                                  their linked Solana wallet).
//                                  Requires authentication.
// DELETE ?label=<label>          → release the caller's stored subdomain
//                                  claim (does NOT release the on-chain
//                                  subdomain; that's still owned by the
//                                  recipient wallet).
//
// Constraint: `label` must equal the caller's `username`. Subdomains showcase
// the user's profile at /u/<label> — making them divergent would let users
// impersonate other handles.

import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { sql } from '../_lib/db.js';
import { cors, error, json, method, readJson, wrap, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { env } from '../_lib/env.js';
import { requireFeatureAccess } from '../_lib/require-three.js';
import { rareNameWindowOpen, rareNamesPublicOpensAt } from '../_lib/early-window.js';
import { requiredTierFor } from '../_lib/three-access.js';
import { priceName } from '../_lib/pricing/name-rarity.js';
import {
	PARENT_LABEL,
	fullDomain,
	getSubdomainOwner,
	hasOwnerKey,
	mintSubdomain,
	normalizeLabel,
} from '../_lib/threews-sns.js';

const ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

async function resolveAuth(req) {
	const session = await getSessionUser(req);
	if (session) return { userId: session.id };
	const bearer = await authenticateBearer(extractBearer(req));
	if (bearer) return { userId: bearer.userId };
	return null;
}

async function handleCheck(req, res) {
	const url = new URL(req.url, 'http://x');
	const label = normalizeLabel(url.searchParams.get('label'));
	if (!label) {
		return error(res, 400, 'validation_error', 'label must match [a-z0-9-]{1,63} and not be reserved');
	}

	const [claim] = await sql`
		SELECT s.label, s.parent, s.owner_wallet, s.url_record, s.created_at,
		       u.id AS user_id, u.username, u.display_name
		FROM user_subdomains s
		JOIN users u ON u.id = s.user_id
		WHERE s.label = ${label} AND s.parent = ${PARENT_LABEL}
		LIMIT 1
	`;

	let owner = null;
	let chainCheckError = null;
	if (claim) {
		owner = claim.owner_wallet;
	} else {
		// Best-effort SNS lookup. A Solana RPC outage shouldn't 500 the
		// availability UI — surface the failure on the response payload so the
		// caller can show a "couldn't verify on-chain" hint while still
		// answering based on whether anyone has claimed it through us.
		try {
			owner = await getSubdomainOwner(label);
		} catch (err) {
			chainCheckError = err?.message || 'on-chain check failed';
			console.warn('[threews/subdomain] on-chain check failed', err?.message);
		}
	}

	// Rarity drives the Genesis first-dibs window: a non-common label inside it can
	// only be minted by a Genesis holder until public_opens_at, so the page shows
	// the countdown and the tier before the visitor tries.
	const price = priceName(label);
	const opensAt = price.free ? null : rareNamesPublicOpensAt();
	const required = requiredTierFor('names.first_dibs');
	const holderWindow = opensAt
		? {
				feature: 'names.first_dibs',
				public_opens_at: opensAt.toISOString(),
				required: { level: required.level, id: required.id, label: required.label, min_usd: required.minUsd },
			}
		: null;

	return json(
		res,
		200,
		{
			data: {
				full: fullDomain(label),
				rarity: { tier: price.rarity, label: price.rarity_label, free: price.free },
				holder_window: holderWindow,
				label,
				parent: PARENT_LABEL,
				available: !owner,
				owner,
				on_chain_check: chainCheckError ? 'unavailable' : 'ok',
				on_chain_error: chainCheckError,
				claim: claim
					? {
							user_id: claim.user_id,
							username: claim.username,
							display_name: claim.display_name,
							owner_wallet: claim.owner_wallet,
							url_record: claim.url_record,
							created_at: claim.created_at,
						}
					: null,
				showcase_url: claim ? `${env.APP_ORIGIN}/u/${claim.username}` : null,
			},
		},
		// Don't cache RPC-degraded responses (the caller retries once SNS is back), nor
		// a response carrying a holder window, whose edge must not outlive the cache.
		{ 'cache-control': chainCheckError || holderWindow ? 'no-store' : 'public, max-age=30' },
	);
}

async function handleMint(req, res, auth) {
	if (!hasOwnerKey()) {
		return error(res, 503, 'config_missing', 'subdomain minting unavailable — platform owner key not configured');
	}

	const body = await readJson(req).catch(() => ({}));
	const label = normalizeLabel(body?.label);
	if (!label) {
		return error(res, 400, 'validation_error', 'label must match [a-z0-9-]{1,63} and not be reserved');
	}

	// Genesis holders get first dibs: while the rare-name window is open, any
	// label above Common rarity needs a Genesis-tier $THREE hold.
	if (rareNameWindowOpen() && !priceName(label).free) {
		const gate = await requireFeatureAccess(req, res, 'names.first_dibs', { body });
		if (!gate.ok) return;
	}

	const [user] = await sql`
		SELECT id, username FROM users
		WHERE id = ${auth.userId} AND deleted_at IS NULL
	`;
	if (!user) return error(res, 404, 'not_found', 'user not found');
	if (!user.username) {
		return error(res, 409, 'no_username', 'set a username on your account before claiming a subdomain');
	}
	if (user.username.toLowerCase() !== label) {
		return error(res, 409, 'username_mismatch', `subdomain label must match your username (@${user.username})`);
	}

	const [existing] = await sql`
		SELECT id FROM user_subdomains
		WHERE label = ${label} AND parent = ${PARENT_LABEL}
		LIMIT 1
	`;
	if (existing) return error(res, 409, 'conflict', `${fullDomain(label)} is already claimed`);

	// The availability check is a hard gate here, not the best-effort lookup the
	// GET path does: minting over a name someone already owns burns rent and
	// fails on-chain anyway. An RPC outage therefore has to surface as a
	// retryable 503 rather than an unhandled throw that reads as a server bug.
	let onChainOwner;
	try {
		onChainOwner = await getSubdomainOwner(label);
	} catch (err) {
		console.warn('[threews/subdomain] pre-mint on-chain check failed', err?.message);
		return error(
			res,
			503,
			'upstream_unavailable',
			'could not verify the name on Solana right now; retry in a moment',
		);
	}
	if (onChainOwner) {
		return error(res, 409, 'conflict', `${fullDomain(label)} is already registered on-chain to ${onChainOwner}`);
	}

	let recipientWallet = typeof body?.owner_wallet === 'string' ? body.owner_wallet.trim() : '';
	if (recipientWallet && !ADDR_RE.test(recipientWallet)) {
		return error(res, 400, 'validation_error', 'owner_wallet must be a base58 Solana public key');
	}
	if (recipientWallet) {
		// Caller must have linked this wallet to their account so we don't mint
		// a subdomain to a third-party wallet.
		const [walletRow] = await sql`
			SELECT id FROM user_wallets
			WHERE user_id = ${auth.userId} AND address = ${recipientWallet} AND chain_type = 'solana'
			LIMIT 1
		`;
		if (!walletRow) return error(res, 403, 'forbidden', 'owner_wallet must be linked to your account');
	} else {
		// Fall back to the caller's oldest agent that has a Solana wallet, then to a
		// Solana wallet linked to the account (primary first). Accounts created after
		// the custody cutoff (2026-12-02) get no agent wallet, so the linked wallet is
		// the only recipient they can have.
		const [defaultAgent] = await sql`
			SELECT meta->>'solana_address' AS sol FROM agent_identities
			WHERE user_id = ${auth.userId} AND deleted_at IS NULL
			  AND meta->>'solana_address' IS NOT NULL
			ORDER BY created_at ASC
			LIMIT 1
		`;
		if (defaultAgent?.sol) {
			recipientWallet = defaultAgent.sol;
		} else {
			const [linked] = await sql`
				SELECT address FROM user_wallets
				WHERE user_id = ${auth.userId} AND chain_type = 'solana'
				ORDER BY is_primary DESC, created_at ASC
				LIMIT 1
			`;
			if (!linked?.address) {
				return error(
					res,
					409,
					'no_wallet',
					'link a Solana wallet to your account first; the name is minted to a wallet you control',
				);
			}
			recipientWallet = linked.address;
		}
	}

	let minted;
	try {
		minted = await mintSubdomain({ label, recipientWallet });
	} catch (err) {
		console.error('[threews/subdomain] mint_failed', err);
		const status = err?.status || 502;
		const code = err?.code || 'upstream_error';
		return error(res, status, code, err?.message || 'subdomain mint failed');
	}

	const [row] = await sql`
		INSERT INTO user_subdomains (user_id, label, parent, owner_wallet, url_record, signature)
		VALUES (${auth.userId}, ${label}, ${PARENT_LABEL}, ${recipientWallet}, ${minted.url_record}, ${minted.signature})
		RETURNING id, label, parent, owner_wallet, url_record, signature, created_at
	`;

	return json(res, 201, {
		data: {
			...row,
			full: minted.fullName,
			showcase_url: `${env.APP_ORIGIN}/u/${user.username}`,
			explorer: `https://solscan.io/tx/${minted.signature}`,
		},
	});
}

async function handleDelete(req, res, auth) {
	const url = new URL(req.url, 'http://x');
	const label = normalizeLabel(url.searchParams.get('label'));
	if (!label) return error(res, 400, 'validation_error', 'label required');

	const rows = await sql`
		DELETE FROM user_subdomains
		WHERE user_id = ${auth.userId} AND label = ${label} AND parent = ${PARENT_LABEL}
		RETURNING id, label, parent
	`;
	if (rows.length === 0) return error(res, 404, 'not_found', 'claim not found');
	return json(res, 200, { data: { released: rows[0], note: 'on-chain ownership unchanged' } });
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST', 'DELETE'])) return;

	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	if (req.method === 'GET') return handleCheck(req, res);

	const auth = await resolveAuth(req);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in required');

	if (req.method === 'POST') return handleMint(req, res, auth);
	return handleDelete(req, res, auth);
});

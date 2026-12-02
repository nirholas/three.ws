// Create an agent identity: the one path every creation surface shares.
//
// POST /api/agents (api/agents.js) and the create_agent MCP tool both call
// createAgentIdentity, so an agent made from a browser and one made by a model
// through MCP get the same integrity screening, the same custodial wallets and
// the same announcements. Transport concerns (auth, CSRF, rate limits, scope)
// stay with the caller.

import { sql } from './db.js';
import { custodyAllowedForUser } from './custody-policy.js';
import { generateAgentWallet, generateSolanaAgentWallet } from './agent-wallet.js';
import { ensureAgentLaunchPath } from './agent-token-plan.js';
import { checkIdentityIntegrity } from './identity-integrity.js';
import { announceIndexNow } from './indexnow-queue.js';
import { isIndexableAgent } from './indexable-entity.js';
import { publishFeedEvent } from './feed.js';
import { raiseAgentEvent } from './agent-webhook-events.js';

export const DEFAULT_AGENT_SKILLS = Object.freeze(['greet', 'present-model', 'validate-model', 'remember', 'think']);

// Wallet minting encrypts keys under the secret box, which can fail when that
// key is misconfigured (for example under the JWT_SECRET fallback, see
// api/_lib/secret-box.js). That must never brick creating an agent. The
// platform mints wallets lazily and idempotently on first use (ensureAgentWallet
// / getOrCreateAgentEvmWallet), so a walletless identity self-heals the next
// time it touches a wallet once the key is configured, which is exactly how
// the avatar-agent path degrades. On failure the agent is created with a null
// wallet_address and no encrypted keys, and a warning is logged (never the
// secret-box internals). Returns { walletAddress, meta } for the INSERT.
//
// Custody cutoff (api/_lib/custody-policy.js): an account opened on or after
// the cutoff never gets a platform-held key, so for it this returns the same
// walletless result WITHOUT calling the generators. The agent is created and
// works; the owner connects their own wallet and signs their own transactions.
// An owner that cannot be resolved is treated as a new account (fail closed).
/**
 * @param {{ userId?: string|null }} [owner]
 */
export async function mintAgentWalletMeta({ userId = null } = {}) {
	try {
		if (!(await custodyAllowedForUser(userId))) return { walletAddress: null, meta: {} };
		const [wallet, sol] = await Promise.all([generateAgentWallet(), generateSolanaAgentWallet()]);
		return {
			walletAddress: wallet.address,
			meta: {
				encrypted_wallet_key: wallet.encrypted_key,
				solana_address: sol.address,
				encrypted_solana_secret: sol.encrypted_secret,
			},
		};
	} catch (err) {
		console.warn(
			'[agents] wallet provisioning deferred: minting failed at create time, ' +
				'agent will be provisioned lazily on first wallet use:',
			err?.message,
		);
		return { walletAddress: null, meta: {} };
	}
}

/**
 * Create an agent owned by `userId`.
 *
 * @param {object} p
 * @param {string} p.userId
 * @param {string} p.name             already trimmed, 1-100 chars
 * @param {string} [p.description]
 * @param {string[]} [p.personaToneTags]  fed to the identity-integrity screen
 * @param {string|null} [p.avatarId]  an avatar the caller owns (checked by caller)
 * @param {string[]} [p.skills]
 * @param {object} [p.meta]           extra meta merged under the wallet keys
 * @param {string|null} [p.personaPrompt]  the brain's persona (persona_prompt column)
 * @returns {Promise<{ agent: object } | { blocked: { message: string, integrity: object } }>}
 */
export async function createAgentIdentity({
	userId,
	name,
	description = null,
	personaToneTags,
	avatarId = null,
	skills = null,
	meta: extraMeta = {},
	personaPrompt = null,
}) {
	// Granite identity-integrity gate: refuse an identity that impersonates an
	// existing public agent (embedding look-alike) or fails content screening.
	// Best-effort: any failure, or watsonx being unconfigured, lets creation
	// proceed rather than failing closed.
	let integrity = null;
	try {
		integrity = await checkIdentityIntegrity(
			{ name, description, persona_tone_tags: personaToneTags },
			{ userId },
		);
		if (integrity.status === 'block') {
			return {
				blocked: {
					message: integrity.reasons[0] || 'this identity conflicts with an existing agent',
					integrity,
				},
			};
		}
	} catch (err) {
		console.error('[agents] identity_integrity_check_failed', err);
		integrity = null;
	}

	const { walletAddress, meta: walletMeta } = await mintAgentWalletMeta({ userId });
	const meta = { ...(extraMeta || {}), ...walletMeta };
	// Stamp the integrity verdict onto the identity so the profile/editor can show
	// a "distinct identity" signal and reviewers can see what was checked at birth.
	if (integrity && integrity.configured) {
		meta.identity_integrity = {
			status: integrity.status,
			uniqueness: integrity.uniqueness,
			guardian: integrity.guardian ? integrity.guardian.decision : null,
			closest: integrity.similar[0]
				? { name: integrity.similar[0].name, score: integrity.similar[0].score }
				: null,
			checked_at: new Date().toISOString(),
		};
	}

	const [agent] = await sql`
		INSERT INTO agent_identities (user_id, name, description, skills, wallet_address, meta, avatar_id, persona_prompt)
		VALUES (
			${userId},
			${name},
			${description ? String(description).slice(0, 500) : null},
			${skills || [...DEFAULT_AGENT_SKILLS]},
			${walletAddress},
			${JSON.stringify(meta)}::jsonb,
			${avatarId},
			${personaPrompt ? String(personaPrompt).slice(0, 8000) : null}
		)
		RETURNING *
	`;

	// Make the coin the default next step: make sure the agent can sign a launch
	// (a mint that failed above is retried now) and draft its coin plan. Neither
	// may fail creation; both self-heal on later use.
	await ensureAgentLaunchPath({ agent });

	// Queue the new agent's URL for IndexNow so Bing and Copilot discover it
	// within minutes instead of at the next crawl. Only a public agent with its
	// own name or description is announced, the same rule as agents.xml; an
	// untouched onboarding agent is announced later, when its owner edits it.
	announceIndexNow('agent', agent.id, {
		indexable: agent.is_public !== false && isIndexableAgent(agent),
		reason: 'create',
		source: 'agent',
	});

	// Announce the new agent on the site-wide live activity ticker. Fire-and-forget.
	publishFeedEvent({
		type: 'agent-deploy',
		ts: Date.now(),
		actor: name,
		agentId: agent.id,
		name,
	}).catch(() => {});

	// agent.created for the owner's developer webhooks (a Make or n8n trigger,
	// their own server). Every creation surface lands here, so it fires once.
	await raiseAgentEvent('agent.created', agent);

	return { agent };
}

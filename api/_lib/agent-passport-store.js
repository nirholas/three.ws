// Agent passport: the DB, attester-key and RPC side of api/_lib/agent-passport.js.
//
// What the owner registers lives on the agent row as `meta.passport`:
//   { chain_id, account, grants: [...], erc8004?: { registry, agent_id },
//     basename?, builder_code?, issued_at }
// The acting key is never stored there: it is always the agent's own EVM wallet
// (agent_identities.wallet_address), so a passport cannot name some other key.
// Every read rebuilds the record from that, signs it with the platform attester
// and re-reads each grant from chain, so the page shows what is true now.

import { createPublicClient } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import { sql } from './db.js';
import { evmTransport } from './evm/rpc.js';
import { loadAttesterKeypair } from './attest-event.js';
import {
	PassportError,
	PASSPORT_CHAINS,
	buildPassportRecord,
	signPassport,
	verifyPassport,
	readPassportChain,
	evaluatePassport,
	describeGrant,
	revokeWords,
	passportLinks,
} from './agent-passport.js';

const VIEM_CHAINS = { 8453: base, 84532: baseSepolia };

/** viem client for a passport chain; RPC_URL_<chainId> overrides the endpoint list (see api/_lib/evm/rpc.js). */
export function passportClient(chainId) {
	return createPublicClient({ chain: VIEM_CHAINS[chainId], transport: evmTransport(chainId, { timeout: 8000 }) });
}

/** Run the chain reads; an RPC that does not answer becomes a 502 the page can offer a retry for. */
async function readChain(chainId, fn) {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof PassportError) throw err;
		console.warn('[agent-passport] chain read failed:', err?.shortMessage || err?.message);
		throw new PassportError('chain_unavailable', `Could not read ${PASSPORT_CHAINS[chainId].name} right now. Try again in a moment.`, 502);
	}
}

/** The platform attester, or a 503 PassportError when this deployment has no key. */
function attester() {
	try {
		return loadAttesterKeypair();
	} catch {
		throw new PassportError(
			'agent_passport_not_configured',
			'Passports are signed by the platform attester key, which is not configured on this server.',
			503,
		);
	}
}

export async function loadPassportAgent(agentId) {
	const [row] = await sql`
		select id, user_id, name, is_public, wallet_address, chain_id, erc8004_agent_id, erc8004_registry,
		       meta->'passport' as passport
		from agent_identities
		where id = ${agentId} and deleted_at is null
	`;
	return row || null;
}

function erc8004For(agent, stored, chainId) {
	if (stored?.agent_id != null) return stored;
	if (agent.erc8004_agent_id != null && Number(agent.chain_id) === chainId) {
		return { registry: agent.erc8004_registry || undefined, agent_id: String(agent.erc8004_agent_id) };
	}
	return null;
}

/** Build the unsigned record from the agent row plus a stored (or proposed) passport body. */
export function recordFor(agent, stored) {
	if (!agent.wallet_address) {
		throw new PassportError('no_agent_wallet', 'This agent has no EVM wallet yet, so there is no key a passport could describe.', 409);
	}
	const chainId = Number(stored.chain_id);
	return buildPassportRecord({
		agentId: agent.id,
		chainId,
		actingKey: agent.wallet_address,
		account: stored.account,
		grants: stored.grants,
		erc8004: erc8004For(agent, stored.erc8004, chainId),
		basename: stored.basename,
		builderCode: stored.builder_code,
		issuedAt: stored.issued_at,
	});
}

/**
 * The public view: signed record, live verification, plain-words summary and
 * explorer links. `client` is injectable for tests and scripts.
 */
export async function passportView(agent, { client } = {}) {
	const stored = agent.passport;
	if (!stored) return { agent_id: agent.id, acting_key: agent.wallet_address || null, passport: null };
	const keypair = attester();
	const record = signPassport(recordFor(agent, stored), keypair.secretKey);
	const issuer = keypair.publicKey.toBase58();
	const { verification, reads } = await readChain(record.chain_id, () =>
		verifyPassport(record, client || passportClient(record.chain_id), { issuer }),
	);
	const chain = PASSPORT_CHAINS[record.chain_id];
	return {
		agent_id: agent.id,
		acting_key: record.acting_key,
		chain: { id: record.chain_id, name: chain.name, testnet: chain.testnet, explorer: chain.explorer },
		passport: record,
		verification,
		summary: {
			grants: record.grants.map((g, i) => ({ index: i, text: describeGrant(g, reads.tokens, verification.grants[i].status), status: verification.grants[i].status })),
			revoke: revokeWords(verification.grants.map((g) => g.status)),
		},
		tokens: reads.tokens,
		links: passportLinks(record),
		issuer,
	};
}

/**
 * Check a proposed passport against chain before it is stored. Everything it
 * names must already be on chain and line up: each grant approved and not
 * revoked, the ERC-8004 entry held by the agent key or the account, the
 * basename resolving to one of them. No signature is involved here: the record
 * is signed on every read. Returns the normalized body to store; throws
 * PassportError (422 with `problems`) otherwise. No DB access.
 */
export async function checkPassportOnChain(agent, body, { client, now = new Date() } = {}) {
	const stored = {
		chain_id: Number(body?.chain_id),
		account: body?.account,
		grants: Array.isArray(body?.grants) ? body.grants : [],
		...(body?.erc8004?.agent_id != null ? { erc8004: { registry: body.erc8004.registry, agent_id: String(body.erc8004.agent_id) } } : {}),
		...(body?.basename ? { basename: String(body.basename) } : {}),
		...(body?.builder_code ? { builder_code: String(body.builder_code) } : {}),
		issued_at: now.toISOString(),
	};
	if (!stored.grants.length) throw new PassportError('validation_error', 'grants: add at least one spend permission or policy');
	if (stored.grants.length > 8) throw new PassportError('validation_error', 'grants: at most 8 per passport');

	const record = recordFor(agent, stored);
	// Normalized forms are what get stored, so a later read rebuilds the same bytes.
	stored.account = record.account;
	stored.grants = record.grants.map((g) =>
		g.kind === 'spend-permission'
			? { kind: g.kind, spend_permission: g.onchain_ref.spend_permission }
			: { kind: g.kind, binding: g.onchain_ref.binding, policy_id: g.onchain_ref.policy_id, token: g.token, allowance: g.allowance, period: g.period, payees: g.payees },
	);
	if (record.basename) stored.basename = record.basename;
	if (record.erc8004) stored.erc8004 = record.erc8004;

	const reads = await readChain(record.chain_id, () => readPassportChain(record, client || passportClient(record.chain_id)));
	const verification = evaluatePassport(record, reads, null);
	const problems = [...verification.problems];
	for (const g of verification.grants) {
		if (g.status !== 'active' && g.status !== 'not_started') problems.push(`grants[${g.index}]: ${g.status.replace('_', ' ')} on chain`);
	}
	if (problems.length) {
		throw Object.assign(new PassportError('passport_not_on_chain', `The chain does not back this passport: ${problems.join('; ')}`, 422), { problems });
	}
	return stored;
}

/** Check, then store as `meta.passport`. Returns the stored body. */
export async function savePassport(agent, body, opts = {}) {
	const stored = await checkPassportOnChain(agent, body, opts);
	await sql`
		update agent_identities
		set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{passport}', ${JSON.stringify(stored)}::jsonb, true),
		    updated_at = now()
		where id = ${agent.id} and deleted_at is null
	`;
	return stored;
}

export async function clearPassport(agentId) {
	await sql`
		update agent_identities set meta = coalesce(meta, '{}'::jsonb) - 'passport', updated_at = now()
		where id = ${agentId} and deleted_at is null
	`;
}

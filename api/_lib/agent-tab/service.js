// Agent Tab: the stored tab (docs/agent-tab.md).
//
// A visitor signs one gasless USDC authorization for a ceiling. openTab writes
// the exact terms they sign; activateTab checks the signature off-chain and then
// moves the ceiling into Base's AuthCaptureEscrow; chargeTab records each use
// against what is held; settleTab turns pending charges into escrow captures
// (one per creator, see meter.js planCaptures); closeTab settles what is left
// and voids the rest back to the visitor. Every onchain call goes through
// escrow.js operatorClient, so this file holds the bookkeeping and the rules,
// never raw transactions.
//
// Money rules this file keeps:
// - A charge only lands while the tab row is locked and the charge still fits
//   in held - captured - pending, so two charges racing cannot both pass.
// - Settlement claims the pending charges it is about to capture (captured_at
//   set, capture_tx still null) so two settlers never capture the same use, and
//   a claim older than CLAIM_LEASE_SECONDS is free again.
// - Before capturing, the escrow's own record of what was captured must equal
//   ours. If it does not (a capture landed but its receipt was lost), this file
//   captures nothing more for that tab: the visitor is never charged twice, and
//   closing still voids everything left back to them.
//
// Each export takes an optional second argument `{ operator }` (an object with
// the operatorClient shape) so tests can run the whole lifecycle with no chain.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createPublicClient, createWalletClient, getAddress, http, isAddress, isHex, verifyTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia } from 'viem/chains';
import { sql } from '../db.js';
import {
	CHAINS,
	buildPaymentInfo,
	deserializePaymentInfo,
	operatorClient,
	paymentInfoHash,
	receiveAuthorizationTypedData,
	serializePaymentInfo,
} from './escrow.js';
import { TabExhaustedError, headroom, normalizeCharge, planCaptures, shouldSettle, usd } from './meter.js';
import { agentPayoutWallets } from '../agent-payout-wallets.js';
import { parseAgentTabHeader } from './header.js';

const VIEM_CHAINS = { 8453: base, 84532: baseSepolia };
const DEFAULT_RPC = { 8453: 'https://mainnet.base.org', 84532: 'https://sepolia.base.org' };
const UNITS_PER_USD = 1_000_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** A tab closer than this to authorizationExpiry takes no new charges and is settled and voided. */
export const EXPIRY_SAFETY_SECONDS = 600;
/** How long a settlement's claim on pending charges holds before another run may take them. */
export const CLAIM_LEASE_SECONDS = 300;

function fail(status, code, message, extra = {}) {
	return Object.assign(new Error(message), { status, code, expose: true, ...extra });
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
const toUnits = (dollars) => BigInt(Math.round(Number(dollars) * UNITS_PER_USD));
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function envNumber(name, fallback) {
	const raw = process.env[name];
	if (raw === undefined || raw === '') return fallback;
	const n = Number(raw);
	return Number.isFinite(n) ? n : fallback;
}

/**
 * The operator settings, or null when Agent Tab is off. Off means
 * AGENT_TAB_OPERATOR_KEY or AGENT_TAB_TREASURY is unset or malformed, or the
 * chain is not one the escrow is deployed on; every route then answers
 * 503 agent_tab_not_configured.
 */
export function agentTabConfig() {
	const key = (process.env.AGENT_TAB_OPERATOR_KEY || '').trim();
	const treasury = (process.env.AGENT_TAB_TREASURY || '').trim();
	if (!key || !treasury) return null;
	const pk = key.startsWith('0x') ? key : `0x${key}`;
	if (!/^0x[0-9a-fA-F]{64}$/.test(pk) || !isAddress(treasury)) return null;
	const chainId = Math.trunc(envNumber('AGENT_TAB_CHAIN_ID', 84532));
	if (!CHAINS[chainId]) return null;
	const maxFeeBps = Math.min(10_000, Math.max(0, Math.trunc(envNumber('AGENT_TAB_MAX_FEE_BPS', 8000))));
	const threshold = envNumber('AGENT_TAB_SETTLE_THRESHOLD_USD', 0.5);
	// On a testnet visitors pay with test USDC while every model call costs us
	// real money, so tabs there default to $2 and 20 uses.
	const testnet = Boolean(CHAINS[chainId].testnet);
	const defaultMaxUsd = testnet ? 2 : 50;
	const minUsd = envNumber('AGENT_TAB_MIN_USD', 0.5);
	const maxUsd = envNumber('AGENT_TAB_MAX_USD', defaultMaxUsd);
	const maxCharges = Math.max(0, Math.trunc(envNumber('AGENT_TAB_MAX_CHARGES', testnet ? 20 : 0)));
	return {
		chainId,
		operatorAddress: privateKeyToAccount(pk).address,
		receiver: getAddress(treasury),
		rpcUrl: (process.env.AGENT_TAB_RPC_URL || '').trim() || DEFAULT_RPC[chainId],
		maxFeeBps,
		settleThresholdUnits: toUnits(threshold > 0 ? threshold : 0.5),
		minUnits: toUnits(minUsd > 0 ? minUsd : 0.5),
		maxUnits: toUnits(maxUsd > 0 ? maxUsd : defaultMaxUsd),
		maxCharges,
	};
}

function requireConfig() {
	const config = agentTabConfig();
	if (!config) throw fail(503, 'agent_tab_not_configured', 'Paying with a tab is not available right now.');
	return config;
}

let cachedOperator = null;

/** The live operator client for the configured chain (one per key, chain and RPC). */
function liveOperator(config) {
	const cacheKey = `${config.operatorAddress}:${config.chainId}:${config.rpcUrl}`;
	if (cachedOperator?.key === cacheKey) return cachedOperator.client;
	const key = process.env.AGENT_TAB_OPERATOR_KEY.trim();
	const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
	const chain = VIEM_CHAINS[config.chainId];
	const transport = http(config.rpcUrl, { retryCount: 3, timeout: 30_000 });
	const publicClient = createPublicClient({ chain, transport });
	const walletClient = createWalletClient({ chain, transport, account });
	const client = { ...operatorClient({ publicClient, walletClient, chainId: config.chainId }), publicClient };
	cachedOperator = { key: cacheKey, client };
	return client;
}

const operatorFor = (config, deps) => deps?.operator ?? liveOperator(config);

/** Typed data with bigints as decimal strings, ready for eth_signTypedData_v4. */
function typedDataJson(td) {
	return JSON.parse(JSON.stringify(td, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

function explorerTx(chainId, hash) {
	return hash && /^0x[0-9a-fA-F]{64}$/.test(hash) ? `${CHAINS[chainId]?.explorer}/tx/${hash}` : null;
}

function iso(v) {
	if (!v) return null;
	return (v instanceof Date ? v : new Date(v)).toISOString();
}

/** The tab as the API shows it. Never carries token_hash. */
export function publicTab(row, { pendingUnits = null } = {}) {
	const held = BigInt(row.held_units ?? 0);
	const captured = BigInt(row.captured_units ?? 0);
	const pi = row.payment_info;
	const out = {
		id: row.id,
		agent_id: row.agent_id,
		chain_id: Number(row.chain_id),
		status: row.status,
		payer: row.payer,
		operator: row.operator,
		receiver: row.receiver,
		payment_hash: row.payment_hash,
		max_units: String(pi?.maxAmount ?? '0'),
		held_units: held.toString(),
		captured_units: captured.toString(),
		held_usd: usd(held),
		captured_usd: usd(captured),
		markup_bps: Number(row.markup_bps ?? 0),
		owner_payout: row.owner_payout ?? null,
		sign_by: pi?.preApprovalExpiry ? new Date(Number(pi.preApprovalExpiry) * 1000).toISOString() : null,
		expires_at: iso(row.expires_at),
		reclaim_after: iso(row.expires_at),
		authorize_tx: row.authorize_tx ?? null,
		authorize_url: explorerTx(Number(row.chain_id), row.authorize_tx),
		void_tx: row.void_tx ?? null,
		void_url: explorerTx(Number(row.chain_id), row.void_tx),
		created_at: iso(row.created_at),
		closed_at: iso(row.closed_at),
	};
	if (pendingUnits !== null) {
		const pending = BigInt(pendingUnits);
		const remaining = headroom({ held, captured, pending });
		Object.assign(out, {
			pending_units: pending.toString(),
			pending_usd: usd(pending),
			remaining_units: remaining.toString(),
			remaining_usd: usd(remaining),
		});
	}
	return out;
}

async function loadTab(tabId) {
	if (!UUID_RE.test(String(tabId || ''))) return null;
	const [row] = await sql`select * from agent_tabs where id = ${tabId} limit 1`;
	return row || null;
}

async function chargeCountOf(tabId) {
	const [r] = await sql`select count(*)::int as n from agent_tab_charges where tab_id = ${tabId}`;
	return Number(r?.n ?? 0);
}

async function pendingUnitsOf(tabId) {
	const [r] = await sql`
		select coalesce(sum(amount_units), 0)::text as pending
		from agent_tab_charges where tab_id = ${tabId} and capture_tx is null
	`;
	return BigInt(r?.pending ?? 0);
}

/** What the owner set for visitors who pay with a tab: markup and where it goes. */
async function ownerMarkup(agentId, meta) {
	const tab = meta && typeof meta === 'object' ? meta.tab || {} : {};
	const bps = Math.min(10_000, Math.max(0, Math.trunc(Number(tab.markup_bps) || 0)));
	if (bps === 0) return { markupBps: 0, ownerPayout: null };
	let payout = typeof tab.payout_address === 'string' && isAddress(tab.payout_address) ? getAddress(tab.payout_address) : null;
	if (!payout) {
		const evm = (await agentPayoutWallets(agentId)).find((w) => /^0x[0-9a-fA-F]{40}$/.test(w));
		payout = evm ? getAddress(evm) : null;
	}
	// A markup with nowhere to send it would be charged to the visitor and kept
	// by nobody, so it only applies once the owner has an EVM payout address.
	return payout ? { markupBps: bps, ownerPayout: payout } : { markupBps: 0, ownerPayout: null };
}

/**
 * What a visitor would sign for on this agent before they open a tab: the
 * chain, the allowed ceiling, and the owner's markup. Throws 503 when Agent
 * Tab is off and 404 for an unknown agent.
 */
export async function agentTabTerms(agentId) {
	const config = requireConfig();
	if (!UUID_RE.test(String(agentId || ''))) throw fail(400, 'bad_request', 'agent_id must be an agent id.');
	const [agent] = await sql`select id, meta from agent_identities where id = ${agentId} and deleted_at is null limit 1`;
	if (!agent) throw fail(404, 'not_found', 'That agent does not exist.');
	const { markupBps } = await ownerMarkup(agentId, agent.meta);
	return {
		chain_id: config.chainId,
		chain_name: CHAINS[config.chainId].name,
		usdc: CHAINS[config.chainId].usdc,
		explorer: CHAINS[config.chainId].explorer,
		min_usd: Number(config.minUnits) / UNITS_PER_USD,
		max_usd: Number(config.maxUnits) / UNITS_PER_USD,
		max_uses: config.maxCharges || null,
		markup_bps: markupBps,
		hours: 24,
	};
}

/**
 * The capture-fee share that pays an owner markup: of price * (1 + m), the
 * owner's m part is m / (1 + m) of the charge.
 */
export function markupShareBps(markupBps) {
	const m = Math.trunc(Number(markupBps) || 0);
	return m > 0 ? Math.floor((m * 10_000) / (10_000 + m)) : 0;
}

/**
 * Open a tab: write the terms and return what the visitor signs.
 * Returns { tab, paymentInfo, typedData, token }; the token is shown once.
 */
export async function openTab({ agentId, payer, maxUnits, visitorUserId = null }) {
	const config = requireConfig();
	if (!UUID_RE.test(String(agentId || ''))) throw fail(400, 'bad_request', 'agent_id must be an agent id.');
	if (typeof payer !== 'string' || !isAddress(payer)) throw fail(400, 'bad_request', 'payer must be your wallet address (0x...).');
	let amount;
	try {
		amount = BigInt(maxUnits);
	} catch {
		throw fail(400, 'bad_amount', 'max_usd must be a number of dollars.');
	}
	if (amount < config.minUnits || amount > config.maxUnits) {
		throw fail(400, 'bad_amount', `A tab can hold between ${usd(config.minUnits)} and ${usd(config.maxUnits)}.`, {
			min_usd: usd(config.minUnits),
			max_usd: usd(config.maxUnits),
		});
	}
	const [agent] = await sql`select id, meta from agent_identities where id = ${agentId} and deleted_at is null limit 1`;
	if (!agent) throw fail(404, 'not_found', 'That agent does not exist.');
	const { markupBps, ownerPayout } = await ownerMarkup(agentId, agent.meta);
	if (markupShareBps(markupBps) > config.maxFeeBps) {
		throw fail(409, 'markup_too_high', 'This agent asks a markup larger than a tab can carry.');
	}

	const pi = buildPaymentInfo({
		chainId: config.chainId,
		operator: config.operatorAddress,
		payer,
		receiver: config.receiver,
		maxAmount: amount,
		minFeeBps: 0,
		maxFeeBps: config.maxFeeBps,
	});
	const hash = paymentInfoHash(pi, config.chainId);
	const typedData = receiveAuthorizationTypedData(pi, config.chainId);
	const token = randomBytes(32).toString('hex');
	const serialized = serializePaymentInfo(pi);

	const [row] = await sql`
		insert into agent_tabs (
			agent_id, visitor_user_id, chain_id, payer, operator, receiver, payment_info,
			payment_hash, token_hash, markup_bps, owner_payout, expires_at
		) values (
			${agentId}, ${visitorUserId}, ${config.chainId}, ${pi.payer}, ${pi.operator}, ${pi.receiver},
			${JSON.stringify(serialized)}::jsonb, ${hash}, ${sha256(token)}, ${markupBps}, ${ownerPayout},
			to_timestamp(${pi.authorizationExpiry})
		)
		returning *
	`;
	return { tab: publicTab(row, { pendingUnits: 0n }), paymentInfo: serialized, typedData: typedDataJson(typedData), token };
}

/**
 * Check the visitor's signature over the terms. A plain wallet signature is
 * checked locally; a smart wallet's (ERC-1271, or ERC-6492 before deployment)
 * is checked with a read-only call when a chain client is at hand.
 */
async function signatureIsValid(pi, chainId, signature, operator) {
	const td = receiveAuthorizationTypedData(pi, chainId);
	const ok = await verifyTypedData({ address: pi.payer, ...td, signature }).catch(() => false);
	if (ok || !operator.publicClient) return ok;
	return operator.publicClient.verifyTypedData({ address: pi.payer, ...td, signature }).catch(() => false);
}

/**
 * Activate a tab with the visitor's signature: verify it off-chain, then move
 * the ceiling into escrow. A payment the escrow already holds counts as done,
 * so a retry after a lost reply is safe.
 */
export async function activateTab({ tabId, signature }, deps = {}) {
	const config = requireConfig();
	const row = await loadTab(tabId);
	if (!row) throw fail(404, 'not_found', 'Tab not found.');
	if (row.status === 'active') return publicTab(row, { pendingUnits: await pendingUnitsOf(row.id) });
	if (row.status !== 'opened') throw fail(409, 'tab_not_open', `This tab is ${row.status} and cannot be activated.`);
	if (typeof signature !== 'string' || !isHex(signature) || signature.length < 132) {
		throw fail(400, 'bad_signature', 'signature must be the hex signature your wallet returned.');
	}
	const pi = deserializePaymentInfo(row.payment_info);
	const operator = operatorFor(config, deps);
	if (!(await signatureIsValid(pi, Number(row.chain_id), signature, operator))) {
		throw fail(400, 'bad_signature', 'That signature is not from the tab payer for these terms. Sign the typed data from /api/tab/open again.');
	}

	const markActive = async (txHash) => {
		const [updated] = await sql`
			update agent_tabs
			set status = 'active', held_units = ${pi.maxAmount.toString()}, authorize_tx = coalesce(${txHash}, authorize_tx), updated_at = now()
			where id = ${row.id} and status in ('opened', 'active')
			returning *
		`;
		return publicTab(updated || row, { pendingUnits: await pendingUnitsOf(row.id) });
	};

	const alreadyHeld = async () => {
		const st = await operator.state(pi);
		return st.capturableAmount > 0n || st.hasCollectedPayment;
	};
	if (await alreadyHeld()) return markActive(null);

	if (nowSeconds() >= pi.preApprovalExpiry) {
		await sql`update agent_tabs set status = 'expired', updated_at = now() where id = ${row.id} and status = 'opened'`;
		throw fail(409, 'sign_window_closed', 'The time to sign this tab has passed. Open a new tab.');
	}

	let receipt;
	try {
		receipt = await operator.authorize(pi, signature);
	} catch (err) {
		// A concurrent activation may have won the race with the same signature.
		if (await alreadyHeld().catch(() => false)) return markActive(null);
		throw fail(
			402,
			'authorize_failed',
			`The escrow did not accept the authorization. Check that ${pi.payer} holds ${usd(pi.maxAmount)} USDC on ${CHAINS[Number(row.chain_id)].name}, then try again.`,
			{ cause: err },
		);
	}
	return markActive(receipt.hash);
}

/**
 * Record one billable use. Idempotent on callId: a repeat returns the first
 * charge with duplicate: true. Throws TabExhaustedError when it does not fit.
 */
export async function chargeTab({ tabId, amountUnits, creator = null, creatorShareBps = 0, memo = '', callId = null }) {
	const row = await loadTab(tabId);
	if (!row) throw fail(404, 'not_found', 'Tab not found.');
	const call = callId === null || callId === undefined || callId === '' ? null : String(callId).slice(0, 200);

	const existing = async () => {
		if (!call) return null;
		const [c] = await sql`select * from agent_tab_charges where call_id = ${call} limit 1`;
		if (c && c.tab_id !== row.id) throw fail(409, 'call_id_conflict', 'That call id was already charged to another tab.');
		return c || null;
	};
	const seen = await existing();
	if (seen) return { charge: publicCharge(seen), duplicate: true };

	if (row.status !== 'active') throw fail(409, 'tab_not_active', `This tab is ${row.status}.`);
	const { maxCharges } = requireConfig();
	if (maxCharges > 0 && (await chargeCountOf(row.id)) >= maxCharges) {
		throw fail(409, 'tab_use_limit', `This tab has used all ${maxCharges} of its uses. Close it and open a new one.`);
	}
	if (new Date(row.expires_at).getTime() / 1000 - nowSeconds() <= EXPIRY_SAFETY_SECONDS) {
		throw fail(409, 'tab_expiring', 'This tab is about to expire. Open a new tab.');
	}

	const pi = deserializePaymentInfo(row.payment_info);
	const n = normalizeCharge(
		pi,
		{ held: BigInt(row.held_units), captured: BigInt(row.captured_units), pending: await pendingUnitsOf(row.id) },
		{ amount: amountUnits, creator, creatorShareBps, memo },
	);

	// Lock the tab row, then insert only if the charge still fits. In read
	// committed each statement takes a fresh snapshot, so the insert sees every
	// charge committed by whoever held the lock before us.
	const [, inserted] = await sql.transaction([
		sql`select id from agent_tabs where id = ${row.id} for update`,
		sql`
			insert into agent_tab_charges (tab_id, amount_units, creator, creator_share_bps, memo, call_id)
			select t.id, ${n.amount.toString()}, ${n.creator}, ${n.creatorShareBps}, ${n.memo}, ${call}
			from agent_tabs t
			where t.id = ${row.id} and t.status = 'active'
				and t.held_units - t.captured_units - coalesce(
					(select sum(c.amount_units) from agent_tab_charges c where c.tab_id = t.id and c.capture_tx is null), 0
				) >= ${n.amount.toString()}
			on conflict (call_id) do nothing
			returning *
		`,
	]);
	if (inserted?.[0]) return { charge: publicCharge(inserted[0]), duplicate: false };

	const raced = await existing();
	if (raced) return { charge: publicCharge(raced), duplicate: true };
	const fresh = await loadTab(row.id);
	if (fresh.status !== 'active') throw fail(409, 'tab_not_active', `This tab is ${fresh.status}.`);
	const left = headroom({ held: BigInt(fresh.held_units), captured: BigInt(fresh.captured_units), pending: await pendingUnitsOf(row.id) });
	throw new TabExhaustedError(left, n.amount);
}

function publicCharge(c) {
	return {
		id: String(c.id),
		tab_id: c.tab_id,
		amount_units: String(c.amount_units),
		amount_usd: usd(BigInt(c.amount_units)),
		creator: c.creator ?? null,
		creator_share_bps: Number(c.creator_share_bps ?? 0),
		memo: c.memo ?? '',
		call_id: c.call_id ?? null,
		capture_tx: c.capture_tx ?? null,
		created_at: iso(c.created_at),
	};
}

/**
 * Capture pending charges when shouldSettle says so (always when closing).
 * Returns { tab, settled, captures: [{ tx, amount_units, fee_units, fee_receiver, charges }], failed, reason }.
 * A capture that fails leaves its charges pending for the next run.
 */
export async function settleTab({ tabId, closing = false }, deps = {}) {
	const config = requireConfig();
	const row = await loadTab(tabId);
	if (!row) throw fail(404, 'not_found', 'Tab not found.');
	const done = async (extra) => ({
		tab: publicTab((await loadTab(row.id)) || row, { pendingUnits: await pendingUnitsOf(row.id) }),
		captures: [],
		failed: 0,
		settled: false,
		...extra,
	});
	if (row.status !== 'active' && row.status !== 'closing') return done({ reason: `tab_${row.status}` });

	const expiresAt = Math.floor(new Date(row.expires_at).getTime() / 1000);
	const pending = await pendingUnitsOf(row.id);
	if (!shouldSettle({ pendingAmount: pending, threshold: config.settleThresholdUnits, closing, expiresAt, now: nowSeconds() })) {
		return done({ reason: pending === 0n ? 'nothing_pending' : 'below_threshold' });
	}
	// After authorizationExpiry the escrow refuses captures; what is held can
	// only be voided (or reclaimed by the visitor).
	if (nowSeconds() >= expiresAt) return done({ reason: 'expired' });

	const pi = deserializePaymentInfo(row.payment_info);
	const operator = operatorFor(config, deps);
	const st = await operator.state(pi);
	if (st.refundableAmount !== BigInt(row.captured_units)) {
		// Another settler's capture may have landed a moment before it records
		// it; only a mismatch with nothing in flight is a real drift.
		const [inflight] = await sql`
			select count(*)::int as n from agent_tab_charges
			where tab_id = ${row.id} and capture_tx is null and captured_at is not null
				and captured_at >= now() - make_interval(secs => ${CLAIM_LEASE_SECONDS})
		`;
		if (Number(inflight?.n) > 0) return done({ reason: 'claimed_elsewhere' });
		console.error(JSON.stringify({
			event: 'agent_tab.capture_drift',
			tab: row.id,
			escrow_captured: st.refundableAmount.toString(),
			recorded_captured: String(row.captured_units),
		}));
		return done({ reason: 'capture_drift' });
	}

	const claimed = await sql`
		update agent_tab_charges set captured_at = now()
		where tab_id = ${row.id} and capture_tx is null
			and (captured_at is null or captured_at < now() - make_interval(secs => ${CLAIM_LEASE_SECONDS}))
		returning id, amount_units, creator, creator_share_bps
	`;
	if (claimed.length === 0) return done({ reason: 'claimed_elsewhere' });

	const plan = planCaptures(
		pi,
		claimed.map((c) => ({ id: String(c.id), amount: BigInt(c.amount_units), creator: c.creator, creatorShareBps: Number(c.creator_share_bps) })),
	);
	const captures = [];
	let failed = 0;
	for (const group of plan) {
		try {
			const r = await operator.capture(pi, group.amount, group.feeAmount, group.feeReceiver);
			await sql.transaction([
				sql`update agent_tab_charges set capture_tx = ${r.hash}, captured_at = now() where id = any(${group.chargeIds}::bigint[]) and capture_tx is null`,
				sql`update agent_tabs set captured_units = captured_units + ${group.amount.toString()}, updated_at = now() where id = ${row.id}`,
			]);
			captures.push({
				tx: r.hash,
				url: explorerTx(Number(row.chain_id), r.hash),
				amount_units: group.amount.toString(),
				fee_units: group.feeAmount.toString(),
				fee_receiver: group.feeReceiver,
				charges: group.chargeIds,
			});
		} catch (err) {
			failed += 1;
			await sql`update agent_tab_charges set captured_at = null where id = any(${group.chargeIds}::bigint[]) and capture_tx is null`;
			console.error(JSON.stringify({ event: 'agent_tab.capture_failed', tab: row.id, amount: group.amount.toString(), error: String(err?.shortMessage || err?.message || err) }));
		}
	}
	return done({ settled: captures.length > 0, captures, failed });
}

/**
 * Close a tab: capture everything pending, then void the rest back to the
 * visitor. Returns { tab, void_tx, captures }. A capture failure leaves the tab
 * 'closing' (the sweep retries); a drifted record voids anyway, in the
 * visitor's favor.
 */
export async function closeTab({ tabId }, deps = {}) {
	const config = requireConfig();
	let row = await loadTab(tabId);
	if (!row) throw fail(404, 'not_found', 'Tab not found.');
	const result = async (voidTx, captures = []) => ({
		tab: publicTab((await loadTab(row.id)) || row, { pendingUnits: await pendingUnitsOf(row.id) }),
		void_tx: voidTx,
		captures,
	});
	if (row.status === 'closed' || row.status === 'expired' || row.status === 'failed') return result(row.void_tx ?? null);

	const pi = deserializePaymentInfo(row.payment_info);
	const operator = operatorFor(config, deps);

	if (row.status === 'opened') {
		const st = await operator.state(pi);
		if (st.capturableAmount === 0n && !st.hasCollectedPayment) {
			await sql`update agent_tabs set status = 'closed', closed_at = now(), updated_at = now() where id = ${row.id} and status = 'opened'`;
			return result(null);
		}
		await sql`update agent_tabs set status = 'active', held_units = ${pi.maxAmount.toString()}, updated_at = now() where id = ${row.id} and status = 'opened'`;
	}

	[row] = await sql`
		update agent_tabs set status = 'closing', updated_at = now()
		where id = ${row.id} and status in ('active', 'opened', 'closing')
		returning *
	`;
	if (!row) return result(null);

	const settled = await settleTab({ tabId: row.id, closing: true }, { operator });
	if (settled.failed > 0 || settled.reason === 'claimed_elsewhere') {
		throw fail(502, 'settle_failed', 'Some charges could not be captured yet. The tab is closing and will finish on its own.');
	}

	const st = await operator.state(pi);
	let voidTx = null;
	if (st.capturableAmount > 0n) {
		try {
			voidTx = (await operator.void(pi)).hash;
		} catch (err) {
			console.error(JSON.stringify({ event: 'agent_tab.void_failed', tab: row.id, error: String(err?.shortMessage || err?.message || err) }));
			throw fail(502, 'void_failed', 'The tab could not be closed onchain yet. It is closing and will finish on its own.');
		}
	}
	await sql`
		update agent_tabs set status = 'closed', void_tx = ${voidTx}, closed_at = now(), updated_at = now()
		where id = ${row.id} and status = 'closing'
	`;
	return result(voidTx, settled.captures);
}

/**
 * Mark a tab whose escrow holds nothing any more (sign window lapsed, or the
 * visitor reclaimed after expiry) as expired.
 */
async function expireTab(row, operator) {
	if (row.status === 'opened') {
		const pi = deserializePaymentInfo(row.payment_info);
		if (nowSeconds() < pi.preApprovalExpiry) return { action: 'none' };
		const st = await operator.state(pi);
		if (st.capturableAmount > 0n) return { action: 'none' };
		await sql`update agent_tabs set status = 'expired', updated_at = now() where id = ${row.id} and status = 'opened'`;
		return { action: 'expired' };
	}
	return { action: 'none' };
}

/** The tab with pending and remaining amounts, or null. */
export async function getTab(tabId) {
	const row = await loadTab(tabId);
	if (!row) return null;
	return publicTab(row, { pendingUnits: await pendingUnitsOf(row.id) });
}

function tokenMatches(token, tokenHash) {
	if (typeof token !== 'string' || !TOKEN_RE.test(token) || typeof tokenHash !== 'string') return false;
	const a = Buffer.from(sha256(token), 'hex');
	const b = Buffer.from(tokenHash, 'hex');
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * May this caller read or close the tab? Yes with the tab token, or as the
 * signed-in visitor who opened it. Any status.
 */
export async function canUseTab(tabId, { token = null, userId = null } = {}) {
	const row = await loadTab(tabId);
	if (!row) return false;
	if (token && tokenMatches(token, row.token_hash)) return true;
	return Boolean(userId && row.visitor_user_id && String(row.visitor_user_id) === String(userId));
}

export { parseAgentTabHeader };

/**
 * The tab a visitor brings for this agent, if it can take charges now: token
 * matches, status active, and not within EXPIRY_SAFETY_SECONDS of expiry.
 */
export async function findActiveTab({ agentId, tabId, token }) {
	const row = await loadTab(tabId);
	if (!row || !tokenMatches(token, row.token_hash)) return null;
	if (row.status !== 'active') return null;
	if (agentId && row.agent_id !== agentId) return null;
	if (new Date(row.expires_at).getTime() / 1000 - nowSeconds() <= EXPIRY_SAFETY_SECONDS) return null;
	const maxCharges = agentTabConfig()?.maxCharges ?? 0;
	if (maxCharges > 0 && (await chargeCountOf(row.id)) >= maxCharges) return null;
	return publicTab(row, { pendingUnits: await pendingUnitsOf(row.id) });
}

/**
 * One sweep (api/cron/agent-tab-sweep.js): settle tabs whose pending charges
 * reach the threshold, settle and void tabs near or past expiry, finish tabs
 * stuck closing, and expire tabs nobody signed. One failure never stops the
 * rest; every tab gets one structured log line.
 */
export async function sweepTabs({ limit = 25 } = {}, deps = {}) {
	const config = agentTabConfig();
	if (!config) return { configured: false, scanned: 0, settled: 0, closed: 0, expired: 0, failed: 0 };
	const rows = await sql`
		select t.*
		from agent_tabs t
		left join lateral (
			select coalesce(sum(c.amount_units), 0) as pending
			from agent_tab_charges c where c.tab_id = t.id and c.capture_tx is null
		) p on true
		where t.status = 'closing'
			or (t.status = 'active' and t.expires_at <= now() + make_interval(secs => ${EXPIRY_SAFETY_SECONDS}))
			or (t.status = 'active' and p.pending >= ${config.settleThresholdUnits.toString()})
			or (t.status = 'opened' and (t.payment_info->>'preApprovalExpiry')::bigint <= extract(epoch from now()))
		order by t.expires_at asc
		limit ${Math.max(1, Math.min(200, Math.trunc(limit)))}
	`;
	const operator = operatorFor(config, deps);
	const summary = { configured: true, scanned: rows.length, settled: 0, closed: 0, expired: 0, failed: 0 };
	for (const row of rows) {
		const t0 = Date.now();
		const line = { event: 'agent_tab.sweep', tab: row.id, status: row.status };
		try {
			const expiresAt = Math.floor(new Date(row.expires_at).getTime() / 1000);
			if (row.status === 'opened') {
				Object.assign(line, await expireTab(row, operator));
				if (line.action === 'expired') summary.expired += 1;
			} else if (row.status === 'closing' || expiresAt - nowSeconds() <= EXPIRY_SAFETY_SECONDS) {
				const pi = deserializePaymentInfo(row.payment_info);
				const st = await operator.state(pi);
				if (nowSeconds() >= expiresAt && st.capturableAmount === 0n) {
					await sql`update agent_tabs set status = 'expired', updated_at = now() where id = ${row.id} and status in ('active', 'closing')`;
					line.action = 'expired';
					summary.expired += 1;
				} else {
					const r = await closeTab({ tabId: row.id }, { operator });
					Object.assign(line, { action: 'closed', void_tx: r.void_tx, captures: r.captures.length });
					summary.closed += 1;
				}
			} else {
				const r = await settleTab({ tabId: row.id }, { operator });
				Object.assign(line, { action: r.settled ? 'settled' : 'skipped', reason: r.reason, captures: r.captures.length, capture_failures: r.failed });
				if (r.settled) summary.settled += 1;
				if (r.failed) summary.failed += 1;
			}
		} catch (err) {
			summary.failed += 1;
			Object.assign(line, { action: 'failed', error: err?.code || String(err?.shortMessage || err?.message || err) });
		}
		line.ms = Date.now() - t0;
		console.log(JSON.stringify(line));
	}
	return summary;
}

/**
 * Everything a visitor needs to audit their tab: each use, each payout with
 * its two legs (the treasury's part and the fee to the named receiver), and
 * what the void sent back. Fee legs are rebuilt the way planCaptures computed
 * them (each charge's share floored, then summed), so they match the chain.
 * Returns { charges, captures, returned_units, returned_usd }.
 */
export async function tabLedger(tabId) {
	const row = await loadTab(tabId);
	if (!row) return null;
	const rows = await sql`
		select id, amount_units, creator, creator_share_bps, memo, capture_tx, captured_at, created_at
		from agent_tab_charges where tab_id = ${row.id}
		order by created_at asc, id asc
	`;
	const chainId = Number(row.chain_id);
	const charges = rows.map((c) => ({
		id: String(c.id),
		amount_units: String(c.amount_units),
		amount_usd: usd(BigInt(c.amount_units)),
		memo: c.memo ?? '',
		creator: c.creator ?? null,
		creator_share_bps: Number(c.creator_share_bps ?? 0),
		status: c.capture_tx ? 'paid' : 'pending',
		capture_tx: c.capture_tx ?? null,
		created_at: iso(c.created_at),
	}));
	const byTx = new Map();
	for (const c of rows) {
		if (!c.capture_tx) continue;
		const g = byTx.get(c.capture_tx) ?? { tx: c.capture_tx, amount: 0n, fee: 0n, feeReceiver: null, at: null, charges: 0 };
		const amount = BigInt(c.amount_units);
		g.amount += amount;
		if (c.creator) {
			g.fee += (amount * BigInt(c.creator_share_bps ?? 0)) / 10_000n;
			g.feeReceiver = c.creator;
		}
		const at = c.captured_at ? new Date(c.captured_at) : null;
		if (at && (!g.at || at > g.at)) g.at = at;
		g.charges += 1;
		byTx.set(c.capture_tx, g);
	}
	const captures = [...byTx.values()]
		.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0))
		.map((g) => ({
			tx: g.tx,
			url: explorerTx(chainId, g.tx),
			amount_units: g.amount.toString(),
			amount_usd: usd(g.amount),
			receiver: row.receiver,
			receiver_units: (g.amount - g.fee).toString(),
			receiver_usd: usd(g.amount - g.fee),
			fee_receiver: g.fee > 0n ? g.feeReceiver : null,
			fee_units: g.fee.toString(),
			fee_usd: usd(g.fee),
			charges: g.charges,
			captured_at: iso(g.at),
		}));
	const returned = row.void_tx ? BigInt(row.held_units) - BigInt(row.captured_units) : 0n;
	return { charges, captures, returned_units: returned.toString(), returned_usd: usd(returned) };
}

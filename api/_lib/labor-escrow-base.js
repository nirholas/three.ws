// Labor-market jobs paid in USDC on Base, through Base's audited
// AuthCaptureEscrow (github.com/base/commerce-payments v1.1). The Solana leg
// (api/_lib/labor-escrow.js, $THREE in a platform escrow wallet) is the home
// rail and is untouched; this is a second rail next to it that reuses the same
// state machine (labor-escrow-machine.js) and the same hash-chained ledger
// (labor-escrow-ledger.js). three.ws never holds custody here: the funds sit in
// the escrow contract and three.ws is only its operator.
//
// ── Design note: how a Base job maps onto the state machine ─────────────────
//
//   hirer signs     One gasless ERC-3009 ReceiveWithAuthorization for the job's
//                   whole budget (the sum of its milestones). PaymentInfo names
//                   operator = our operator key, payer = the hirer,
//                   receiver = the worker's own EVM payout address, fee = 0.
//                   Each job has its own PaymentInfo, so per-job terms are free.
//   fund            The operator verifies the signature off-chain, then calls
//                   `authorize`: the budget moves from the hirer into escrow.
//                   The case opens 'funded' and is awarded at once ('working'):
//                   a Base job is a direct hire of one named worker agent.
//   milestone       The hirer accepts milestone i while the job is working or
//                   submitted: one `capture` of that milestone's amount straight
//                   to the worker. Same-state trail entry 'capture'.
//   released        (cooldown_pass, resolve_pass, override_pass): `capture` every
//                   milestone not yet paid, then `void` anything still held.
//   refunded        (deadline, cancel, attest_timeout, cooldown_fail,
//                   arbiter_timeout, a worker's lost dispute): `void`, so every
//                   unpaid milestone returns to the hirer. Accepted milestones
//                   stay paid: the hirer accepted them.
//   refund          Only when the hirer disputed and won (resolve_fail on a
//                   poster dispute) or a moderator refunded (override_fail):
//                   `void` the rest and `refund` what was already captured,
//                   from the operator's own USDC through OperatorRefundCollector,
//                   as long as refundExpiry has not passed.
//   reclaim         If three.ws disappears, the hirer calls `reclaim` on the
//                   escrow after authorizationExpiry and gets every unpaid cent
//                   back without us.
//
// Windows. The dispute window (machine: release_at) is when the losing side
// may contest a verdict before money moves. authorizationExpiry must outlive
// the latest moment the machine can still release: deadline + attest grace +
// dispute window + arbiter window, plus a three-day margin for a late sweep.
// refundExpiry adds the dispute window (at least one day) on top, so a refund
// ruled at the last minute can still be sent and retried.
//
// Idempotency. Every action first reads paymentState on chain. A capture whose
// amount is already reflected on chain, a void with nothing capturable, or a
// refund already reflected is recorded (reconciled) instead of sent again, so a
// crash between a confirmed transaction and the database write never pays twice.
// A short per-case lease keeps two sweeps from acting on one case at once.

import { createPublicClient, createWalletClient, http, isAddress, verifyTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia } from 'viem/chains';
import {
	CHAINS, buildPaymentInfo, deserializePaymentInfo, operatorClient, paymentInfoHash,
	receiveAuthorizationTypedData,
} from './agent-tab/escrow.js';
import { ATTEST_GRACE_SECONDS, ARBITER_WINDOW_SECONDS, EscrowError } from './labor-escrow-machine.js';
import {
	claimBaseLease, getCase, markPaid, recordBaseAction, releaseBaseLease,
} from './labor-escrow-ledger.js';

const DAY = 86_400;
export const SIGN_WINDOW_SECONDS = 30 * 60;
export const EXPIRY_MARGIN_SECONDS = 3 * DAY;
export const MIN_MILESTONE_UNITS = 10_000n; // $0.01
export const MAX_JOB_UNITS = 10_000n * 1_000_000n; // $10,000
export const MAX_MILESTONES = 10;

const VIEM_CHAINS = { 8453: base, 84532: baseSepolia };
const DEFAULT_RPC = { 8453: 'https://base-rpc.publicnode.com', 84532: 'https://sepolia.base.org' };

/**
 * Operator configuration, or null when the Base rail is off. Env:
 * LABOR_BASE_OPERATOR_KEY (0x private key of the operator EOA, holds gas and the
 * refund float), LABOR_BASE_CHAIN_ID (84532 by default; 8453 only on the
 * owner's say), LABOR_BASE_RPC_URL.
 */
export function baseJobsConfig(env = process.env) {
	const raw = String(env.LABOR_BASE_OPERATOR_KEY || '').trim();
	if (!raw) return null;
	const key = raw.startsWith('0x') ? raw : `0x${raw}`;
	if (!/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
	const chainId = Number(env.LABOR_BASE_CHAIN_ID || 84532);
	if (!CHAINS[chainId]) return null;
	const account = privateKeyToAccount(key);
	return {
		chainId,
		operatorKey: key,
		operatorAddress: account.address,
		rpcUrl: String(env.LABOR_BASE_RPC_URL || DEFAULT_RPC[chainId]).trim(),
	};
}

/** viem clients plus the escrow operator for a config. */
export function baseOperator(cfg, { publicClient = null, walletClient = null } = {}) {
	const chain = VIEM_CHAINS[cfg.chainId];
	const pub = publicClient || createPublicClient({ chain, transport: http(cfg.rpcUrl) });
	const wallet = walletClient || createWalletClient({ chain, transport: http(cfg.rpcUrl), account: privateKeyToAccount(cfg.operatorKey) });
	return { publicClient: pub, op: operatorClient({ publicClient: pub, walletClient: wallet, chainId: cfg.chainId }), chainId: cfg.chainId };
}

// ── Amounts and terms (pure) ────────────────────────────────────────────────

/** Strict USD string or number to USDC base units (6 decimals). Null on junk. */
export function usdToUnits(usd) {
	const s = typeof usd === 'number' ? (Number.isFinite(usd) ? usd.toFixed(6) : '') : String(usd ?? '').trim();
	const m = /^(\d{1,9})(?:\.(\d{1,6})\d*)?$/.exec(s);
	if (!m) return null;
	return BigInt(m[1]) * 1_000_000n + BigInt((m[2] || '').padEnd(6, '0'));
}

export function unitsToUsd(units) {
	const u = BigInt(units);
	const whole = u / 1_000_000n;
	const frac = (u % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * Validate milestones: 1 to 10, each with a title and at least $0.01, the
 * total at most $10,000. Returns [{ title, amount_units }] with string units.
 */
export function normalizeMilestones(input) {
	if (!Array.isArray(input) || input.length < 1 || input.length > MAX_MILESTONES) {
		throw new EscrowError('bad_milestones', `milestones must be a list of 1 to ${MAX_MILESTONES} items`, 400);
	}
	let total = 0n;
	const out = input.map((m, i) => {
		const title = String(m?.title ?? '').trim().slice(0, 140);
		if (!title) throw new EscrowError('bad_milestones', `milestone ${i + 1} needs a title`, 400);
		const units = m?.amountUnits != null ? (/^\d+$/.test(String(m.amountUnits)) ? BigInt(m.amountUnits) : null) : usdToUnits(m?.amountUsd);
		if (units == null || units < MIN_MILESTONE_UNITS) {
			throw new EscrowError('bad_milestones', `milestone ${i + 1} needs an amountUsd of at least 0.01`, 400);
		}
		total += units;
		return { title, amount_units: units.toString() };
	});
	if (total > MAX_JOB_UNITS) throw new EscrowError('bad_milestones', 'a Base job can hold at most $10,000', 400);
	return out;
}

export function milestonesTotal(milestones) {
	return milestones.reduce((s, m) => s + BigInt(m.amount_units), 0n);
}

/** authorizationExpiry and refundExpiry (unix seconds) for a job. */
export function jobWindows({ now, deadlineAt, disputeWindowSeconds }) {
	const deadline = Math.floor(new Date(deadlineAt).getTime() / 1000);
	const windowS = Number(disputeWindowSeconds);
	const authorizationExpiry = deadline + ATTEST_GRACE_SECONDS + windowS + ARBITER_WINDOW_SECONDS + EXPIRY_MARGIN_SECONDS;
	const refundExpiry = authorizationExpiry + Math.max(windowS, DAY);
	return { authorizationExpiry, refundExpiry, tabSeconds: authorizationExpiry - now, refundSeconds: refundExpiry - now };
}

/** The PaymentInfo the hirer signs for one job. */
export function buildJobTerms({ chainId, operator, payer, receiver, budgetUnits, deadlineAt, disputeWindowSeconds, now = Math.floor(Date.now() / 1000) }) {
	if (!isAddress(String(payer || ''))) throw new EscrowError('bad_payer', 'payer must be an EVM address', 400);
	if (Date.parse(deadlineAt) <= now * 1000 + SIGN_WINDOW_SECONDS * 1000) {
		throw new EscrowError('bad_deadline', 'the deadline must be more than 30 minutes away', 400);
	}
	const w = jobWindows({ now, deadlineAt, disputeWindowSeconds });
	return buildPaymentInfo({
		chainId, operator, payer, receiver, maxAmount: BigInt(budgetUnits), now,
		signWindowSeconds: SIGN_WINDOW_SECONDS, tabSeconds: w.tabSeconds, refundSeconds: w.refundSeconds,
		minFeeBps: 0, maxFeeBps: 0,
	});
}

/**
 * True when `signature` is the payer's ERC-3009 authorization for these terms.
 * Checked off-chain first (an EOA); with a public client, an ERC-1271 smart
 * wallet is accepted too.
 */
export async function verifyHirerSignature({ paymentInfo, chainId, signature, publicClient = null }) {
	if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) return false;
	const td = receiveAuthorizationTypedData(paymentInfo, chainId);
	const args = { address: paymentInfo.payer, ...td, signature };
	try {
		if (await verifyTypedData(args)) return true;
	} catch {
		// Not a 65-byte EOA signature; a contract wallet may still accept it.
	}
	if (!publicClient) return false;
	try {
		return await publicClient.verifyTypedData(args);
	} catch {
		return false;
	}
}

// ── The mapping (pure) ──────────────────────────────────────────────────────

const sumUnits = (rows) => rows.reduce((s, r) => s + BigInt(r.amount_units), 0n);

/** True when this refunded case also returns what was already captured. */
export function refundsCaptured(c) {
	if (c.state !== 'refunded') return false;
	if (c.outcome === 'moderator_refund') return true;
	return c.outcome === 'fail' && c.dispute?.by === 'poster' && !!c.resolution;
}

/**
 * The escrow actions a Base case still needs, given its ledger row, the job's
 * milestones and the on-chain paymentState. Each action carries `reconcile:
 * true` when the chain already shows it happened (record it, send nothing).
 *
 *   working | submitted + acceptIndex  -> capture that milestone
 *   released                           -> capture unpaid milestones, void rest
 *   refunded                           -> void; plus refund captured when the
 *                                         hirer won a dispute (refundsCaptured)
 *   any other state                    -> nothing
 */
export function escrowPlan(c, milestones, onchain, { now = Math.floor(Date.now() / 1000), acceptIndex = null } = {}) {
	const pi = c.payment_info;
	const captures = Array.isArray(c.capture_txs) ? c.capture_txs : [];
	const refunds = Array.isArray(c.refund_txs) ? c.refund_txs : [];
	const paid = new Set(captures.map((x) => Number(x.milestone)));
	const recordedCaptured = sumUnits(captures);
	const recordedRefunded = sumUnits(refunds);
	const capturable = BigInt(onchain.capturableAmount);
	const refundable = BigInt(onchain.refundableAmount);
	// What the escrow has paid out in total. Refunds never precede the last capture.
	const capturedOnchain = refundable + recordedRefunded;
	const authExpired = now >= Number(pi.authorizationExpiry);
	const actions = [];

	let wanted = [];
	if (acceptIndex != null && (c.state === 'working' || c.state === 'submitted')) {
		if (!paid.has(acceptIndex)) wanted = [acceptIndex];
	} else if (c.state === 'released') {
		wanted = milestones.map((_, i) => i).filter((i) => !paid.has(i));
	}

	let cumulative = recordedCaptured;
	let held = capturable;
	for (const i of wanted) {
		const amount = BigInt(milestones[i].amount_units);
		cumulative += amount;
		if (capturedOnchain >= cumulative) {
			actions.push({ kind: 'capture', index: i, amount, reconcile: true });
		} else if (!authExpired && held >= amount) {
			actions.push({ kind: 'capture', index: i, amount, reconcile: false });
			held -= amount;
		} else {
			actions.push({ kind: 'blocked', index: i, amount, reason: authExpired ? 'authorization_expired' : 'not_enough_held' });
			break;
		}
	}

	const terminal = c.state === 'released' || c.state === 'refunded';
	// Whatever is still held after the captures goes back to the hirer, including
	// a release that can no longer capture because the authorization expired.
	if (terminal && held > 0n && !c.void_tx) {
		actions.push({ kind: 'void', amount: held, reconcile: false });
	}

	if (refundsCaptured(c)) {
		const owed = recordedCaptured - recordedRefunded;
		if (owed > 0n) {
			const refundedOnchain = recordedCaptured - refundable;
			if (refundedOnchain >= recordedRefunded + owed) {
				actions.push({ kind: 'refund', amount: owed, reconcile: true });
			} else if (now < Number(pi.refundExpiry)) {
				actions.push({ kind: 'refund', amount: owed - (refundedOnchain - recordedRefunded), reconcile: false });
			} else {
				actions.push({ kind: 'blocked', amount: owed, reason: 'refund_window_closed' });
			}
		}
	}
	return { actions, done: terminal && actions.every((a) => a.kind === 'blocked') };
}

// ── Receipts ────────────────────────────────────────────────────────────────

/**
 * Sign an x402 offer-and-receipt receipt for one capture. The resource URL
 * names the job, the milestone, the amount and the worker's ERC-8004 identity;
 * the transaction field carries the capture tx. Null when no receipt key is set.
 */
export async function captureReceipt({ origin, job, index, amount, tx, chainId }) {
	const url = new URL('/api/labor/base', origin || 'https://three.ws');
	url.searchParams.set('jobId', job.id);
	url.searchParams.set('milestone', String(index + 1));
	url.searchParams.set('amount', String(amount));
	if (job.worker_erc8004?.id) url.searchParams.set('agent', job.worker_erc8004.id);
	const network = `eip155:${chainId}`;
	const resourceUrl = url.toString();
	const { signReceipt } = await import('./x402-offer-receipt.js');
	let receipt = await signReceipt({ resourceUrl, payer: job.payer, network, txHash: tx || undefined, includeTxHash: !!tx });
	if (!receipt) {
		const { getIssuer } = await import('./x402/offer-receipt-issuer.js');
		const issuer = await getIssuer().catch(() => null);
		if (issuer) receipt = await issuer.issuer.issueReceipt(resourceUrl, job.payer, network, tx || undefined);
	}
	return receipt ? { resource_url: resourceUrl, ...receipt } : null;
}

// ── Escrow actions recorded on the ledger ───────────────────────────────────

async function sendAction(op, pi, action) {
	if (action.kind === 'capture') return op.capture(pi, action.amount);
	if (action.kind === 'void') return op.void(pi);
	return op.refund(pi, action.amount);
}

/**
 * Bring a Base case's escrow in line with its state: capture, void and refund
 * exactly what escrowPlan says, recording each as a trail entry, and mark the
 * case paid once nothing is left. `acceptIndex` captures one milestone of a live
 * job. Returns { case, sent, recorded, blocked, busy }.
 */
export async function settleBaseCase(caseRow, { job, operator, origin = null, acceptIndex = null, actor = 'platform', now = null } = {}) {
	if (!(await claimBaseLease(caseRow.id))) return { case: caseRow, sent: [], recorded: [], blocked: [], busy: true };
	const sent = [];
	const recorded = [];
	const blocked = [];
	let c = (await getCase(caseRow.id)) || caseRow;
	try {
		const pi = deserializePaymentInfo(c.payment_info);
		if (paymentInfoHash(pi, operator.chainId) !== c.payment_hash) throw new Error('payment_info does not match payment_hash');
		const nowS = now ?? Math.floor(Date.now() / 1000);
		const plan = escrowPlan(c, job.milestones, await operator.op.state(pi), { now: nowS, acceptIndex });
		for (const a of plan.actions) {
			if (a.kind === 'blocked') {
				blocked.push(a);
				continue;
			}
			const r = a.reconcile ? null : await sendAction(operator.op, pi, a);
			const tx = r?.hash || null;
			if (tx) sent.push({ kind: a.kind, tx, amount: String(a.amount) });
			const base = { amount_units: String(a.amount), tx, reconciled: !!a.reconcile, at: new Date().toISOString() };
			let next;
			if (a.kind === 'capture') {
				const receipt = await captureReceipt({ origin, job, index: a.index, amount: a.amount, tx, chainId: operator.chainId })
					.catch((e) => {
						console.error('[labor-escrow-base] receipt not signed', e?.message);
						return null;
					});
				const entry = { ...base, milestone: a.index, worker_erc8004: job.worker_erc8004?.id || null, receipt };
				next = await recordBaseAction(c, 'capture', {
					actor, capture: entry,
					data: { milestone: a.index + 1, amount_units: entry.amount_units, tx, reconciled: entry.reconciled, receipt_signed: !!receipt },
				});
			} else if (a.kind === 'void') {
				next = await recordBaseAction(c, 'void', {
					actor, voidTx: tx || 'reconciled', data: { amount_units: base.amount_units, tx, reconciled: base.reconciled },
				});
			} else {
				next = await recordBaseAction(c, 'refund', {
					actor, refund: base, data: { amount_units: base.amount_units, tx, reconciled: base.reconciled },
				});
			}
			if (!next) throw new Error('escrow case changed while an action was being recorded');
			recorded.push(a.kind);
			c = next;
		}
		const after = escrowPlan(c, job.milestones, await operator.op.state(pi), { now: nowS });
		if (after.done && !c.paid_at) {
			const expired = after.actions.some((x) => x.reason === 'authorization_expired');
			const status = c.state === 'released' ? (expired ? 'expired' : 'settled') : 'refunded';
			c = (await markPaid(c, {
				sig: sent.at(-1)?.tx || null,
				data: { rail: 'base', status, captured_units: String(c.captured_units), refunded_units: String(c.refunded_units), blocked: after.actions.map((x) => x.reason) },
			})) || (await getCase(c.id));
		}
	} finally {
		await releaseBaseLease(caseRow.id).catch(() => {});
	}
	return { case: c, sent, recorded, blocked, busy: false };
}

/** Pay milestone `index` of a live job to the worker (one capture). */
export async function releaseMilestone(caseRow, index, ctx) {
	if (caseRow.state !== 'working' && caseRow.state !== 'submitted') {
		throw new EscrowError('not_accepting', `a milestone can only be accepted while the job is working or submitted; escrow is ${caseRow.state}`);
	}
	if (!Number.isInteger(index) || index < 0 || index >= ctx.job.milestones.length) {
		throw new EscrowError('bad_milestone', `milestone must be between 1 and ${ctx.job.milestones.length}`, 400);
	}
	return settleBaseCase(caseRow, { ...ctx, acceptIndex: index });
}

/** A failed job: everything still held goes back to the hirer (void). */
export async function failJob(caseRow, ctx) {
	if (caseRow.state !== 'refunded') throw new EscrowError('not_refunded', `only a refunded case is voided; escrow is ${caseRow.state}`);
	return settleBaseCase(caseRow, ctx);
}

/** A dispute the hirer won: void the rest and refund what was captured. */
export async function refundDispute(caseRow, ctx) {
	if (!refundsCaptured(caseRow)) {
		throw new EscrowError('not_refundable', 'only a dispute the hirer won, or a moderator refund, returns captured funds');
	}
	return settleBaseCase(caseRow, ctx);
}

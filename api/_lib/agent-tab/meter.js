// Agent Tab: metering and settlement planning (pure, no network).
//
// A tab holds a ceiling in escrow. Each billable use records a charge in USDC
// base units (6 decimals) and, optionally, the creator who should earn a share
// of it (the avatar's maker, a skill author, a voice creator). Settlement turns
// pending charges into escrow captures, one per creator, so a single tab can
// pay many creators without the payer signing again.

import { getAddress, isAddress } from 'viem';
import { feeBounds } from './escrow.js';

const ZERO = '0x0000000000000000000000000000000000000000';

export class TabExhaustedError extends Error {
	constructor(remaining, requested) {
		super(`tab has ${remaining} left, charge needs ${requested}`);
		this.name = 'TabExhaustedError';
		this.code = 'tab_exhausted';
		this.remaining = remaining;
		this.requested = requested;
	}
}

/**
 * Remaining headroom on a tab, in base units.
 * held = amount authorized into escrow; captured = already paid out;
 * pending = recorded charges not yet captured.
 */
export function headroom({ held, captured = 0n, pending = 0n }) {
	const left = BigInt(held) - BigInt(captured) - BigInt(pending);
	return left > 0n ? left : 0n;
}

/**
 * Validate one charge against the tab. Returns the normalized charge or
 * throws TabExhaustedError. `creatorShareBps` is clamped to the payer-signed
 * maxFeeBps: a creator can never earn more than the payer agreed to.
 */
export function normalizeCharge(pi, tab, { amount, creator = null, creatorShareBps = 0, memo = '' }) {
	const a = BigInt(amount);
	if (a <= 0n) throw new RangeError('charge amount must be positive');
	const left = headroom(tab);
	if (a > left) throw new TabExhaustedError(left, a);
	let who = null;
	let share = 0;
	if (creator && creator !== ZERO) {
		if (!isAddress(creator)) throw new TypeError('creator must be an address');
		who = getAddress(creator);
		share = Math.max(0, Math.min(Number(creatorShareBps) | 0, pi.maxFeeBps));
	}
	return { amount: a, creator: who, creatorShareBps: share, memo: String(memo).slice(0, 200) };
}

/**
 * Turn pending charges into captures. Charges are grouped by creator; each
 * group becomes one capture whose fee is the sum of per-charge creator shares
 * (floored per charge, which never exceeds the escrow's floored max fee).
 * Charges without a creator form one capture with no fee.
 *
 * Returns [{ amount, feeAmount, feeReceiver, chargeIds }] in a stable order.
 */
export function planCaptures(pi, charges) {
	if (pi.minFeeBps !== 0) throw new Error('tabs are opened with minFeeBps = 0');
	const groups = new Map();
	for (const c of charges) {
		const key = c.creator ?? ZERO;
		const g = groups.get(key) ?? { amount: 0n, feeAmount: 0n, feeReceiver: key, chargeIds: [] };
		const amt = BigInt(c.amount);
		g.amount += amt;
		if (key !== ZERO) g.feeAmount += (amt * BigInt(c.creatorShareBps)) / 10_000n;
		if (c.id !== undefined) g.chargeIds.push(c.id);
		groups.set(key, g);
	}
	const plan = [...groups.entries()]
		.filter(([, g]) => g.amount > 0n)
		.map(([creator, g]) => ({ creator, g: g.feeAmount === 0n ? { ...g, feeReceiver: ZERO } : g }));
	for (const { g } of plan) {
		const { min, max } = feeBounds(pi, g.amount);
		if (g.feeAmount < min || g.feeAmount > max) {
			throw new Error(`planned fee ${g.feeAmount} outside [${min}, ${max}]`);
		}
	}
	// Groups that pay a fee first, then the fee-free ones; within each, by
	// creator address with the no-creator group last. Sorting on the creator
	// rather than the fee receiver keeps two fee-free groups (both paid to the
	// zero address) in one order, so retries replay the same order.
	const rank = (c) => (c === ZERO ? '\uffff' : c);
	plan.sort(
		(x, y) =>
			(x.g.feeReceiver === ZERO) - (y.g.feeReceiver === ZERO) ||
			(rank(x.creator) < rank(y.creator) ? -1 : rank(x.creator) > rank(y.creator) ? 1 : 0),
	);
	return plan.map(({ g }) => g);
}

/** Should the operator settle now? Batch small charges to keep gas per dollar low. */
export function shouldSettle({ pendingAmount, threshold, closing = false, expiresAt, now = Date.now() / 1000, safetySeconds = 600 }) {
	const p = BigInt(pendingAmount);
	if (p === 0n) return false;
	if (closing) return true;
	if (p >= BigInt(threshold)) return true;
	return Number(expiresAt) - now <= safetySeconds;
}

/** Format base units (6 decimals) as a dollar string for UIs and logs. */
export function usd(units) {
	const v = BigInt(units);
	const whole = v / 1_000_000n;
	const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0{1,4}$/, '');
	return `$${whole}.${frac.length < 2 ? frac.padEnd(2, '0') : frac}`;
}

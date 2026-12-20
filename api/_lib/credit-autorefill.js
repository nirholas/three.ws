// Credits that refill themselves under a Coinbase mandate.
//
// The person approves once on Coinbase's page: up to `refill_usd` a charge and
// `monthly_cap_usd` a month. When a debit takes their balance under their
// threshold, the row is marked due (queueRefillIfLow, called from
// debitCredits); the cron (api/cron/credit-autorefill.js) also sweeps every
// active row whose balance is under its threshold. A refill is one payment
// session to our Coinbase account: authorized under the mandate, captured, then
// read back from Coinbase, and only then credited.
//
// Safety, the same rules as Coinbase checkout top-ups (credit-coinbase.js):
//   - Nothing here trusts its own record of a charge. Credits land only after
//     Coinbase reports the session captured for the charge's amount.
//   - Credits are keyed on the payment session id in the ledger, and every
//     Coinbase call for a charge carries the charge's idempotency key, so a
//     retried pass, two overlapping passes or a crash between steps still
//     moves the money once.
//   - At most one charge per person is in flight (a partial unique index), and
//     the monthly cap is checked against every charge started this month.
//   - A refusal (cap, revoked mandate, empty wallet) pauses the refills and
//     tells the person. It is never retried on its own.

import { randomUUID } from 'node:crypto';
import { sql } from './db.js';
import { env } from './env.js';
import { creditAccount, getCreditAccount } from './credits.js';
import { logAudit } from './audit.js';
import { USDC_CREDIT_RATE } from './pricing/catalog.js';
import {
	MANDATE_STATUS,
	MandatesNotConfiguredError,
	SESSION_STATUS,
	authorizeWithMandate,
	cancelMandate,
	capturePaymentSession,
	coinbaseMandatesConfig,
	createMandate,
	createPaymentSession,
	getMandate,
	getPaymentSession,
	isRefusal,
} from './coinbase-mandates.js';

export const AUTOREFILL_LIMITS = Object.freeze({
	minRefillUsd: 5,
	maxRefillUsd: 500,
	maxThresholdUsd: 500,
	maxMonthlyUsd: 2_000,
});
const HISTORY = 10;
const PASS_LIMIT = 50;

const toCents = (v) => Math.round(Number(v) * 100);

function fail(status, code, message) {
	return Object.assign(new Error(message), { status, code, expose: true });
}

/** What the credits page needs to offer automatic refills, or null when they are off. */
export function autorefillOptions() {
	const config = coinbaseMandatesConfig();
	if (!config) return null;
	return {
		min_refill_usd: AUTOREFILL_LIMITS.minRefillUsd,
		max_refill_usd: AUTOREFILL_LIMITS.maxRefillUsd,
		max_threshold_usd: AUTOREFILL_LIMITS.maxThresholdUsd,
		max_monthly_usd: AUTOREFILL_LIMITS.maxMonthlyUsd,
		sandbox: config.sandbox,
	};
}

function dollars(value, field, { min, max }) {
	const text = String(value ?? '').trim();
	if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) throw fail(400, 'bad_amount', `${field}: enter dollars, such as 20 or 20.50.`);
	const n = Number(text);
	if (n < min || n > max) throw fail(400, 'bad_amount', `${field}: enter an amount from $${min} to $${max.toLocaleString('en-US')}.`);
	return n;
}

/** Validates the three settings. Whole cents, refill within the monthly cap. */
export function parseAutorefillSettings(body) {
	const threshold = dollars(body?.threshold_usd, 'Refill when the balance is under', { min: 0, max: AUTOREFILL_LIMITS.maxThresholdUsd });
	const refill = dollars(body?.refill_usd, 'Amount to add', { min: AUTOREFILL_LIMITS.minRefillUsd, max: AUTOREFILL_LIMITS.maxRefillUsd });
	const monthly = dollars(body?.monthly_cap_usd, 'Monthly limit', { min: AUTOREFILL_LIMITS.minRefillUsd, max: AUTOREFILL_LIMITS.maxMonthlyUsd });
	if (monthly < refill) throw fail(400, 'bad_amount', 'The monthly limit must be at least the amount to add.');
	return { thresholdUsd: threshold, refillUsd: refill, monthlyCapUsd: monthly };
}

export function publicCharge(row) {
	return {
		id: row.id,
		amount_usd: Number(row.amount_usd),
		status: row.status,
		error: row.status === 'declined' || row.status === 'failed' ? row.error || null : null,
		created_at: row.created_at,
	};
}

export function publicAutorefill(row, charges = []) {
	if (!row) return null;
	return {
		status: row.status,
		threshold_usd: Number(row.threshold_usd),
		refill_usd: Number(row.refill_usd),
		monthly_cap_usd: Number(row.monthly_cap_usd),
		// The approval page is single-purpose: only worth showing until it is used.
		approval_url: row.status === 'pending_approval' ? row.approval_url || null : null,
		last_error: row.last_error || null,
		approved_at: row.approved_at || null,
		charges: charges.map(publicCharge),
	};
}

export async function getAutorefill(userId) {
	const [row] = await sql`select * from credit_autorefill where user_id = ${userId} limit 1`;
	return row || null;
}

export async function listAutorefillCharges(userId, limit = HISTORY) {
	return sql`select * from credit_autorefill_charges where user_id = ${userId} order by created_at desc limit ${limit}`;
}

async function monthToDateUsd(userId) {
	const [row] = await sql`
		select coalesce(sum(amount_usd), 0) as total from credit_autorefill_charges
		where user_id = ${userId} and status in ('pending', 'authorized', 'captured', 'credited')
		  and created_at >= date_trunc('month', now())
	`;
	return Number(row?.total ?? 0);
}

async function notify(userId, payload) {
	try {
		const { insertNotification } = await import('./notify.js');
		await insertNotification(userId, 'credits_autorefill', { link: '/credits', ...payload });
	} catch (err) {
		console.warn('[credit-autorefill] notice failed:', err?.message);
	}
}

/**
 * Start (or change) automatic refills. A new mandate is needed when the caps the
 * person approved change; a threshold change alone keeps the approved mandate.
 */
export async function setupAutorefill({ userId, body, req = null }) {
	const config = coinbaseMandatesConfig();
	if (!config) throw new MandatesNotConfiguredError();
	const { thresholdUsd, refillUsd, monthlyCapUsd } = parseAutorefillSettings(body);
	const existing = await getAutorefill(userId);
	const live = existing && ['pending_approval', 'active', 'paused'].includes(existing.status) && existing.mandate_id;
	if (live && toCents(existing.refill_usd) === toCents(refillUsd) && toCents(existing.monthly_cap_usd) === toCents(monthlyCapUsd)) {
		const [row] = await sql`
			update credit_autorefill set threshold_usd = ${thresholdUsd.toFixed(2)}, updated_at = now()
			where user_id = ${userId} returning *
		`;
		return row;
	}

	const setupId = randomUUID();
	const back = `${env.APP_ORIGIN}/credits?autorefill=${setupId}`;
	const mandate = await createMandate({
		maxPerChargeUsd: refillUsd,
		maxPerMonthUsd: monthlyCapUsd,
		successUrl: back,
		failureUrl: back,
		metadata: { user_id: userId, setup_id: setupId },
		idempotencyKey: `autorefill:mandate:${setupId}`,
		config,
	});
	if (!mandate?.mandateId) throw fail(502, 'coinbase_unavailable', 'Coinbase did not return an approval. Try again in a moment.');
	const approved = mandate.status === MANDATE_STATUS.approved;
	const [row] = await sql`
		insert into credit_autorefill
			(user_id, mandate_id, status, approval_url, threshold_usd, refill_usd, monthly_cap_usd, sandbox, approved_at, last_error, refill_requested_at, updated_at)
		values (${userId}, ${mandate.mandateId}, ${approved ? 'active' : 'pending_approval'}, ${mandate.url || null},
			${thresholdUsd.toFixed(2)}, ${refillUsd.toFixed(2)}, ${monthlyCapUsd.toFixed(2)}, ${config.sandbox},
			${approved ? new Date().toISOString() : null}, null, null, now())
		on conflict (user_id) do update set
			mandate_id = excluded.mandate_id, status = excluded.status, approval_url = excluded.approval_url,
			threshold_usd = excluded.threshold_usd, refill_usd = excluded.refill_usd, monthly_cap_usd = excluded.monthly_cap_usd,
			sandbox = excluded.sandbox, approved_at = excluded.approved_at, last_error = null, refill_requested_at = null, updated_at = now()
		returning *
	`;
	// The old approval stops counting once the new one is in place.
	if (live && existing.mandate_id !== mandate.mandateId) {
		await cancelMandate(existing.mandate_id, { idempotencyKey: `autorefill:cancel:${existing.mandate_id}`, config }).catch((err) => {
			console.error('[credit-autorefill] could not cancel the replaced mandate', existing.mandate_id, err?.message);
		});
	}
	logAudit({ userId, action: 'credits_autorefill_setup', resourceId: mandate.mandateId, meta: { threshold_usd: thresholdUsd, refill_usd: refillUsd, monthly_cap_usd: monthlyCapUsd }, req });
	return row;
}

const MANDATE_TO_ROW = {
	[MANDATE_STATUS.approvalFailed]: 'failed',
	[MANDATE_STATUS.revoked]: 'canceled',
	[MANDATE_STATUS.canceled]: 'canceled',
};

/** Bring the row in line with what Coinbase says about its mandate. */
export async function syncAutorefill(row, { config = coinbaseMandatesConfig() } = {}) {
	if (!row?.mandate_id || !config || row.sandbox !== config.sandbox) return row;
	if (!['pending_approval', 'active', 'paused'].includes(row.status)) return row;
	const mandate = await getMandate(row.mandate_id, { config });
	let next = null;
	if (mandate.status === MANDATE_STATUS.approved && row.status === 'pending_approval') next = 'active';
	else if (MANDATE_TO_ROW[mandate.status]) next = MANDATE_TO_ROW[mandate.status];
	if (!next || next === row.status) return row;
	const [updated] = await sql`
		update credit_autorefill
		set status = ${next}, approved_at = coalesce(approved_at, ${next === 'active' ? new Date().toISOString() : null}),
			refill_requested_at = case when ${next} = 'active' then refill_requested_at else null end, updated_at = now()
		where user_id = ${row.user_id} and mandate_id = ${row.mandate_id} returning *
	`;
	return updated || row;
}

export async function cancelAutorefill({ userId, req = null }) {
	const row = await getAutorefill(userId);
	if (!row || row.status === 'canceled') return row;
	const config = coinbaseMandatesConfig();
	if (!config) throw new MandatesNotConfiguredError();
	if (row.mandate_id && row.sandbox === config.sandbox) {
		try {
			await cancelMandate(row.mandate_id, { idempotencyKey: `autorefill:cancel:${row.mandate_id}`, config });
		} catch (err) {
			// Already gone at Coinbase (revoked by the person, or canceled before).
			if (err?.upstreamStatus !== 404 && err?.upstreamStatus !== 409) throw err;
		}
	}
	const [updated] = await sql`
		update credit_autorefill set status = 'canceled', refill_requested_at = null, approval_url = null, updated_at = now()
		where user_id = ${userId} returning *
	`;
	logAudit({ userId, action: 'credits_autorefill_cancel', resourceId: row.mandate_id, req });
	return updated;
}

/** After a decline: try again once the person has fixed what Coinbase refused. */
export async function resumeAutorefill({ userId }) {
	const row = await getAutorefill(userId);
	if (!row || row.status !== 'paused') throw fail(409, 'not_paused', 'Automatic refills are not paused.');
	const config = coinbaseMandatesConfig();
	if (!config) throw new MandatesNotConfiguredError();
	const mandate = await getMandate(row.mandate_id, { config });
	if (mandate.status !== MANDATE_STATUS.approved) {
		const [gone] = await sql`update credit_autorefill set status = 'canceled', updated_at = now() where user_id = ${userId} returning *`;
		return gone;
	}
	const [updated] = await sql`
		update credit_autorefill set status = 'active', last_error = null, updated_at = now()
		where user_id = ${userId} and status = 'paused' returning *
	`;
	return updated || row;
}

/**
 * Called after every debit with the balance it left. Marks the person's refill
 * due when that balance is under their threshold. One indexed update; a
 * database without the table yet only skips the refill.
 */
export async function queueRefillIfLow(userId, balanceUsd) {
	try {
		await sql`
			update credit_autorefill set refill_requested_at = now(), updated_at = now()
			where user_id = ${userId} and status = 'active' and refill_requested_at is null
			  and threshold_usd > ${Number(balanceUsd).toFixed(6)}
		`;
	} catch (err) {
		if (!/credit_autorefill/.test(err?.message || '')) console.warn('[credit-autorefill] queue failed:', err?.message);
	}
}

async function setCharge(charge, from, fields) {
	const [row] = await sql`
		update credit_autorefill_charges set
			status = ${fields.status ?? charge.status},
			payment_session_id = coalesce(${fields.payment_session_id ?? null}, payment_session_id),
			credit_ledger_id = coalesce(${fields.credit_ledger_id ?? null}, credit_ledger_id),
			error = coalesce(${fields.error ?? null}, error),
			updated_at = now()
		where id = ${charge.id} and status = ${from} returning *
	`;
	return row || null;
}

async function decline(charge, reason) {
	const row = await setCharge(charge, charge.status, { status: 'declined', error: reason });
	if (!row) return charge;
	await sql`
		update credit_autorefill set status = 'paused', last_error = ${reason}, refill_requested_at = null, updated_at = now()
		where user_id = ${charge.user_id} and mandate_id = ${charge.mandate_id} and status = 'active'
	`;
	await notify(charge.user_id, { outcome: 'declined', amount_usd: Number(charge.amount_usd), reason });
	return row;
}

const declineReason = (session, err) =>
	session?.authorizations?.at?.(-1)?.error?.message ||
	session?.authorizations?.at?.(-1)?.message ||
	(err?.errorType ? `Coinbase declined the charge (${err.errorType}).` : 'Coinbase declined the charge.');

/**
 * Move one charge as far as Coinbase lets it go in this pass. Every step reads
 * the session back from Coinbase before the next, and a step that is still
 * pending at Coinbase is picked up by the next pass.
 */
export async function advanceCharge(charge, { config = coinbaseMandatesConfig() } = {}) {
	if (!config) throw new MandatesNotConfiguredError();
	let row = charge;
	const ref = row.id;
	try {
		if (!row.payment_session_id) {
			const session = await createPaymentSession({
				amountUsd: Number(row.amount_usd),
				externalReferenceId: ref,
				metadata: { user_id: row.user_id, charge_id: row.id },
				idempotencyKey: row.idempotency_key,
				config,
			});
			if (!session?.paymentSessionId) return row;
			row = (await setCharge(row, 'pending', { payment_session_id: session.paymentSessionId })) || row;
		}
		const sessionId = row.payment_session_id;
		let session = await getPaymentSession(sessionId, { config });

		if (row.status === 'pending') {
			if (session.status === SESSION_STATUS.created) {
				await authorizeWithMandate(sessionId, { mandateId: row.mandate_id, externalReferenceId: ref, idempotencyKey: `${row.idempotency_key}:authorize`, config });
				session = await getPaymentSession(sessionId, { config });
			}
			if (session.status === SESSION_STATUS.authorizationFailed || session.status === SESSION_STATUS.canceled) return decline(row, declineReason(session));
			if (session.status === SESSION_STATUS.authorizationPending || session.status === SESSION_STATUS.created) return row;
			row = (await setCharge(row, 'pending', { status: 'authorized' })) || row;
		}

		if (row.status === 'authorized') {
			if (session.status === SESSION_STATUS.authorized) {
				await capturePaymentSession(sessionId, { amountUsd: Number(row.amount_usd), externalReferenceId: ref, idempotencyKey: `${row.idempotency_key}:capture`, config });
				session = await getPaymentSession(sessionId, { config });
			}
			// A capture that fails stops refills like a decline, so a broken charge
			// is never started again every pass.
			if (session.status === SESSION_STATUS.captureFailed || session.status === SESSION_STATUS.voided) {
				return decline(row, 'Coinbase could not complete the charge.');
			}
			if (session.status !== SESSION_STATUS.captured) return row;
			row = (await setCharge(row, 'authorized', { status: 'captured' })) || row;
		}

		if (row.status === 'captured') return creditCharge(row, session);
		return row;
	} catch (err) {
		if (isRefusal(err)) return decline(row, declineReason(null, err));
		throw err;
	}
}

async function creditCharge(charge, session) {
	const captured = session?.balances?.captured ?? session?.captures?.find?.((c) => c.status === 'succeeded')?.amount;
	if (session?.status !== SESSION_STATUS.captured || String(session?.asset || '').toLowerCase() !== 'usdc' || toCents(captured) !== toCents(charge.amount_usd)) {
		// Our record and Coinbase's disagree: a person must look at it.
		console.error('[credit-autorefill] capture mismatch', charge.id, session?.paymentSessionId, session?.status, captured, session?.asset, 'expected', charge.amount_usd);
		const failed = await setCharge(charge, 'captured', { status: 'failed', error: 'The captured amount needs a manual check.' });
		await sql`
			update credit_autorefill set status = 'paused', refill_requested_at = null,
				last_error = 'A refill needs a manual check. Contact support and we will credit it.', updated_at = now()
			where user_id = ${charge.user_id} and status = 'active'
		`;
		return failed || charge;
	}
	const amount = Number(charge.amount_usd);
	const credit = await creditAccount({
		userId: charge.user_id,
		amountUsd: amount * USDC_CREDIT_RATE,
		kind: 'deposit',
		refType: 'deposit_coinbase_mandate',
		refId: charge.payment_session_id,
		asset: 'USDC',
		assetAmount: BigInt(toCents(amount)) * 10_000n,
		priceUsd: USDC_CREDIT_RATE,
		idempotencyKey: `deposit:coinbase-mandate:${charge.payment_session_id}`,
		meta: { autorefill_charge_id: charge.id, mandate_id: charge.mandate_id },
	});
	const row = await setCharge(charge, 'captured', { status: 'credited', credit_ledger_id: credit.ledgerId });
	await sql`
		update credit_autorefill set refill_requested_at = null, last_error = null, updated_at = now()
		where user_id = ${charge.user_id}
	`;
	if (row && !credit.replay) await notify(charge.user_id, { outcome: 'refilled', amount_usd: amount, balance_usd: credit.balanceUsd });
	return row || charge;
}

/** Open a refill for one due person, or explain why not. */
async function startCharge(row, config) {
	const { balanceUsd } = await getCreditAccount(row.user_id);
	if (balanceUsd >= Number(row.threshold_usd)) {
		await sql`update credit_autorefill set refill_requested_at = null where user_id = ${row.user_id}`;
		return { skipped: 'balance_ok' };
	}
	const amount = Number(row.refill_usd);
	if ((await monthToDateUsd(row.user_id)) + amount > Number(row.monthly_cap_usd) + 1e-9) {
		await sql`
			update credit_autorefill set refill_requested_at = null,
				last_error = 'This month''s limit is reached. Refills start again on the 1st, or raise the limit.', updated_at = now()
			where user_id = ${row.user_id}
		`;
		return { skipped: 'monthly_cap' };
	}
	const id = randomUUID();
	const [charge] = await sql`
		insert into credit_autorefill_charges (id, user_id, mandate_id, idempotency_key, amount_usd)
		values (${id}, ${row.user_id}, ${row.mandate_id}, ${`autorefill:${id}`}, ${amount.toFixed(2)})
		on conflict do nothing returning *
	`;
	if (!charge) return { skipped: 'in_flight' };
	return { charge: await advanceCharge(charge, { config }) };
}

/**
 * One pass of the refill engine: approvals, charges already under way, then
 * every active person whose balance is under their threshold.
 */
export async function runAutorefill({ config = coinbaseMandatesConfig(), limit = PASS_LIMIT } = {}) {
	if (!config) throw new MandatesNotConfiguredError();
	const out = { approvals_synced: 0, advanced: 0, started: 0, credited: 0, declined: 0, skipped: {}, errors: 0 };
	const tally = (charge) => {
		if (charge?.status === 'credited') out.credited += 1;
		if (charge?.status === 'declined') out.declined += 1;
	};

	const pending = await sql`
		select * from credit_autorefill where status = 'pending_approval' and mandate_id is not null and sandbox = ${config.sandbox}
		order by updated_at limit ${limit}
	`;
	for (const row of pending) {
		try {
			if ((await syncAutorefill(row, { config })).status !== row.status) out.approvals_synced += 1;
		} catch (err) {
			out.errors += 1;
			console.error('[credit-autorefill] mandate sync failed', row.mandate_id, err?.message);
		}
	}

	const open = await sql`
		select c.* from credit_autorefill_charges c join credit_autorefill a on a.user_id = c.user_id
		where c.status in ('pending', 'authorized', 'captured') and a.sandbox = ${config.sandbox}
		order by c.created_at limit ${limit}
	`;
	for (const charge of open) {
		try {
			const next = await advanceCharge(charge, { config });
			out.advanced += 1;
			tally(next);
		} catch (err) {
			out.errors += 1;
			console.error('[credit-autorefill] charge failed to advance', charge.id, err?.message);
		}
	}

	const due = await sql`
		select a.* from credit_autorefill a
		left join credit_accounts b on b.user_id = a.user_id
		where a.status = 'active' and a.sandbox = ${config.sandbox}
		  and (a.refill_requested_at is not null or coalesce(b.balance_usd, 0) < a.threshold_usd)
		  and not exists (
			select 1 from credit_autorefill_charges c
			where c.user_id = a.user_id and c.status in ('pending', 'authorized', 'captured')
		  )
		order by a.refill_requested_at nulls last limit ${limit}
	`;
	for (const row of due) {
		try {
			const result = await startCharge(row, config);
			if (result.skipped) out.skipped[result.skipped] = (out.skipped[result.skipped] || 0) + 1;
			else {
				out.started += 1;
				tally(result.charge);
			}
		} catch (err) {
			out.errors += 1;
			console.error('[credit-autorefill] refill failed to start', row.user_id, err?.message);
		}
	}
	return out;
}

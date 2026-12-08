// Durable Postgres stores for the x402 `batch-settlement` scheme on Solana.
//
// @x402/svm ships the scheme with in-memory stores only. Cloud Run runs several
// replicas with no session affinity and restarts them at will, so a voucher a
// buyer signed on replica A must be visible to replica B on the buyer's next
// call, and to the redeem cron after both are gone. Every store the server and
// facilitator schemes accept is implemented here over api/_lib/db.js; the
// tables are api/_lib/migrations/20261208120000_x402_batch_settlement.sql.
//
//   PgBatchChannelStore             server ChannelStore (channel watermarks)
//   PgBatchOperationStore           server BatchOperationStore (request ids)
//   PgBatchPendingSettlementStore   facilitator broadcast dedup records
//   PgPaymentChannelStorage         facilitator channel bindings + idle clock
//
// The channel store is the one that guards money. Two rules hold for every
// write, whatever the caller does:
//
//   1. A watermark never moves down. chargedCumulativeAmount and
//      signedMaxClaimable (the newest voucher) only rise, enforced twice: the
//      store throws before writing, and the UPDATE's WHERE clause refuses a row
//      whose stored value is above the new one. A stale replica can therefore
//      never overwrite a newer voucher with an older one, which would forfeit
//      the difference at redemption.
//   2. The updater runs exactly once per update(). The package's updater for a
//      charge also completes the request's operation record, so a lost
//      compare-and-set cannot simply re-run it. update() takes a short
//      per-channel lease (x402_batch_channel_locks) across replicas, chains
//      in-process callers behind one promise, and still writes with
//      `WHERE version = $read` so a lease that expired under a stalled holder
//      fails loudly instead of overwriting the next holder's write.

import { randomUUID } from 'node:crypto';
import { sql } from '../db.js';

const BIGINT_FIELDS = [
	'salt',
	'openSlot',
	'deposit',
	'chargedCumulativeAmount',
	'signedMaxClaimable',
	'settled',
	'payoutWatermark',
];

const LEASE_MS = 15_000;
const LEASE_WAIT_MS = 10_000;

export class BatchWatermarkError extends Error {
	constructor(field, from, to) {
		super(`batch channel ${field} would move down from ${from} to ${to}`);
		this.name = 'BatchWatermarkError';
		this.code = 'batch_watermark_regression';
	}
}

export class BatchChannelBusyError extends Error {
	constructor(channelId, reason) {
		super(`batch channel ${channelId} is busy: ${reason}`);
		this.name = 'BatchChannelBusyError';
		this.code = 'batch_channel_busy';
	}
}

/**
 * ChannelState -> JSON-safe object (bigints as decimal strings).
 * @param {object} state
 * @returns {object}
 */
export function encodeChannelState(state) {
	const out = { ...state };
	for (const f of BIGINT_FIELDS) {
		if (typeof out[f] === 'bigint') out[f] = out[f].toString();
	}
	if (state.reservations) {
		out.reservations = {};
		for (const [id, r] of Object.entries(state.reservations)) {
			out.reservations[id] = { ...r, ceiling: r.ceiling.toString() };
		}
	}
	// jsonb stores object keys in its own order, but the server scheme compares
	// the stored channelConfig with the buyer's by JSON.stringify. Keep the
	// exact text alongside the readable copy so it reads back byte-identical.
	if (state.channelConfig) out.channelConfigJson = JSON.stringify(state.channelConfig);
	return out;
}

/**
 * Stored JSON -> ChannelState with bigints restored.
 * @param {object} raw
 * @returns {object}
 */
export function decodeChannelState(raw) {
	const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
	const out = { ...obj };
	for (const f of BIGINT_FIELDS) {
		if (out[f] !== undefined && out[f] !== null) out[f] = BigInt(out[f]);
	}
	if (obj.reservations) {
		out.reservations = {};
		for (const [id, r] of Object.entries(obj.reservations)) {
			out.reservations[id] = { ...r, ceiling: BigInt(r.ceiling) };
		}
	}
	if (typeof obj.channelConfigJson === 'string') out.channelConfig = JSON.parse(obj.channelConfigJson);
	delete out.channelConfigJson;
	return out;
}

function toTimestamp(unixSeconds) {
	if (!unixSeconds) return null;
	return new Date(unixSeconds * 1000).toISOString();
}

function columnsOf(state, network) {
	const forced = state.closeRequestedAt
		? toTimestamp(state.closeRequestedAt + Number(state.withdrawDelay || 0))
		: null;
	return {
		channelId: state.channelId,
		network,
		payer: state.payer,
		receiver: state.receiver,
		mint: state.mint,
		deposit: state.deposit.toString(),
		charged: state.chargedCumulativeAmount.toString(),
		signed: state.signedMaxClaimable.toString(),
		settled: state.settled.toString(),
		payout: state.payoutWatermark.toString(),
		voucherSig: state.highestVoucherSignature ?? null,
		withdrawDelay: Number(state.withdrawDelay),
		status: state.status,
		closeRequestedAt: toTimestamp(state.closeRequestedAt),
		forcedCloseAt: forced,
		openSig: state.openSignature ?? null,
		closeSig: state.closeSignature ?? null,
		state: JSON.stringify(encodeChannelState(state)),
	};
}

function assertMonotonic(prev, next) {
	if (!prev) return;
	if (next.chargedCumulativeAmount < prev.chargedCumulativeAmount) {
		throw new BatchWatermarkError(
			'chargedCumulativeAmount',
			prev.chargedCumulativeAmount,
			next.chargedCumulativeAmount,
		);
	}
	if (next.signedMaxClaimable < prev.signedMaxClaimable) {
		throw new BatchWatermarkError(
			'signedMaxClaimable',
			prev.signedMaxClaimable,
			next.signedMaxClaimable,
		);
	}
	if (next.settled < prev.settled) {
		throw new BatchWatermarkError('settled', prev.settled, next.settled);
	}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Durable ChannelStore for the server BatchSvmScheme and BatchChannelManager.
 */
export class PgBatchChannelStore {
	/**
	 * `receiver` and `mint` scope list() to channels opened on those terms. A
	 * claim or payout is bound on chain to one payee and one mint, so the
	 * redeem worker runs one manager per (receiver, mint) over a scoped store.
	 * @param {{ network: string, receiver?: string, mint?: string, leaseMs?: number, leaseWaitMs?: number }} opts
	 */
	constructor({ network, receiver = null, mint = null, leaseMs = LEASE_MS, leaseWaitMs = LEASE_WAIT_MS }) {
		if (!network) throw new Error('PgBatchChannelStore needs the CAIP-2 network');
		this.network = network;
		this.receiver = receiver;
		this.mint = mint;
		this.leaseMs = leaseMs;
		this.leaseWaitMs = leaseWaitMs;
		this.locks = new Map();
	}

	async #read(channelId) {
		const rows = await sql`
			SELECT state, version FROM x402_batch_channels WHERE channel_id = ${channelId}
		`;
		if (!rows.length) return { state: undefined, version: null };
		return { state: decodeChannelState(rows[0].state), version: Number(rows[0].version) };
	}

	async get(channelId) {
		return (await this.#read(channelId)).state;
	}

	/**
	 * Live channels on this network: open or closing. Distributed channels are
	 * finished history and the redeem worker has nothing left to do with them.
	 * A scoped store lists only the channels opened on its receiver and mint.
	 */
	async list() {
		const rows = await sql`
			SELECT state FROM x402_batch_channels
			WHERE network = ${this.network} AND status <> 'distributed'
				AND (${this.receiver}::text IS NULL OR receiver = ${this.receiver}::text)
				AND (${this.mint}::text IS NULL OR mint = ${this.mint}::text)
			ORDER BY updated_at ASC
		`;
		return rows.map((r) => decodeChannelState(r.state));
	}

	async put(state) {
		await this.update(state.channelId, () => state);
	}

	async #acquire(channelId) {
		const token = randomUUID();
		const deadline = Date.now() + this.leaseWaitMs;
		let wait = 5;
		for (;;) {
			const rows = await sql`
				INSERT INTO x402_batch_channel_locks (channel_id, token, expires_at)
				VALUES (${channelId}, ${token}, now() + make_interval(secs => ${this.leaseMs / 1000}::float8))
				ON CONFLICT (channel_id) DO UPDATE
					SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
					WHERE x402_batch_channel_locks.expires_at < now()
				RETURNING token
			`;
			if (rows.length && rows[0].token === token) return token;
			if (Date.now() >= deadline) {
				throw new BatchChannelBusyError(channelId, 'another replica holds the channel lease');
			}
			await sleep(wait);
			wait = Math.min(wait * 2, 200);
		}
	}

	async #release(channelId, token) {
		await sql`DELETE FROM x402_batch_channel_locks WHERE channel_id = ${channelId} AND token = ${token}`;
	}

	async #write(prev, version, next) {
		const c = columnsOf(next, this.network);
		if (version === null) {
			const rows = await sql`
				INSERT INTO x402_batch_channels (
					channel_id, network, payer, receiver, mint, deposit, charged_cumulative,
					signed_max_claimable, settled, payout_watermark, highest_voucher_signature,
					withdraw_delay_seconds, status, close_requested_at, forced_close_at,
					open_signature, close_signature, state
				) VALUES (
					${c.channelId}, ${c.network}, ${c.payer}, ${c.receiver}, ${c.mint}, ${c.deposit},
					${c.charged}, ${c.signed}, ${c.settled}, ${c.payout}, ${c.voucherSig},
					${c.withdrawDelay}, ${c.status}, ${c.closeRequestedAt}, ${c.forcedCloseAt},
					${c.openSig}, ${c.closeSig}, ${c.state}::jsonb
				)
				ON CONFLICT (channel_id) DO NOTHING
				RETURNING version
			`;
			if (!rows.length) {
				throw new BatchChannelBusyError(c.channelId, 'channel was created concurrently');
			}
			return;
		}
		assertMonotonic(prev, next);
		const rows = await sql`
			UPDATE x402_batch_channels SET
				payer = ${c.payer},
				receiver = ${c.receiver},
				mint = ${c.mint},
				deposit = ${c.deposit},
				charged_cumulative = ${c.charged},
				signed_max_claimable = ${c.signed},
				settled = ${c.settled},
				payout_watermark = ${c.payout},
				highest_voucher_signature = ${c.voucherSig},
				withdraw_delay_seconds = ${c.withdrawDelay},
				status = ${c.status},
				close_requested_at = ${c.closeRequestedAt},
				forced_close_at = ${c.forcedCloseAt},
				open_signature = ${c.openSig},
				close_signature = ${c.closeSig},
				state = ${c.state}::jsonb,
				version = version + 1,
				updated_at = now()
			WHERE channel_id = ${c.channelId}
				AND version = ${version}
				AND charged_cumulative <= ${c.charged}
				AND signed_max_claimable <= ${c.signed}
				AND settled <= ${c.settled}
			RETURNING version
		`;
		if (!rows.length) {
			throw new BatchChannelBusyError(
				c.channelId,
				'the stored row changed under this write (lease expired or a newer watermark landed)',
			);
		}
	}

	/**
	 * Atomic read-modify-write. The updater runs once, under the channel lease.
	 * @param {string} channelId
	 * @param {(current: object|undefined) => object|Promise<object>} updater
	 */
	update(channelId, updater) {
		const prior = this.locks.get(channelId) ?? Promise.resolve();
		const run = prior.then(async () => {
			const token = await this.#acquire(channelId);
			try {
				const { state, version } = await this.#read(channelId);
				const next = await updater(state);
				if (!next || next.channelId !== channelId) {
					throw new Error(`batch channel updater returned state for ${next?.channelId} on ${channelId}`);
				}
				await this.#write(state, version, next);
				return next;
			} finally {
				await this.#release(channelId, token).catch(() => {});
			}
		});
		const tail = run.then(
			() => undefined,
			() => undefined,
		);
		this.locks.set(channelId, tail);
		tail.then(() => {
			if (this.locks.get(channelId) === tail) this.locks.delete(channelId);
		});
		return run;
	}
}

function decodeOperation(row) {
	if (!row) return undefined;
	const base = {
		status: row.status,
		channelId: row.channel_id,
		requestId: row.request_id,
		ceiling: BigInt(row.ceiling),
	};
	if (row.status === 'completed') {
		base.actual = BigInt(row.actual);
		base.cumulative = BigInt(row.cumulative);
	}
	return base;
}

/**
 * Durable BatchOperationStore: a request id is consumed for good once reserved.
 */
export class PgBatchOperationStore {
	async get(channelId, requestId) {
		const rows = await sql`
			SELECT * FROM x402_batch_operations
			WHERE channel_id = ${channelId} AND request_id = ${requestId}
		`;
		return decodeOperation(rows[0]);
	}

	async reserve(channelId, requestId, ceiling) {
		const rows = await sql`
			INSERT INTO x402_batch_operations (channel_id, request_id, status, ceiling)
			VALUES (${channelId}, ${requestId}, 'reserved', ${ceiling.toString()})
			ON CONFLICT (channel_id, request_id) DO NOTHING
			RETURNING *
		`;
		if (rows.length) return { created: true, operation: decodeOperation(rows[0]) };
		return { created: false, operation: await this.get(channelId, requestId) };
	}

	async complete(operation) {
		const rows = await sql`
			UPDATE x402_batch_operations SET
				status = 'completed',
				actual = ${operation.actual.toString()},
				cumulative = ${operation.cumulative.toString()},
				completed_at = now()
			WHERE channel_id = ${operation.channelId}
				AND request_id = ${operation.requestId}
				AND status = 'reserved'
				AND ceiling = ${operation.ceiling.toString()}
			RETURNING request_id
		`;
		if (!rows.length) throw new Error('batch operation reservation changed');
	}

	// The channel store releases the capacity reservation; the operation row is
	// kept as a tombstone so a failed request cannot reuse its id.
	async release() {}
}

/**
 * Durable BatchPendingSettlementStore for the facilitator scheme. setIfAbsent
 * and deleteIfEquals are what make it safe across replicas.
 */
export class PgBatchPendingSettlementStore {
	async get(key) {
		const rows = await sql`SELECT value FROM x402_batch_pending_settlements WHERE key = ${key}`;
		return rows[0]?.value;
	}

	async set(key, value) {
		await sql`
			INSERT INTO x402_batch_pending_settlements (key, value) VALUES (${key}, ${value})
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
		`;
	}

	async setIfAbsent(key, value) {
		const rows = await sql`
			INSERT INTO x402_batch_pending_settlements (key, value) VALUES (${key}, ${value})
			ON CONFLICT (key) DO NOTHING
			RETURNING key
		`;
		return rows.length > 0;
	}

	async deleteIfEquals(key, value) {
		const rows = await sql`
			DELETE FROM x402_batch_pending_settlements WHERE key = ${key} AND value = ${value}
			RETURNING key
		`;
		return rows.length > 0;
	}

	async delete(key) {
		await sql`DELETE FROM x402_batch_pending_settlements WHERE key = ${key}`;
	}
}

function decodeRecord(row) {
	return {
		network: row.network,
		channelId: row.channel_id,
		payTo: row.pay_to,
		tokenProgram: row.token_program,
		expiresAt: Number(row.expires_at),
		lastActivityAt: Number(row.last_activity_at),
		receiverAuthorizer: row.receiver_authorizer,
		callerIdentity: row.caller_identity,
	};
}

/**
 * Durable PaymentChannelStorage for the facilitator scheme. recordOpen's
 * binding check and write are one statement, as the interface requires.
 */
export class PgPaymentChannelStorage {
	async recordOpen(record) {
		const token = randomUUID();
		const rows = await sql`
			INSERT INTO x402_batch_facilitator_channels (
				network, channel_id, pay_to, token_program, expires_at, last_activity_at,
				receiver_authorizer, caller_identity, revert_token
			) VALUES (
				${record.network}, ${record.channelId}, ${record.payTo}, ${record.tokenProgram},
				${record.expiresAt}, ${record.lastActivityAt}, ${record.receiverAuthorizer || ''},
				${record.callerIdentity || ''}, ${token}
			)
			ON CONFLICT (network, channel_id) DO UPDATE SET
				expires_at = GREATEST(x402_batch_facilitator_channels.expires_at, EXCLUDED.expires_at),
				last_activity_at = GREATEST(x402_batch_facilitator_channels.last_activity_at, EXCLUDED.last_activity_at),
				revert_token = EXCLUDED.revert_token
			WHERE NOT (
				(x402_batch_facilitator_channels.caller_identity <> '' AND EXCLUDED.caller_identity <> ''
					AND x402_batch_facilitator_channels.caller_identity <> EXCLUDED.caller_identity)
				OR (x402_batch_facilitator_channels.receiver_authorizer <> '' AND EXCLUDED.receiver_authorizer <> ''
					AND x402_batch_facilitator_channels.receiver_authorizer <> EXCLUDED.receiver_authorizer)
			)
			RETURNING *, (xmax = 0) AS inserted
		`;
		if (rows.length) {
			return { record: decodeRecord(rows[0]), revertToken: rows[0].inserted ? token : '' };
		}
		const existing = await this.get(record.network, record.channelId);
		return { record: existing, revertToken: '' };
	}

	async revertOpen(write) {
		if (!write?.revertToken) return;
		await sql`
			DELETE FROM x402_batch_facilitator_channels
			WHERE network = ${write.record.network}
				AND channel_id = ${write.record.channelId}
				AND revert_token = ${write.revertToken}
		`;
	}

	async recordActivity(...records) {
		for (const record of records) {
			await sql`
				INSERT INTO x402_batch_facilitator_channels (
					network, channel_id, pay_to, token_program, expires_at, last_activity_at,
					receiver_authorizer, caller_identity, revert_token
				) VALUES (
					${record.network}, ${record.channelId}, ${record.payTo}, ${record.tokenProgram},
					${record.expiresAt}, ${record.lastActivityAt}, ${record.receiverAuthorizer || ''},
					${record.callerIdentity || ''}, ''
				)
				ON CONFLICT (network, channel_id) DO UPDATE SET
					last_activity_at = GREATEST(x402_batch_facilitator_channels.last_activity_at, EXCLUDED.last_activity_at)
			`;
		}
	}

	async get(network, channelId) {
		const rows = await sql`
			SELECT * FROM x402_batch_facilitator_channels
			WHERE network = ${network} AND channel_id = ${channelId}
		`;
		return rows.length ? decodeRecord(rows[0]) : undefined;
	}

	async list(network) {
		const rows = await sql`SELECT * FROM x402_batch_facilitator_channels WHERE network = ${network}`;
		return rows.map(decodeRecord);
	}

	async delete(network, channelId) {
		await sql`
			DELETE FROM x402_batch_facilitator_channels WHERE network = ${network} AND channel_id = ${channelId}
		`;
	}
}

/**
 * Channels the redeem cron must warn about: closing, holding vouchers the chain
 * has not claimed, and within `withinSeconds` of the forced-close deadline.
 * @param {{ network: string, withinSeconds: number }} opts
 */
export async function listChannelsNearForcedClose({ network, withinSeconds }) {
	const rows = await sql`
		SELECT channel_id, payer, signed_max_claimable, settled, forced_close_at
		FROM x402_batch_channels
		WHERE network = ${network}
			AND status = 'closing'
			AND signed_max_claimable > settled
			AND forced_close_at IS NOT NULL
			AND forced_close_at <= now() + make_interval(secs => ${withinSeconds}::float8)
		ORDER BY forced_close_at ASC
	`;
	return rows.map((r) => ({
		channelId: r.channel_id,
		payer: r.payer,
		unclaimed: (BigInt(r.signed_max_claimable) - BigInt(r.settled)).toString(),
		forcedCloseAt: new Date(r.forced_close_at).toISOString(),
	}));
}

/**
 * The distinct (receiver, mint) terms live channels were opened on. The redeem
 * cron builds one channel manager per entry.
 * @param {string} network
 * @returns {Promise<Array<{ receiver: string, mint: string }>>}
 */
export async function listLiveChannelTerms(network) {
	const rows = await sql`
		SELECT DISTINCT receiver, mint FROM x402_batch_channels
		WHERE network = ${network} AND status <> 'distributed'
		ORDER BY receiver, mint
	`;
	return rows.map((r) => ({ receiver: r.receiver, mint: r.mint }));
}

/**
 * Off-chain totals the devnet proof and the ops view compare against chain.
 * @param {string} network
 */
export async function batchLedgerTotals(network) {
	const rows = await sql`
		SELECT count(*)::int AS channels,
			coalesce(sum(signed_max_claimable), 0)::text AS signed,
			coalesce(sum(settled), 0)::text AS settled
		FROM x402_batch_channels WHERE network = ${network}
	`;
	return rows[0];
}

// The redeem pass takes one lease per network in the channel lease table, under
// a key no base58 channel id can collide with. Cloud Scheduler fires the cron
// once per interval, but a slow pass (an RPC stall inside a claim) can still be
// running when the next one starts on another replica. Both would submit the
// same claim; the second lands as a wasted fee. The lease makes a pass a no-op
// while another holds it, and a crashed holder's lease expires on its own.
const redeemLeaseKey = (network) => `redeem-pass:${network}`;

/**
 * Take the redeem lease for a network. Resolves the lease token, or null when
 * another pass holds an unexpired lease.
 * @param {{ network: string, ttlSeconds: number }} opts
 */
export async function acquireRedeemLease({ network, ttlSeconds }) {
	const token = randomUUID();
	const rows = await sql`
		INSERT INTO x402_batch_channel_locks (channel_id, token, expires_at)
		VALUES (${redeemLeaseKey(network)}, ${token}, now() + make_interval(secs => ${ttlSeconds}::float8))
		ON CONFLICT (channel_id) DO UPDATE
			SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
			WHERE x402_batch_channel_locks.expires_at < now()
		RETURNING token
	`;
	return rows.length && rows[0].token === token ? token : null;
}

/**
 * Release a redeem lease this pass holds. A lease that already expired and was
 * taken by another pass is left alone.
 * @param {{ network: string, token: string }} opts
 */
export async function releaseRedeemLease({ network, token }) {
	await sql`
		DELETE FROM x402_batch_channel_locks WHERE channel_id = ${redeemLeaseKey(network)} AND token = ${token}
	`;
}

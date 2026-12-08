// Durable batch-settlement stores (api/_lib/x402/batch-store.js) on a real
// Postgres (PGlite) carrying the migration exactly as it ships. Covers the
// money rules: a voucher watermark never moves down, concurrent writers on one
// channel serialize and lose nothing, a new store instance (a restarted
// replica) sees the same rows, and a request id redeems once.

import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => ({
	...(await importOriginal()),
	sql: (...args) => holder.db.sql(...args),
}));
holder.db = createPgliteSql();
const db = holder.db;

const {
	PgBatchChannelStore,
	PgBatchOperationStore,
	PgBatchPendingSettlementStore,
	PgPaymentChannelStorage,
	BatchWatermarkError,
	BatchChannelBusyError,
	listChannelsNearForcedClose,
	listLiveChannelTerms,
	decodeChannelState,
	encodeChannelState,
} = await import('../api/_lib/x402/batch-store.js');

const NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const MIGRATION = new URL('../api/_lib/migrations/20261208120000_x402_batch_settlement.sql', import.meta.url);

function channel(id, over = {}) {
	return {
		channelId: id,
		payer: 'Payer1111111111111111111111111111111111111',
		receiver: 'Receiver111111111111111111111111111111111',
		feePayer: 'FeePayer111111111111111111111111111111111',
		mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump',
		tokenProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
		payerAuthorizer: 'Payer1111111111111111111111111111111111111',
		receiverAuthorizer: 'RecvAuth11111111111111111111111111111111111',
		withdrawDelay: 86400,
		salt: 7n,
		openSlot: 123n,
		deposit: 10_000n,
		chargedCumulativeAmount: 0n,
		signedMaxClaimable: 0n,
		settled: 0n,
		payoutWatermark: 0n,
		status: 'open',
		channelConfig: { payer: 'Payer1111111111111111111111111111111111111', withdrawDelay: 86400, salt: '7', openSlot: 123 },
		...over,
	};
}

beforeAll(async () => {
	await db.exec(readFileSync(MIGRATION, 'utf8'));
});

beforeEach(async () => {
	await db.exec(`
		TRUNCATE x402_batch_channels, x402_batch_operations, x402_batch_pending_settlements,
			x402_batch_facilitator_channels, x402_batch_channel_locks
	`);
});

describe('migration', () => {
	it('is re-runnable (every statement is IF NOT EXISTS)', async () => {
		await expect(db.exec(readFileSync(MIGRATION, 'utf8'))).resolves.toBeDefined();
	});
});

describe('channel state encoding', () => {
	it('round-trips bigints, reservations and optional fields', () => {
		const s = channel('C1', {
			highestVoucherSignature: 'sig',
			reservations: { r1: { ceiling: 99n, expiresAt: 5, kind: 'client' } },
		});
		const back = decodeChannelState(JSON.parse(JSON.stringify(encodeChannelState(s))));
		expect(back).toEqual(s);
	});
});

describe('PgBatchChannelStore', () => {
	it('creates, reads and lists live channels only', async () => {
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.put(channel('A'));
		await store.put(channel('B', { status: 'distributed' }));
		expect((await store.get('A')).deposit).toBe(10_000n);
		expect(await store.get('missing')).toBeUndefined();
		expect((await store.list()).map((c) => c.channelId)).toEqual(['A']);
	});

	it('a store scoped to a receiver and mint lists only channels opened on those terms', async () => {
		const all = new PgBatchChannelStore({ network: NETWORK });
		await all.put(channel('R1'));
		await all.put(channel('R2', { receiver: 'Receiver222222222222222222222222222222222' }));
		await all.put(channel('R3', { mint: 'THREEsynthetic11111111111111111111111111111' }));
		const scoped = new PgBatchChannelStore({
			network: NETWORK,
			receiver: 'Receiver111111111111111111111111111111111',
			mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump',
		});
		expect((await scoped.list()).map((c) => c.channelId)).toEqual(['R1']);
		expect((await all.list()).map((c) => c.channelId).sort()).toEqual(['R1', 'R2', 'R3']);
		expect(await listLiveChannelTerms(NETWORK)).toEqual([
			{ receiver: 'Receiver111111111111111111111111111111111', mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump' },
			{ receiver: 'Receiver111111111111111111111111111111111', mint: 'THREEsynthetic11111111111111111111111111111' },
			{ receiver: 'Receiver222222222222222222222222222222222', mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump' },
		]);
	});

	it('advances watermarks and refuses to lower the newest voucher', async () => {
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.put(channel('M'));
		await store.update('M', (c) => ({
			...c,
			chargedCumulativeAmount: 300n,
			signedMaxClaimable: 300n,
			highestVoucherSignature: 'v300',
		}));
		await expect(
			store.update('M', (c) => ({ ...c, chargedCumulativeAmount: 200n, signedMaxClaimable: 200n, highestVoucherSignature: 'v200' })),
		).rejects.toBeInstanceOf(BatchWatermarkError);
		const after = await store.get('M');
		expect(after.signedMaxClaimable).toBe(300n);
		expect(after.highestVoucherSignature).toBe('v300');
		const [row] = await db.sql`SELECT signed_max_claimable::text AS s, version FROM x402_batch_channels WHERE channel_id = 'M'`;
		expect(row.s).toBe('300');
	});

	it('a write never lands over a newer row that appeared while the updater ran', async () => {
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.put(channel('G'));
		// Another writer that ignored the lease (an expired lease under a stalled
		// holder) raises the voucher to 500 while this updater is computing 100.
		await expect(
			store.update('G', async (c) => {
				await db.sql`
					UPDATE x402_batch_channels
					SET signed_max_claimable = 500, charged_cumulative = 500, version = version + 1
					WHERE channel_id = 'G'
				`;
				return { ...c, chargedCumulativeAmount: 100n, signedMaxClaimable: 100n, highestVoucherSignature: 'v100' };
			}),
		).rejects.toBeInstanceOf(BatchChannelBusyError);
		const [row] = await db.sql`SELECT signed_max_claimable::text AS s FROM x402_batch_channels WHERE channel_id = 'G'`;
		expect(row.s).toBe('500');
	});

	it('serializes 25 concurrent charges from two store instances without losing one', async () => {
		const a = new PgBatchChannelStore({ network: NETWORK });
		const b = new PgBatchChannelStore({ network: NETWORK });
		await a.put(channel('Z'));
		const calls = [];
		const charge = (store, i) =>
			store.update('Z', async (c) => {
				calls.push(i);
				const next = c.chargedCumulativeAmount + 10n;
				return { ...c, chargedCumulativeAmount: next, signedMaxClaimable: next, highestVoucherSignature: `v${next}` };
			});
		await Promise.all(Array.from({ length: 25 }, (_, i) => charge(i % 2 ? a : b, i)));
		const final = await a.get('Z');
		expect(final.chargedCumulativeAmount).toBe(250n);
		expect(final.signedMaxClaimable).toBe(250n);
		// Each updater ran exactly once: a charge's updater has side effects.
		expect(calls).toHaveLength(25);
		const [row] = await db.sql`SELECT version FROM x402_batch_channels WHERE channel_id = 'Z'`;
		expect(Number(row.version)).toBe(26);
	});

	it('a restarted replica (new instance) reads the voucher an old one wrote', async () => {
		const before = new PgBatchChannelStore({ network: NETWORK });
		await before.put(channel('R'));
		await before.update('R', (c) => ({ ...c, chargedCumulativeAmount: 40n, signedMaxClaimable: 40n, highestVoucherSignature: 'v40' }));
		const after = new PgBatchChannelStore({ network: NETWORK });
		const s = await after.get('R');
		expect(s.signedMaxClaimable).toBe(40n);
		expect(s.highestVoucherSignature).toBe('v40');
		expect(s.salt).toBe(7n);
	});

	it('returns channelConfig with the key order it was written in', async () => {
		// The server scheme compares the stored config with the buyer's by
		// JSON.stringify, and jsonb reorders object keys, so a config that comes
		// back in a different order refuses every voucher after the deposit.
		const config = {
			openSlot: 400001,
			payer: 'Payer1111111111111111111111111111111111111',
			payerAuthorizer: 'Payer1111111111111111111111111111111111111',
			receiver: 'Receiver111111111111111111111111111111111',
			receiverAuthorizer: 'RecvAuth11111111111111111111111111111111111',
			salt: '0',
			token: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump',
			withdrawDelay: 86400,
		};
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.put(channel('ORDER', { channelConfig: config }));
		const back = await new PgBatchChannelStore({ network: NETWORK }).get('ORDER');
		expect(JSON.stringify(back.channelConfig)).toBe(JSON.stringify(config));
	});

	it('an updater that throws writes nothing and frees the lease', async () => {
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.put(channel('T'));
		await expect(store.update('T', () => { throw new Error('boom'); })).rejects.toThrow('boom');
		const [lock] = await db.sql`SELECT count(*)::int AS n FROM x402_batch_channel_locks`;
		expect(lock.n).toBe(0);
		await store.update('T', (c) => ({ ...c, chargedCumulativeAmount: 1n, signedMaxClaimable: 1n }));
		expect((await store.get('T')).chargedCumulativeAmount).toBe(1n);
	});

	it('waits out a held lease, then reports busy instead of writing over it', async () => {
		await db.sql`INSERT INTO x402_batch_channel_locks VALUES ('L', 'other-replica', now() + interval '1 hour')`;
		const store = new PgBatchChannelStore({ network: NETWORK, leaseWaitMs: 60 });
		await expect(store.update('L', () => channel('L'))).rejects.toBeInstanceOf(BatchChannelBusyError);
		expect(await store.get('L')).toBeUndefined();
	});

	it('takes over an expired lease left by a crashed replica', async () => {
		await db.sql`INSERT INTO x402_batch_channel_locks VALUES ('X', 'dead-replica', now() - interval '1 second')`;
		const store = new PgBatchChannelStore({ network: NETWORK });
		await store.update('X', () => channel('X'));
		expect((await store.get('X')).channelId).toBe('X');
	});

	it('records the forced-close deadline and finds channels about to lose vouchers', async () => {
		const store = new PgBatchChannelStore({ network: NETWORK });
		const now = Math.floor(Date.now() / 1000);
		await store.put(channel('soon', {
			status: 'closing', closeRequestedAt: now - 86400 + 1800, signedMaxClaimable: 90n, chargedCumulativeAmount: 90n, settled: 30n, highestVoucherSignature: 'v',
		}));
		await store.put(channel('later', {
			status: 'closing', closeRequestedAt: now, signedMaxClaimable: 90n, chargedCumulativeAmount: 90n, highestVoucherSignature: 'v',
		}));
		await store.put(channel('claimed', {
			status: 'closing', closeRequestedAt: now - 86400 + 60, signedMaxClaimable: 90n, chargedCumulativeAmount: 90n, settled: 90n, highestVoucherSignature: 'v',
		}));
		const near = await listChannelsNearForcedClose({ network: NETWORK, withinSeconds: 3600 });
		expect(near).toHaveLength(1);
		expect(near[0]).toMatchObject({ channelId: 'soon', unclaimed: '60' });
	});
});

describe('PgBatchOperationStore', () => {
	it('reserves once, completes once, and keeps the id consumed after release', async () => {
		const ops = new PgBatchOperationStore();
		const first = await ops.reserve('C', 'req-1', 100n);
		expect(first.created).toBe(true);
		const again = await ops.reserve('C', 'req-1', 500n);
		expect(again).toEqual({ created: false, operation: { status: 'reserved', channelId: 'C', requestId: 'req-1', ceiling: 100n } });
		await ops.complete({ status: 'completed', channelId: 'C', requestId: 'req-1', ceiling: 100n, actual: 100n, cumulative: 100n });
		await expect(
			ops.complete({ status: 'completed', channelId: 'C', requestId: 'req-1', ceiling: 100n, actual: 100n, cumulative: 200n }),
		).rejects.toThrow('batch operation reservation changed');
		expect((await ops.get('C', 'req-1')).cumulative).toBe(100n);
		await ops.reserve('C', 'req-2', 50n);
		await ops.release('C', 'req-2');
		expect((await ops.reserve('C', 'req-2', 50n)).created).toBe(false);
	});

	it('concurrent reservations of one request id: exactly one wins', async () => {
		const ops = new PgBatchOperationStore();
		const results = await Promise.all(Array.from({ length: 8 }, () => ops.reserve('C', 'dup', 10n)));
		expect(results.filter((r) => r.created)).toHaveLength(1);
	});
});

describe('PgBatchPendingSettlementStore', () => {
	it('setIfAbsent and deleteIfEquals keep one broadcast in flight per key', async () => {
		const store = new PgBatchPendingSettlementStore();
		expect(await store.setIfAbsent('claim:1', 'sigA')).toBe(true);
		expect(await store.setIfAbsent('claim:1', 'sigB')).toBe(false);
		expect(await store.deleteIfEquals('claim:1', 'sigB')).toBe(false);
		expect(await store.get('claim:1')).toBe('sigA');
		await store.set('claim:1', 'sigC');
		expect(await store.deleteIfEquals('claim:1', 'sigC')).toBe(true);
		expect(await store.get('claim:1')).toBeUndefined();
		await store.set('k', 'v');
		await store.delete('k');
		expect(await store.get('k')).toBeUndefined();
	});
});

describe('PgPaymentChannelStorage', () => {
	const rec = (over = {}) => ({
		network: NETWORK,
		channelId: 'P1',
		payTo: 'Receiver111111111111111111111111111111111',
		tokenProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
		expiresAt: 0,
		lastActivityAt: 1000,
		receiverAuthorizer: 'RecvAuth11111111111111111111111111111111111',
		callerIdentity: '',
		...over,
	});

	it('first open gets a revert token; a repeat open moves the clock forward only', async () => {
		const s = new PgPaymentChannelStorage();
		const first = await s.recordOpen(rec());
		expect(first.revertToken).not.toBe('');
		const second = await s.recordOpen(rec({ lastActivityAt: 500 }));
		expect(second.revertToken).toBe('');
		expect(second.record.lastActivityAt).toBe(1000);
		// The creator's token was rotated by the second open, so its revert is a no-op.
		await s.revertOpen(first);
		expect(await s.get(NETWORK, 'P1')).toBeDefined();
	});

	it('a conflicting receiver authorizer leaves the row untouched', async () => {
		const s = new PgPaymentChannelStorage();
		const first = await s.recordOpen(rec());
		const clash = await s.recordOpen(rec({ receiverAuthorizer: 'Other1111111111111111111111111111111111111', lastActivityAt: 9999 }));
		expect(clash.revertToken).toBe('');
		expect(clash.record.receiverAuthorizer).toBe(rec().receiverAuthorizer);
		expect(clash.record.lastActivityAt).toBe(1000);
		await s.revertOpen(first);
		expect(await s.get(NETWORK, 'P1')).toBeUndefined();
	});

	it('recordActivity inserts missing rows and never moves the clock back', async () => {
		const s = new PgPaymentChannelStorage();
		await s.recordActivity(rec({ channelId: 'P2', lastActivityAt: 50 }), rec({ channelId: 'P3' }));
		await s.recordActivity(rec({ channelId: 'P2', lastActivityAt: 10 }));
		expect((await s.get(NETWORK, 'P2')).lastActivityAt).toBe(50);
		expect((await s.list(NETWORK)).map((r) => r.channelId).sort()).toEqual(['P2', 'P3']);
		await s.delete(NETWORK, 'P2');
		expect(await s.get(NETWORK, 'P2')).toBeUndefined();
	});
});

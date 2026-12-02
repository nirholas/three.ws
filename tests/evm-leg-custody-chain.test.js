// The EVM leg's per-chain daily ceiling only works if the custody ledger row
// carries the chain it happened on. recordCustodyEvent() never writes `chain`
// itself: the column is generated from `network` (migration
// 20260925210000_custody_chain.sql), and any network that is not a Solana
// cluster, Base or Robinhood maps to itself. These tests pin that a chain added
// to the leg later (Elysium) is metered on its own, without a migration, and
// that Solana writers stay on 'solana'.
//
// Runs the real ledger writer and the real ceiling reader on an in-process
// Postgres (PGlite) carrying the full production schema.

import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let guards;
let evmGuards;
let agentId;
let userId;

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	guards = await import('../api/_lib/agent-trade-guards.js');
	evmGuards = await import('../api/_lib/evm-leg/guards.js');
	const { sql } = holder.db;
	[{ id: userId }] = await sql`
		INSERT INTO users (email, display_name) VALUES ('evm-ledger@example.invalid', 'EVM ledger') RETURNING id
	`;
	[{ id: agentId }] = await sql`
		INSERT INTO agent_identities (user_id, name) VALUES (${userId}, 'Ledger agent') RETURNING id
	`;
}, 120_000);

describe('custody ledger chain column', () => {
	it('stores the chain an EVM spend happened on', async () => {
		const id = await guards.recordCustodyEvent({
			agentId,
			userId,
			eventType: 'spend',
			category: 'transfer',
			chain: 'elysium',
			network: 'elysium',
			asset: 'HYPE',
			amountRaw: '1000000000000000000',
			usd: 12.5,
			status: 'ok',
		});
		const [row] = await holder.db.sql`SELECT chain, network FROM agent_custody_events WHERE id = ${id}`;
		expect(row).toEqual({ chain: 'elysium', network: 'elysium' });
	});

	it('counts an EVM spend against that chain\'s daily total, and only that chain\'s', async () => {
		await guards.recordCustodyEvent({
			agentId,
			userId,
			eventType: 'spend',
			category: 'launch',
			chain: 'robinhood',
			network: 'robinhood',
			asset: 'ETH',
			usd: 7,
			status: 'confirmed',
		});
		expect(await evmGuards.getDailyEvmSpendUsd(agentId, 'robinhood')).toBe(7);
		expect(await evmGuards.getDailyEvmSpendUsd(agentId, 'elysium')).toBe(12.5);
		expect(await evmGuards.getDailyEvmSpendUsd(agentId, 'base')).toBe(0);
	});

	it('leaves Solana writers, which never set a chain, on the solana default', async () => {
		const id = await guards.recordCustodyEvent({ agentId, userId, eventType: 'spend', network: 'mainnet', asset: 'SOL', usd: 3 });
		const [row] = await holder.db.sql`SELECT chain FROM agent_custody_events WHERE id = ${id}`;
		expect(row.chain).toBe('solana');
	});
});

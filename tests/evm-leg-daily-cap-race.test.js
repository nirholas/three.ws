// The EVM daily USD ceiling holds under concurrent sends (api/_lib/evm-leg).
//
// The bug this pins: `enforceEvmSpend` summed the trailing-24h spend, and the
// pending custody row that counts against the ceiling was inserted only
// afterwards, in a separate statement with no lock between them. N transfers
// fired at once with distinct idempotency keys all read the same pre-spend
// total, all passed, and all signed, so a $100/day ceiling let $100 x N leave
// the wallet. The fix reserves the row with the check inside one statement
// under a per-agent, per-chain advisory lock (the `runLocked` pattern the
// Solana `reserveSpendUsd` path already uses).
//
// Runs the real `sendLegTransfer` against PGlite carrying the production
// schema. Only the chain RPC, the price feed and key recovery are stubbed:
// the policy, the allowlist and the ledger are the real code and real SQL.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null, pk: null, sends: [], expected: 1, waiting: [], timer: null }));

// A barrier in front of every write that claims a spend row: it holds each one
// until `expected` concurrent requests have all reached it (or 250 ms pass, so
// a lone request never hangs). That is the production worst case, where every
// request has finished its policy read before any of them has written, and it
// makes the race deterministic instead of depending on in-process scheduling.
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	const release = () => {
		clearTimeout(holder.timer);
		holder.timer = null;
		for (const go of holder.waiting.splice(0)) go();
	};
	const barrier = () =>
		new Promise((go) => {
			holder.waiting.push(go);
			if (holder.waiting.length >= holder.expected) release();
			else holder.timer ??= setTimeout(release, 250);
		});
	const claimsSpend = (strings) => /INSERT INTO agent_custody_events/.test(strings.join(''));
	const proxy = (...args) => {
		const frag = holder.db.sql(...args);
		if (!Array.isArray(args[0]) || !claimsSpend(args[0])) return frag;
		const run = frag.then.bind(frag);
		frag.then = (ok, err) => barrier().then(() => run(ok, err));
		return frag;
	};
	proxy.transaction = async (queries) => {
		await barrier();
		return holder.db.sql.transaction(queries);
	};
	return { ...actual, sql: proxy };
});

vi.mock('../api/_lib/market-fallbacks.js', async (importActual) => ({
	...(await importActual()),
	// 1 BNB = $100, so 0.6 BNB is a $60 spend.
	fetchCoinPriceUsdOrNull: async () => 100,
}));

vi.mock('../api/_lib/agent-wallet.js', async (importActual) => ({
	...(await importActual()),
	recoverAgentKey: async () => holder.pk,
}));

vi.mock('../api/_lib/evm-leg/chains.js', async (importActual) => {
	const actual = await importActual();
	const tick = () => new Promise((r) => setImmediate(r));
	const publicClient = {
		// Each read yields, as a real RPC round trip does, so concurrent sends
		// interleave the way they do in production.
		getBalance: async () => (await tick(), 10n ** 20n),
		readContract: async () => (await tick(), 0n),
		estimateFeesPerGas: async () => (await tick(), { maxFeePerGas: 1_000_000_000n }),
		estimateGas: async () => (await tick(), 21_000n),
		waitForTransactionReceipt: async () => (await tick(), { status: 'success', blockNumber: 1n }),
	};
	return {
		...actual,
		evmLegPublicClient: () => publicClient,
		evmLegWalletClient: () => ({
			sendTransaction: async (tx) => {
				await tick();
				holder.sends.push(tx);
				return `0x${String(holder.sends.length).padStart(64, '0')}`;
			},
		}),
	};
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

const wallet = await import('../api/_lib/evm-leg/wallet.js');

const RECIPIENT = '0x000000000000000000000000000000000000dEaD';

describe('EVM daily ceiling under concurrent transfers', () => {
	let userId;
	let agentId;

	beforeAll(async () => {
		const { pg } = await createFullSchemaDb();
		holder.db = createPgliteSql({ pg });
		holder.pk = generatePrivateKey();
		const address = privateKeyToAccount(holder.pk).address;
		const { sql } = holder.db;
		[{ id: userId }] = await sql`
			INSERT INTO users (email, display_name) VALUES ('evm-race@example.invalid', 'EVM race') RETURNING id
		`;
		const meta = { encrypted_wallet_key: 'sealed', spend_limits: { daily_usd: 100, per_tx_usd: 80 } };
		[{ id: agentId }] = await sql`
			INSERT INTO agent_identities (user_id, name, wallet_address, meta)
			VALUES (${userId}, 'Race agent', ${address}, ${JSON.stringify(meta)}::jsonb) RETURNING id
		`;
		await sql`
			INSERT INTO destination_whitelist_entries (agent_id, user_id, chain, address, address_key, status, activated_at)
			VALUES (${agentId}, ${userId}, 'evm', ${RECIPIENT}, ${RECIPIENT.toLowerCase()}, 'active', now())
		`;
	}, 120_000);

	beforeEach(async () => {
		holder.sends.length = 0;
		holder.expected = 1;
		await holder.db.sql`DELETE FROM agent_custody_events WHERE agent_id = ${agentId}`;
	});

	const input = { chain: 'bsc', asset: 'native', to: RECIPIENT, amount: '0.6' };

	it('lets one $60 send through and refuses the second when both race a $100 ceiling', async () => {
		holder.expected = 2;
		const results = await Promise.allSettled([
			wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'race-a' }),
			wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'race-b' }),
		]);
		const ok = results.filter((r) => r.status === 'fulfilled');
		const refused = results.filter((r) => r.status === 'rejected');
		expect(holder.sends).toHaveLength(1);
		expect(ok).toHaveLength(1);
		expect(refused).toHaveLength(1);
		expect(refused[0].reason).toMatchObject({ code: 'daily_limit' });

		const [{ usd }] = await holder.db.sql`
			SELECT COALESCE(SUM(usd), 0)::float8 AS usd FROM agent_custody_events
			WHERE agent_id = ${agentId} AND event_type = 'spend' AND status IN ('ok', 'pending', 'confirmed')
		`;
		expect(usd).toBeLessThanOrEqual(100);
	});

	it('never lets five concurrent $60 sends spend more than the ceiling', async () => {
		holder.expected = 5;
		const results = await Promise.allSettled(
			['p1', 'p2', 'p3', 'p4', 'p5'].map((k) => wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: k })),
		);
		expect(holder.sends).toHaveLength(1);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
	});

	it('still allows two sends that fit the ceiling together', async () => {
		holder.expected = 2;
		const small = { ...input, amount: '0.4' };
		const results = await Promise.allSettled([
			wallet.sendLegTransfer({ agentId, userId, input: small, idempotencyKey: 'fit-a' }),
			wallet.sendLegTransfer({ agentId, userId, input: small, idempotencyKey: 'fit-b' }),
		]);
		expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
		expect(holder.sends).toHaveLength(2);
	});

	it('still replays a retried key instead of counting it as a second spend', async () => {
		const first = await wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'retry-1' });
		const again = await wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'retry-1' });
		expect(first.replayed).toBe(false);
		expect(again).toMatchObject({ replayed: true, tx_hash: first.tx_hash });
		expect(holder.sends).toHaveLength(1);
	});
});

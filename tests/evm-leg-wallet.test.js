// The agent EVM wallet across the EVM leg (api/_lib/evm-leg/wallet.js).
//
// Pins: Elysium stays off the custody leg (three.ws deploys agents there but
// never holds funds there), a chain's listed tokens are tracked after USDC with
// their own price id, the asset and amount parsers a transfer is built from,
// that an unreadable chain reports an error with null amounts instead of a
// false zero, and that a transfer retried with the same idempotency key replays
// the ledger row instead of sending twice. The replay tests run the real module
// against an in-process Postgres (PGlite) carrying the full production schema.

import { beforeAll, describe, it, expect, vi } from 'vitest';
import { http } from 'viem';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

const { ELYSIUM_MAINNET } = await import('../api/_lib/elysium.js');
const { EVM_LEG_CHAINS, EVM_LEG_SLUGS, EvmLegError, evmLegChain, nativePriceId } = await import('../api/_lib/evm-leg/chains.js');
const wallet = await import('../api/_lib/evm-leg/wallet.js');

const RECIPIENT = '0x000000000000000000000000000000000000dEaD';
const LISTED = '0x1111111111111111111111111111111111111111';
const USDC = '0x2222222222222222222222222222222222222222';

// BNB Chain with a USDC address and one listed ERC-20 with its own price id:
// exercises the generic `usdc`, `tokens` and `nativePriceId` hooks of a chain
// entry without depending on what the payments config lists for BNB Chain.
const bsc = EVM_LEG_CHAINS.bsc;
const listed = Object.freeze({
	...bsc,
	usdc: () => USDC,
	nativePriceId: 'binancecoin',
	tokens: Object.freeze([Object.freeze({ symbol: 'WBNB', name: 'Wrapped BNB', address: LISTED, decimals: 18, priceId: 'wbnb' })]),
});

function code(fn) {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(EvmLegError);
		return e.code;
	}
	throw new Error('expected an EvmLegError');
}

describe('the custody leg', () => {
	it('holds Base, Robinhood Chain and BNB Chain only', () => {
		expect(EVM_LEG_SLUGS).toEqual(['base', 'robinhood', 'bsc']);
	});

	it('never resolves Elysium, by slug, chain id or CAIP-2', () => {
		for (const ref of ['elysium', String(ELYSIUM_MAINNET.id), `eip155:${ELYSIUM_MAINNET.id}`]) {
			expect(evmLegChain(ref)).toBeNull();
		}
	});
});

describe('chain entry hooks', () => {
	it('lists USDC first at par, then the chain\'s listed tokens with their own price id', () => {
		const tokens = wallet.chainTokens(listed);
		expect(tokens.map((t) => [t.symbol, t.decimals, t.par, t.priceId])).toEqual([
			['USDC', 6, true, null],
			['WBNB', 18, false, 'wbnb'],
		]);
	});

	it('prices the gas coin from an explicit price id when the entry names one', () => {
		expect(nativePriceId(listed)).toBe('binancecoin');
	});
});

describe('resolveAsset', () => {
	it('reads native, the gas symbol, USDC, a token symbol and a token address', () => {
		expect(wallet.resolveAsset(listed, 'native')).toMatchObject({ kind: 'native', symbol: 'BNB', decimals: 18, address: null });
		expect(wallet.resolveAsset(listed, 'bnb')).toMatchObject({ kind: 'native', symbol: 'BNB' });
		expect(wallet.resolveAsset(listed, undefined)).toMatchObject({ kind: 'native' });
		expect(wallet.resolveAsset(listed, 'usdc')).toMatchObject({ kind: 'erc20', symbol: 'USDC', decimals: 6, address: USDC });
		expect(wallet.resolveAsset(listed, 'WBNB')).toMatchObject({ kind: 'erc20', symbol: 'WBNB', decimals: 18 });
		expect(wallet.resolveAsset(listed, LISTED)).toMatchObject({ symbol: 'WBNB' });
	});

	it('refuses an asset the chain does not list, naming the choices', () => {
		expect(code(() => wallet.resolveAsset(listed, 'ETH'))).toBe('unsupported_asset');
		try {
			wallet.resolveAsset(listed, 'ETH');
		} catch (e) {
			expect(e.message).toContain('BNB, USDC, WBNB');
		}
	});

	it('says USDC is unconfigured, not unsupported, on a chain without it', () => {
		const bare = { ...listed, usdc: () => null };
		expect(code(() => wallet.resolveAsset(bare, 'USDC'))).toBe('usdc_not_configured');
	});
});

describe('parseAmount', () => {
	it('parses decimals into raw units', () => {
		expect(wallet.parseAmount('1.5', 18)).toEqual({ max: false, raw: 1_500_000_000_000_000_000n });
		expect(wallet.parseAmount('0.000001', 6)).toEqual({ max: false, raw: 1n });
		expect(wallet.parseAmount(' 12 ', 6)).toEqual({ max: false, raw: 12_000_000n });
	});

	it('accepts "max" in any case', () => {
		expect(wallet.parseAmount('MAX', 6)).toEqual({ max: true, raw: null });
	});

	it('refuses zero, negatives, junk and precision the asset cannot hold', () => {
		for (const bad of ['0', '0.0', '-1', '1e3', 'abc', '', '1.', '.5']) {
			expect(code(() => wallet.parseAmount(bad, 18))).toBe('invalid_amount');
		}
		expect(code(() => wallet.parseAmount('0.0000001', 6))).toBe('invalid_amount');
	});
});

describe('readChainBalances', () => {
	it('reports an unreadable chain as an error with null amounts, never zero', async () => {
		const dead = {
			...bsc,
			slug: 'bsc-unreachable-test',
			transport: () => http('http://127.0.0.1:9/', { timeout: 2_000, retryCount: 0 }),
		};
		const out = await wallet.readChainBalances(dead, RECIPIENT);
		expect(out.error?.code).toBe('rpc_unavailable');
		expect(out.native).toMatchObject({ symbol: 'BNB', raw: null, amount: null, usd: null });
		expect(out.tokens).toEqual([]);
		expect(out.usd_total).toBeNull();
		expect(out.chain_id).toBe(56);
		expect(out.explorer).toBe(`https://bscscan.com/address/${RECIPIENT}`);
	});
});

describe('sendLegTransfer idempotency', () => {
	let agentId;
	let userId;

	beforeAll(async () => {
		const { pg } = await createFullSchemaDb();
		holder.db = createPgliteSql({ pg });
		const { sql } = holder.db;
		[{ id: userId }] = await sql`
			INSERT INTO users (email, display_name) VALUES ('evm-wallet@example.invalid', 'EVM wallet') RETURNING id
		`;
		[{ id: agentId }] = await sql`
			INSERT INTO agent_identities (user_id, name) VALUES (${userId}, 'Wallet agent') RETURNING id
		`;
	}, 120_000);

	async function seed(key, status, signature) {
		await holder.db.sql`
			INSERT INTO agent_custody_events
				(agent_id, user_id, event_type, category, network, asset, amount_raw, usd, destination, reason, status, idempotency_key, signature, meta)
			VALUES (${agentId}, ${userId}, 'spend', 'transfer', 'bsc', 'BNB', '250000000000000000', 10, ${RECIPIENT},
			        'evm.transfer', ${status}, ${key}, ${signature}, '{}'::jsonb)
		`;
	}

	const input = { chain: 'bsc', asset: 'native', to: RECIPIENT, amount: '0.25' };

	it('refuses to send without an idempotency key', async () => {
		await expect(wallet.sendLegTransfer({ agentId, userId, input })).rejects.toMatchObject({ code: 'idempotency_key_required' });
	});

	it('replays a confirmed transfer instead of sending it again', async () => {
		const hash = `0x${'ab'.repeat(32)}`;
		await seed('replay-confirmed-1', 'confirmed', hash);
		const out = await wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'replay-confirmed-1' });
		expect(out).toMatchObject({ status: 'confirmed', replayed: true, chain: 'bsc', tx_hash: hash, asset: 'BNB', usd: 10 });
		expect(out.explorer).toBe(`https://bscscan.com/tx/${hash}`);
	});

	it('reports a sent-but-unconfirmed transfer as submitted', async () => {
		const hash = `0x${'cd'.repeat(32)}`;
		await seed('replay-pending-1', 'pending', hash);
		const out = await wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'replay-pending-1' });
		expect(out).toMatchObject({ status: 'submitted', replayed: true, tx_hash: hash });
	});

	it('tells a retry that the slot is still being sent, not that it is free', async () => {
		await seed('replay-inflight-1', 'pending', null);
		await expect(wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'replay-inflight-1' })).rejects.toMatchObject({
			code: 'transfer_in_flight',
			status: 409,
		});
	});

	it('refuses to reuse the key of a failed transfer', async () => {
		await seed('replay-failed-1', 'failed', null);
		await expect(wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'replay-failed-1' })).rejects.toMatchObject({
			code: 'transfer_failed',
		});
	});
});

// The agent EVM wallet across the EVM leg (api/_lib/evm-leg/wallet.js) and the
// Elysium chain it adds (api/_lib/elysium.js).
//
// Pins: Elysium's registry entry (chain id 99901, HYPE gas priced as
// 'hyperliquid', bridged USDC and WHYPE, no x402), the RPC priority order, the
// asset and amount parsers a transfer is built from, that an unreadable chain
// reports an error with null amounts instead of a false zero, and that a
// transfer retried with the same idempotency key replays the ledger row instead
// of sending twice. The replay tests run the real module against an in-process
// Postgres (PGlite) carrying the full production schema.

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

const { ELYSIUM_MAINNET, ELYSIUM_USDC, ELYSIUM_WHYPE, elysiumRpcUrls } = await import('../api/_lib/elysium.js');
const { EVM_LEG_CHAINS, EVM_LEG_SLUGS, EvmLegError, nativePriceId } = await import('../api/_lib/evm-leg/chains.js');
const wallet = await import('../api/_lib/evm-leg/wallet.js');

const elysium = EVM_LEG_CHAINS.elysium;
const RECIPIENT = '0x000000000000000000000000000000000000dEaD';

function code(fn) {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(EvmLegError);
		return e.code;
	}
	throw new Error('expected an EvmLegError');
}

describe('Elysium on the EVM leg', () => {
	it('is registered with its verified chain facts', () => {
		expect(EVM_LEG_SLUGS).toContain('elysium');
		expect(elysium.chainId).toBe(99901);
		expect(elysium.caip2).toBe('eip155:99901');
		expect(elysium.viemChain.nativeCurrency).toEqual({ name: 'HYPE', symbol: 'HYPE', decimals: 18 });
		expect(elysium.usdc()).toBe(ELYSIUM_USDC);
		expect(elysium.tokens.map((t) => t.symbol)).toEqual(['WHYPE']);
		expect(elysium.x402).toBe(false);
		expect(nativePriceId(elysium)).toBe('hyperliquid');
	});

	it('is not viem\'s bundled Vulcan Forged "elysium" (chain 1339)', () => {
		expect(ELYSIUM_MAINNET.id).not.toBe(1339);
	});

	it('orders RPCs override first, then Alchemy, then the public RPC, without duplicates', () => {
		expect(elysiumRpcUrls({})).toEqual(['https://rpc.elysium.kinetiq.xyz']);
		expect(elysiumRpcUrls({ ALCHEMY_API_KEY: 'k1' })).toEqual([
			'https://elysium-mainnet.g.alchemy.com/v2/k1',
			'https://rpc.elysium.kinetiq.xyz',
		]);
		expect(elysiumRpcUrls({ RPC_URL_99901: 'https://mine.example', ELYSIUM_ALCHEMY_KEY: 'k2', ALCHEMY_API_KEY: 'k1' })).toEqual([
			'https://mine.example',
			'https://elysium-mainnet.g.alchemy.com/v2/k2',
			'https://rpc.elysium.kinetiq.xyz',
		]);
		expect(elysiumRpcUrls({ RPC_URL_99901: 'https://rpc.elysium.kinetiq.xyz' })).toEqual(['https://rpc.elysium.kinetiq.xyz']);
	});

	it('lists USDC first at par, then WHYPE priced as HYPE', () => {
		const tokens = wallet.chainTokens(elysium);
		expect(tokens.map((t) => [t.symbol, t.decimals, t.par])).toEqual([
			['USDC', 6, true],
			['WHYPE', 18, false],
		]);
		expect(tokens[1].priceId).toBe('hyperliquid');
		expect(tokens[1].address).toBe(ELYSIUM_WHYPE);
	});
});

describe('resolveAsset', () => {
	it('reads native, the gas symbol, USDC, a token symbol and a token address', () => {
		expect(wallet.resolveAsset(elysium, 'native')).toMatchObject({ kind: 'native', symbol: 'HYPE', decimals: 18, address: null });
		expect(wallet.resolveAsset(elysium, 'hype')).toMatchObject({ kind: 'native', symbol: 'HYPE' });
		expect(wallet.resolveAsset(elysium, undefined)).toMatchObject({ kind: 'native' });
		expect(wallet.resolveAsset(elysium, 'usdc')).toMatchObject({ kind: 'erc20', symbol: 'USDC', decimals: 6, address: ELYSIUM_USDC });
		expect(wallet.resolveAsset(elysium, 'WHYPE')).toMatchObject({ kind: 'erc20', symbol: 'WHYPE', decimals: 18 });
		expect(wallet.resolveAsset(elysium, ELYSIUM_WHYPE.toLowerCase())).toMatchObject({ symbol: 'WHYPE' });
	});

	it('refuses an asset the chain does not list, naming the choices', () => {
		expect(code(() => wallet.resolveAsset(elysium, 'ETH'))).toBe('unsupported_asset');
		try {
			wallet.resolveAsset(elysium, 'ETH');
		} catch (e) {
			expect(e.message).toContain('HYPE, USDC, WHYPE');
		}
	});

	it('says USDC is unconfigured, not unsupported, on a chain without it', () => {
		const bare = { ...elysium, usdc: () => null };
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
			...elysium,
			slug: 'elysium-unreachable-test',
			transport: () => http('http://127.0.0.1:9/', { timeout: 2_000, retryCount: 0 }),
		};
		const out = await wallet.readChainBalances(dead, RECIPIENT);
		expect(out.error?.code).toBe('rpc_unavailable');
		expect(out.native).toMatchObject({ symbol: 'HYPE', raw: null, amount: null, usd: null });
		expect(out.tokens).toEqual([]);
		expect(out.usd_total).toBeNull();
		expect(out.chain_id).toBe(99901);
		expect(out.explorer).toBe(`https://elysium.kinetiq.xyz/address/${RECIPIENT}`);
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
			VALUES (${agentId}, ${userId}, 'spend', 'transfer', 'elysium', 'HYPE', '250000000000000000', 10, ${RECIPIENT},
			        'evm.transfer', ${status}, ${key}, ${signature}, '{}'::jsonb)
		`;
	}

	const input = { chain: 'elysium', asset: 'native', to: RECIPIENT, amount: '0.25' };

	it('refuses to send without an idempotency key', async () => {
		await expect(wallet.sendLegTransfer({ agentId, userId, input })).rejects.toMatchObject({ code: 'idempotency_key_required' });
	});

	it('replays a confirmed transfer instead of sending it again', async () => {
		const hash = `0x${'ab'.repeat(32)}`;
		await seed('replay-confirmed-1', 'confirmed', hash);
		const out = await wallet.sendLegTransfer({ agentId, userId, input, idempotencyKey: 'replay-confirmed-1' });
		expect(out).toMatchObject({ status: 'confirmed', replayed: true, chain: 'elysium', tx_hash: hash, asset: 'HYPE', usd: 10 });
		expect(out.explorer).toBe(`https://elysium.kinetiq.xyz/tx/${hash}`);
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
